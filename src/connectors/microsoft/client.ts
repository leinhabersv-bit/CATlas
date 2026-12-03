import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';

export const CALLBACK='/microsoft-callback.html';
const origins=new Set(['https://catalystcc.vercel.app','https://catalystcc.pages.dev']);
export const validEmail=(email:unknown):email is string=>typeof email==='string'&&email.length<=254&&/^[a-z0-9._%+-]+@(?:vitstudent\.ac\.in|vit\.ac\.in)$/i.test(email);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function microsoftConfig(){
  const tenant=process.env.MICROSOFT_TENANT_ID||'',client=process.env.MICROSOFT_CLIENT_ID||'',secret=process.env.MICROSOFT_CLIENT_SECRET||'';
  if(!uuid.test(tenant)||!uuid.test(client)||!secret||!process.env.DATABASE_URL||!process.env.CATALYST_SESSION_KEY)return undefined;
  const scopes=['User.Read','Team.ReadBasic.All','Channel.ReadBasic.All','Files.Read.All','Calendars.ReadBasic'];
  if(process.env.MICROSOFT_CHANNEL_MESSAGES==='true')scopes.push('ChannelMessage.Read.All');
  if(process.env.MICROSOFT_EDUCATION_ASSIGNMENTS==='true')scopes.push('EduAssignments.ReadBasic');
  return {tenant,client,secret,scopes};
}
export type MicrosoftConfig=NonNullable<ReturnType<typeof microsoftConfig>>;
export type Pending={kind:'pending';state:string;verifier:string;email:string;redirect:string;expires:number};
export type Connected={kind:'connected';email:string;accountId:string;access:string;refresh:string;expires:number;scopes:string[]};
export type MicrosoftState=Pending|Connected|{kind:'processing';expires:number};
export class MicrosoftError extends Error{constructor(public status:number,message:string){super(message);}}
export function makePending(email:string,origin:string):Pending{
  if(!validEmail(email)||!origins.has(origin))throw new MicrosoftError(400,'Use your VIT Microsoft email and an official CATlas website.');
  return {kind:'pending',state:randomBytes(32).toString('base64url'),verifier:randomBytes(48).toString('base64url'),email:email.toLowerCase(),redirect:origin+CALLBACK,expires:Date.now()+10*60*1000};
}
export function verifyState(p:Pending,state:unknown){
  return p.expires>Date.now()&&typeof state==='string'&&/^[A-Za-z0-9_-]{43}$/.test(state)&&state.length===p.state.length&&timingSafeEqual(Buffer.from(state),Buffer.from(p.state));
}
export function authorizeUrl(c:MicrosoftConfig,p:Pending){
  const url=new URL('https://login.microsoftonline.com/'+c.tenant+'/oauth2/v2.0/authorize');
  url.search=new URLSearchParams({client_id:c.client,response_type:'code',response_mode:'query',redirect_uri:p.redirect,scope:['offline_access',...c.scopes].join(' '),state:p.state,code_challenge:createHash('sha256').update(p.verifier).digest('base64url'),code_challenge_method:'S256',login_hint:p.email}).toString();
  return url.href;
}
type Token={access_token:string;refresh_token?:string;expires_in:number;scope?:string};
async function token(c:MicrosoftConfig,fields:Record<string,string>):Promise<Token>{
  let res:Response;
  try{res=await fetch('https://login.microsoftonline.com/'+c.tenant+'/oauth2/v2.0/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:c.client,client_secret:c.secret,...fields}),redirect:'error',signal:AbortSignal.timeout(12000)});}
  catch{throw new MicrosoftError(503,'Microsoft sign-in is temporarily unavailable. Try again.');}
  const data=await res.json().catch(()=>({}));
  if(!res.ok){
    const code=typeof data.error==='string'?data.error:'';
    if(code==='invalid_grant'||code==='interaction_required'||code==='consent_required')throw new MicrosoftError(401,'Microsoft requires you to reconnect or grant consent.');
    throw new MicrosoftError(502,'Microsoft could not authorize CATlas. Check university consent and app configuration.');
  }
  if(typeof data.access_token!=='string'||!Number.isFinite(Number(data.expires_in))||Number(data.expires_in)<=0)throw new MicrosoftError(502,'Microsoft returned an incomplete authorization response.');
  return data;
}
export function graphUrl(path:string){
  const url=new URL(path,'https://graph.microsoft.com/v1.0/');
  if(url.origin!=='https://graph.microsoft.com'||!url.pathname.startsWith('/v1.0/')||url.username||url.password||url.hash)throw new MicrosoftError(502,'Microsoft returned an invalid Graph link.');
  return url.href;
}
export async function graph(access:string,path:string):Promise<any>{
  let res:Response;
  try{res=await fetch(graphUrl(path),{headers:{Authorization:'Bearer '+access,Accept:'application/json',Prefer:'outlook.timezone="UTC"'},signal:AbortSignal.timeout(8000),redirect:'error',cache:'no-store'});}
  catch(error){if(error instanceof MicrosoftError)throw error;throw new MicrosoftError(503,'Microsoft Graph is temporarily unavailable.');}
  if(!res.ok)throw new MicrosoftError(res.status===401?401:res.status===403?403:res.status===429?429:502,res.status===401?'Microsoft requires reconnection.':res.status===403?'Microsoft or VIT has not granted access to this content.':res.status===429?'Microsoft is limiting requests. Try again later.':'Microsoft could not retrieve this content.');
  return res.json().catch(()=>{throw new MicrosoftError(502,'Microsoft returned an unreadable response.');});
}
export async function exchange(c:MicrosoftConfig,p:Pending,code:string):Promise<Connected>{
  const t=await token(c,{grant_type:'authorization_code',code,redirect_uri:p.redirect,code_verifier:p.verifier});
  const me=await graph(t.access_token,'me?$select=id,mail,userPrincipalName');
  if(!me.id||![me.mail,me.userPrincipalName].some(v=>typeof v==='string'&&v.toLowerCase()===p.email))throw new MicrosoftError(403,'The Microsoft account does not match the university email you selected.');
  if(!t.refresh_token)throw new MicrosoftError(403,'Microsoft did not allow a persistent connection. Reconnect and grant the requested permissions.');
  return {kind:'connected',email:p.email,accountId:me.id,access:t.access_token,refresh:t.refresh_token,expires:Date.now()+Number(t.expires_in)*1000,scopes:(t.scope||'').split(/\s+/).filter(Boolean)};
}
export async function refresh(c:MicrosoftConfig,s:Connected):Promise<Connected>{
  const t=await token(c,{grant_type:'refresh_token',refresh_token:s.refresh,scope:['offline_access',...c.scopes].join(' ')});
  return {...s,access:t.access_token,refresh:t.refresh_token||s.refresh,expires:Date.now()+Number(t.expires_in)*1000,scopes:t.scope?t.scope.split(/\s+/):s.scopes};
}
export function hasScope(s:Connected,scope:string){return s.scopes.some(v=>v.toLowerCase()===scope.toLowerCase()||v.toLowerCase()==='https://graph.microsoft.com/'+scope.toLowerCase());}
export async function collection(access:string,path:string,maxPages=3){
  const items:any[]=[];let next:string|undefined=path;
  for(let i=0;next&&i<maxPages;i++){
    const data=await graph(access,next);
    if(!Array.isArray(data?.value)||data.value.some((item:unknown)=>!item||typeof item!=='object'||Array.isArray(item)))throw new MicrosoftError(502,'Microsoft returned an unexpected list.');
    items.push(...data.value);next=typeof data['@odata.nextLink']==='string'?data['@odata.nextLink']:undefined;
    if(next)graphUrl(next);
  }
  return {items,partial:!!next};
}
export function safeLink(raw:unknown){
  if(typeof raw!=='string')return undefined;
  try{const u=new URL(raw);if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(/(^|\.)(?:sharepoint\.com|microsoft\.com|office\.com|office365\.com|microsoftonline\.com|cloud\.microsoft)$/i.test(u.hostname)))return u.href;}catch{}
  return undefined;
}
export const str=(v:unknown,max=240)=>typeof v==='string'?v.slice(0,max):'';
export const segment=(v:unknown)=>{if(typeof v!=='string'||!v||v.length>400||v==='.'||v==='..'||/[\/\\?#]/.test(v))throw new MicrosoftError(400,'Select a valid Microsoft team or channel.');return encodeURIComponent(v);};
