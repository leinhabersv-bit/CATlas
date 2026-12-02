import { chromium } from 'playwright';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  page.on('console', msg => console.log('BROWSER CONSOLE:', msg.type(), msg.text()));
  page.on('pageerror', err => console.log('BROWSER ERROR:', err.message, err.stack));
  
  await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  
  const stageInfo = await page.evaluate(() => {
    const stage = document.getElementById('stage');
    return {
      stageExists: !!stage,
      childCount: stage ? stage.children.length : 0,
      innerHTML: stage ? stage.innerHTML.substring(0, 300) : null,
      seenKey: localStorage.getItem('catalystcc-intro-seen')
    };
  });
  console.log('STAGE INFO:', JSON.stringify(stageInfo, null, 2));
  
  await browser.close();
})();
