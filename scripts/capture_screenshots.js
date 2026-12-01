import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const outDir = path.resolve('docs', 'screenshots');
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

const targets = [
  { name: '01_desktop_dashboard_dark.png', url: 'http://localhost:3000/dashboard', width: 1280, height: 800 },
  { name: '02_desktop_calendar_dark.png', url: 'http://localhost:3000/calendar', width: 1280, height: 800 },
  { name: '03_desktop_updates_dark.png', url: 'http://localhost:3000/updates', width: 1280, height: 800 },
  { name: '04_desktop_rooms_dark.png', url: 'http://localhost:3000/rooms', width: 1280, height: 800 },
  { name: '05_tablet_dashboard_dark.png', url: 'http://localhost:3000/dashboard', width: 768, height: 1024 },
  { name: '06_tablet_calendar_dark.png', url: 'http://localhost:3000/calendar', width: 768, height: 1024 },
  { name: '07_mobile_landing_dark.png', url: 'http://localhost:3000/landing', width: 390, height: 844 },
  { name: '08_mobile_dashboard_dark.png', url: 'http://localhost:3000/dashboard', width: 390, height: 844 },
  { name: '09_mobile_exam_seating_dark.png', url: 'http://localhost:3000/exams/vtop_bmat101_cat2', width: 390, height: 844 },
  { name: '10_mobile_updates_dark.png', url: 'http://localhost:3000/updates', width: 390, height: 844 },
  { name: '11_mobile_sources_dark.png', url: 'http://localhost:3000/sources', width: 390, height: 844 },
  { name: '12_mobile_room_detail_dark.png', url: 'http://localhost:3000/rooms/cse-a-2026', width: 390, height: 844 },
  { name: '13_mobile_settings_dark.png', url: 'http://localhost:3000/settings', width: 390, height: 844 },
  { name: '14_desktop_dashboard_light.png', url: 'http://localhost:3000/dashboard?theme=light', width: 1280, height: 800 },
  { name: '15_mobile_dashboard_light.png', url: 'http://localhost:3000/dashboard?theme=light', width: 390, height: 844 },
];

console.log(`Starting capture of ${targets.length} viewports/screens...`);
for (const t of targets) {
  const filePath = path.join(outDir, t.name);
  console.log(`Capturing ${t.name} (${t.width}x${t.height}) from ${t.url}...`);
  execFileSync(chromePath, [
    '--headless=new',
    '--disable-gpu',
    `--window-size=${t.width},${t.height}`,
    `--screenshot=${filePath}`,
    t.url
  ]);
}
console.log('Finished capturing all screenshots successfully.');
