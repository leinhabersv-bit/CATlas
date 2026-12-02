import type {ConnectorErrorCode} from '../types.js';
export class PortalCredentialError extends Error {constructor(public code:ConnectorErrorCode,message:string){super(message);}}
export interface PortalAccount {username:string;password:string;host:string;}
const decodeCell=(html:string)=>html.replace(/<[^>]*>/g,'').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(_,entity:string)=>{
  if(entity.startsWith('#')){const n=entity[1]?.toLowerCase()==='x'?parseInt(entity.slice(2),16):Number(entity.slice(1));return n>0 && n<=0x10ffff?String.fromCodePoint(n):'';}
  return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '} as Record<string,string>)[entity.toLowerCase()]!;
}).trim();

/** Only the selected account leaves the parser. Passwords are never returned to the browser. */
export function parsePortalAccount(html:string,source:'lms'|'vitol',semesterLabel?:string):PortalAccount {
  const candidates:Array<PortalAccount & {label:string}>=[];let recognized=false;
  for(const table of html.match(/<table\b[^>]*>[\s\S]*?<\/table>/gi)||[]){
    const rows=[...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(r=>[...r[1]!.matchAll(/<t([dh])\b[^>]*>([\s\S]*?)<\/t\1>/gi)].map(c=>c[2]!));
    const header=rows.findIndex(row=>['account','username','defaultcredentials','url'].every(label=>row.map(c=>decodeCell(c).toLowerCase().replace(/\W/g,'')).includes(label)));
    if(header<0)continue;recognized=true;
    const columns=rows[header]!.map(c=>decodeCell(c).toLowerCase().replace(/\W/g,''));
    for(const row of rows.slice(header+1)){
      const label=decodeCell(row[columns.indexOf('account')]||'');
      if(!(source==='lms'?/^lms$/i:/^vitol(?:\b|[-\s])/i).test(label))continue;
      const username=decodeCell(row[columns.indexOf('username')]||'');
      const password=decodeCell(row[columns.indexOf('defaultcredentials')]||'');
      const cell=row[columns.indexOf('url')]||'';
      const href=/href\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(cell);
      let address=href?decodeCell(href[1]||href[2]||href[3]||''):decodeCell(cell);
      if(/^(?:lms|vitolcc[12]?)\.vit\.ac\.in(?:\/[^\s]*)?$/i.test(address))address=`https://${address}`;
      let url:URL;try{url=new URL(address);}catch{throw new PortalCredentialError('PARSER_ERROR','VTOP did not publish a recognized portal link for this account.');}
      const allowed=source==='lms'?url.hostname==='lms.vit.ac.in':/^vitolcc[12]?\.vit\.ac\.in$/.test(url.hostname);
      if(!allowed || !['https:','http:'].includes(url.protocol) || url.port || url.username || url.password)throw new PortalCredentialError('INVALID_CONFIG','VTOP published a portal host outside the approved university allowlist. No credentials were sent.');
      if(!username || !password || /^[-—]+$/.test(username) || /^[-—]+$/.test(password))throw new PortalCredentialError('PARSER_ERROR','VTOP has not published complete credentials for this account.');
      candidates.push({label,username,password,host:url.hostname});
    }
  }
  if(!recognized)throw new PortalCredentialError('PARSER_ERROR','VTOP returned an unrecognized credentials page. No credentials were used.');
  let selected=candidates;
  if(source==='vitol' && candidates.length>1){
    const term=semesterLabel?.match(/fall|winter|summer/i)?.[0],year=semesterLabel?.match(/20\d{2}/)?.[0];
    selected=term && year?candidates.filter(c=>new RegExp(`\\b${term}\\b`,'i').test(c.label) && c.label.includes(year)):[];
  }
  if (process.env.VERCEL === '1' && source === 'vitol' && selected.length !== 1) console.info(JSON.stringify({event:'vitol_account_matching',count:candidates.length,selected:selected.length,termPresent:!!semesterLabel?.match(/fall|winter|summer/i),accounts:candidates.map(c=>({winter:/winter/i.test(c.label),win:/\bwin\b|winsem/i.test(c.label),fall:/fall/i.test(c.label),summer:/summer/i.test(c.label),year:/20\d{2}/.test(c.label),special:/special/i.test(c.label)}))}));
  if(selected.length!==1)throw new PortalCredentialError('PARSER_ERROR',candidates.length?'VTOP account selection is ambiguous for the verified semester. No portal link or password was guessed.':'VTOP did not publish an account for this source.');
  const {username,password,host}=selected[0]!;return {username,password,host};
}
