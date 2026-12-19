import type {SourceSyncResults} from '../connectors/syncResult.js';
import {createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID} from 'node:crypto';
import pg from 'pg';
import type {Pool, PoolClient} from 'pg';
import {AcademicEventRepository} from './repository.js';
import type {PersistedRepositoryState} from './repository.js';
import {ClassroomStorage} from './classroomStorage.js';
import type {PushSubscription} from 'web-push';
import {readPushPreferences,type AcademicPushPreferences} from '../domain/pushPreferences.js';

export type SyncSource = 'all' | 'vtop' | 'lms' | 'vitol';
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'auth_required';
export interface SyncJob {
  id: string; owner: string; session_id: string; source: SyncSource; semester: string | null;
  status: JobStatus; attempts: number; lease_id: string | null; daily_day: string | null;
  results?: SourceSyncResults | null;
  message: string | null; dispatched_at: Date | null;
  queueWaitMs?: number;
  automatic?: boolean;
}
type SyncJobSummary = Pick<SyncJob, 'id' | 'source' | 'status' | 'message' | 'results' | 'automatic'>;

export interface StoredSession<T> {state: T; revision: number; expiresAt: number;}
const activeStates = "('queued','running')";
const schema = [
  'CREATE TABLE IF NOT EXISTS catalyst_captcha (id text PRIMARY KEY, payload text NOT NULL, expires_at timestamptz NOT NULL)',
  'CREATE TABLE IF NOT EXISTS catalyst_sessions (id text PRIMARY KEY, owner text NOT NULL, payload text NOT NULL, expires_at timestamptz NOT NULL, revision integer NOT NULL DEFAULT 0)',
  'CREATE INDEX IF NOT EXISTS catalyst_session_expiry ON catalyst_sessions (expires_at)',
  'CREATE TABLE IF NOT EXISTS catalyst_students (owner text PRIMARY KEY, snapshot jsonb, daily_enabled boolean NOT NULL DEFAULT false)',
  "CREATE TABLE IF NOT EXISTS catalyst_jobs (id uuid PRIMARY KEY, owner text NOT NULL, session_id text NOT NULL, source text NOT NULL CHECK (source IN ('vtop','lms','vitol','all')), semester text, status text NOT NULL CHECK (status IN ('queued','running','succeeded','failed','auth_required')), daily_day date, attempts integer NOT NULL DEFAULT 0, lease_id uuid, lease_until timestamptz, message text, updated_at timestamptz NOT NULL DEFAULT now())",
  'ALTER TABLE catalyst_jobs ADD COLUMN IF NOT EXISTS dispatched_at timestamptz',
  'CREATE UNIQUE INDEX IF NOT EXISTS catalyst_jobs_active ON catalyst_jobs (owner) WHERE status IN ' + activeStates,
  'CREATE UNIQUE INDEX IF NOT EXISTS catalyst_jobs_daily ON catalyst_jobs (owner, daily_day) WHERE daily_day IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS catalyst_jobs_status ON catalyst_jobs (status, updated_at)',
  'CREATE TABLE IF NOT EXISTS catalyst_schema_v1 (created_at timestamptz DEFAULT now())',
  'CREATE TABLE IF NOT EXISTS catalyst_exam_push (id text PRIMARY KEY, owner text NOT NULL, payload text NOT NULL)',
  'CREATE INDEX IF NOT EXISTS catalyst_exam_push_owner ON catalyst_exam_push (owner,id)',
  'CREATE TABLE IF NOT EXISTS catalyst_exam_push_sent (id text PRIMARY KEY, expires_at timestamptz NOT NULL)',
  'CREATE TABLE IF NOT EXISTS catalyst_schema_v2 (created_at timestamptz DEFAULT now())',
  'ALTER TABLE catalyst_jobs ADD COLUMN IF NOT EXISTS results jsonb',
  'CREATE TABLE IF NOT EXISTS catalyst_schema_v3 (created_at timestamptz DEFAULT now())',
  'ALTER TABLE catalyst_jobs ADD COLUMN IF NOT EXISTS automatic boolean NOT NULL DEFAULT false',
  'CREATE INDEX IF NOT EXISTS catalyst_jobs_owner_recent ON catalyst_jobs(owner,updated_at DESC)',
  'CREATE TABLE IF NOT EXISTS catalyst_schema_v4 (created_at timestamptz DEFAULT now())',
  'ALTER TABLE catalyst_exam_push ADD COLUMN IF NOT EXISTS academic_enabled boolean NOT NULL DEFAULT false',
  'CREATE INDEX IF NOT EXISTS catalyst_push_academic_owner ON catalyst_exam_push(owner) WHERE academic_enabled',
  'CREATE TABLE IF NOT EXISTS catalyst_schema_v5 (created_at timestamptz DEFAULT now())',
];

export const sessionKey = (token: string) => createHash('sha256').update(token).digest('hex');

export class SharedStorage {
  readonly classrooms: ClassroomStorage;
  private setup?: Promise<void>;
  constructor(private readonly pool: Pick<Pool, 'query' | 'connect'>, private readonly key: Buffer) {
    if (key.byteLength !== 32) throw new Error('CATALYST_SESSION_KEY must encode 32 random bytes.');
    this.classrooms = new ClassroomStorage(pool);
  }

  private seal(value: unknown, context: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(context));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  }

  private open<T>(payload: string, context: string): T {
    const raw = Buffer.from(payload, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
  }

  ready() {
    this.setup ??= this.ensureSchema().catch(error => { this.setup = undefined; throw error; });
    return this.setup;
  }

  private async ensureSchema() {
    const check = "SELECT to_regclass('catalyst_schema_v5') IS NOT NULL AS ready";
    if ((await this.pool.query<{ready:boolean}>(check)).rows[0]?.ready) return;
    await this.transaction(async client => {
      // Only the first instance performs DDL. Later cold starts do a read.
      await client.query('SELECT pg_advisory_xact_lock(88153701)');
      if ((await client.query<{ready:boolean}>(check)).rows[0]?.ready) return;
      for (const sql of schema) await client.query(sql);
    });
  }

  private async transaction<T>(operation: (client: PoolClient) => Promise<T>) {
    const client = await this.pool.connect();
    let rollbackErr: unknown;
    try {
      await client.query('BEGIN');
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (err) {
        rollbackErr = err;
      }
      throw error;
    } finally {
      client.release(rollbackErr instanceof Error ? rollbackErr : undefined);
    }
  }

  private microsoftSetup?:Promise<void>;
  private microsoftReady(){
    this.microsoftSetup ??= this.ready().then(()=>this.transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock(88153703)');
      await client.query('CREATE TABLE IF NOT EXISTS catalyst_microsoft (session_id text PRIMARY KEY REFERENCES catalyst_sessions(id) ON DELETE CASCADE, revision text NOT NULL, payload text NOT NULL)');
    })).catch(error=>{this.microsoftSetup=undefined;throw error;});
    return this.microsoftSetup;
  }

  async readMicrosoft<T>(id:string):Promise<{revision:string;state:T}|undefined>{
    await this.microsoftReady();
    const {rows}=await this.pool.query<{revision:string;payload:string}>(
      'SELECT m.revision,m.payload FROM catalyst_microsoft m JOIN catalyst_sessions s ON s.id=m.session_id WHERE m.session_id=$1 AND s.expires_at>now()', [id]);
    const row=rows[0];return row?{revision:row.revision,state:this.open<T>(row.payload,'microsoft:'+id)}:undefined;
  }

  async writeMicrosoft(id:string,expected:string|null,state:unknown):Promise<string|undefined>{
    await this.microsoftReady();
    const revision=randomUUID(),payload=this.seal(state,'microsoft:'+id);
    const result=expected===null
      ? await this.pool.query('INSERT INTO catalyst_microsoft(session_id,revision,payload) SELECT id,$2,$3 FROM catalyst_sessions WHERE id=$1 AND expires_at>now() ON CONFLICT DO NOTHING',[id,revision,payload])
      : await this.pool.query('UPDATE catalyst_microsoft m SET revision=$3,payload=$4 FROM catalyst_sessions s WHERE m.session_id=$1 AND m.revision=$2 AND s.id=m.session_id AND s.expires_at>now()',[id,expected,revision,payload]);
    return result.rowCount===1?revision:undefined;
  }

  async deleteMicrosoft(id:string,expected?:string){
    await this.microsoftReady();
    await this.pool.query('DELETE FROM catalyst_microsoft WHERE session_id=$1 AND ($2::text IS NULL OR revision=$2)',[id,expected??null]);
  }

  async putCaptcha(id: string, payload: unknown, expiresAt: number) {
    await this.ready();
    const key = sessionKey(id);
    await this.pool.query('INSERT INTO catalyst_captcha (id, payload, expires_at) VALUES ($1,$2,$3)',
      [key, this.seal(payload, 'captcha:' + key), new Date(expiresAt)]);
  }

  async takeCaptcha<T>(id: string) {
    await this.ready();
    const key = sessionKey(id);
    const {rows} = await this.pool.query<{payload:string}>(
      'DELETE FROM catalyst_captcha WHERE id=$1 AND expires_at > now() RETURNING payload', [key]);
    return rows[0] ? this.open<T>(rows[0].payload, 'captcha:' + key) : undefined;
  }

  async removeCaptcha(id: string) {
    await this.ready();
    await this.pool.query('DELETE FROM catalyst_captcha WHERE id=$1', [sessionKey(id)]);
  }

  async createSession(id: string, owner: string, data: unknown, expiresAt: number, oldId?: string, requirePrevious = false) {
    await this.ready();
    return this.transaction(async client => {
      // Match worker lock order: jobs before session. Prevent re-login deadlocks.
      if(oldId)await client.query("UPDATE catalyst_jobs SET status='auth_required', message='Sign in again to sync.', updated_at=now() WHERE session_id=$1 AND status IN " + activeStates,[oldId]);
      // Move a completed Microsoft connection to a newly verified session only for the same owner.
      const prior = oldId ? (await client.query<{owner:string}>('SELECT owner FROM catalyst_sessions WHERE id=$1 AND expires_at>now() FOR UPDATE',[oldId])).rows[0] : undefined;
      if (requirePrevious && !prior) return false;
      // Enable scheduled checks for new accounts without changing an existing preference.
      await client.query('INSERT INTO catalyst_students (owner,daily_enabled) VALUES ($1,true) ON CONFLICT (owner) DO NOTHING', [owner]);
      await client.query('INSERT INTO catalyst_sessions (id,owner,payload,expires_at) VALUES ($1,$2,$3,$4)',
        [id, owner, this.seal(data, 'session:' + id), new Date(expiresAt)]);
      if(oldId){
        if(prior?.owner===owner){
          const exists=(await client.query<{ready:boolean}>("SELECT to_regclass('catalyst_microsoft') IS NOT NULL AS ready")).rows[0]?.ready;
          if(exists){
            const row=(await client.query<{payload:string}>('SELECT payload FROM catalyst_microsoft WHERE session_id=$1 FOR UPDATE',[oldId])).rows[0];
            if(row){let account:{kind:string}|undefined;try{account=this.open<{kind:string}>(row.payload,'microsoft:'+oldId);}catch{/* Optional connector record is unreadable; do not block VTOP sign-in. */}
              if(account?.kind==='connected')await client.query('INSERT INTO catalyst_microsoft(session_id,revision,payload) VALUES ($1,$2,$3)',[id,randomUUID(),this.seal(account,'microsoft:'+id)]);
            }
          }
        }
        await this.revokeSession(client,oldId);
      }
      return true;
    });
  }

  async readSession<T>(id: string): Promise<StoredSession<T> | undefined> {
    await this.ready();
    const {rows} = await this.pool.query<{payload:string; revision:number; expires_at:Date}>(
      'SELECT payload, revision, expires_at FROM catalyst_sessions WHERE id=$1 AND expires_at > now()', [id]);
    return rows[0] && {
      state:this.open<T>(rows[0].payload, 'session:' + id),
      revision:rows[0].revision,
      expiresAt:new Date(rows[0].expires_at).getTime(),
    };
  }

  /** Renew only an existing, unexpired session; do not change its state revision. */
  async renewSession(id:string,expiresAt:number):Promise<number|undefined> {
    await this.ready();
    const {rows}=await this.pool.query<{expires_at:Date}>(
      'UPDATE catalyst_sessions SET expires_at=GREATEST(expires_at,$2) WHERE id=$1 AND expires_at>now() RETURNING expires_at',
      [id,new Date(expiresAt)]);
    return rows[0] ? new Date(rows[0].expires_at).getTime() : undefined;
  }

  async readWorkspace<T>(id: string) {
    await this.ready();
    const owner=await this.pool.query<{owner:string}>('SELECT owner FROM catalyst_sessions WHERE id=$1 AND expires_at>now()',[id]);
    if(!owner.rows[0])return undefined;
    await this.recoverAbandonedJobs(owner.rows[0].owner);
    const {rows} = await this.pool.query<{
      payload:string; revision:number; expires_at:Date; snapshot:PersistedRepositoryState | null;
      daily_enabled:boolean | null; job:SyncJobSummary | null;
    }>(`SELECT s.payload, s.revision, s.expires_at, u.snapshot, u.daily_enabled,
          CASE WHEN j.id IS NOT NULL THEN
            jsonb_build_object('id',j.id,'source',j.source,'status',j.status,'message',j.message,'automatic',(j.automatic OR j.daily_day IS NOT NULL))
          END AS job
        FROM catalyst_sessions s
        LEFT JOIN catalyst_students u ON u.owner=s.owner
        LEFT JOIN catalyst_jobs j ON j.owner=s.owner AND j.status IN ${activeStates}
          AND (j.dispatched_at IS NOT NULL OR j.status='running')
        WHERE s.id=$1 AND s.expires_at>now()`, [id]);
    const row = rows[0];
    if (!row) return undefined;
    return {
      state:this.open<T>(row.payload, 'session:' + id), revision:row.revision,
      expiresAt:new Date(row.expires_at).getTime(),
      repository:new AcademicEventRepository(null, row.snapshot ?? undefined),
      dailyEnabled:row.daily_enabled ?? false, job:row.job ?? undefined,
    };
  }

  async readSyncStatus(sessionId: string, jobId: string | null) {
    await this.ready();
    const owner=await this.pool.query<{owner:string}>('SELECT owner FROM catalyst_sessions WHERE id=$1 AND expires_at>now()',[sessionId]);
    if(!owner.rows[0])return undefined;
    await this.recoverAbandonedJobs(owner.rows[0].owner);
    const {rows} = await this.pool.query<{
      id:string | null; source:SyncJobSummary['source']; status:SyncJobSummary['status']; message:string | null; results:SourceSyncResults | null; automatic?:boolean;
    }>(`SELECT j.id, j.source, j.status, j.message, j.results, (j.automatic OR j.daily_day IS NOT NULL) AS automatic
        FROM catalyst_sessions s
        LEFT JOIN catalyst_jobs j ON j.id=$2 AND j.owner=s.owner
        WHERE s.id=$1 AND s.expires_at>now()`, [sessionId, jobId]);
    const row = rows[0];
    if (!row) return undefined;
    return {job:row.id ? {...row,id:row.id} : undefined};
  }

  async deleteSession(id: string) {
    await this.ready();
    await this.transaction(client => this.revokeSession(client,id));
  }

  private async revokeSession(client:PoolClient, id:string) {
    await client.query("UPDATE catalyst_jobs SET status='auth_required', message='Sign in again to sync.', updated_at=now() WHERE session_id=$1 AND status IN " + activeStates, [id]);
    await client.query('DELETE FROM catalyst_sessions WHERE id=$1', [id]);
  }

  async isSessionCurrent(id:string, revision:number) {
    await this.ready();
    const result = await this.pool.query(
      'SELECT 1 FROM catalyst_sessions WHERE id=$1 AND revision=$2 AND expires_at > now()', [id,revision]);
    return result.rowCount === 1;
  }

  async updateSession(id: string, revision: number, state: unknown) {
    await this.ready();
    const updated = await this.pool.query(
      'UPDATE catalyst_sessions SET payload=$3, revision=revision+1 WHERE id=$1 AND revision=$2 AND expires_at > now()',
      [id, revision, this.seal(state, 'session:' + id)]);
    return updated.rowCount === 1;
  }

  async getRepository(owner: string) {
    await this.ready();
    const {rows} = await this.pool.query<{snapshot:PersistedRepositoryState | null}>(
      'SELECT snapshot FROM catalyst_students WHERE owner=$1', [owner]);
    return new AcademicEventRepository(null, rows[0]?.snapshot ?? undefined);
  }

  private async mutateStudent<T>(client: PoolClient, owner: string, edit: (repo: AcademicEventRepository) => T) {
    await client.query('INSERT INTO catalyst_students (owner) VALUES ($1) ON CONFLICT DO NOTHING', [owner]);
    const {rows} = await client.query<{snapshot:PersistedRepositoryState | null}>(
      'SELECT snapshot FROM catalyst_students WHERE owner=$1 FOR UPDATE', [owner]);
    const repo = new AcademicEventRepository(null, rows[0]?.snapshot ?? undefined);
    const result = edit(repo);
    await client.query('UPDATE catalyst_students SET snapshot=$2 WHERE owner=$1', [owner, JSON.stringify(repo.snapshot())]);
    return result;
  }

  async mutateRepository<T>(owner: string, edit: (repo: AcademicEventRepository) => T) {
    await this.ready();
    return this.transaction(client => this.mutateStudent(client, owner, edit));
  }

  async saveExamPush(owner:string, subscription:PushSubscription, academicSince?:number, preferences?:AcademicPushPreferences) {
    await this.ready();
    const id = sessionKey(subscription.endpoint);
    await this.pool.query(`INSERT INTO catalyst_exam_push (id,owner,payload,academic_enabled) VALUES ($1,$2,$3,$4)
      ON CONFLICT (id) DO UPDATE SET owner=EXCLUDED.owner,payload=EXCLUDED.payload,academic_enabled=EXCLUDED.academic_enabled`,
      [id,owner,this.seal({...subscription,...(academicSince ? {academicSince,preferences:readPushPreferences(preferences)} : {})},'exam-push:'+id),!!academicSince]);
  }

  async deleteExamPush(owner:string,id:string) {
    await this.ready();
    await this.pool.query('DELETE FROM catalyst_exam_push WHERE owner=$1 AND id=$2',[owner,id]);
  }

  async hasExamPush(owner:string,id?:string) {
    await this.ready();
    const {rows}=await this.pool.query('SELECT 1 FROM catalyst_exam_push WHERE owner=$1 AND ($2::text IS NULL OR id=$2) LIMIT 1',[owner,id??null]);
    return rows.length>0;
  }

  async examPushSubscriptions(owner:string) {
    await this.ready();
    const {rows}=await this.pool.query<{id:string;payload:string}>('SELECT id,payload FROM catalyst_exam_push WHERE owner=$1',[owner]);
    return rows.map(({id,payload})=>{
      const {academicSince,preferences,...subscription}=this.open<PushSubscription & {academicSince?:number;preferences?:AcademicPushPreferences}>(payload,'exam-push:'+id);
      return {id,subscription,academicSince,preferences:readPushPreferences(preferences)};
    });
  }

  async updatePushPreferences(owner:string,id:string,preferences:AcademicPushPreferences) {
    await this.ready();
    return this.transaction(async client=>{
      const {rows}=await client.query<{payload:string}>('SELECT payload FROM catalyst_exam_push WHERE owner=$1 AND id=$2 FOR UPDATE',[owner,id]);
      if(!rows[0])return false;
      const stored=this.open<PushSubscription & {academicSince?:number}>(rows[0].payload,'exam-push:'+id);
      if(!stored.academicSince)return false;
      await client.query('UPDATE catalyst_exam_push SET payload=$3 WHERE owner=$1 AND id=$2',[owner,id,this.seal({...stored,preferences:readPushPreferences(preferences)},'exam-push:'+id)]);
      return true;
    });
  }

  async examPushOwners(after:string) {
    await this.ready();
    const {rows}=await this.pool.query<{owner:string}>('SELECT DISTINCT owner FROM catalyst_exam_push WHERE owner>$1 ORDER BY owner LIMIT 50',[after]);
    return rows.map(row=>row.owner);
  }

  async claimExamPush(id:string,expiresAt:number) {
    await this.ready();
    const result=await this.pool.query('INSERT INTO catalyst_exam_push_sent (id,expires_at) VALUES ($1,$2) ON CONFLICT DO NOTHING',[id,new Date(expiresAt)]);
    return result.rowCount===1;
  }

  async retryExamPush(id:string) {
    await this.ready();
    await this.pool.query('DELETE FROM catalyst_exam_push_sent WHERE id=$1',[id]);
  }

  async sweepExamPush() {
    await this.ready();
    await this.pool.query('DELETE FROM catalyst_exam_push_sent WHERE expires_at <= now()');
  }

  async importSnapshot(owner: string, snapshot:PersistedRepositoryState) {
    await this.ready();
    const result = await this.pool.query(
      'INSERT INTO catalyst_students (owner,snapshot) VALUES ($1,$2) ON CONFLICT (owner) DO UPDATE SET snapshot=$2 WHERE catalyst_students.snapshot IS NULL',
      [owner,JSON.stringify(snapshot)]);
    return result.rowCount === 1;
  }

  async setDaily(owner: string, enabled: boolean) {
    await this.ready();
    await this.pool.query('INSERT INTO catalyst_students (owner,daily_enabled) VALUES ($1,$2) ON CONFLICT (owner) DO UPDATE SET daily_enabled=$2',
      [owner, enabled]);
  }

  async dailyEnabled(owner: string) {
    await this.ready();
    const {rows} = await this.pool.query<{daily_enabled:boolean}>('SELECT daily_enabled FROM catalyst_students WHERE owner=$1', [owner]);
    return rows[0]?.daily_enabled ?? false;
  }

  private async recoverAbandonedJobs(owner:string){
    await this.pool.query("UPDATE catalyst_jobs SET status='failed', message='Sync expired. Try again.', lease_id=NULL, lease_until=NULL, updated_at=now() WHERE owner=$1 AND ((status='running' AND (lease_until IS NULL OR lease_until <= now())) OR (status='queued' AND updated_at < now()-interval '15 minutes'))",[owner]);
  }

  async reserveJob(owner: string, sessionId: string, source: SyncSource, semester?: string, dailyDay?: string) {
    await this.ready();
    return this.transaction(async client => {
      // Recover abandoned jobs without allowing a second worker to commit stale writes.
      await client.query("UPDATE catalyst_jobs SET status='failed', message='Sync expired. Try again.', updated_at=now() WHERE owner=$1 AND ((status='running' AND (lease_until IS NULL OR lease_until <= now())) OR (status='queued' AND updated_at < now() - interval '15 minutes'))", [owner]);
      const {rows} = await client.query<SyncJob>(
        "INSERT INTO catalyst_jobs (id,owner,session_id,source,semester,status,daily_day) VALUES ($1,$2,$3,$4,$5,'queued',$6) ON CONFLICT DO NOTHING RETURNING *",
        [randomUUID(), owner, sessionId, source, semester ?? null, dailyDay ?? null]);
      if (rows[0]) return rows[0];
      const existing = await client.query<SyncJob>(
        'SELECT * FROM catalyst_jobs WHERE owner=$1 AND (status IN ' + activeStates + ' OR daily_day=$2) ORDER BY updated_at DESC LIMIT 1',
        [owner, dailyDay ?? null]);
      return existing.rows[0];
    });
  }

  async reserveAutomaticJob(owner:string,sessionId:string) {
    await this.ready();
    await this.recoverAbandonedJobs(owner);
    return this.transaction(async client=>{
      const {rows}=await client.query<{daily_enabled:boolean}>('SELECT daily_enabled FROM catalyst_students WHERE owner=$1 FOR UPDATE',[owner]);
      if(!rows[0]?.daily_enabled)return undefined;
      const result=await client.query<SyncJob>(`INSERT INTO catalyst_jobs (id,owner,session_id,source,status,automatic)
        SELECT $1,$2,$3,'all','queued',true
        WHERE EXISTS (SELECT 1 FROM catalyst_sessions WHERE id=$3 AND owner=$2 AND expires_at>now())
          AND NOT EXISTS (SELECT 1 FROM catalyst_jobs WHERE owner=$2 AND (status IN ('queued','running') OR updated_at>now()-interval '30 minutes'))
        ON CONFLICT DO NOTHING RETURNING *`,[randomUUID(),owner,sessionId]);
      return result.rows[0];
    });
  }

  async jobForOwner(id: string, owner: string) {
    await this.ready();
    const {rows} = await this.pool.query<SyncJob>('SELECT * FROM catalyst_jobs WHERE id=$1 AND owner=$2', [id, owner]);
    return rows[0];
  }

  async activeJob(owner: string) {
    await this.ready();
    await this.recoverAbandonedJobs(owner);
    const {rows} = await this.pool.query<SyncJob>(
      'SELECT * FROM catalyst_jobs WHERE owner=$1 AND status IN ' + activeStates + " AND (dispatched_at IS NOT NULL OR status = 'running')", [owner]);
    return rows[0];
  }

  async failUndispatchedJob(id: string) {
    await this.ready();
    await this.pool.query(
      "UPDATE catalyst_jobs SET status='failed', message='Could not queue the sync. Try again.', updated_at=now() WHERE id=$1 AND status='queued' AND dispatched_at IS NULL",
      [id]);
  }

  async markDispatched(id:string) {
    await this.ready();
    await this.pool.query('UPDATE catalyst_jobs SET dispatched_at=now() WHERE id=$1 AND dispatched_at IS NULL', [id]);
  }

  async pendingDailyDispatch(day:string) {
    await this.ready();
    const {rows} = await this.pool.query<SyncJob>(
      "SELECT * FROM catalyst_jobs WHERE daily_day=$1 AND status='queued' AND dispatched_at IS NULL ORDER BY updated_at LIMIT 100", [day]);
    return rows;
  }

  async claimJob(id: string): Promise<SyncJob | 'busy' | undefined> {
    await this.ready();
    return this.transaction(async client => {
      // Count the leases under a transaction lock. The lock is released before any network work.
      await client.query('SELECT pg_advisory_xact_lock(88153702)');
      const {rows} = await client.query<SyncJob & {leased:boolean; wait_ms:number}>(
        `SELECT *, coalesce(lease_until > now(),false) AS leased,
          greatest(0,extract(epoch from now()-updated_at)*1000)::float8 AS wait_ms
          FROM catalyst_jobs WHERE id=$1 FOR UPDATE`, [id]);
      const job = rows[0];
      if (!job || (job.status !== 'queued' && job.status !== 'running')) return undefined;
      if (job.leased) return 'busy';
      if (job.attempts >= 3) {
        await client.query("UPDATE catalyst_jobs SET status='failed', message='Sync timed out. Try again.', updated_at=now() WHERE id=$1", [id]);
        return undefined;
      }
      const running = await client.query<{count:number}>("SELECT count(*)::int AS count FROM catalyst_jobs WHERE status='running' AND lease_until > now()");
      if ((running.rows[0]?.count ?? 0) >= 4) return 'busy';
      const claim = await client.query<SyncJob>(
        "UPDATE catalyst_jobs SET status='running', attempts=attempts+1, lease_id=$2, lease_until=now()+interval '6 minutes', updated_at=now() WHERE id=$1 RETURNING *",
        [id, randomUUID()]);
      return claim.rows[0] && {...claim.rows[0],queueWaitMs:Math.round(job.wait_ms)};
    });
  }

  async finishJob(job: SyncJob, status: JobStatus, message: string, update?: {
    revision:number; session:unknown; results?:SourceSyncResults; edit:(repo:AcademicEventRepository)=>void;
  }) {
    await this.ready();
    return this.transaction(async client => {
      const active = await client.query(
        "SELECT 1 FROM catalyst_jobs WHERE id=$1 AND lease_id=$2 AND status='running' AND lease_until > now() FOR UPDATE",
        [job.id, job.lease_id]);
      if (!active.rowCount) return false;
      if (update) {
        const stored = await client.query(
          'UPDATE catalyst_sessions SET revision=revision+1, payload=$3 WHERE id=$1 AND revision=$2 AND expires_at > now()',
          [job.session_id, update.revision, this.seal(update.session,'session:' + job.session_id)]);
        if (stored.rowCount) await this.mutateStudent(client, job.owner, update.edit);
        else {
          update.results = undefined;
          status = 'auth_required';
          message = 'The session changed during sync. Sign in or sync again.';
        }
      }
      await client.query('UPDATE catalyst_jobs SET status=$2,message=$3,results=$4,lease_id=NULL,lease_until=NULL,updated_at=now() WHERE id=$1',
        [job.id, status, message, update?.results ? JSON.stringify(update.results) : null]);
      return status === 'queued';
    });
  }

  async academicFreshnessBatch(limit:number) {
    await this.ready();
    const {rows}=await this.pool.query<{owner:string;id:string}>(`WITH latest_session AS (
      SELECT DISTINCT ON (owner) owner,id FROM catalyst_sessions WHERE expires_at>now() ORDER BY owner,expires_at DESC
    ) SELECT s.owner,s.id FROM latest_session s JOIN catalyst_students u ON u.owner=s.owner
      LEFT JOIN LATERAL (SELECT status,updated_at FROM catalyst_jobs WHERE owner=s.owner ORDER BY updated_at DESC LIMIT 1) j ON true
      WHERE u.daily_enabled AND EXISTS (SELECT 1 FROM catalyst_exam_push p WHERE p.owner=s.owner AND p.academic_enabled)
        AND (j.updated_at IS NULL OR j.updated_at<=now()-interval '30 minutes')
        AND (j.status IS NULL OR j.status<>'auth_required')
        AND NOT EXISTS (SELECT 1 FROM catalyst_jobs active WHERE active.owner=s.owner AND active.status IN ('queued','running'))
      ORDER BY j.updated_at NULLS FIRST,s.owner LIMIT $1`,[Math.min(40,Math.max(1,Math.trunc(limit)))]);
    return rows;
  }

  async dailyBatch(day: string) {
    await this.ready();
    const {rows} = await this.pool.query<{owner:string;id:string}>(
      'SELECT DISTINCT ON (s.owner) s.owner, s.id FROM catalyst_sessions s JOIN catalyst_students u ON u.owner=s.owner ' +
      'WHERE u.daily_enabled AND s.expires_at > now() AND NOT EXISTS (SELECT 1 FROM catalyst_jobs j WHERE j.owner=s.owner ' +
      'AND (j.daily_day=$1 OR j.status IN ' + activeStates + ')) ORDER BY s.owner,s.expires_at DESC LIMIT 100', [day]);
    return rows;
  }

  async sweepExpired() {
    await this.ready();
    await this.pool.query('DELETE FROM catalyst_captcha WHERE expires_at <= now()');
    await this.pool.query('DELETE FROM catalyst_sessions WHERE expires_at <= now()');
    await this.pool.query("UPDATE catalyst_jobs SET status='failed',message='Sync expired. Try again.',updated_at=now() WHERE (status='running' AND lease_until < now()) OR (status='queued' AND updated_at < now()-interval '1 hour')");
    await this.pool.query("DELETE FROM catalyst_jobs WHERE updated_at < now()-interval '7 days' AND status NOT IN " + activeStates);
  }
}

let storage: SharedStorage | undefined;
export function sharedStorage() {
  if (storage) return storage;
  const url = process.env.DATABASE_URL;
  if (!url && process.env.VERCEL !== '1') return undefined;
  const secret = process.env.CATALYST_SESSION_KEY;
  if (!url || !secret) throw new Error('Shared mode requires DATABASE_URL and CATALYST_SESSION_KEY.');
  const connection = new URL(url);
  const mode = connection.searchParams.get('sslmode');
  if (mode && ['prefer','require','verify-ca'].includes(mode) &&
      connection.searchParams.get('uselibpqcompat') !== 'true') {
    // Keep pg's existing certificate and hostname checks if its alias behavior changes.
    connection.searchParams.set('sslmode','verify-full');
  }
  const pool = new pg.Pool({connectionString:connection.href, max:4, connectionTimeoutMillis:5000,
    statement_timeout:8000, idleTimeoutMillis:10000});
  pool.on('error', () => {});
  storage = new SharedStorage(pool, Buffer.from(secret,'base64'));
  return storage;
}
