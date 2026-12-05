import { describe, it, expect, vi } from 'vitest';
import {
  VtopAcademicCalendarConnector,
  parseAcademicCalendarHtml,
  parseCalendarClassGroups,
  resolveCalendarClassGroup,
  semesterCalendarMonths,
} from '../src/connectors/vtop/academicCalendarConnector.js';
import { VtopConnector } from '../src/connectors/vtop/vtopConnector.js';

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
});
