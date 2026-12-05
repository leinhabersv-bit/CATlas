import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Pool, PoolClient } from 'pg';
import type {
  ClassroomAction, ClassroomMember, ClassroomSnapshot, ClassRoom, PersonalEvent, PlannerEventInput, RoomDeadline,
} from '../domain/classrooms.js';

type Member = ClassroomMember & { studentId: string };
type SharedEvent = RoomDeadline & { authorId: string; completedBy: string[] };
type Room = Pick<ClassRoom, 'id' | 'name' | 'courseCode' | 'inviteToken'> & {
  members: Member[];
  deadlines: SharedEvent[];
};
type Student = { studentId: string; name: string };

export class ClassroomError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_MODERATION_QUEUE = 50;
const MAX_ROOM_DEADLINES = 200;

function boundedText(value: unknown, max: number, label = 'Text') {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw new ClassroomError(400, `${label} must be at most ${max} characters.`);
  }
  return trimmed;
}

function eventInput(value: PlannerEventInput | undefined): PlannerEventInput {
  const title = boundedText(value?.title, 120, 'Title');
  const date = value?.date;
  const time = value?.time || undefined;
  const kind = value?.kind;
  if (!title || typeof date !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date ||
      (time !== undefined && (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) ||
      !kind || !['reminder', 'deadline', 'project', 'event'].includes(kind)) {
    throw new ClassroomError(400, 'Enter a title and valid calendar date and time.');
  }
  const notes = boundedText(value?.notes, 1000, 'Notes') || undefined;
  let submissionLink: string | undefined;
  if (value?.submissionLink) {
    const rawLink = boundedText(value.submissionLink, 1000, 'Submission link');
    if (rawLink) {
      try {
        const url = new URL(rawLink);
        if (url.protocol !== 'https:' || url.username || url.password) throw new Error();
        submissionLink = url.href;
      } catch {
        throw new ClassroomError(400, 'Enter a valid HTTPS link.');
      }
    }
  }
  return { title, date, time, kind, notes, submissionLink };
}

function publicRoom(room: Room, studentId: string): ClassRoom {
  const userRole = room.members.find(member => member.studentId === studentId)!.role;
  const reminders = room.deadlines.map(({ authorId, completedBy, ...event }) => ({
    ...event, isCompleted: completedBy.includes(studentId), own: authorId === studentId,
  }));
  return {
    id: room.id, name: room.name, courseCode: room.courseCode, inviteToken: room.inviteToken,
    memberCount: room.members.length, userRole,
    members: room.members.map(({ studentId: _studentId, ...member }) => member),
    deadlines: reminders.filter(event => event.isApproved).map(({ own: _own, ...event }) => event),
    moderationQueue: reminders.filter(event => !event.isApproved && (userRole !== 'member' || event.own))
      .map(({ own: _own, ...event }) => event),
  };
}

function reviseEvent(item: PersonalEvent, revision: number, input: PlannerEventInput) {
  if ((item.revision ?? 0) !== revision) throw new ClassroomError(409, 'This reminder changed. Reopen it before editing.');
  return {...eventInput(input), revision:revision + 1};
}

export class ClassroomStorage {
  private setup?: Promise<void>;
  private local: { rooms: Room[]; personal: Record<string, PersonalEvent[]> };

  constructor(private readonly pool?: Pick<Pool, 'query' | 'connect'>, private readonly localPath?: string) {
    this.local = { rooms: [], personal: {} };
    if (localPath && existsSync(localPath)) {
      try {
        const parsed = JSON.parse(readFileSync(localPath, 'utf8'));
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.rooms) && parsed.personal && typeof parsed.personal === 'object') {
          this.local = parsed;
        }
      } catch (error) {
        console.error('Stored classroom records could not be loaded:', error instanceof Error ? error.message : 'Invalid JSON');
      }
    }
  }

  private async ready() {
    if (!this.pool) return;
    this.setup ??= this.ensureSchema(this.pool).catch(error => { this.setup = undefined; throw error; });
    await this.setup;
  }

  private async ensureSchema(pool: Pick<Pool, 'query'>) {
    const check = "SELECT to_regclass('catalyst_classrooms') IS NOT NULL AND to_regclass('catalyst_personal_calendar') IS NOT NULL AS ready";
    if ((await pool.query<{ready:boolean}>(check)).rows[0]?.ready) return;
    await this.transaction(async client => {
      await client.query('SELECT pg_advisory_xact_lock(88153703)');
      if ((await client.query<{ready:boolean}>(check)).rows[0]?.ready) return;
      await client.query('CREATE TABLE IF NOT EXISTS catalyst_classrooms (id uuid PRIMARY KEY, invite_token text UNIQUE NOT NULL, document jsonb NOT NULL)');
      await client.query("CREATE INDEX IF NOT EXISTS catalyst_classrooms_members ON catalyst_classrooms USING gin ((document->'members'))");
      await client.query('CREATE TABLE IF NOT EXISTS catalyst_personal_calendar (owner text PRIMARY KEY, events jsonb NOT NULL)');
    });
  }

  private async transaction<T>(operation: (client: PoolClient) => Promise<T>) {
    const client = await this.pool!.connect();
    let failure: Error | boolean | undefined;
    try {
      await client.query('BEGIN');
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      failure = error instanceof Error ? error : true;
      try {
        await client.query('ROLLBACK');
      } catch {
        // Original error takes precedence; release(failure) discards broken client.
      }
      throw error;
    } finally {
      client.release(failure);
    }
  }

  private saveLocal(next: typeof this.local) {
    if (this.localPath) {
      mkdirSync(dirname(this.localPath), { recursive: true });
      const temporary = `${this.localPath}.${process.pid}.${randomUUID()}.tmp`;
      const serialized = JSON.stringify(next);
      try {
        for (let attempt = 0; ; attempt++) {
          try {
            writeFileSync(temporary, serialized, { mode: 0o600 });
            renameSync(temporary, this.localPath);
            break;
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(code || '') || attempt >= 4) {
              throw error;
            }
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (attempt + 1));
          }
        }
      } catch (error) {
        try { if (existsSync(temporary)) unlinkSync(temporary); } catch { /* ignore cleanup error */ }
        throw error;
      }
    }
    this.local = next;
  }

  async snapshot(studentId: string): Promise<ClassroomSnapshot> {
    await this.ready();
    if (!this.pool) return {
      rooms: this.local.rooms.filter(room => room.members.some(member => member.studentId === studentId))
        .map(room => publicRoom(room, studentId)),
      personalEvents: Object.hasOwn(this.local.personal, studentId) ? this.local.personal[studentId]! : [],
    };
    const [rooms, personal] = await Promise.all([
      this.pool.query<{ document: Room }>(
        "SELECT document FROM catalyst_classrooms WHERE (document->'members') @> $1::jsonb ORDER BY document->>'name'",
        [JSON.stringify([{ studentId }])],
      ),
      this.pool.query<{ events: PersonalEvent[] }>('SELECT events FROM catalyst_personal_calendar WHERE owner=$1', [studentId]),
    ]);
    return { rooms: rooms.rows.map(row => publicRoom(row.document, studentId)), personalEvents: personal.rows[0]?.events ?? [] };
  }

  async apply(user: Student, action: ClassroomAction): Promise<string | undefined> {
    await this.ready();
    if (!action || typeof action !== 'object') throw new ClassroomError(400, 'Invalid calendar action.');
    if (action.type === 'create') {
      const name = boundedText(action.name, 80, 'Class group name');
      if (!name) throw new ClassroomError(400, 'Enter a class group name.');
      const room: Room = {
        id: randomUUID(), inviteToken: randomBytes(24).toString('base64url'), name,
        courseCode: boundedText(action.courseCode, 20, 'Course code'), deadlines: [],
        members: [{ id: randomUUID(), studentId: user.studentId, name: user.name, role: 'cr' }],
      };
      if (this.pool) await this.pool.query('INSERT INTO catalyst_classrooms VALUES ($1,$2,$3)',
        [room.id, room.inviteToken, JSON.stringify(room)]);
      else this.saveLocal({...this.local, rooms: [...this.local.rooms, room]});
      return room.id;
    }
    if (action.type === 'personal-add' || action.type === 'personal-remove' || action.type === 'personal-edit') {
      const edit = (events: PersonalEvent[]) => {
        if (action.type === 'personal-remove') return events.filter(event => event.id !== action.eventId);
        if (action.type === 'personal-edit') {
          const item = events.find(event => event.id === action.eventId);
          if (!item) throw new ClassroomError(404, 'Personal event could not be found.');
          const changes = reviseEvent(item, action.revision, action.event);
          return events.map(event => event.id === item.id ? {...item, ...changes} : event);
        }
        return [...events, { id: randomUUID(), ...eventInput(action.event) }];
      };
      if (this.pool) await this.transaction(async client => {
        await client.query("INSERT INTO catalyst_personal_calendar VALUES ($1,'[]') ON CONFLICT DO NOTHING", [user.studentId]);
        const result = await client.query<{ events: PersonalEvent[] }>(
          'SELECT events FROM catalyst_personal_calendar WHERE owner=$1 FOR UPDATE', [user.studentId]);
        await client.query('UPDATE catalyst_personal_calendar SET events=$2 WHERE owner=$1',
          [user.studentId, JSON.stringify(edit(result.rows[0]!.events))]);
      });
      else {
        const previous = Object.hasOwn(this.local.personal, user.studentId) ? this.local.personal[user.studentId]! : [];
        this.saveLocal({...this.local, personal: { ...this.local.personal, [user.studentId]: edit(previous) }});
      }
      return;
    }
    const joining = action.type === 'join';
    const lookup = joining ? action.token : action.roomId;
    if (typeof lookup !== 'string' || !(joining ? /^[\w-]{32}$/ : uuid).test(lookup)) {
      throw new ClassroomError(404, 'Class group or invite link could not be found.');
    }
    const update = (room: Room | undefined) => {
      if (!room) throw new ClassroomError(404, 'Class group or invite link could not be found.');
      const deleted = this.editRoom(room, user, action);
      return {room, deleted};
    };
    if (this.pool) return this.transaction(async client => {
      const found = await client.query<{ document: Room }>(
        'SELECT document FROM catalyst_classrooms WHERE ' + (joining ? 'invite_token=$1' : 'id=$1') + ' FOR UPDATE', [lookup]);
      const {room, deleted} = update(found.rows[0]?.document);
      if (deleted) await client.query('DELETE FROM catalyst_classrooms WHERE id=$1', [room.id]);
      else await client.query('UPDATE catalyst_classrooms SET invite_token=$2, document=$3 WHERE id=$1', [room.id, room.inviteToken, JSON.stringify(room)]);
      return room.id;
    });
    const current = this.local.rooms.find(room => (joining ? room.inviteToken : room.id) === lookup);
    const {room, deleted} = update(current && structuredClone(current));
    const rooms = deleted ? this.local.rooms.filter(item => item.id !== room.id)
      : this.local.rooms.map(item => item.id === room.id ? room : item);
    this.saveLocal({...this.local, rooms});
    return room.id;
  }

  private editRoom(room: Room, user: Student, action: Exclude<ClassroomAction, { type: 'create' | 'personal-add' | 'personal-remove' | 'personal-edit' }>) {
    const actor = room.members.find(member => member.studentId === user.studentId);
    if (action.type === 'join') {
      if (!actor) room.members.push({ id: randomUUID(), studentId: user.studentId, name: user.name, role: 'member' });
      return;
    }
    if (!actor) throw new ClassroomError(404, 'Class group could not be found.');
    if (action.type === 'delete') {
      if (actor.role !== 'cr') throw new ClassroomError(403, 'Only the class leader can delete this group.');
      if (action.name !== room.name) throw new ClassroomError(400, 'Enter the exact class group name to confirm.');
      return true;
    }
    if (action.type === 'rotate-invite') {
      if (actor.role !== 'cr') throw new ClassroomError(403, 'Only the class leader can rotate the invite link.');
      room.inviteToken = randomBytes(24).toString('base64url');
      return;
    }
    if (action.type === 'role') {
      if (actor.role !== 'cr') throw new ClassroomError(403, 'Only the class leader can assign helpers.');
      const member = room.members.find(member => member.id === action.memberId && member.role !== 'cr');
      if (!member || !['moderator', 'member'].includes(action.role)) throw new ClassroomError(400, 'Invalid helper assignment.');
      member.role = action.role;
      return;
    }
    const canPublish = actor.role !== 'member';
    if (action.type === 'add') {
      if (room.deadlines.length >= MAX_ROOM_DEADLINES) {
        throw new ClassroomError(400, 'This class group has reached the maximum number of reminders.');
      }
      if (!canPublish && room.deadlines.filter(item => !item.isApproved).length >= MAX_MODERATION_QUEUE) {
        throw new ClassroomError(400, 'This class group has too many reminders awaiting approval.');
      }
      room.deadlines.push({
        ...eventInput(action.event), id: randomUUID(), roomId: room.id, courseCode: room.courseCode,
        postedBy: actor.name, authorId: user.studentId, isApproved: canPublish, completedBy: [],
      });
      return;
    }
    const event = room.deadlines.find(item => item.id === action.eventId);
    if (!event) throw new ClassroomError(404, 'Class reminder could not be found.');
    if (action.type === 'complete') {
      if (!event.isApproved) throw new ClassroomError(400, 'Only published reminders can be marked done.');
      event.completedBy = event.completedBy.includes(user.studentId)
        ? event.completedBy.filter(id => id !== user.studentId) : [...event.completedBy, user.studentId];
      return;
    }
    if (!canPublish) throw new ClassroomError(403, 'Only class leaders and helpers can manage shared reminders.');
    if (action.type === 'approve') event.isApproved = true;
    else if (action.type === 'edit') {
      const changes = reviseEvent(event, action.revision, action.event);
      if (event.isApproved && (event.date !== changes.date || event.time !== changes.time)) {
        event.rescheduledAt = new Date().toISOString();
      }
      Object.assign(event, changes);
    }
    else if (action.type === 'remove') room.deadlines = room.deadlines.filter(item => item.id !== event.id);
    else throw new ClassroomError(400, 'Invalid calendar action.');
  }
}
