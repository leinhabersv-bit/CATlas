import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {describe,it,expect,vi} from 'vitest';

describe('Academic push service worker',()=>{
  it('opens the correct academic screen and rejects external destinations',async()=>{
    const handlers=new Map<string,(event:any)=>void>();
    const showNotification=vi.fn().mockResolvedValue(undefined);
    const openWindow=vi.fn().mockResolvedValue(undefined);
    const self={
      addEventListener:(name:string,handler:(event:any)=>void)=>handlers.set(name,handler),
      location:{origin:'https://catlas.example'},
      registration:{showNotification},
      clients:{matchAll:async()=>[],openWindow},
    };
    runInNewContext(readFileSync('scripts/offline-worker.js','utf8'),{
      self,URL,__CATALYST_BUILD__:'fixture',__CATALYST_RELEASE__:'fixture',__CATALYST_FILES__:[],
    });
    for(const url of ['/assignments','/quizzes','/sources','/settings','https://foreign.example','//foreign.example']){
      const expected=url.startsWith('/')&&!url.startsWith('//')?url:'/calendar';
      handlers.get('push')!({data:{json:()=>({title:'Academic alert',body:'Open CATlas',url})},waitUntil:()=>{}});
      expect(showNotification).toHaveBeenLastCalledWith('Academic alert',expect.objectContaining({data:{url:expected}}));
      let pending:Promise<unknown>|undefined;
      handlers.get('notificationclick')!({notification:{close:()=>{},data:{url}},waitUntil:(promise:Promise<unknown>)=>{pending=promise;}});
      await pending;
      expect(openWindow).toHaveBeenLastCalledWith('https://catlas.example'+expected);
    }
  });
});
