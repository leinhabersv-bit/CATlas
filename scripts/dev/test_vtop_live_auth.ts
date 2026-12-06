// Credentialed verification is attended through the local application only.
// Never print upstream tokens, cookies, or CAPTCHA answers.
import { initVtopSession, sessionMap } from '../../src/connectors/vtop/vtopAuth.js';
try {
  const result = await initVtopSession();
  console.log(JSON.stringify({challengeLoaded:!!result.captchaImage, tlsVerification:true, credentialsSubmitted:false}));
  sessionMap.delete(result.sessionId);
} catch {
  console.error('Public VTOP challenge could not be loaded. Use the local application for attended diagnostics.');
  process.exitCode = 1;
}
