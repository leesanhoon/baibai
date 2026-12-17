// AI features e2e. PW_CORE=... CHROME=... [CAM=...] [RESOLVE=...] node test/ai-e2e.cjs <base> <outdir>
const { chromium } = require(process.env.PW_CORE);
const BASE = process.argv[2] || 'http://127.0.0.1:8112/';
const OUT = process.argv[3] || '/tmp';
(async () => {
  const args = ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];
  if (process.env.CAM) args.push('--use-file-for-fake-video-capture=' + process.env.CAM);
  if (process.env.RESOLVE) args.push('--host-resolver-rules=' + process.env.RESOLVE);
  const b = await chromium.launch({ executablePath: process.env.CHROME, args });
  const fails = [], errs = [];
  const ok = (c, m) => { if (!c) fails.push(m); console.log(c ? '✓' : '✗', m); };
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, permissions: ['camera'] });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  const T = 150000;
  await p.goto(BASE + '#/poker', { waitUntil: 'networkidle' });
  await p.evaluate(() => { const P = (s) => s.split(' ').map(BB.parse); BBApp.S.poker = { players: 4, hero: P('Ah Kh'), board: P('2h 7h 9c'), dead: [] }; BBApp.S.xd = { rule: 'vn', decks: 1, player: P('Th 5d'), up: P('9s'), seen: [] }; BBApp.save(); });
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForSelector('#pkAiBtn');
  await p.click('#pkAiBtn');
  await p.waitForFunction(() => /Claude|kết nối|lỗi|bận/i.test(document.querySelector('#pkAiOut').textContent), null, { timeout: T });
  const pk = await p.textContent('#pkAiOut');
  ok(/Trả lời bởi Claude/.test(pk), 'Poker: AI trả lời (' + pk.length + ' ký tự)');
  console.log('   ', pk.slice(0, 400).replace(/\s+/g, ' '));
  await p.locator('#pkAiOut').scrollIntoViewIfNeeded();
  await p.screenshot({ path: OUT + '/ai-poker.png', fullPage: true });

  await p.goto(BASE + '#/xidach');
  await p.waitForSelector('#xdAiBtn');
  await p.fill('#xdAiQ', 'Nếu nhà cái đang 9 thì sao?');
  await p.click('#xdAiBtn');
  await p.waitForFunction(() => /Claude|kết nối|lỗi|bận/i.test(document.querySelector('#xdAiOut').textContent), null, { timeout: T });
  const xd = await p.textContent('#xdAiOut');
  ok(/Trả lời bởi Claude/.test(xd), 'Xì dách: AI trả lời');
  console.log('   ', xd.slice(0, 300).replace(/\s+/g, ' '));

  await p.goto(BASE + '#/so');
  await p.click('#soDemo');
  await p.goto(BASE + '#/nho');
  await p.waitForSelector('#repBtn');
  await p.click('#repBtn');
  await p.waitForFunction(() => !document.querySelector('#repTools').hidden || /kết nối|lỗi|bận/i.test(document.querySelector('#repOut').textContent), null, { timeout: T });
  const rep = await p.textContent('#repOut');
  ok(!(await p.locator('#repTools').isHidden()) && rep.length > 300, 'Báo cáo đồ án AI (' + rep.length + ' ký tự)');
  console.log('   ', rep.slice(0, 400).replace(/\s+/g, ' '));
  await p.screenshot({ path: OUT + '/ai-report.png', fullPage: true });

  if (process.env.CAM) {
    await p.goto(BASE + '#/poker');
    await p.click('#pkClear');
    await p.click('#pkCam');
    await p.waitForFunction(() => document.querySelector('#camVideo').videoWidth > 0, null, { timeout: 30000 });
    await p.click('#camUndo'); await p.click('#camUndo');
    await p.click('#camAi');
    await p.waitForFunction(() => /AI đọc được|AI không thấy|kết nối|lỗi|bận/i.test(document.querySelector('#camStatus').textContent), null, { timeout: T });
    const st = await p.textContent('#camStatus');
    ok(/AI đọc được: .*♥/.test(st), 'Camera: ' + st);
    await p.screenshot({ path: OUT + '/ai-cam.png' });
    await p.click('#camClose');
  }
  ok(errs.length === 0, 'Không lỗi JS ' + errs.join(' | '));
  console.log(fails.length ? 'FAIL ' + fails.length : 'ALL PASS');
  await b.close(); process.exit(fails.length ? 1 : 0);
})();
