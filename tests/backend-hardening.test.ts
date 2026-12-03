import {describe,it,expect,afterAll,beforeAll,vi} from 'vitest';
import type {Server} from 'node:http';
import {app} from '../src/server.js';
import {SharedStorage} from '../src/persistence/sharedStorage.js';
import {PGlite} from '@electric-sql/pglite';
import {randomBytes,randomUUID} from 'node:crypto';

let server:Server;
let base:string;
beforeAll(async()=>{
  server=app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const addr=server.address();if(!addr||typeof addr==='string')throw Error('Missing local address');
  base='http://127.0.0.1:'+addr.port;
});
afterAll(async()=>{if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));});
describe('Backend error contracts',()=>{
  it('returns JSON for unknown modifying API routes',async()=>{
    const r=await fetch(base+'/api/nonexistent',{method:'POST'});expect(r.status).toBe(404);expect(await r.json()).toMatchObject({success:false,error:'NOT_FOUND'});
  });
  it('rejects malformed JSON with a client error instead of a server failure',async()=>{
    const r=await fetch(base+'/api/sources/sync',{method:'POST',headers:{'Content-Type':'application/json'},body:'{'});expect(r.status).toBe(400);expect(await r.json()).toMatchObject({success:false});
  });
  it('does not allow unauthenticated Microsoft activity',async()=>{
    const r=await fetch(base+'/api/microsoft/status');expect(r.status).toBe(401);expect(await r.json()).toMatchObject({error:'AUTH_REQUIRED'});
  });
});
describe('Shared storage recovery',()=>{
  it('recovers an expired lease and carries only same-owner Microsoft connection through session rotation',async()=>{
    const pg=new PGlite();
    try{
      // PGlite is an isolated embedded Postgres; advisory locks are no-ops in this single connection fixture.
      const query=async(sql:string,args:any[]=[])=>{
        if(sql.includes('pg_advisory_xact_lock'))return {rows:[],rowCount:0};
        const r=await pg.query(sql,args);return {rows:r.rows,rowCount:r.affectedRows??r.rows.length};
      };
      const pool={query,connect:async()=>({query,release:()=>{}})};
      const db=new SharedStorage(pool as any,randomBytes(32));
      await db.createSession('old','student-a',{user:'synthetic'},Date.now()+60000);
      const job=await db.reserveJob('student-a','old','all');
      await query("UPDATE catalyst_jobs SET status='running',lease_until=now()-interval '1 minute',lease_id=$2 WHERE id=$1",[job.id,randomUUID()]);
      expect((await db.readSyncStatus('old',job.id))?.job?.status).toBe('failed');
      expect(await db.activeJob('student-a')).toBeUndefined();
      const ms={kind:'connected',email:'synthetic@vitstudent.ac.in',refresh:'synthetic-token'};
      expect(await db.writeMicrosoft('old',null,ms)).toBeTruthy();
      await db.createSession('new','student-a',{user:'synthetic'},Date.now()+60000,'old');
      expect((await db.readMicrosoft('new'))?.state).toEqual(ms);
      expect(await db.readMicrosoft('old')).toBeUndefined();
      await db.createSession('different','student-b',{user:'synthetic'},Date.now()+60000,'new');
      expect(await db.readMicrosoft('different')).toBeUndefined();
    }finally{await pg.close();}
  },20000);
});
