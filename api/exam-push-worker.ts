import {QueueClient} from '@vercel/queue';
import {runExamPush} from '../src/engine/examPush.js';
import {sharedStorage} from '../src/persistence/sharedStorage.js';

export default new QueueClient().handleNodeCallback(async payload=>{
  const store=sharedStorage();
  if (!store) throw new Error('Exam reminder storage unavailable.');
  await runExamPush(store,payload);
},{visibilityTimeoutSeconds:70});
