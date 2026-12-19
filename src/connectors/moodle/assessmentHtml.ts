import { Window } from 'happy-dom';
import { MoodleError } from './moodleClient.js';

// Treat portal markup as data only. Never run scripts or load subresources.
function documentOf(html: string) {
  const window = new Window({settings:{disableJavaScriptEvaluation:true,disableJavaScriptFileLoading:true,disableCSSFileLoading:true,disableIframePageLoading:true,disableComputedStyleRendering:true}});
  return {window,doc:new window.DOMParser().parseFromString(html, 'text/html')};
}
/**
 * Moodle versions render teacher lists differently. Only read an explicit
 * teacher/course-contact container, never the general participant list.
 */
export function courseInstructorNames(html:string):string|undefined {
  const {window,doc}=documentOf(html);
  try {
    if(doc.querySelector('input[name="password"]'))throw new MoodleError('AUTH_EXPIRED','University session expired. Sign in again.');
    const names=new Set<string>();
    for(const container of doc.querySelectorAll('.teachers, [data-region="course-contacts"], .coursecontacts, .course-contacts')){
      const rows=[...container.querySelectorAll('li, [data-region="course-contact"], .course-contact')];
      // A single explicit teacher container can use a paragraph rather than a list.
      for(const row of rows.length?rows:[...container.querySelectorAll('p')].length?[...container.querySelectorAll('p')]:[container]){
        const value=row.textContent.replace(/\s+/g,' ').trim();
        if(!value || value.length>180)continue;
        const role=/^([^:]{1,45}):\s*(.+)$/.exec(value);
        // A contact can also be a manager or administrator; those are not teachers.
        if(role && !/^(?:teacher|course teacher|editing teacher|non-editing teacher|instructor|faculty(?: name)?|lecturer|professor)$/i.test(role[1]!.trim()))continue;
        if(!role && !container.classList.contains('teachers'))continue;
        const name=(role?role[2]!:value).replace(/^(?:(?:Dr|Prof|Professor|Mr|Mrs|Ms)(?:\.\s*|\s+))+/i,'').trim();
        if(name && /\p{L}/u.test(name) && !/[<>@]/.test(name))names.add('Teacher: '+name);
      }
    }
    return names.size?[...names].join('\n'):undefined;
  }finally{void window.happyDOM.close();}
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
  return [...calendarLinkDates(html, host, activity).keys()];
}

function istEndOfDayIso(year: number, month: number, day: number): string | undefined {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const local = Date.UTC(year, month - 1, day, 23, 59);
  if (new Date(local).getUTCMonth() !== month - 1 || new Date(local).getUTCDate() !== day) return undefined;
  return new Date(local - 330 * 60000).toISOString();
}

function istTimestampEndOfDayIso(ts: number): string | undefined {
  if (!Number.isFinite(ts) || ts <= 0) return undefined;
  const ist = new Date(ts * 1000 + 330 * 60000);
  if (!Number.isFinite(ist.getTime())) return undefined;
  return istEndOfDayIso(ist.getUTCFullYear(), ist.getUTCMonth() + 1, ist.getUTCDate());
}

function extractCalendarCellDate(cell: ReturnType<ReturnType<typeof documentOf>['doc']['querySelector']>, fallbackMonth?: { year: number; month: number }): string | undefined {
  if (!cell) return undefined;
  const dateNode = cell.hasAttribute('data-day') || cell.hasAttribute('data-day-timestamp') || cell.hasAttribute('data-timestamp')
    ? cell
    : cell.querySelector('[data-year][data-month][data-day], [data-day-timestamp], [data-timestamp]');
  if (dateNode) {
    const year = Number(dateNode.getAttribute('data-year'));
    const month = Number(dateNode.getAttribute('data-month'));
    const day = Number(dateNode.getAttribute('data-day'));
    const ymd = istEndOfDayIso(year, month, day);
    if (ymd) return ymd;
    const ts = Number(dateNode.getAttribute('data-day-timestamp') || dateNode.getAttribute('data-timestamp'));
    const tsIso = istTimestampEndOfDayIso(ts);
    if (tsIso) return tsIso;
  }
  const dayHref = cell.querySelector('a[href*="calendar/view.php"]')?.getAttribute('href') || '';
  const timeMatch = /[?&]time=(\d+)/.exec(dayHref);
  if (timeMatch) {
    const tsIso = istTimestampEndOfDayIso(Number(timeMatch[1]));
    if (tsIso) return tsIso;
  }
  if (fallbackMonth && !cell.classList.contains('outside') && !cell.classList.contains('blank')) {
    const dayText = cell.querySelector('.day-number, [data-action="view-day-link"], .day')?.textContent?.trim()
      || /^\s*(\d{1,2})\b/.exec(cell.textContent || '')?.[1];
    const day = Number(dayText);
    const ymd = istEndOfDayIso(fallbackMonth.year, fallbackMonth.month, day);
    if (ymd) return ymd;
  }
  return undefined;
}

export function calendarLinkDates(html: string, host: string, activity: 'assign' | 'quiz', fallbackMonth?: { year: number; month: number }): Map<string, string | undefined> {
  const {window,doc}=documentOf(html);
  try{
  if(doc.querySelector('input[name="password"]')) throw new MoodleError('AUTH_EXPIRED','University returned a login page.');
  const calendar = doc.querySelector('table.calendartable, table.calendarmonth, [data-region="calendar"], [data-region="month-view"], .calendarwrapper, .block_calendar_month, table:has(td.day.hasevent)');
  if(!calendar) throw new MoodleError('PARSER_ERROR','University calendar HTML was not recognized.');
  const links = new Map<string, string | undefined>();
  for(const anchor of calendar.querySelectorAll('a[href]')) {
    const link = officialActivityUrl(anchor.getAttribute('href'),host,activity);
    if(!link) continue;
    const cellDate = extractCalendarCellDate(anchor.closest('td'), fallbackMonth);
    if (!links.has(link) || (!links.get(link) && cellDate)) links.set(link, cellDate);
  }
  return links;
  }finally{void window.happyDOM.close();}
}
// Published English Moodle dates use IST. Only accept an explicit clock and full date.
const MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
export function publishedDate(text: string): string | undefined {
  const value=text.replace(/\s+/g,' ').trim();
  const dmy=/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\s*,?\s+(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*(AM|PM|a\.m\.|p\.m\.))?/i.exec(value);
  const mdy=!dmy ? /([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\s*,?\s+(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*(AM|PM|a\.m\.|p\.m\.))?/i.exec(value) : null;
  const m=dmy || mdy;
  if(!m) return undefined;
  const monthToken=dmy ? m[2]! : m[1]!;
  const day=Number(dmy ? m[1] : m[2]);
  const year=Number(m[3]);
  let hour=Number(m[4]);
  const min=Number(m[5]);
  const meridiem=m[6]?.replace(/\./g,'').toUpperCase();
  const month=MONTHS.indexOf(monthToken.slice(0,3).toLowerCase());
  if(month<0 || day<1 || day>31 || min>59 || hour>23 || (meridiem && (hour<1 || hour>12))) return undefined;
  if(meridiem) hour=hour%12+(meridiem==='PM'?12:0);
  const local=Date.UTC(year,month,day,hour,min);
  if(new Date(local).getUTCDate()!==day) return undefined;
  return new Date(local-330*60000).toISOString();
}
/** UniCC's module-section lookup, with strict activity ID matching. */
export function moduleSectionTeacher(html: string, moduleId: string) {
  if (!/^[1-9]\d*$/.test(moduleId)) return undefined;
  const {window,doc}=documentOf(html);
  try {
    if (doc.querySelector('input[name="password"]')) throw new MoodleError('AUTH_EXPIRED','University session expired.');
    const title = doc.getElementById('module-'+moduleId)?.closest('li[id^="section-"], section[id^="section-"]')
      ?.querySelector('h3.sectionname, h3.section-title')?.textContent.trim();
    if (!title) return undefined;
    return /^Dr\.?\s+([\p{L}. ]+)/iu.exec(title)?.[1]?.trim() || title;
  } finally {void window.happyDOM.close();}
}

export interface ActivityDetails {courseId:number;courseName:string;title:string;deadline?:string;opensAt?:string;isCompleted?:boolean;}
export function assessmentDetails(html:string,host:string,activity:'assign'|'quiz'): ActivityDetails {
  const {window,doc}=documentOf(html);
  try{
  if(doc.querySelector('input[name="password"]')) throw new MoodleError('AUTH_EXPIRED','University session expired.');
  // Some Moodle installations return a permission error as an HTTP 200 page.
  // Inspect explicit error/availability elements, not arbitrary course description text.
  const denied = [...doc.querySelectorAll('.errorbox, .alert-danger, [data-region="error-message"], .availabilityinfo')]
    .some(node=>/you (?:do not|don’t|don't) have permission|not (?:allowed|permitted) to (?:view|access)|access denied|not available (?:to you|for your group)|not a member of (?:the|this) group/i.test(node.textContent || ''));
  if(denied) throw new MoodleError('ACCESS_DENIED','The university portal denied access to this assessment.');
  const body=doc.querySelector('body');
  if(!body || (!body.id.startsWith(`page-mod-${activity}-`) && !doc.querySelector('.activity-dates, [data-region="completion-info"], table.quizattemptsummary, .submissionstatustable, .quizinfo'))) throw new MoodleError('PARSER_ERROR','University assessment page was not recognized.');
  let courseId=0,courseName='';
  for(const anchor of doc.querySelectorAll('ol.breadcrumb a[href], nav[aria-label="Breadcrumb"] a[href], .breadcrumb a[href]')) {
    try {const url=new URL(anchor.getAttribute('href')||'',`https://${host}`);const id=Number(url.searchParams.get('id'));
      if(url.origin===`https://${host}` && url.pathname==='/course/view.php' && Number.isSafeInteger(id)&&id>0){courseId=id;courseName=anchor.textContent.trim();break;}}
    catch { /* ignore invalid links */ }
  }
  const title=doc.querySelector('h1.h2, h1, .page-header-headings h1')?.textContent.trim()||'';
  if(!courseId||!title) throw new MoodleError('PARSER_ERROR','Assessment course or title was not verified.');
  let deadline:string|undefined,opensAt:string|undefined;
  for (const block of doc.querySelectorAll('.activity-dates')) {
    // Moodle can put several labels on one line or wrap each value in its own element.
    const text = block.textContent || '';
    const labels = [...text.matchAll(/\b(due|closes?|closed|opens?|opened)\s*:/gi)];
    for (const [index, label] of labels.entries()) {
      const value = publishedDate(text.slice(label.index + label[0].length, labels[index + 1]?.index));
      if (!value) continue;
      if (/^open/i.test(label[1]!)) opensAt = value;
      else deadline = value;
    }
  }
  if (!deadline) {
    for (const row of doc.querySelectorAll('.submissionstatustable tr')) {
      const cells = row.querySelectorAll('th, td');
      if (cells.length < 2) continue;
      if (/^due\s*date$/i.test(cells[0]!.textContent.trim())) {
        const value = publishedDate(cells[1]!.textContent);
        if (value) { deadline = value; break; }
      }
    }
  }
  if (!deadline || !opensAt) {
    for (const block of doc.querySelectorAll('.quizinfo')) {
      for (const el of block.querySelectorAll('p, div, li, br')) {
        el.parentNode?.insertBefore(doc.createTextNode(' '), el);
      }
      const text = block.textContent || '';
      const labels = [...text.matchAll(/\b(opens?|opened|available\s+until|closes?|closed|due)\b(?:\s+on)?\s*:?/gi)];
      for (const [index, label] of labels.entries()) {
        const value = publishedDate(text.slice(label.index + label[0].length, labels[index + 1]?.index));
        if (!value) continue;
        if (/^open/i.test(label[1]!)) {
          if (!opensAt) opensAt = value;
        } else if (!deadline) {
          deadline = value;
        }
      }
    }
  }
  let isCompleted:boolean|undefined;
  if(activity==='assign') {
    const status=doc.querySelector('.submissionstatustable, [data-region="submission-status"]')?.textContent||'';
    if(/no submission|not submitted|draft \(not submitted\)/i.test(status)) isCompleted=false;
    else if(/submitted for grading/i.test(status)) isCompleted=true;
  } else {
    const attempts=doc.querySelector('table.quizattemptsummary');
    if (attempts && /\bfinished\b/i.test(attempts.textContent)) isCompleted=true;
  }
  return {courseId,courseName,title,deadline,opensAt,isCompleted};
  }finally{void window.happyDOM.close();}
}
