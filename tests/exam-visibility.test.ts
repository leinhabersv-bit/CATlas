import {describe,it,expect} from 'vitest';
import {isVisibleOfficialExam,isRecentPastExam,getExamTiming,publishedExamSession} from '../src/domain/examVisibility.js';
const official=(startsOn?:string)=>({origin:'vtop' as const,startsOn});
describe('Official examination visibility',()=>{
  const now=new Date('2026-11-20T18:30:00Z'); // November 21 in India
  it('shows future exams and the previous calendar month, including the boundary',()=>{
    expect(isVisibleOfficialExam(official('2026-12-12'),now)).toBe(true);
    expect(isVisibleOfficialExam(official('2026-11-21'),now)).toBe(true);
    expect(isVisibleOfficialExam(official('2026-10-21'),now)).toBe(true);
    expect(isVisibleOfficialExam(official('2026-10-20'),now)).toBe(true);
  });
  it('excludes undated timetable placeholders from the active exam calendar',()=>{
    expect(isVisibleOfficialExam(official(),now)).toBe(false);
  });
  it('uses a calendar-month boundary safely at month-end',()=>{
    expect(isVisibleOfficialExam(official('2027-02-28'),new Date('2027-03-31T05:00:00Z'))).toBe(true);
    expect(isVisibleOfficialExam(official('2027-02-27'),new Date('2027-03-31T05:00:00Z'))).toBe(true);
  });
  it('leaves other academic source kinds unchanged',()=>{
    expect(isVisibleOfficialExam({origin:'lms',startsOn:undefined},now)).toBe(true);
  });
  it('separates upcoming, active, completed-today and past exams using India time',()=>{
    const event={origin:'vtop',startsOn:'2026-11-21',startsAt:'09:30',endsAt:'12:30'};
    expect(getExamTiming(event,new Date('2026-11-21T03:00:00Z'))).toBe('upcoming');
    expect(getExamTiming(event,new Date('2026-11-21T05:00:00Z'))).toBe('active');
    expect(getExamTiming(event,new Date('2026-11-21T07:00:00Z'))).toBe('completed');
    expect(getExamTiming(event,new Date('2026-11-22T05:00:00Z'))).toBe('past');
  });
  it('does not invent an active or completed time when the source clock fields are missing',()=>{
    expect(getExamTiming({origin:'vtop',startsOn:'2026-11-21'},now)).toBe('today');
  });
  it('uses the official FN/AN session value and preserves missing information',()=>{
    expect(publishedExamSession('FN')).toBe('Forenoon (FN)');
    expect(publishedExamSession('AN')).toBe('Afternoon (AN)');
    expect(publishedExamSession()).toBe('Not published');
  });
  it('filters recent past exams to 1 calendar month back with safe month-end and year rollover handling',()=>{
    expect(isRecentPastExam(official('2026-10-21'),now)).toBe(true);
    expect(isRecentPastExam(official('2026-10-20'),now)).toBe(false);
    expect(isRecentPastExam(official('2027-02-28'),new Date('2027-03-31T05:00:00Z'))).toBe(true);
    expect(isRecentPastExam(official('2027-02-27'),new Date('2027-03-31T05:00:00Z'))).toBe(false);
    expect(isRecentPastExam(official('2025-12-15'),new Date('2026-01-15T05:00:00Z'))).toBe(true);
    expect(isRecentPastExam(official('2026-11-22'),now)).toBe(false);
    expect(isRecentPastExam({origin:'vtop',startsOn:'2026-11-21',startsAt:'09:30',endsAt:'12:30'},new Date('2026-11-21T05:00:00Z'))).toBe(false);
    expect(isRecentPastExam({origin:'vtop',startsOn:'2026-11-21',startsAt:'09:30',endsAt:'12:30'},new Date('2026-11-21T07:00:00Z'))).toBe(true);
  });
});
