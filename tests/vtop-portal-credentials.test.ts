import {describe,it,expect} from 'vitest';
import {parsePortalAccount} from '../src/connectors/vtop/vtopPortalCredentials.js';
const row=(account:string,url:string,password='synthetic&amp;pass')=>`<tr class="tableContent"><td>${account}</td><td>SYNTHETIC</td><td>${password}</td><td>${url}</td><td colspan="2"></td></tr>`;
const page=(rows:string)=>`<table class="customTable"><tr class="tableHeader"><td>Account</td><td>User Name</td><td>Default Credentials</td><td>URL</td><td>Venue&amp;Date</td><td>Seat Location</td></tr>${rows}</table>`;
describe('Private VTOP-published account selection, fictional credentials only',()=>{
  it('extracts LMS credentials from named columns and preserves exact decoded password characters',()=>{
    expect(parsePortalAccount(page(row('LMS','https://lms.vit.ac.in')), 'lms')).toEqual({username:'SYNTHETIC',password:'synthetic&pass',host:'lms.vit.ac.in'});
    expect(parsePortalAccount(page(row('LMS','https://lms.vit.ac.in','has  two&#32;spaces')), 'lms').password).toBe('has  two spaces');
    expect(parsePortalAccount(page(row('LMS','https://lms.vit.ac.in','<span title="1 > 0">pw&lt;span&gt;1&amp;2</span>')), 'lms').password).toBe('pw<span>1&2');
    expect(parsePortalAccount(page(row('LMS','https://lms.vit.ac.in','<span>pw<123>ok</span>')), 'lms').password).toBe('pw<123>ok');
  });
  it('discovers the current semester VITOL host without using an unrelated special-course account',()=>{
    const html=page(row('VITOL-Fall Sem-2026-2027','https://vitolcc1.vit.ac.in')+row('VITOL-FAT-Special course','https://vitolcc2.vit.ac.in'));
    expect(parsePortalAccount(html,'vitol','Fall Semester 2026-27').host).toBe('vitolcc1.vit.ac.in');
    expect(()=>parsePortalAccount(html,'vitol','Winter Semester 2026-27')).toThrow(/ambiguous/);
  });
  it('matches VITOL accounts using underscore separators and Winter academic-year labels',()=>{
    const underscoreHtml=page(row('VITOL_FALL_2025','https://vitolcc1.vit.ac.in')+row('VITOL_FALL_2024','https://vitolcc2.vit.ac.in'));
    expect(parsePortalAccount(underscoreHtml,'vitol','Fall Semester 2025-26').host).toBe('vitolcc1.vit.ac.in');
    const winterHtml=page(row('VITOL Winter 2026','https://vitolcc1.vit.ac.in')+row('VITOL Winter 2025','https://vitolcc2.vit.ac.in'));
    expect(parsePortalAccount(winterHtml,'vitol','Winter Semester 2025-26').host).toBe('vitolcc1.vit.ac.in');
  });
  it('fails closed for missing, malformed, duplicate, non-https, or foreign-host account entries',()=>{
    expect(()=>parsePortalAccount('<html>Maintenance</html>','lms')).toThrow(/unrecognized/);
    expect(()=>parsePortalAccount(page(''),'lms')).toThrow(/did not publish/);
    expect(()=>parsePortalAccount(page(row('LMS','http://lms.vit.ac.in')),'lms')).toThrow(/allowlist/);
    expect(()=>parsePortalAccount(page(row('LMS','https://foreign.example')),'lms')).toThrow(/allowlist/);
    expect(()=>parsePortalAccount(page(row('LMS','https://lms.vit.ac.in')+row('LMS','https://lms.vit.ac.in')),'lms')).toThrow(/ambiguous/);
    expect(()=>parsePortalAccount(page(row('LMS','https://lms.vit.ac.in','-')),'lms')).toThrow(/complete credentials/);
  });
  it('supports published anchor links and ignores unrelated account passwords',()=>{
    const html=page(row('Gmail','https://mail.google.com')+row('LMS','<a href="https://lms.vit.ac.in/login/index.php">Open LMS</a>'));
    expect(parsePortalAccount(html,'lms').host).toBe('lms.vit.ac.in');
    expect(parsePortalAccount(page(row('LMS','lms.vit.ac.in')),'lms').host).toBe('lms.vit.ac.in');
  });
  it('handles outer wrapper tables and nested tables inside credential cells without truncation', () => {
    const nested = `<table class="layout"><tr><td>${page(
      `<tr class="tableContent"><td><table><tr><td>LMS</td></tr></table></td><td>SYNTHETIC</td><td>nested-pass</td><td>https://lms.vit.ac.in</td><td colspan="2"></td></tr>`
    )}</td></tr></table>`;
    expect(parsePortalAccount(nested, 'lms')).toEqual({
      username: 'SYNTHETIC',
      password: 'nested-pass',
      host: 'lms.vit.ac.in',
    });
  });
});
