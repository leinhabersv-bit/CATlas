import crypto from 'node:crypto';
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
}

/**
 * In-Memory & Persistent Repository for CATalyst Academic Events.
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

  constructor(private persistenceFilePath?: string | null, snapshot?: PersistedRepositoryState) {
    if (snapshot) {
      this.restoreSnapshot(snapshot);
    } else if (this.persistenceFilePath && fs.existsSync(this.persistenceFilePath)) {
      try {
        this.loadFromFile(this.persistenceFilePath);
      } catch (error) {
        console.error(error instanceof Error ? error.message : 'Stored academic records could not be loaded.');
        this.initDefaultHealth();
      }
    } else {
      this.resetHealth();
    }
  }

  public snapshot(): PersistedRepositoryState {
    return {
      events: [...this.events.values()], versions: this.versions, fieldChanges: this.fieldChanges,
      notifications: this.notifications, sourceHealth: this.getAllSourceHealth(),
      plannerAlerts: [...this.plannerAlerts],
      savedAt: new Date().toISOString(),
    };
  }

  private restoreSnapshot(data: PersistedRepositoryState) {
    this.events.clear();
    if (!data || typeof data !== 'object') {
      this.initDefaultHealth();
      return;
    }
    for (const ev of Array.isArray(data.events) ? data.events : []) {
      const key = ev.ownerUserId ? `${ev.ownerUserId}:${ev.sourceEventId}` : ev.sourceEventId;
      this.events.set(key, ev);
    }
    this.versions = Array.isArray(data.versions) ? data.versions : [];
    this.fieldChanges = Array.isArray(data.fieldChanges) ? data.fieldChanges : [];
    this.notifications = Array.isArray(data.notifications) ? data.notifications : [];
    this.plannerAlerts = new Map(Array.isArray(data.plannerAlerts) ? data.plannerAlerts : []);
    if (data.sourceHealth && typeof data.sourceHealth === 'object') {
      this.sourceHealthMap = new Map(Object.entries(data.sourceHealth) as [EventOrigin, SourceHealth][]);
    }
  }

  public hasPersistedData(): boolean {
    return this.events.size > 0;
  }

  public saveToFile(): void {
    if (!this.persistenceFilePath) return;
    const temporaryPath = `${this.persistenceFilePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      const dir = path.dirname(this.persistenceFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const data = this.snapshot();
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
      try { if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath); } catch { /* ignore cleanup error */ }
      const code = (err as NodeJS.ErrnoException).code || 'UNKNOWN';
      throw new Error(`Academic records could not be persisted (${code}).`);
    }
  }

  public loadFromFile(filePath: string): boolean {
    try {
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, 'utf-8');
        const data = JSON.parse(content) as PersistedRepositoryState;
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          throw new Error('Invalid repository snapshot format');
        }
        this.restoreSnapshot(data);
        return true;
      }
    } catch {
      throw new Error('Stored academic records could not be loaded. Existing data was not overwritten.');
    }
    return false;
  }

  private initDefaultHealth(): void {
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
  }

  public resetHealth(): void {
    this.initDefaultHealth();
    this.saveToFile();
  }

  public clearAll(): void {
    this.events.clear();
    this.versions = [];
    this.fieldChanges = [];
    this.notifications = [];
    this.plannerAlerts.clear();
    this.initDefaultHealth();
    this.saveToFile();
  }

  // --- Events ---
  public getBySourceEventId(sourceEventId: string, ownerUserId?: string): CanonicalEvent | undefined {
    if (ownerUserId) {
      const key = `${ownerUserId}:${sourceEventId}`;
      const match = this.events.get(key);
      if (match) return { ...match };
    }
    if (!ownerUserId && this.events.has(sourceEventId)) {
      const match = this.events.get(sourceEventId);
      return match ? { ...match } : undefined;
    }
    for (const ev of this.events.values()) {
      if (ev.sourceEventId === sourceEventId && (!ownerUserId || ev.ownerUserId === ownerUserId)) {
        return { ...ev };
      }
    }
    return undefined;
  }

  public getById(id: string): CanonicalEvent | undefined {
    for (const ev of this.events.values()) {
      if (ev.id === id) return { ...ev };
    }
    return undefined;
  }

  public getAllEvents(ownerUserId?: string): CanonicalEvent[] {
    const list = Array.from(this.events.values(), (ev) => ({ ...ev }));
    const filtered = ownerUserId ? list.filter((e) => e.ownerUserId === ownerUserId) : list;
    return filtered.sort((a, b) => {
      const dateA = a.startsOn || a.dueAt || '';
      const dateB = b.startsOn || b.dueAt || '';
      return dateA.localeCompare(dateB);
    });
  }

  public saveEvent(event: CanonicalEvent): void {
    const key = event.ownerUserId ? `${event.ownerUserId}:${event.sourceEventId}` : event.sourceEventId;
    const hadPrevious = this.events.has(key);
    const previous = this.events.get(key);
    this.events.set(key, { ...event });
    try {
      this.saveToFile();
    } catch (error) {
      if (hadPrevious && previous) this.events.set(key, previous);
      else this.events.delete(key);
      throw error;
    }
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

  public markAllNotificationsRead(userId: string): string[] {
    const confirmed: string[] = [];
    let changed = false;
    for (const item of this.notifications) {
      if (item.userId !== userId) continue;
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
