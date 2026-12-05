import {describe,it,expect,vi,afterEach} from 'vitest';
import {readMicrosoftEmail} from '../src/connectors/vtop/vtopPortalCredentials.js';
import {makePending,verifyState,authorizeUrl,graphUrl,safeLink,exchange,collection,segment} from '../src/connectors/microsoft/client.js';
const config={tenant:'tenant',client:'client',secret:'not-a-real-secret',scopes:['User.Read']};
afterEach(()=>vi.unstubAllGlobals());
describe('Microsoft delegated connector',()=>{
  it('discovers only a unique published Microsoft email, not the password',()=>{
    const html='<table><tr><th>Account</th><th>Username</th><th>Default Credentials</th><th>URL</th></tr><tr><td>Microsoft Teams</td><td>Student@vitstudent.ac.in</td><td>private</td><td>https://teams.microsoft.com</td></tr></table>';
    expect(readMicrosoftEmail(html)).toBe('student@vitstudent.ac.in');expect(readMicrosoftEmail(html.replace('Microsoft Teams','LMS'))).toBeUndefined();
  });
  it('binds OAuth to an allowed callback and expiring state',()=>{
    const p=makePending('student@vitstudent.ac.in','https://catalystcc.pages.dev');
    const url=new URL(authorizeUrl(config,p));
    expect(url.origin).toBe('https://login.microsoftonline.com');expect(url.searchParams.get('login_hint')).toBe(p.email);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');expect(url.searchParams.has('client_secret')).toBe(false);
    expect(verifyState(p,p.state)).toBe(true);expect(verifyState(p,'wrong')).toBe(false);expect(verifyState(p,'é'.repeat(43))).toBe(false);
    expect(verifyState({...p,expires:0},p.state)).toBe(false);
    expect(()=>makePending(p.email,'https://example.com')).toThrow();
  });
  it('rejects untrusted Graph next links and arbitrary external URLs',()=>{
    expect(()=>graphUrl('https://evil.example/v1.0/me')).toThrow();expect(safeLink('javascript:alert(1)')).toBeUndefined();expect(safeLink('https://evil.example/')).toBeUndefined();expect(()=>segment('../me')).toThrow();expect(()=>segment('..')).toThrow();
  });
  it('checks the actual authorized Microsoft email before storing tokens',async()=>{
    const p=makePending('student@vitstudent.ac.in','https://catalystcc.vercel.app');
    const fetchMock=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({access_token:'fake',refresh_token:'fake-refresh',expires_in:3600,scope:'User.Read'}))).mockResolvedValueOnce(new Response(JSON.stringify({id:'a',mail:'different@vitstudent.ac.in'})));
    vi.stubGlobal('fetch',fetchMock);await expect(exchange(config,p,'fake-code')).rejects.toThrow('does not match');
  });
  it('marks bounded lists partial and rejects malformed lists',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({value:[{id:'1'}],'@odata.nextLink':'https://graph.microsoft.com/v1.0/me/joinedTeams?$skip=1'}))));
    expect(await collection('fake','me/joinedTeams',1)).toEqual({items:[{id:'1'}],partial:true});
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(new Response('{}')));
    await expect(collection('fake','me/joinedTeams')).rejects.toThrow('unexpected list');
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({value:[null]}))));
    await expect(collection('fake','me/joinedTeams')).rejects.toThrow('unexpected list');
  });
});
