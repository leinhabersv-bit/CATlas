import { Window } from 'happy-dom';
import { VtopParsedExamRow, VtopParserResult } from './vtopTypes.js';
import type { TimetableRegistration } from '../types.js';

export class VtopParser {
  /** Match VTOP's authenticated dashboard marker only to the student's personal options. */
  public static currentSemester(html:string, options:Array<{id:string;label:string}>): string | undefined {
    const window = new Window({settings:{disableJavaScriptEvaluation:true,disableJavaScriptFileLoading:true,disableCSSFileLoading:true,disableIframePageLoading:true,disableComputedStyleRendering:true}});
    try {
      const doc = new window.DOMParser().parseFromString(html,'text/html');
      const header = Array.from(doc.querySelectorAll('.card-header')).find(element=>/current\s+semester\s+course\s+registration\s+details/i.test(element.textContent));
      if (!header || !/current\s+semester\s+course\s+registration\s+details/i.test(header.textContent)) return undefined;
      const codes = [...header.textContent.matchAll(/\b(WIN|FALL|SUMMER)SEM(IND)?(20\d{2})\s*[-/]\s*(\d{2,4})\b/gi)];
      const matches = options.filter(option=>codes.some(code=>{
        const season = code[1]!.toUpperCase()==='WIN' ? 'winter' : code[1]!.toLowerCase();
        const year = code[3]!, end = code[4]!.slice(-2);
        return new RegExp(`\\b${season}\\s+semester\\b`, 'i').test(option.label) &&
          new RegExp(`${year}\\s*[-/]\\s*(?:20)?${end}\\b`).test(option.label) &&
          /industry/i.test(option.label) === !!code[2];
      }));
      return matches.length === 1 ? matches[0]!.id : undefined;
    } finally { void window.happyDOM.close(); }
  }

  /** Read only course/class registrations from the authenticated student's timetable. */
  public static parseRegistrations(html: string): TimetableRegistration[] {
    const window = new Window({settings:{disableJavaScriptEvaluation:true,disableJavaScriptFileLoading:true,disableCSSFileLoading:true,disableIframePageLoading:true,disableComputedStyleRendering:true}});
    const doc = new window.DOMParser().parseFromString(html,'text/html');
    const registrations = new Map<string,TimetableRegistration>();
    const label=(text:string)=>text.replace(/\s+/g,' ').trim();
    try {
      for(const table of doc.querySelectorAll('table')) {
        const rows = Array.from(table.querySelectorAll('tr')).filter(row=>row.closest('table')===table).map(row=>
          Array.from(row.children).filter(cell=>cell.tagName==='TD'||cell.tagName==='TH').map(cell=>label(cell.textContent)));
        const headerIndex=rows.findIndex(row=>row.some(c=>/^class\s*(?:id|nbr|number|no)\.?$/i.test(c)) && row.some(c=>/^course(?:\s*code)?$/i.test(c)));
        if(headerIndex<0)continue;
        const header=rows[headerIndex]!;
        const classIndex=header.findIndex(c=>/^class\s*(?:id|nbr|number|no)\.?$/i.test(c));
        const courseIndex=header.findIndex(c=>/^course(?:\s*code)?$/i.test(c));
        const facultyIndex=header.findIndex(c=>/^(?:faculty|faculty details|faculty name|instructor)$/i.test(c));
        const slotIndex=header.findIndex(c=>/^slot(?:\s*[-/]\s*venue)?$/i.test(c));
        const titleIndex=header.findIndex(c=>/^course (?:title|name)$/i.test(c));
        for(const row of rows.slice(headerIndex+1)) {
          const classId=(row[classIndex]||'').toUpperCase();
          const courseCode=row[courseIndex]?.match(/\b[A-Z]{2,6}\d{3,4}[A-Z]?\b/i)?.[0]?.toUpperCase();
          if(!/^CH\d+$/.test(classId)||!courseCode)continue;
          const faculty=row[facultyIndex];
          const courseTitle=row[titleIndex] || row[courseIndex]?.slice(row[courseIndex]!.toUpperCase().indexOf(courseCode)+courseCode.length).replace(/^\s*[-:–]+\s*/,'').trim();
          const slot=row[slotIndex];
          const registration={courseCode,classId,...(slot?{slot}:{}),...(faculty?{faculty}:{}),...(courseTitle?{courseTitle}:{})};
          const prior=registrations.get(classId);
          // Conflicting authenticated timetable rows must not be silently resolved.
          if(prior && (prior.courseCode!==courseCode || (prior.faculty&&faculty&&prior.faculty!==faculty)))return [];
          registrations.set(classId,{...prior,...registration});
        }
      }
      return [...registrations.values()];
    } finally { void window.happyDOM.close(); }
  }

  /** Structural diagnostics contain no student, course, date, time, or token values. */
  public static inspectStructure(html: string) {
    const knownWords = /^(?:sl|s|no|course|code|title|name|type|class|id|nbr|number|slot|exam|examination|date|day|session|fn|an|reporting|time|venue|hall|room|seat|seating|location|status|remarks|notice|duration|start|end)$/i;
    return {
      bytes: Buffer.byteLength(html),
      messages: {
        invalid:/invalid/i.test(html), accessDenied:/access\s*(?:is\s*)?denied|not\s*authorized/i.test(html),
        csrf:/csrf/i.test(html), expired:/expired/i.test(html), error:/error|exception/i.test(html),
      },
      paths:[...new Set(html.match(/\/vtop\/[a-zA-Z/_-]+/g) || [])].slice(0,20),
      text: this.text(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>/gi,''))
        .split(/\s+/).slice(-250).map(w => /^(?:no|not|found|available|published|examination|exam|schedule|data|record|records|please|select|semester|session|has|expired|invalid|access|denied|you|are|authorized|to|this|page|menu|error|request|try|again|later|something|went|wrong|internal|server|an|occurred|login|log|in|the|is|for|your|timed|out|enter|valid|details|information)[.!,:;]?$/i.test(w) ? w : '[text]').join(' '),
      tables: (html.match(/<table\b/gi) || []).length,
      formInputs: [...html.matchAll(/<input\b[^>]*(?:name|id)=["']([^"']*)["']/gi)].map(m =>
        ['_csrf','authorizedID','authorizedIDX','username','password','captchaStr','semesterSubId'].includes(m[1]!) ? m[1] : '[other]'),
      layouts: (html.match(/<table\b[^>]*>[\s\S]*?<\/table>/gi) || []).slice(0,6).map(table => ({
        rows:[...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].slice(0,12).map(row => {
          const cells = [...row[1]!.matchAll(/<t([dh])\b[^>]*>([\s\S]*?)<\/t\1>/gi)].map(c=>this.text(c[2]!));
          return {columns:cells.length, labels:cells.map(c => c.split(/[\s.()/:&-]+/).filter(Boolean).every(w=>knownWords.test(w)) ? c : '[data]'),
            validDateCells:cells.filter(c=>this.normalizeDate(c)).length};
        })
      })),
      emptyNotice: /no\s+(?:exam|examination|data|record|schedule)/i.test(this.text(html)),
    };
  }
  private static text(html: string): string {
    return html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"').replace(/&#39;/g, "'")
      .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, n: string) => {
        const value = n[0]?.toLowerCase() === 'x' ? parseInt(n.slice(1), 16) : Number(n);
        return value <= 0x10ffff ? String.fromCodePoint(value) : '';
      }).replace(/\s+/g, ' ').trim();
  }

  public static normalizeDate(raw: string): string | undefined {
    const text = this.text(raw);
    let year: number, month: number, day: number;
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const local = text.match(/^(\d{1,2})[-/ ](\d{1,2}|[a-z]{3})[-/ ](\d{4})$/i);
    if (iso) { year = Number(iso[1]); month = Number(iso[2]); day = Number(iso[3]); }
    else if (local) {
      day = Number(local[1]); year = Number(local[3]);
      month = /^\d+$/.test(local[2]!) ? Number(local[2]) :
        ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(local[2]!.toLowerCase()) + 1;
    } else return undefined;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (year < 2000 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  /** Clock times must be published. FN/AN never supplies an invented hour. */
  public static times(raw: string): string[] {
    const matches = [...raw.toUpperCase().matchAll(/\b(\d{1,2}):(\d{2})\s*(AM|PM)?/g)];
    return matches.map((match, i) => {
      let hour = Number(match[1]); const minute = Number(match[2]);
      const period = match[3];
      if (minute > 59 || hour > (period ? 12 : 23) || (period && hour < 1)) return '';
      if (period) hour = hour % 12 + (period === 'PM' ? 12 : 0);
      return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    }).filter(Boolean);
  }

  public static parseExamHtml(input: string): VtopParserResult {
    const exams: VtopParsedExamRow[] = [];
    const warnings: string[] = [];
    let html = input.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    // The portal embeds hidden status templates even on authenticated schedules.
    // Only visible authentication/error notices may invalidate a verified response.
    if(/session\s*(?:has\s*)?expired|access\s*denied|unauthorized/i.test(html)){
      const window=new Window({settings:{disableJavaScriptEvaluation:true,disableJavaScriptFileLoading:true,disableCSSFileLoading:true,disableIframePageLoading:true,disableComputedStyleRendering:true}});
      try{
        const doc=new window.DOMParser().parseFromString(html,'text/html');
        doc.querySelectorAll('[hidden], [aria-hidden="true"], .d-none, [style]').forEach(el=>{
          if(el.hasAttribute('hidden')||el.getAttribute('aria-hidden')==='true'||el.classList.contains('d-none')||/display\s*:\s*none|visibility\s*:\s*hidden/i.test(el.getAttribute('style')||''))el.remove();
        });
        html=doc.documentElement.outerHTML;
      }finally{void window.happyDOM.close();}
    }
    const fail = (message: string): VtopParserResult => ({success: false, exams: [], isPartial: false, warnings: [message]});
    if (!html.trim() || /session\s*(?:has\s*)?expired|access\s*denied|unauthorized|<title[^>]*>[^<]*(?:error|login)|<input\b[^>]*(?:name|id)\s*=\s*["'](?:username|password|captchaStr)["']/i.test(html)) {
      return fail('Empty, authentication, or error response; schedule was not verified.');
    }
    let recognized = false;
    let invalidRows = 0;
    for (const table of html.match(/<table\b[^>]*>[\s\S]*?<\/table>/gi) || []) {
      const rows = [...table.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi)].map(row => ({
        attrs: row[1]!,
        cells: [...row[2]!.matchAll(/<t([dh])\b([^>]*)>([\s\S]*?)<\/t\1>/gi)]
          .map(cell => ({text: this.text(cell[3]!), header: cell[1]!.toLowerCase() === 'h'})),
      }));
      const header = rows.find(row => row.cells.some(c => /^course\s*code$/i.test(c.text)) &&
        row.cells.some(c => /^(?:exam(?:ination)?\s*)?date$/i.test(c.text)));
      // Support the exact historical VTOP layout even when its header is omitted.
      const custom = /class=["'][^"']*\bcustomTable\b/i.test(table) && rows.some(r => /\btableContent\b/i.test(r.attrs) && r.cells.length === 13);
      if (!header && !custom) continue;
      recognized = true;
      const columns = header?.cells.map(c => c.text.toLowerCase()) ||
        ['sl.no', 'course code','course title','course type','class id','slot','exam date','session','reporting time','exam time','venue','seat location','seat no'];
      const index = (test: RegExp) => columns.findIndex(c => test.test(c));
      let section = (html.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi) || []).map(h=>this.text(h)).find(h=>/continuous assessment|final assessment|\bCAT\b|\bFAT\b/i.test(h)) || '';
      for (const row of rows) {
        if (row.cells.length === 1) {
          if (/\bCAT(?=\d|\b)|\bFAT\b|\bMT\b|mid.?term|continuous assessment|final assessment|laboratory|lab exam/i.test(row.cells[0]!.text)) section = row.cells[0]!.text;
          else if (!/no\s+(?:(?:exam(?:ination)?\s+)?(?:schedule|records?|data)|examinations?)\s+(?:found|available|published)/i.test(row.cells[0]!.text)) invalidRows++;
          continue;
        }
        if (row === header || row.cells.some(c => c.header) || /\btableHeader\b/i.test(row.attrs)) continue;
        if (!row.cells.length) continue;
        // Current VTOP adds an empty presentation cell before the last seat number cell.
        if (columns.length === 13 && row.cells.length === 14 && row.cells[12]?.text === '') row.cells.splice(12,1);
        const get = (test: RegExp) => row.cells[index(test)]?.text || '';
        const courseCode = get(/^course\s*code$/i).toUpperCase();
        const dateText = get(/^(?:exam(?:ination)?\s*)?date$/i);
        const examDate = this.normalizeDate(dateText);
        const unpublishedDate = /^(?:[-—]*|not allotted|n\/a)$/i.test(dateText) &&
          !get(/^(?:exam\s*)?session$/i) && !get(/^exam(?:ination)?\s*time$|^time$/i) && !get(/^reporting\s*time$/i);
        if (!/^[A-Z][A-Z0-9-]{3,}$/.test(courseCode) || (!examDate && !unpublishedDate) || row.cells.length !== columns.length) {
          invalidRows++; continue;
        }
        const examType = get(/^exam(?:ination)?\s*type$/i) || section;
        const kind = /final assessment|\bFAT\b/i.test(examType) ? 'fat' :
          /continuous assessment|\bCAT(?=\d|\b)/i.test(examType) ? 'cat' : 'exam';
        const clean = (value: string) => !value || /^(?:[-—]+|n\/a|not allotted|unassigned)$/i.test(value) ? undefined : value;
        const session = get(/^(?:exam\s*)?session$|^fn\/an$/i);
        const time = this.times(get(/^exam(?:ination)?\s*time$|^time$/i) || session);
        const reportingTime = this.times(get(/^reporting\s*time$/i))[0];
        const classId = get(/^class\s*(?:id|nbr|number)$/i) || 'UNSPECIFIED';
        const notice = get(/notice|remarks|status/i);
        exams.push({source:'vtop', courseCode, courseTitle:get(/^course\s*(?:title|name)$/i), classId,
          sourceEventId:`vtop:${courseCode}:${classId}:${(examType || kind).toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
          kind, title:`${courseCode} ${examType || 'Examination'}`, slot:clean(get(/^slot$/i)), examDate,
          examTime:time[0], examEndTime:time[1], reportingTime, examSession:clean(session),
          venue:clean(get(/^venue$|hall|room/i))?.toUpperCase(), seatNo:clean(get(/^seat\s*(?:no\.?|number)$/i))?.toUpperCase(),
          seatLocation:clean(get(/^seat\s*loc/i)), timezone:'Asia/Kolkata',
          cancellationNotice:/\bcancell?ed\b/i.test(notice) ? notice : undefined,
        });
      }
    }
    const explicitlyEmpty = /no\s+(?:(?:exam(?:ination)?\s+)?(?:schedule|records?|data)|examinations?)\s+(?:found|available|published)|\bexamination\s+schedule\s+details\s+not\s+found\b/i.test(this.text(html));
    const emptyScheduleContext = /exam(?:ination)?\s*schedule|no\s+examinations?\b/i.test(this.text(html));
    if (!recognized && !(explicitlyEmpty && emptyScheduleContext)) return fail('Unrecognized examination schedule structure.');
    if (invalidRows) warnings.push(`${invalidRows} schedule rows could not be verified.`);
    return {success: invalidRows === 0 || exams.length > 0, exams, isPartial:invalidRows > 0, warnings, examinationType:exams[0]?.kind === 'cat' ? 'cat' : exams[0]?.kind === 'fat' ? 'fat' : undefined};
  }
}
