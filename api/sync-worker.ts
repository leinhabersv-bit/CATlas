import {QueueClient} from '@vercel/queue';
import {runSyncMessage} from '../src/server.js';

export default new QueueClient().handleNodeCallback(runSyncMessage,{
  visibilityTimeoutSeconds:370,
  retry: (_error, message) => {
    const delay = Math.min(110, 5 * message.deliveryCount);
    return {afterSeconds:delay + Math.floor(Math.random() * Math.min(11, delay + 1))};
  },
});
