import type {Express,Request,Response,RequestHandler} from 'express';
import type {AppSession} from '../../server.js';
import {sharedStorage,sessionKey} from '../../persistence/sharedStorage.js';
import {microsoftConfig,makePending,verifyState,authorizeUrl,exchange,refresh,graph,collection,hasScope,safeLink,str,segment,MicrosoftError,validEmail} from './client.js';
import type {MicrosoftState,Connected} from './client.js';

type Require=(req:Request,res:Response)=>Promise<AppSession|null>;
type Wrap=(fn:(req:Request,res:Response)=>Promise<unknown>)=>RequestHandler;
export function registerMicrosoftRoutes(app:Express,requireSession:Require,wrap:Wrap,discover:(session:AppSession)=>Promise<string|undefined>){
  const endpoint=(fn:(req:Request,res:Response,s:AppSession)=>Promise<unknown>)=>wrap(async(req,res)=>{
    const session=await requireSession(req,res);if(!session)return;
    try{return await fn(req,res,session);}
    catch(error){const e=error instanceof MicrosoftError?error:new MicrosoftError(503,'Microsoft connection is temporarily unavailable. Try again.');return res.status(e.status).json({success:false,message:e.message});}
  });
  const configured=()=>{const c=microsoftConfig();if(!c){console.info(JSON.stringify({event:'microsoft_sync_unavailable',reason:'missing_or_invalid_configuration'}));throw new MicrosoftError(503,'Teams sync is not available yet.');}return c;};
  const storage=()=>{const s=sharedStorage();if(!s)throw new MicrosoftError(503,'Teams sync is temporarily unavailable. Try again later.');return s;};
  const connected=async(s:AppSession):Promise<Connected & {revision:string}>=>{
    const c=configured(),db=storage(),id=sessionKey(s.token),row=await db.readMicrosoft<MicrosoftState>(id);
    if(row?.state.kind!=='connected')throw new MicrosoftError(409,'Connect Microsoft Teams first.');
    if(row.state.expires>Date.now()+90000)return {...row.state,revision:row.revision};
    let updated:Connected;
    try{updated=await refresh(c,row.state);}catch(error){if(error instanceof MicrosoftError&&error.status===401)await db.deleteMicrosoft(id,row.revision);throw error;}
    const revision=await db.writeMicrosoft(id,row.revision,updated);
    if(!revision){const fresh=await db.readMicrosoft<MicrosoftState>(id);if(fresh?.state.kind==='connected'&&fresh.state.expires>Date.now()+90000)return {...fresh.state,revision:fresh.revision};throw new MicrosoftError(409,'Microsoft connection changed. Refresh and try again.');}
    return {...updated,revision};
  };
  const guarded=async<T>(s:AppSession,a:Connected & {revision:string},action:()=>Promise<T>):Promise<T>=>{
    try{return await action();}catch(error){
      if(error instanceof MicrosoftError&&error.status===401){
        await storage().deleteMicrosoft(sessionKey(s.token),a.revision);
        throw new MicrosoftError(401,'Microsoft access expired or was revoked. Reconnect Microsoft Teams.');
      }
      throw error;
    }
  };
  app.get('/api/microsoft/availability',(_req,res)=>res.json({success:true,available:!!microsoftConfig()}));
  app.get('/api/microsoft/status',endpoint(async(_req,res,s)=>{
    const c=microsoftConfig();if(!c)return res.json({success:true,available:false,connected:false});
    const row=await storage().readMicrosoft<MicrosoftState>(sessionKey(s.token));
    const account=row?.state.kind==='connected'?row.state:undefined;
    return res.json({success:true,available:true,connected:!!account,email:account?.email,features:{files:account?hasScope(account,'Files.Read.All'):c.scopes.includes('Files.Read.All'),calendar:account?hasScope(account,'Calendars.ReadBasic'):c.scopes.includes('Calendars.ReadBasic'),messages:account?hasScope(account,'ChannelMessage.Read.All'):c.scopes.includes('ChannelMessage.Read.All'),assignments:account?hasScope(account,'EduAssignments.ReadBasic'):c.scopes.includes('EduAssignments.ReadBasic')}});
  }));
  app.post('/api/microsoft/discover',endpoint(async(_req,res,s)=>{
    configured();
    let email:string|undefined;
    try{email=await discover(s);}catch{/* VTOP unavailable: student may enter their email instead. */}
    return res.json({success:true,email:validEmail(email)?email:undefined});
  }));
  app.post('/api/microsoft/start',endpoint(async(req,res,s)=>{
    const c=configured(),db=storage(),id=sessionKey(s.token),p=makePending(req.body?.email,req.body?.origin);
    const row=await db.readMicrosoft<MicrosoftState>(id);
    if(row?.state.kind==='connected')throw new MicrosoftError(409,'Disconnect the existing Microsoft connection before changing accounts.');
    if(row?.state.kind==='processing'&&row.state.expires>Date.now())throw new MicrosoftError(409,'A Microsoft sign-in is already being completed.');
    if(!await db.writeMicrosoft(id,row?.revision??null,p))throw new MicrosoftError(409,'Another sign-in is in progress. Try again.');
    return res.json({success:true,url:authorizeUrl(c,p)});
  }));
  app.post('/api/microsoft/complete',endpoint(async(req,res,s)=>{
    const c=configured(),db=storage(),id=sessionKey(s.token),row=await db.readMicrosoft<MicrosoftState>(id);
    if(row?.state.kind!=='pending'||!verifyState(row.state,req.body?.state))throw new MicrosoftError(400,'Microsoft sign-in expired or does not match this CATlas session. Start again.');
    if(req.body?.error){await db.deleteMicrosoft(id,row.revision);throw new MicrosoftError(403,'Microsoft sign-in or consent was not granted. VIT administrator approval may be required.');}
    const code=req.body?.code;
    if(typeof code!=='string'||!code||code.length>8192)throw new MicrosoftError(400,'Microsoft did not return an authorization code.');
    const claim=await db.writeMicrosoft(id,row.revision,{kind:'processing',expires:Date.now()+60000});
    if(!claim)throw new MicrosoftError(409,'This authorization has already been used.');
    try{const account=await exchange(c,row.state,code);
      if(!await db.writeMicrosoft(id,claim,account))throw new MicrosoftError(409,'Microsoft connection was cancelled or the session changed.');
      return res.json({success:true});
    }catch(error){await db.deleteMicrosoft(id,claim);throw error;}
  }));
  app.post('/api/microsoft/disconnect',endpoint(async(_req,res,s)=>{
    await storage().deleteMicrosoft(sessionKey(s.token));return res.json({success:true});
  }));
  app.get('/api/microsoft/teams',endpoint(async(_req,res,s)=>{
    const a=await connected(s),data=await guarded(s,a,()=>collection(a.access,'me/joinedTeams'));
    return res.json({success:true,partial:data.partial,teams:data.items.map(t=>({id:str(t.id,400),name:str(t.displayName)})).filter(t=>t.id)});
  }));
  app.get('/api/microsoft/channels',endpoint(async(req,res,s)=>{
    const a=await connected(s),data=await guarded(s,a,()=>collection(a.access,'teams/'+segment(req.query.team)+'/channels'));
    return res.json({success:true,partial:data.partial,channels:data.items.map(t=>({id:str(t.id,400),name:str(t.displayName)})).filter(t=>t.id)});
  }));
  app.get('/api/microsoft/activity',endpoint(async(req,res,s)=>{
    const a=await connected(s),path='teams/'+segment(req.query.team)+'/channels/'+segment(req.query.channel);
    const result:{files:any[];posts:any[];warnings:string[];partial:boolean}={files:[],posts:[],warnings:[],partial:false};
    await Promise.all([
      (async()=>{try{
        const folder=await graph(a.access,path+'/filesFolder');
        const drive=segment(folder.parentReference?.driveId),root=segment(folder.id);
        const list=await collection(a.access,'drives/'+drive+'/items/'+root+'/children?$select=id,name,file,folder,webUrl,createdDateTime,lastModifiedDateTime,createdBy,lastModifiedBy');
        result.partial||=list.partial||list.items.some(i=>i.folder);
        result.files=list.items.filter(i=>i.file).map(i=>({id:str(i.id),title:str(i.name),createdAt:str(i.createdDateTime),modifiedAt:str(i.lastModifiedDateTime),author:str(i.createdBy?.user?.displayName),modifiedBy:str(i.lastModifiedBy?.user?.displayName),url:safeLink(i.webUrl)})).sort((a,b)=>b.modifiedAt.localeCompare(a.modifiedAt));
      }catch(e){if(e instanceof MicrosoftError&&e.status===401){await storage().deleteMicrosoft(sessionKey(s.token),a.revision);throw e;}result.warnings.push('Files: '+(e instanceof MicrosoftError?e.message:'Retrieval failed.'));}})(),
      (async()=>{if(!hasScope(a,'ChannelMessage.Read.All')){result.warnings.push('Channel posts are not authorized.');return;}try{
        const list=await collection(a.access,path+'/messages?$top=30',2);result.partial||=list.partial;
        result.posts=list.items.filter(i=>!i.deletedDateTime).map(i=>({id:str(i.id),title:str(i.subject)||'Channel post',summary:str(i.body?.contentType==='text'?i.body?.content:typeof i.body?.content==='string'?i.body.content.replace(/<[^>]*>/g,' '):'',600),author:str(i.from?.user?.displayName||i.from?.application?.displayName),createdAt:str(i.createdDateTime),url:safeLink(i.webUrl)}));
      }catch(e){if(e instanceof MicrosoftError&&e.status===401){await storage().deleteMicrosoft(sessionKey(s.token),a.revision);throw e;}result.warnings.push('Posts: '+(e instanceof MicrosoftError?e.message:'Retrieval failed.'));}})()
    ]);
    return res.json({success:true,...result});
  }));
  app.get('/api/microsoft/schedule',endpoint(async(_req,res,s)=>{
    const a=await connected(s),start=new Date(),end=new Date(Date.now()+30*86400000);
    const result:{events:any[];assignments:any[];warnings:string[];partial:boolean}={events:[],assignments:[],warnings:[],partial:false};
    await Promise.all([
      (async()=>{try{
        const q=new URLSearchParams({startDateTime:start.toISOString(),endDateTime:end.toISOString(),'$select':'id,subject,start,end,webLink,isCancelled'});
        const list=await collection(a.access,'me/calendarView?'+q.toString());result.partial||=list.partial;
        result.events=list.items.filter(i=>!i.isCancelled).map(i=>({id:str(i.id),title:str(i.subject)||'Calendar event',date:str(i.start?.dateTime),timezone:str(i.start?.timeZone),url:safeLink(i.webLink)}));
      }catch(e){if(e instanceof MicrosoftError&&e.status===401){await storage().deleteMicrosoft(sessionKey(s.token),a.revision);throw e;}result.warnings.push('Calendar: '+(e instanceof MicrosoftError?e.message:'Retrieval failed.'));}})(),
      (async()=>{if(!hasScope(a,'EduAssignments.ReadBasic')){result.warnings.push('Education assignments are not authorized.');return;}try{
        const list=await collection(a.access,'education/me/assignments');result.partial||=list.partial;
        result.assignments=list.items.map(i=>({id:str(i.id),title:str(i.displayName),date:str(i.dueDateTime),url:safeLink(i.webUrl)}));
      }catch(e){if(e instanceof MicrosoftError&&e.status===401){await storage().deleteMicrosoft(sessionKey(s.token),a.revision);throw e;}result.warnings.push('Assignments: '+(e instanceof MicrosoftError?e.message:'Retrieval failed.'));}})()
    ]);
    return res.json({success:true,...result});
  }));
}
