import { Window } from 'happy-dom';
import { MoodleError } from './moodleClient.js';

// Treat portal markup as data only. Never run scripts or load subresources.
function documentOf(html: string) {
  const window = new Window({settings:{disableJavaScriptEvaluation:true,disableJavaScriptFileLoading:true,disableCSSFileLoading:true,disableIframePageLoading:true,disableComputedStyleRendering:true}});
  return {window,doc:new window.DOMParser().parseFromString(html, 'text/html')};
}
export function officialActivityUrl(raw: unknown, host: string, activity: 'assign'|'quiz') {
  if(typeof raw !== 'string') return undefined;
  try {
    const url = new URL(raw.replace(/&amp;/gi,'&'), `https://${host}`);
    const id = url.searchParams.get('id');
    if(url.origin !== `https://${host}` || url.username || url.password || url.pathname !== `/mod/${activity}/view.php` || !id || !/^[1-9]\d*$/.test(id)) return undefined;
    return `${url.origin}${url.pathname}?id=${id}`;
  } catch { return undefined; }
}
export function calendarLinks(html: string, host: string, activity:'assign'|'quiz') {
  const {window,doc}=documentOf(html);
  try{
  if(doc.querySelector('input[name="password"]')) throw new MoodleError('AUTH_EXPIRED','University returned a login page.');
  const calendar = doc.querySelector('table.calendartable, table.calendarmonth, [data-region="calendar"], [data-region="month-view"], .calendarwrapper, .block_calendar_month, table:has(td.day.hasevent)');
  if(!calendar) throw new MoodleError('PARSER_ERROR','University calendar HTML was not recognized.');
  const links = new Set<string>();
  for(const anchor of calendar.querySelectorAll('a[href]')) {
    const link = officialActivityUrl(anchor.getAttribute('href'),host,activity);
    if(link) links.add(link);
  }
  return [...links];
  }finally{void window.happyDOM.close();}
}
// Published English Moodle dates use IST. Only accept an explicit clock and full date.
export function publishedDate(text: string): string | undefined {
  const value=text.replace(/\s+/g,' ').trim();
  const m=/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\s*,?\s+(\d{1,2}):(\d{2})(?:\s*(AM|PM))?/i.exec(value);
  if(!m) return undefined;
  const month=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(m[2]!.slice(0,3).toLowerCase());
  let hour=Number(m[4]); const min=Number(m[5]), day=Number(m[1]), year=Number(m[3]);
  if(month<0 || day<1 || day>31 || min>59 || hour>23 || (m[6] && (hour<1 || hour>12))) return undefined;
  if(m[6]) hour=hour%12+(m[6].toUpperCase()==='PM'?12:0);
  const local=Date.UTC(year,month,day,hour,min);
  if(new Date(local).getUTCDate()!==day) return undefined;
  return new Date(local-330*60000).toISOString();
}
export interface ActivityDetails {courseId:number;courseName:string;title:string;deadline?:string;opensAt?:string;isCompleted?:boolean;}
export function assessmentDetails(html:string,host:string,activity:'assign'|'quiz'): ActivityDetails {
  const {window,doc}=documentOf(html);
  try{
  if(doc.querySelector('input[name="password"]')) throw new MoodleError('AUTH_EXPIRED','University session expired.');
  const body=doc.querySelector('body');
  if(!body || (!body.id.startsWith(`page-mod-${activity}-`) && !doc.querySelector('.activity-dates, [data-region="completion-info"], table.quizattemptsummary, .submissionstatustable'))) throw new MoodleError('PARSER_ERROR','University assessment page was not recognized.');
  let courseId=0,courseName='';
  for(const anchor of doc.querySelectorAll('ol.breadcrumb a[href], nav[aria-label="Breadcrumb"] a[href], .breadcrumb a[href]')) {
    try {const url=new URL(anchor.getAttribute('href')||'',`https://${host}`);const id=Number(url.searchParams.get('id'));
      if(url.origin===`https://${host}` && url.pathname==='/course/view.php' && Number.isSafeInteger(id)&&id>0){courseId=id;courseName=anchor.textContent.trim();break;}}
    catch { /* ignore invalid links */ }
  }
  const title=doc.querySelector('h1.h2, h1, .page-header-headings h1')?.textContent.trim()||'';
  if(!courseId||!title) throw new MoodleError('PARSER_ERROR','Assessment course or title was not verified.');
  let deadline:string|undefined,opensAt:string|undefined;
  for(const label of doc.querySelectorAll('.activity-dates strong, .activity-dates b')) {
    const key=label.textContent.trim().toLowerCase().replace(/:$/,'');
    let valueText='';
    for(let node=label.nextSibling;node;node=node.nextSibling){
      if(node.nodeType===1 && /^(?:STRONG|B)$/i.test(node.nodeName))break;
      valueText+=node.textContent||'';
    }
    const value=publishedDate(valueText);
    if(['due','closes','closed','close'].includes(key)) deadline=value;
    if(['opens','opened','open'].includes(key)) opensAt=value;
  }
  let isCompleted:boolean|undefined;
  if(activity==='assign') {
    const status=doc.querySelector('.submissionstatustable, [data-region="submission-status"]')?.textContent||'';
    if(/no submission|not submitted|draft \(not submitted\)/i.test(status)) isCompleted=false;
    else if(/submitted for grading/i.test(status)) isCompleted=true;
    else if(doc.querySelector('[data-region="completion-info"] button.btn-success')) isCompleted=true;
  } else {
    const attempts=doc.querySelector('table.quizattemptsummary');
    if(attempts) isCompleted=/\bfinished\b/i.test(attempts.textContent);
  }
  return {courseId,courseName,title,deadline,opensAt,isCompleted};
  }finally{void window.happyDOM.close();}
}
