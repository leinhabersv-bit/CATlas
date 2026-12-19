import { afterEach, describe, it, expect, vi } from 'vitest';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import {
  DEFAULT_CALENDAR_GROUPS,
  mergeCalendarGroups,
  VtopAcademicCalendarConnector,
  parseAcademicCalendarHtml,
  parseCalendarClassGroups,
  resolveCalendarClassGroup,
  semesterCalendarMonths,
} from '../src/connectors/vtop/academicCalendarConnector.js';
import { VtopConnector } from '../src/connectors/vtop/vtopConnector.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('VTOP Academic Calendar Connector', () => {
  it('derives semester months accurately for Fall, Winter, and Summer semester IDs', () => {
    expect(semesterCalendarMonths('CH20252601')).toEqual([
      '01-JUL-2025',
      '01-AUG-2025',
      '01-SEP-2025',
      '01-OCT-2025',
      '01-NOV-2025',
      '01-DEC-2025',
    ]);
    expect(semesterCalendarMonths('CH20252605')).toEqual([
      '01-DEC-2025',
      '01-JAN-2026',
      '01-FEB-2026',
      '01-MAR-2026',
      '01-APR-2026',
      '01-MAY-2026',
    ]);
    expect(semesterCalendarMonths('CH20252607')).toEqual([
      '01-MAY-2026',
      '01-JUN-2026',
      '01-JUL-2026',
    ]);
  });

  it('resolves classGroupId using UniCC rules', () => {
    expect(resolveCalendarClassGroup('CH20252605')).toBe('ALL');
    expect(resolveCalendarClassGroup('CH20252605', 'ALL02')).toBe('ALL02');
    expect(resolveCalendarClassGroup('CH20252605', 'INVALID')).toBe('ALL');
    expect(resolveCalendarClassGroup('CH20252607', 'ALL02')).toBe('ALL');
  });

  it('parses VTOP calendar-table HTML into holidays, instructional days, and exam milestones', () => {
    const html = `
      <div>
        <h4>DECEMBER 2026</h4>
        <table class="calendar-table">
          <tbody>
            <tr>
              <td>
                <span>2</span>
                <span style="color: #008000">Instructional Day</span>
              </td>
              <td>
                <span>25</span>
                <span style="color: #B22222">Christmas Holiday (General)</span>
              </td>
              <td>
                <span>14</span>
                <span style="color: #1E40AF">CAT - I (B.Tech)</span>
              </td>
              <td>
                <span>35</span>
                <span>Invalid Day</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
    const entries = parseAcademicCalendarHtml(html, 'CH20262705', '01-DEC-2026');
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      date: '2026-12-02',
      title: 'Instructional Day',
      type: 'instructional',
      category: 'General',
      semesterId: 'CH20262705',
    });
    expect(entries[1]).toMatchObject({
      date: '2026-12-14',
      title: 'CAT - I (B.Tech)',
      type: 'exam',
      category: 'B.Tech',
    });
    expect(entries[2]).toMatchObject({
      date: '2026-12-25',
      title: 'Christmas Holiday (General)',
      type: 'holiday',
      category: 'General',
    });
  });

  it('fetches all months via /vtop/processViewCalendar and survives individual month failures', async () => {
    const connector = new VtopAcademicCalendarConnector();
    const post = vi.fn(async (_path: string, body: string) => {
      const params = new URLSearchParams(body);
      const calDate = params.get('calDate');
      if (calDate === '01-JAN-2027') throw new Error('Temporary 500');
      if (calDate === '01-DEC-2026') {
        return `<h4>DECEMBER 2026</h4><table class="calendar-table"><tbody><tr><td><span>25</span><span>Holiday</span></td></tr></tbody></table>`;
      }
      if (calDate === '01-FEB-2027') {
        return `<h4>FEBRUARY 2027</h4><table class="calendar-table"><tbody><tr><td><span>10</span><span>Instructional Day</span></td></tr></tbody></table>`;
      }
      return `<h4>${calDate}</h4><table class="calendar-table"><tbody></tbody></table>`;
    });

    const entries = await connector.fetchSemesterCalendar(post, {
      semesterId: 'CH20262705',
      authorizedId: '24BCE1234',
      csrfToken: 'csrf-token',
    });

    expect(post).toHaveBeenCalledTimes(6);
    expect(entries.map(e => `${e.date}:${e.type}`)).toEqual([
      '2026-12-25:holiday',
      '2027-02-10:instructional',
    ]);
  });

  it('parses VTOP Academic Calendar classGroupId options (General Semester, Flexible, Research, etc.)', () => {
    const html = `
      <select name="classGroupId" id="classGroupId">
        <option value="">-- Choose --</option>
        <option value="ALL">General Semester</option>
        <option value="ALL02">General Flexible</option>
        <option value="ALL05">General Open Elective</option>
        <option value="RS">Research</option>
      </select>
    `;
    expect(parseCalendarClassGroups(html)).toEqual([
      { id: 'ALL', label: 'General Semester' },
      { id: 'ALL02', label: 'General Flexible' },
      { id: 'ALL05', label: 'General Open Elective' },
      { id: 'RS', label: 'Research' },
    ]);
  });

  it('persists academicCalendar across VtopConnector exportState and restoreState', () => {
    const first = new VtopConnector();
    const exported = {
      ...first.exportState(),
      academicCalendar: [
        {
          id: 'vtop:acal:CH20262705:2026-12-25:holiday',
          date: '2026-12-25',
          title: 'Holiday',
          type: 'holiday' as const,
          category: 'General',
          semesterId: 'CH20262705',
        },
      ],
    };
    const second = new VtopConnector();
    second.restoreState(exported);
    expect(second.getAcademicCalendar()).toEqual(exported.academicCalendar);
  });

  it('parses VTOP real 2-span December 2026 cells with detail, category, and no_instructional type without tbody', () => {
    const html = `
      <h4>DECEMBER 2026</h4>
      <table class="calendar-table">
        <tr>
          <td>
            <span>2</span>
            <span style="color:#008000">Instructional Day</span>
            <span style="color:#B22222">(FID/ Working Day/ Add or Drop)</span>
          </td>
          <td>
            <span>5</span>
            <span>No Instructional Day</span>
          </td>
          <td>
            <span>12</span>
            <span>Instructional Day</span>
            <span>(Working Day/ Monday Day Order)</span>
          </td>
          <td>
            <span>20</span>
            <span>Holiday</span>
            <span>(Winter Vacation)</span>
          </td>
        </tr>
      </table>
    `;
    const entries = parseAcademicCalendarHtml(html, 'CH20262705', '01-DEC-2026', 'ALL');
    expect(entries).toHaveLength(4);
    expect(entries[0]).toMatchObject({
      date: '2026-12-02',
      title: 'Instructional Day',
      detail: '(FID/ Working Day/ Add or Drop)',
      category: 'FID/ Working Day/ Add or Drop',
      type: 'instructional',
    });
    expect(entries[1]).toMatchObject({
      date: '2026-12-05',
      title: 'No Instructional Day',
      category: 'General',
      type: 'no_instructional',
    });
    expect(entries[1]?.detail).toBeUndefined();
    expect(entries[2]).toMatchObject({
      date: '2026-12-12',
      title: 'Instructional Day',
      detail: '(Working Day/ Monday Day Order)',
      category: 'Working Day/ Monday Day Order',
      type: 'instructional',
    });
    expect(entries[3]).toMatchObject({
      date: '2026-12-20',
      title: 'Holiday',
      detail: '(Winter Vacation)',
      category: 'Winter Vacation',
      type: 'holiday',
    });
  });

  it('resolves all 8 official DEFAULT_CALENDAR_GROUPS via resolveCalendarClassGroup', () => {
    expect(DEFAULT_CALENDAR_GROUPS.map(g => g.id)).toEqual([
      'ALL', 'ALL02', 'ALL03', 'ALL05', 'ALL06', 'ALL08', 'ALL11', 'WEI',
    ]);
    for (const group of DEFAULT_CALENDAR_GROUPS) {
      expect(resolveCalendarClassGroup('CH20262705', group.id)).toBe(group.id);
    }
    expect(resolveCalendarClassGroup('CH20262707', 'ALL08')).toBe('ALL');
    expect(resolveCalendarClassGroup('CH20262705', 'UNKNOWN')).toBe('ALL');
  });

  it('auto-discovers CH20262705 from CalendarPreview when syncAcademicCalendar has discoverSemesterIfMissing = true', async () => {
    vi.spyOn(https, 'request').mockImplementation(((options: any, callback: any) => {
      const request = new EventEmitter() as any;
      let body = '';
      request.write = (chunk: string) => { body += chunk; };
      request.destroy = vi.fn();
      request.end = () => {
        const path = String(options?.path || '');
        const params = new URLSearchParams(body);
        let replyBody = '';
        if (path === '/vtop/academics/common/CalendarPreview') {
          replyBody = `
            <select name="semesterSubId">
              <option value="CH20262701">Fall Semester 2026-27</option>
              <option value="CH20262705" selected>Winter Semester 2026-27</option>
            </select>
            <select name="classGroupId">
              <option value="ALL">General Semester</option>
              <option value="ALL02">General Flexible</option>
              <option value="WEI">Weekend Intra Semester</option>
            </select>
          `;
        } else if (path === '/vtop/get/dashboard/current/semester/course/details') {
          replyBody = '<div class="card-header">Current Semester Course Registration Details - WINSEM2026-27</div>';
        } else if (path === '/vtop/processViewCalendar') {
          const calDate = params.get('calDate');
          const semSubId = params.get('semSubId');
          if (semSubId === 'CH20262705' && calDate === '01-DEC-2026') {
            replyBody = `
              <h4>DECEMBER 2026</h4>
              <table class="calendar-table">
                <tr><td><span>2</span><span>Instructional Day</span><span>(FID/ Working Day/ Add or Drop)</span></td></tr>
              </table>
            `;
          } else {
            replyBody = `<h4>${calDate}</h4><table class="calendar-table"></table>`;
          }
        }
        const response = new EventEmitter() as any;
        response.statusCode = 200;
        response.headers = {};
        callback(response);
        if (replyBody) response.emit('data', Buffer.from(replyBody));
        response.emit('end');
      };
      return request;
    }) as any);

    const connector = new VtopConnector();
    const session = {
      source: 'vtop' as const,
      cookies: 'JSESSIONID=test-session',
      authorizedId: '24BCE1234',
      csrfToken: 'csrf-123',
      createdAt: new Date().toISOString(),
    };
    connector.setSession(session, false, true);
    const result = await connector.syncAcademicCalendar(connector.getSession()!, 8000, 'ALL', true);
    expect(result.groupId).toBe('ALL');
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({
      date: '2026-12-02',
      title: 'Instructional Day',
      detail: '(FID/ Working Day/ Add or Drop)',
      type: 'instructional',
      semesterId: 'CH20262705',
    });
    expect(connector.getStatusReport().semesterId).toBe('CH20262705');
    expect(connector.getAcademicCalendar()).toHaveLength(1);
  });

  it('returns all 8 VTOP groups when CalendarPreview only contains All Groups and preserves custom groups', async () => {
    const connector = new VtopAcademicCalendarConnector();
    const singleGroupHtml = `
      <select name="classGroupId" id="classGroupId">
        <option value="ALL">All Groups</option>
      </select>
    `;
    const singleMeta = await connector.discoverPreviewMetadata(async () => singleGroupHtml, {
      authorizedId: '24BCE1234',
      csrfToken: 'csrf-token',
    });
    expect(singleMeta.groups).toEqual(DEFAULT_CALENDAR_GROUPS);

    const withCustomHtml = `
      <select name="classGroupId" id="classGroupId">
        <option value="ALL">General Semester</option>
        <option value="ALL02">General Flexible (Updated)</option>
        <option value="RS">Research</option>
      </select>
    `;
    const customMeta = await connector.discoverPreviewMetadata(async () => withCustomHtml, {
      authorizedId: '24BCE1234',
      csrfToken: 'csrf-token',
    });
    expect(customMeta.groups.map(g => g.id)).toEqual([
      'ALL', 'ALL02', 'RS', 'ALL03', 'ALL05', 'ALL06', 'ALL08', 'ALL11', 'WEI',
    ]);
    expect(customMeta.groups.find(g => g.id === 'ALL02')?.label).toBe('General Flexible (Updated)');
    expect(customMeta.groups.find(g => g.id === 'RS')?.label).toBe('Research');

    expect(mergeCalendarGroups([{ id: 'all', label: 'ALL' }])).toEqual(DEFAULT_CALENDAR_GROUPS);
    expect(mergeCalendarGroups([{ id: 'ALL02', label: 'General Flexible (Updated)' }]).find(g => g.id === 'ALL02')?.label).toBe('General Flexible (Updated)');
  });

  it('scans headings h1..h5 for month/year, throws when all months fail, and preserves cached calendar on error', async () => {
    const html = `
      <h4>Academic Calendar</h4>
      <h3>DECEMBER 2026</h3>
      <table class="calendar-table">
        <tr><td><span>2</span><span>Instructional Day</span></td></tr>
      </table>
    `;
    const parsed = parseAcademicCalendarHtml(html, 'CH20262705');
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.date).toBe('2026-12-02');

    const calConnector = new VtopAcademicCalendarConnector();
    await expect(
      calConnector.fetchSemesterCalendar(async () => {
        throw Object.assign(new Error('Upstream 500'), { code: 'UPSTREAM_5XX' });
      }, {
        semesterId: 'CH20262705',
        authorizedId: '24BCE1234',
        csrfToken: 'csrf-token',
      })
    ).rejects.toThrow('Upstream 500');

    const vtop = new VtopConnector();
    vtop.setSession({
      source: 'vtop',
      cookies: 'JSESSIONID=test-session',
      authorizedId: '24BCE1234',
      csrfToken: 'csrf-123',
      createdAt: new Date().toISOString(),
    }, false, true);
    const seedState = vtop.exportState();
    vtop.restoreState({
      ...seedState,
      academicCalendar: parsed,
      academicCalendarGroups: DEFAULT_CALENDAR_GROUPS,
      academicCalendarByGroup: { ALL: parsed },
      report: { ...seedState.report, semesterId: 'CH20262705' },
    });
    vi.spyOn((vtop as any).calendarConnector, 'fetchSemesterCalendar').mockRejectedValueOnce(new Error('Calendar outage'));
    await expect(vtop.syncAcademicCalendar(vtop.getSession()!, 8000, 'ALL')).rejects.toThrow('Calendar outage');
    expect(vtop.getAcademicCalendarByGroup().ALL).toHaveLength(1);
  });

  it('syncs all calendar tracks into byGroup for default sync and __ALL_GROUPS__ while reusing cached primary', async () => {
    const requestedGroups: string[] = [];
    vi.spyOn(https, 'request').mockImplementation(((options: any, callback: any) => {
      const request = new EventEmitter() as any;
      let body = '';
      request.write = (chunk: string) => { body += chunk; };
      request.destroy = vi.fn();
      request.end = () => {
        const path = String(options?.path || '');
        const params = new URLSearchParams(body);
        let replyBody = '';
        if (path === '/vtop/academics/common/CalendarPreview') {
          replyBody = `
            <select name="semesterSubId">
              <option value="CH20262705" selected>Winter Semester 2026-27</option>
            </select>
            <select name="classGroupId">
              <option value="ALL">General Semester</option>
              <option value="ALL02">General Flexible</option>
              <option value="WEI">Weekend Intra Semester</option>
            </select>
          `;
        } else if (path === '/vtop/processViewCalendar') {
          const calDate = params.get('calDate');
          const classGroupId = params.get('classGroupId') || 'ALL';
          requestedGroups.push(classGroupId);
          if (calDate === '01-DEC-2026') {
            replyBody = `
              <h4>DECEMBER 2026</h4>
              <table class="calendar-table">
                <tr><td><span>2</span><span>${classGroupId} Instructional Day</span></td></tr>
              </table>
            `;
          } else {
            replyBody = `<h4>${calDate}</h4><table class="calendar-table"></table>`;
          }
        }
        const response = new EventEmitter() as any;
        response.statusCode = 200;
        response.headers = {};
        callback(response);
        if (replyBody) response.emit('data', Buffer.from(replyBody));
        response.emit('end');
      };
      return request;
    }) as any);

    const vtop = new VtopConnector();
    vtop.setSession({
      source: 'vtop',
      cookies: 'JSESSIONID=test-session',
      authorizedId: '24BCE1234',
      csrfToken: 'csrf-123',
      createdAt: new Date().toISOString(),
    }, false, true);

    const defaultResult = await vtop.syncAcademicCalendar(vtop.getSession()!, 15000, undefined, true);
    expect(defaultResult.groupId).toBe('ALL');
    expect(Object.keys(defaultResult.byGroup)).toEqual(
      expect.arrayContaining(['ALL', 'ALL02', 'ALL03', 'ALL05', 'ALL06', 'ALL08', 'ALL11', 'WEI'])
    );
    expect(defaultResult.byGroup.ALL?.[0]?.title).toBe('ALL Instructional Day');
    expect(defaultResult.byGroup.ALL02?.[0]?.title).toBe('ALL02 Instructional Day');
    expect(defaultResult.byGroup.WEI?.[0]?.title).toBe('WEI Instructional Day');

    // Now test __ALL_GROUPS__ reusing cached primary group (ALL) when only ALL is populated
    const cachedAll = defaultResult.byGroup.ALL!;
    const vtopPartial = new VtopConnector();
    vtopPartial.setSession({
      source: 'vtop',
      cookies: 'JSESSIONID=test-session',
      authorizedId: '24BCE1234',
      csrfToken: 'csrf-123',
      createdAt: new Date().toISOString(),
    }, false, true);
    const seed = vtopPartial.exportState();
    vtopPartial.restoreState({
      ...seed,
      academicCalendar: cachedAll,
      academicCalendarGroups: DEFAULT_CALENDAR_GROUPS,
      academicCalendarByGroup: { ALL: cachedAll },
      report: { ...seed.report, semesterId: 'CH20262705' },
    });
    requestedGroups.length = 0;
    const allGroupsResult = await vtopPartial.syncAcademicCalendar(vtopPartial.getSession()!, 15000, '__ALL_GROUPS__');
    expect(requestedGroups).not.toContain('ALL');
    expect(requestedGroups).toContain('ALL02');
    expect(requestedGroups).toContain('WEI');
    expect(allGroupsResult.byGroup.ALL).toHaveLength(1);
    expect(allGroupsResult.byGroup.ALL02?.[0]?.title).toBe('ALL02 Instructional Day');
    expect(allGroupsResult.byGroup.WEI?.[0]?.title).toBe('WEI Instructional Day');
  });
});
