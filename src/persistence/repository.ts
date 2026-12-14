import fs from 'node:fs';
import path from 'node:path';
import {
  CanonicalEvent,
  EventFieldChange,
  EventVersion,
  NotificationRecord,
  SourceHealth,
  EventOrigin,
} from '../domain/types.js';

export interface PersistedRepositoryState {
  events: CanonicalEvent[];
  versions: EventVersion[];
  fieldChanges: EventFieldChange[];
  notifications: NotificationRecord[];
  sourceHealth: Record<EventOrigin, SourceHealth>;
  savedAt: string;
  plannerAlerts?: Array<[string, {enabled:boolean; read:Array<[string, number]>}]>;
  academicPush?: Array<[string,{eventIds:string[];reconnect:string[]}]>;
}

/**
 * In-Memory & Persistent Repository for CATlas Academic Events.
 * Preserves events, versions, field-level changes, notifications, and source health
 * across server restarts via atomic disk persistence, falling back to memory.
 */
export class AcademicEventRepository {
  private events: Map<string, CanonicalEvent> = new Map(); // key: sourceEventId
  private versions: EventVersion[] = [];
  private fieldChanges: EventFieldChange[] = [];
  private notifications: NotificationRecord[] = [];
  private plannerAlerts = new Map<string, {enabled:boolean; read:Array<[string, number]>}>();
  private sourceHealthMap: Map<EventOrigin, SourceHealth> = new Map();
  private academicPush = new Map<string,{eventIds:string[];reconnect:string[]}>();

  constructor(private persistenceFilePath?: string | null, snapshot?: PersistedRepositoryState) {
    if (snapshot) {
      this.restoreSnapshot(snapshot);
    } else if (this.persistenceFilePath && fs.existsSync(this.persistenceFilePath)) {
      this.loadFromFile(this.persistenceFilePath);
    } else {
      this.resetHealth();
    }
  }

  public snapshot(): PersistedRepositoryState {
    return {
      events: [...this.events.values()], versions: this.versions, fieldChanges: this.fieldChanges,
      notifications: this.notifications, sourceHealth: this.getAllSourceHealth(),
      plannerAlerts: [...this.plannerAlerts], academicPush:[...this.academicPush],
      savedAt: new Date().toISOString(),
    };
  }

  private restoreSnapshot(data: PersistedRepositoryState) {
    this.events.clear();
    for (const ev of Array.isArray(data.events) ? data.events : []) {
      const key = ev.ownerUserId ? `${ev.ownerUserId}:${ev.sourceEventId}` : ev.sourceEventId;
      this.events.set(key, ev);
    }
    this.versions = Array.isArray(data.versions) ? data.versions : [];
    this.fieldChanges = Array.isArray(data.fieldChanges) ? data.fieldChanges : [];
    this.notifications = Array.isArray(data.notifications) ? data.notifications : [];
    this.plannerAlerts = new Map(data.plannerAlerts ?? []);
    this.academicPush = new Map(data.academicPush ?? []);
    if (data.sourceHealth) {
      this.sourceHealthMap = new Map(Object.entries(data.sourceHealth) as [EventOrigin, SourceHealth][]);
    }
  }

  public hasPersistedData(): boolean {
    return this.events.size > 0;
  }

  public saveToFile(): void {
    if (!this.persistenceFilePath) return;
    try {
      const dir = path.dirname(this.persistenceFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const data = this.snapshot();
      const temporaryPath = `${this.persistenceFilePath}.tmp`;
      const serialized = JSON.stringify(data, null, 2);
      for (let attempt=0; ; attempt++) {
        try {
          fs.writeFileSync(temporaryPath, serialized, {encoding:'utf-8', mode:0o600});
          fs.renameSync(temporaryPath, this.persistenceFilePath);
          break;
        } catch (error) {
          // Windows scanners can briefly lock a just-written file. Keep the old
          // snapshot intact and retry the atomic replacement for at most 250 ms.
          const code = (error as NodeJS.ErrnoException).code;
          if (process.platform !== 'win32' || !['EPERM','EACCES','EBUSY'].includes(code || '') || attempt >= 4) throw error;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25*(attempt+1));
        }
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code || 'UNKNOWN';
      throw new Error(`Academic records could not be persisted (${code}).`);
    }
  }

  public loadFromFile(filePath: string): boolean {
    try {
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, 'utf-8');
        const data = JSON.parse(content) as PersistedRepositoryState;
        this.restoreSnapshot(data);
        return true;
      }
    } catch (err) {
      throw new Error('Stored academic records could not be loaded. Existing data was not overwritten.');
    }
    return false;
  }

  public resetHealth(): void {
    const origins: EventOrigin[] = ['vtop', 'lms', 'vitol', 'room'];
    for (const o of origins) {
      this.sourceHealthMap.set(o, {
        source: o,
        status: 'synced',
        lastAttemptAt: new Date().toISOString(),
        itemsDetected: 0,
        itemsChanged: 0,
        itemsUnaltered: 0,
      });
    }
    this.saveToFile();
  }

  public clearAll(): void {
    this.events.clear();
    this.versions = [];
    this.fieldChanges = [];
    this.notifications = [];
    this.plannerAlerts.clear();this.academicPush.clear();
    this.resetHealth();
    this.saveToFile();
  }

  // Push eligibility is persisted with the same transaction as the verified event snapshot.
  // A worker must not send an alert for an event hidden by the student's portal filters.
  public setAcademicPushVisibility(owner:string,events:CanonicalEvent[]) {
    const context=this.academicPush.get(owner) ?? {eventIds:[],reconnect:[]};
    context.eventIds=events.filter(event=>event.ownerUserId===owner && event.provenance==='official' && (event.origin==='vtop' || ((event.origin==='lms'||event.origin==='vitol') && (event.semesterVerification==='verified'||event.personalCalendarVerified===true)))).map(event=>event.id);
    this.academicPush.set(owner,context);this.saveToFile();
  }
  public academicPushEligible(owner:string,eventId:string) {
    return this.academicPush.get(owner)?.eventIds.includes(eventId)===true;
  }
  public portalReconnectPending(owner:string,source:string) {
    return this.academicPush.get(owner)?.reconnect.includes(source)===true;
  }
  public setPortalReconnect(owner:string,source:'vtop'|'lms'|'vitol',required:boolean) {
    const context=this.academicPush.get(owner) ?? {eventIds:[],reconnect:[]};
    const previous=context.reconnect.includes(source);
    if(previous===required)return;
    context.reconnect=required?[...context.reconnect,source]:context.reconnect.filter(item=>item!==source);
    this.academicPush.set(owner,context);
    if(required){
      const now=new Date().toISOString();
      this.saveNotification({id:crypto.randomUUID(),userId:owner,notificationType:'source_health_alert',channel:'in_app',title:'Reconnect '+source.toUpperCase(),body:'Your university session expired. Reconnect to receive fresh updates. Saved reminders remain available.',payload:{source},idempotencyKey:owner+':reconnect:'+source+':'+now,isRead:false,createdAt:now});
    }
    this.saveToFile();
  }
  // --- Events ---
  public getBySourceEventId(sourceEventId: string, ownerUserId?: string): CanonicalEvent | undefined {
    if (ownerUserId) {
      const key = `${ownerUserId}:${sourceEventId}`;
      if (this.events.has(key)) return this.events.get(key);
    }
    if (!ownerUserId && this.events.has(sourceEventId)) {
      return this.events.get(sourceEventId);
    }
    for (const ev of this.events.values()) {
      if (ev.sourceEventId === sourceEventId && (!ownerUserId || ev.ownerUserId === ownerUserId)) {
        return ev;
      }
    }
    return undefined;
  }

  public getById(id: string): CanonicalEvent | undefined {
    for (const ev of this.events.values()) {
      if (ev.id === id) return ev;
    }
    return undefined;
  }

  public getAllEvents(ownerUserId?: string): CanonicalEvent[] {
    const list = Array.from(this.events.values());
    const filtered = ownerUserId ? list.filter((e) => e.ownerUserId === ownerUserId) : list;
    return filtered.sort((a, b) => {
      const dateA = a.startsOn || a.dueAt || '';
      const dateB = b.startsOn || b.dueAt || '';
      return dateA.localeCompare(dateB);
    });
  }

  public saveEvent(event: CanonicalEvent): void {
    const key = event.ownerUserId ? `${event.ownerUserId}:${event.sourceEventId}` : event.sourceEventId;
    this.events.set(key, { ...event });
    this.saveToFile();
  }

  // --- Versions & Changes ---
  public saveVersion(version: EventVersion): void {
    this.versions.push({ ...version });
    this.saveToFile();
  }

  public getVersionsForEvent(eventId: string): EventVersion[] {
    return this.versions
      .filter((v) => v.eventId === eventId)
      .sort((a, b) => b.versionNumber - a.versionNumber);
  }

  public saveFieldChanges(changes: EventFieldChange[]): void {
    this.fieldChanges.push(...changes);
    this.saveToFile();
  }

  public getAllFieldChanges(): EventFieldChange[] {
    return [...this.fieldChanges].sort((a, b) => b.detectedAt.localeCompare(a.detectedAt));
  }

  // --- Notifications ---
  public saveNotification(notif: NotificationRecord): boolean {
    // Enforce idempotency: reject duplicate idempotencyKey
    const exists = this.notifications.some((n) => n.idempotencyKey === notif.idempotencyKey);
    if (exists) {
      return false; // Idempotent skip
    }
    this.notifications.push({ ...notif });
    this.saveToFile();
    return true;
  }

  public getAllNotifications(userId?: string): NotificationRecord[] {
    const list = userId
      ? this.notifications.filter((n) => n.userId === userId)
      : this.notifications;
    return [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public markNotificationRead(id: string): boolean {
    const n = this.notifications.find((item) => item.id === id);
    if (n) {
      n.isRead = true;
      this.saveToFile();
      return true;
    }
    return false;
  }

  public markVisibleNotificationsRead(userId: string, visibleIds: Set<string>): string[] {
    const confirmed: string[] = [];
    let changed = false;
    for (const item of this.notifications) {
      if (item.userId !== userId || (item.eventId && !visibleIds.has(item.eventId))) continue;
      confirmed.push(item.id);
      if (!item.isRead) {
        item.isRead = true;
        changed = true;
      }
    }
    if (changed) this.saveToFile();
    return confirmed;
  }

  public plannerAlertsEnabled(userId: string) {
    return this.plannerAlerts.get(userId)?.enabled ?? false;
  }

  public setPlannerAlerts(userId: string, enabled: boolean) {
    this.plannerAlerts.set(userId, {enabled,read:this.plannerAlerts.get(userId)?.read ?? []});
    this.saveToFile();
  }

  public plannerReadIds(userId: string) {
    return new Set(this.plannerAlerts.get(userId)?.read.map(([id])=>id));
  }

  public markPlannerAlertsRead(userId: string, ids: string[]) {
    const current = this.plannerAlerts.get(userId);
    if (!current?.enabled || !ids.length) return;
    const now = Date.now();
    const cutoff = now - 8 * 86400000;
    const read = new Map(current.read.filter(([,timestamp])=>timestamp>=cutoff));
    ids.forEach(id=>read.set(id,now));
    current.read = [...read];
    this.saveToFile();
  }

  // --- Source Health ---
  public updateSourceHealth(health: Partial<SourceHealth> & { source: EventOrigin }): void {
    const existing = this.sourceHealthMap.get(health.source) || {
      source: health.source,
      status: 'synced',
      lastAttemptAt: new Date().toISOString(),
      itemsDetected: 0,
      itemsChanged: 0,
      itemsUnaltered: 0,
    };
    this.sourceHealthMap.set(health.source, {
      ...existing,
      ...health,
      lastAttemptAt: new Date().toISOString(),
    });
    this.saveToFile();
  }

  public getSourceHealth(source: EventOrigin): SourceHealth {
    return (
      this.sourceHealthMap.get(source) || {
        source,
        status: 'synced',
        lastAttemptAt: new Date().toISOString(),
        itemsDetected: 0,
        itemsChanged: 0,
        itemsUnaltered: 0,
      }
    );
  }

  public getAllSourceHealth(): Record<EventOrigin, SourceHealth> {
    const result: Partial<Record<EventOrigin, SourceHealth>> = {};
    for (const [k, v] of this.sourceHealthMap.entries()) {
      result[k] = v;
    }
    return result as Record<EventOrigin, SourceHealth>;
  }
}
