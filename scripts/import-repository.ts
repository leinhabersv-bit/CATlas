import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import type {PersistedRepositoryState} from '../src/persistence/repository.js';
import {sharedStorage} from '../src/persistence/sharedStorage.js';

const apply = process.argv.includes('--apply');
const file = process.argv.slice(2).find(arg => arg !== '--apply') ?? 'data/repository_state.json';
const source = JSON.parse(readFileSync(resolve(file),'utf8')) as PersistedRepositoryState;
if (!Array.isArray(source.events) || !Array.isArray(source.versions) ||
    !Array.isArray(source.fieldChanges) || !Array.isArray(source.notifications)) {
  throw new Error('Unrecognized repository snapshot.');
}
const snapshots = new Map<string, PersistedRepositoryState>();
const ownersByEvent = new Map<string, string>();
function snapshotFor(owner:string) {
  let snapshot = snapshots.get(owner);
  if (!snapshot) {
    snapshot = {events:[],versions:[],fieldChanges:[],notifications:[],
      sourceHealth:{} as PersistedRepositoryState['sourceHealth'], savedAt:new Date().toISOString()};
    snapshots.set(owner,snapshot);
  }
  return snapshot;
}

for (const event of source.events) {
  if (!event.ownerUserId || !event.id || ownersByEvent.has(event.id)) throw new Error('Snapshot contains an unowned or duplicate event.');
  ownersByEvent.set(event.id,event.ownerUserId);
  snapshotFor(event.ownerUserId).events.push(event);
}
for (const version of source.versions) {
  const owner = ownersByEvent.get(version.eventId);
  if (owner && owner === version.snapshot.ownerUserId) snapshotFor(owner).versions.push(version);
}
for (const change of source.fieldChanges) {
  const owner = ownersByEvent.get(change.eventId);
  if (owner) snapshotFor(owner).fieldChanges.push(change);
}
for (const notice of source.notifications) {
  if (notice.userId && (!notice.eventId || ownersByEvent.get(notice.eventId) === notice.userId)) {
    snapshotFor(notice.userId).notifications.push(notice);
  }
}

console.log('Validated local snapshot for ' + snapshots.size + ' student accounts.');
if (apply) {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before importing.');
  const store = sharedStorage()!;
  let imported = 0;
  for (const [owner,snapshot] of snapshots) {
    if (await store.importSnapshot(owner,snapshot)) imported++;
  }
  console.log('Imported ' + imported + ' snapshots. Existing snapshots skipped: ' + (snapshots.size-imported) + '.');
} else {
  console.log('Dry run. No records sent to Postgres.');
}
