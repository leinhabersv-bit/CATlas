import { describe, it, expect, vi } from 'vitest';
import { VtopParser } from '../src/connectors/vtop/vtopParser.js';
import { VtopConnector } from '../src/connectors/vtop/vtopConnector.js';
import { extractAuthorizedIDX } from '../src/connectors/vtop/vtopAuth.js';
import { AcademicEventRepository } from '../src/persistence/repository.js';
import { EventNormalizer } from '../src/adapters/normalizer.js';

describe('VTOP repair guards (fictional data only)', () => {
  it('extracts server-issued hidden authorized fields regardless of attribute ordering', () => {
    expect(extractAuthorizedIDX('<input value="abc" id="authorizedID"/>')).toBe('abc');
    expect(extractAuthorizedIDX("<input name='authorizedIDX' type='hidden' value='xyz'/> ")).toBe('xyz');
    expect(extractAuthorizedIDX('<input name="username" value="student"/>')).toBeNull();
    expect(extractAuthorizedIDX('<input name="authorizedIDX" value="yes"/><input id="authorizedID" value="24BCE1111"/>')).toBe('24BCE1111');
  });

  it('rejects login/error page HTML instead of treating it as a published empty timetable', () => {
    expect(VtopParser.parseExamHtml('<html><title>Login</title><form>Sign in</form></html>').success).toBe(false);
    expect(VtopParser.parseExamHtml('<html>Unexpected server template</html>').success).toBe(false);
  });

  it('accepts a recognizable explicitly empty schedule without inventing exams', () => {
    const parsed = VtopParser.parseExamHtml('<table class="customTable"><tr><th>Course Code</th><th>Exam Date</th></tr></table>');
    expect(parsed.success).toBe(true);
    expect(parsed.exams).toEqual([]);
  });

  it('does not fake exam times solely from FN/AN session labels', () => {
    const parsed = VtopParser.parseExamHtml(`
      <table class="customTable">
        <tr class="tableContent"><td>1</td><td>BPHY101</td><td>Physics</td><td>3</td>
        <td>CH2001</td><td>A1</td><td>26-Nov-2026</td><td>FN</td>
        <td>-</td><td>-</td><td>-</td><td>-</td><td>-</td></tr>
      </table>
    `);
    expect(parsed.exams).toHaveLength(1);
    expect(parsed.exams[0]?.examTime).toBeUndefined();
    expect(parsed.exams[0]?.reportingTime).toBeUndefined();
  });

  it('returns a parser error rather than reporting a successful zero-event sync', async () => {
    const connector = new VtopConnector();
    connector.setSession({
      source: 'vtop', cookies: 'JSESSIONID=fakefixture',
      authorizedId: 'server-field', csrfToken: 'csrf-fixture',
      createdAt: new Date().toISOString(),
    });
    vi.spyOn(connector as any, 'fetchLiveExamSchedule').mockResolvedValue('<html>Unexpected response</html>');
    const result = await connector.sync({ studentId: 'STUDENT_A' });
    expect(result.success).toBe(false);
    expect(result.errorClassification).toBe('PARSER_ERROR');
  });

  it('keeps owner-owned academic records isolated', () => {
    const repo = new AcademicEventRepository();
    const common = { source:'vtop', sourceEventId:'same-exam', courseCode:'BPHY101', classId:'CH01', examDate:'2026-11-26' };
    repo.saveEvent(EventNormalizer.normalizeExam(common, 'STUDENT_A'));
    repo.saveEvent(EventNormalizer.normalizeExam(common, 'STUDENT_B'));
    expect(repo.getAllEvents('STUDENT_A')).toHaveLength(1);
    expect(repo.getAllEvents('STUDENT_B')).toHaveLength(1);
    expect(repo.getBySourceEventId('same-exam', 'STUDENT_C')).toBeUndefined();
  });
});
