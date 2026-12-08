import type {ConnectorErrorCode} from '../types.js';
export class PortalCredentialError extends Error {constructor(public code:ConnectorErrorCode,message:string,readonly retryAfterAt?:number){super(message);}}
export interface PortalAccount {username:string;password:string;host:string;}
const decodeCell=(html:string)=>html.replace(/<[^>]*>/g,'').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(_,entity:string)=>{
  if(entity.startsWith('#')){const n=entity[1]?.toLowerCase()==='x'?parseInt(entity.slice(2),16):Number(entity.slice(1));return n>0 && n<=0x10ffff?String.fromCodePoint(n):'';}
  return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '} as Record<string,string>)[entity.toLowerCase()]!;
}).trim();

/** Only the selected account leaves the parser. Passwords are never returned to the browser. */
export function readPortalAccounts(html:string,source:'lms'|'vitol'):Array<PortalAccount & {label:string}> {
  const candidates:Array<PortalAccount & {label:string}>=[];let recognized=false;let skippedError:PortalCredentialError|undefined;
  for(const table of html.match(/<table\b[^>]*>[\s\S]*?<\/table>/gi)||[]){
    const rows=[...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(r=>[...r[1]!.matchAll(/<t([dh])\b[^>]*>([\s\S]*?)<\/t\1>/gi)].map(c=>c[2]!));
    const header=rows.findIndex(row=>['account','username','defaultcredentials','url'].every(label=>row.map(c=>decodeCell(c).toLowerCase().replace(/\W/g,'')).includes(label)));
    if(header<0)continue;recognized=true;
    const columns=rows[header]!.map(c=>decodeCell(c).toLowerCase().replace(/\W/g,''));
    for(const row of rows.slice(header+1)){
      const label=decodeCell(row[columns.indexOf('account')]||'');
      if(!(source==='lms'?/^(?:moodle\s*)?lms(?:\s*\(.*\))?$/i:/^vitol(?:\b|[-\s])/i).test(label))continue;
      const username=decodeCell(row[columns.indexOf('username')]||'');
      const password=decodeCell(row[columns.indexOf('defaultcredentials')]||'');
      const cell=row[columns.indexOf('url')]||'';
      const href=/href\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(cell);
      let address=href?decodeCell(href[1]||href[2]||href[3]||''):decodeCell(cell);
      if(/^(?:lms|vitolcc[12]?)\.vit\.ac\.in(?:\/[^\s]*)?$/i.test(address))address=`https://${address}`;
      let url:URL;
      try{
        if(!address || /^[-—]+$/.test(address)) throw new Error('EMPTY_URL');
        url=new URL(address);
      }catch{
        skippedError??=new PortalCredentialError('PARSER_ERROR','VTOP did not publish a recognized portal link for this account.');
        continue;
      }
      const allowed=source==='lms'?url.hostname==='lms.vit.ac.in':/^vitolcc[12]?\.vit\.ac\.in$/.test(url.hostname);
      if(!allowed || !['https:','http:'].includes(url.protocol) || url.port || url.username || url.password)throw new PortalCredentialError('INVALID_CONFIG','VTOP published a portal host outside the approved university allowlist. No credentials were sent.');
      if(!username || !password || /^[-—]+$/.test(username) || /^[-—]+$/.test(password)){
        skippedError=new PortalCredentialError('PARSER_ERROR','VTOP has not published complete credentials for this account.');
        continue;
      }
      candidates.push({label,username,password,host:url.hostname});
    }
  }
  if(!recognized)throw new PortalCredentialError('PARSER_ERROR','VTOP returned an unrecognized credentials page. No credentials were used.');
  if(!candidates.length && skippedError)throw skippedError;
  return candidates;
}

export function parsePortalAccount(html:string,source:'lms'|'vitol',semesterLabel?:string,choice?:{label:string;host:string}):PortalAccount {
  const candidates=readPortalAccounts(html,source);
  if(choice){
    const selected=candidates.filter(c=>c.label===choice.label&&c.host===choice.host);
    if(selected.length!==1)throw new PortalCredentialError('INVALID_CONFIG','That published account is no longer uniquely available. Refresh the list.');
    const {username,password,host}=selected[0]!;
    return {username,password,host};
  }
  let selected=candidates;
  if(source==='vitol' && semesterLabel){
    const term=semesterLabel.match(/fall|winter|summer/i)?.[0]?.toLowerCase(),year=semesterLabel.match(/20\d{2}/)?.[0];
    const nextYear=year && (term==='winter' || term==='summer') && /20\d{2}[-/]\d{2}/.test(semesterLabel)?String(Number(year)+1):undefined;
    const accountTerm=(label:string)=>/\b(?:winter|win|winsem)(?=\b|\d)/i.test(label)?'winter':/\b(?:fall|fallsem)(?=\b|\d)/i.test(label)?'fall':/\b(?:summer|summersem)(?=\b|\d)/i.test(label)?'summer':undefined;
    const variant = (label:string) => /\bindustry\b/i.test(label) ? 'industry' : /\bspecial\b/i.test(label) ? 'special' : 'regular';
    const matchesYear=(label:string)=>!!year && (label.includes(year) || (!!nextYear && label.includes(nextYear) && !new RegExp(`(?<!\\d)${nextYear}\\s*[-/]\\s*\\d{2}`).test(label)));
    const exact=term&&year?candidates.filter(c=>accountTerm(c.label)===term && matchesYear(c.label) && variant(c.label)===variant(semesterLabel)):[];
    const generic=candidates.filter(c=>/^vitol\s*$/i.test(c.label.trim()));
    selected=exact.length?exact:generic;
  }else if(source==='vitol'){
    selected=candidates.filter(c=>/^vitol\s*$/i.test(c.label.trim()));
  }
  if (process.env.VERCEL === '1' && source === 'vitol' && selected.length !== 1) console.info(JSON.stringify({event:'vitol_account_matching',count:candidates.length,selected:selected.length,termPresent:!!semesterLabel?.match(/fall|winter|summer/i),accounts:candidates.map(c=>({winter:/winter/i.test(c.label),win:/\bwin\b|winsem/i.test(c.label),fall:/fall/i.test(c.label),summer:/summer/i.test(c.label),year:/20\d{2}/.test(c.label),special:/special/i.test(c.label)}))}));
  if(selected.length!==1)throw new PortalCredentialError(source==='vitol' && candidates.length ? 'SEMESTER_UNVERIFIED' : 'PARSER_ERROR',candidates.length?(selected.length===0?'No VITOL account is confirmed for this semester. Connect VITOL directly if you have an active account.':'Multiple VITOL accounts match this semester. Connect the correct VITOL account directly.'):'VTOP did not publish an account for this source. Course availability is unknown.');
  const {username,password,host}=selected[0]!;return {username,password,host};
}

/** Read the published Microsoft identifier only; never extract its password. */
export function readMicrosoftEmail(html:string):string|undefined {
  const emails=new Set<string>();
  for(const table of html.match(/<table\b[^>]*>[\s\S]*?<\/table>/gi)||[]){
    const rows=[...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(r=>[...r[1]!.matchAll(/<t([dh])\b[^>]*>([\s\S]*?)<\/t\1>/gi)].map(c=>c[2]!));
    const header=rows.findIndex(row=>row.some(c=>/^account$/i.test(decodeCell(c)))&&row.some(c=>/^user\s*name$/i.test(decodeCell(c))));
    if(header<0)continue;
    const labels=rows[header]!.map(decodeCell),a=labels.findIndex(c=>/^account$/i.test(c)),u=labels.findIndex(c=>/^user\s*name$/i.test(c));
    for(const row of rows.slice(header+1)){
      if(!/\b(?:microsoft|ms\s*teams|teams|office\s*365|o365)\b/i.test(decodeCell(row[a]||'')))continue;
      const email=decodeCell(row[u]||'').trim().toLowerCase();
      if(/^[a-z0-9._%+-]+@(?:vitstudent\.ac\.in|vit\.ac\.in)$/.test(email))emails.add(email);
    }
  }
  return emails.size===1?[...emails][0]:undefined;
}
