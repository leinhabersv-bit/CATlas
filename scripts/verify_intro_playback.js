import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const outDir = path.resolve('docs', 'screenshots');
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

console.log('Testing live intro playback...');
const targetUrl = 'http://localhost:5173/?intro=true';

// Take screenshot after 1.5s
execFileSync(chromePath, [
  '--headless=new',
  '--disable-gpu',
  '--window-size=1280,800',
  `--screenshot=${path.join(outDir, 'intro_playing_anim.png')}`,
  targetUrl
]);

console.log('Captured intro_playing_anim.png');
