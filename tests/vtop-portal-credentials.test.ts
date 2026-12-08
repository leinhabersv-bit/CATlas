import {describe,it,expect} from 'vitest';
import {parsePortalAccount,readPortalAccounts} from '../src/connectors/vtop/vtopPortalCredentials.js';
const row=(account:string,url:string,password='synthetic&amp;pass')=>`<tr class="tableContent"><td>${account}</td><td>SYNTHETIC</td><td>${password}</td><td>${url}</td><td colspan="2"></td></tr>`;
const page=(rows:string)=>`<table class="customTable"><tr class="tableHeader"><td>Account</td><td>User Name</td><td>Default Credentials</td><td>URL</td><td>Venue&amp;Date</td><td>Seat Location</td></tr>${rows}</table>`;
describe('Private VTOP-published account selection, fictional credentials only',()=>{
  it('extracts LMS credentials from named columns and preserves exact decoded password characters',()=>{
    expect(parsePortalAccount(page(row('LMS','http://lms.vit.ac.in')), 'lms')).toEqual({username:'SYNTHETIC',password:'synthetic&pass',host:'lms.vit.ac.in'});
    expect(parsePortalAccount(page(row('LMS','https://lms.vit.ac.in','has  two&#32;spaces')), 'lms').password).toBe('has  two spaces');
  });
  it('matches VTOP Moodle LMS label variations in readPortalAccounts',()=>{
    expect(readPortalAccounts(page(row('Moodle LMS','https://lms.vit.ac.in')),'lms')).toEqual([{label:'Moodle LMS',username:'SYNTHETIC',password:'synthetic&pass',host:'lms.vit.ac.in'}]);
    expect(readPortalAccounts(page(row('Moodle LMS (Main)','https://lms.vit.ac.in')),'lms')).toEqual([{label:'Moodle LMS (Main)',username:'SYNTHETIC',password:'synthetic&pass',host:'lms.vit.ac.in'}]);
  });
  it('discovers the current semester VITOL host without using an unrelated special-course account',()=>{
    const html=page(row('VITOL-Fall Sem-2026-2027','https://vitolcc1.vit.ac.in')+row('VITOL-FAT-Special course','https://vitolcc2.vit.ac.in'));
    expect(parsePortalAccount(html,'vitol','Fall Semester 2026-27').host).toBe('vitolcc1.vit.ac.in');
    expect(()=>parsePortalAccount(html,'vitol','Winter Semester 2026-27')).toThrow(/No VITOL account is confirmed/);
  });
  it('fails closed for missing, malformed, duplicate, or foreign-host account entries',()=>{
    expect(()=>parsePortalAccount('<html>Maintenance</html>','lms')).toThrow(/unrecognized/);
    expect(()=>parsePortalAccount(page(''),'lms')).toThrow(/did not publish/);
    expect(()=>parsePortalAccount(page(row('LMS','https://foreign.example')),'lms')).toThrow(/allowlist/);
    expect(()=>parsePortalAccount(page(row('LMS','https://lms.vit.ac.in')+row('LMS','https://lms.vit.ac.in')),'lms')).toThrow(/Multiple VITOL accounts match/);
    expect(()=>parsePortalAccount(page(row('LMS','https://lms.vit.ac.in','-')),'lms')).toThrow(/complete credentials/);
  });
  it('supports published anchor links and ignores unrelated account passwords',()=>{
    const html=page(row('Gmail','https://mail.google.com')+row('LMS','<a href="https://lms.vit.ac.in/login/index.php">Open LMS</a>'));
    expect(parsePortalAccount(html,'lms').host).toBe('lms.vit.ac.in');
    expect(parsePortalAccount(page(row('LMS','lms.vit.ac.in')),'lms').host).toBe('lms.vit.ac.in');
  });
  it('matches concatenated WINSEM/FALLSEM labels and skips placeholder rows when a valid candidate exists',()=>{
    const html=page(
      row('VITOL-FALLSEM2025-26','https://vitolcc1.vit.ac.in','-')+
      row('VITOL-WINSEM2025-26','https://vitolcc2.vit.ac.in','valid-pass')+
      row('VITOL-FALLSEM2025-26','https://vitolcc1.vit.ac.in','fall-pass')
    );
    expect(parsePortalAccount(html,'vitol','Winter Semester 2025-26').host).toBe('vitolcc2.vit.ac.in');
    expect(parsePortalAccount(html,'vitol','Fall Semester 2025-26')).toEqual({
      username:'SYNTHETIC',password:'fall-pass',host:'vitolcc1.vit.ac.in',
    });
  });
  it('matches Winter/Summer 2025-26 against single-year 2026 VITOL labels without misclassifying Fall or 2026-27',()=>{
    const html=page(
      row('VITOL Winter 2026','https://vitolcc2.vit.ac.in','winter-pass')+
      row('VITOL Fall 2025','https://vitolcc1.vit.ac.in','fall-pass')
    );
    expect(parsePortalAccount(html,'vitol','Winter Semester 2025-26')).toEqual({
      username:'SYNTHETIC',password:'winter-pass',host:'vitolcc2.vit.ac.in',
    });
    expect(()=>parsePortalAccount(page(row('VITOL Fall 2026','https://vitolcc1.vit.ac.in')),'vitol','Fall Semester 2025-26')).toThrow(/No VITOL account is confirmed/);
    const spans=page(
      row('VITOL-WINSEM2025-26','https://vitolcc1.vit.ac.in','old-pass')+
      row('VITOL-WINSEM2026-27','https://vitolcc2.vit.ac.in','new-pass')
    );
    expect(parsePortalAccount(spans,'vitol','Winter Semester 2025-26').host).toBe('vitolcc1.vit.ac.in');
  });
});
