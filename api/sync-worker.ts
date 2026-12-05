import {QueueClient, send} from '@vercel/queue';
import {runSyncMessage, SyncWorkerBusyError} from '../src/server.js';
import {sharedStorage} from '../src/persistence/sharedStorage.js';

export default new QueueClient().handleNodeCallback(async (payload) => {
  try {
    await runSyncMessage(payload);
  } catch (error) {
    if (error instanceof SyncWorkerBusyError) {
      const data = payload as {id?: unknown; busyCount?: unknown} | null;
      const id = typeof data?.id === 'string' ? data.id : undefined;
      const busyCount = typeof data?.busyCount === 'number' && Number.isFinite(data.busyCount) ? data.busyCount : 0;
      if (id) {
        if (busyCount >= 120) {
          await sharedStorage()?.failBusyJob(id).catch(() => {});
          return;
        }
        const delaySeconds = 15 + Math.floor(Math.random() * 15);
        await send('catalyst-sync', {id, busyCount: busyCount + 1}, {delaySeconds});
        return;
      }
    }
    throw error;
  }
}, {
  visibilityTimeoutSeconds: 370,
  retry: (_error, message) => {
    const delay = Math.min(110, 5 * message.deliveryCount);
    return {afterSeconds: delay + Math.floor(Math.random() * Math.min(11, delay + 1))};
  },
});
