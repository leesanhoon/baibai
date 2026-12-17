// Domain move test. PW_CORE=... CHROME=... RESOLVE="MAP ..." node test/domain-move.cjs <oldBase> <newBase>
const { chromium } = require(process.env.PW_CORE);
const OLD = process.argv[2] || 'https://baibai.tanninh.id.vn';
const NEW = process.argv[3] || 'https://thanbai.tanninh.id.vn';
(async () => {
  const args = ['--no-sandbox'];
  if (process.env.RESOLVE) args.push('--host-resolver-rules=' + process.env.RESOLVE);
  const b = await chromium.launch({ executablePath: process.env.CHROME, args });
  const fails = [];
  const ok = (c, m) => { if (!c) fails.push(m); console.log(c ? '✓' : '✗', m); };
  const seed = { poker: { players: 6, hero: [48, 44], board: [], dead: [] }, rounds: [{ id: 1, game: 'poker', players: 2, heroSeat: 0, hands: [[0, 1], [2, 3]], board: [] }] };
  // 1. old origin with data → new origin, data moved, payload stripped, hash kept
  {
    const ctx = await b.newContext();
    const p = await ctx.newPage();
    if (process.env.SEED_ROUTE !== '0') await p.route(OLD + '/__seed', (r) => r.fulfill({ contentType: 'text/html', body: '<html></html>' }));
    await p.goto(OLD + '/__seed');
    await p.evaluate((s) => localStorage.setItem('baibai.v1', JSON.stringify(s)), seed);
    await p.unroute(OLD + '/__seed').catch(() => {});
    await p.goto(OLD + '/?x=1#/so');
    await p.waitForURL((u) => u.href.startsWith(NEW) && !u.href.includes('nhan='), { timeout: 20000 });
    await p.waitForTimeout(500);
    ok(p.url().endsWith('#/so'), 'Giữ trang đang mở: ' + p.url());
    const st = await p.evaluate(() => JSON.parse(localStorage.getItem('baibai.v1') || '{}'));
    ok(st.poker && st.poker.players === 6 && (st.rounds || []).length === 1, 'Dữ liệu đã sang địa chỉ mới');
    ok(await p.locator('.toast').count() === 1, 'Có thông báo chuyển dữ liệu');
    await ctx.close();
  }
  // 2. fresh visitor, sub path
  {
    const ctx = await b.newContext();
    const p = await ctx.newPage();
    await p.goto(OLD + '/#/xidach');
    await p.waitForURL((u) => u.href.startsWith(NEW), { timeout: 20000 });
    ok(p.url() === NEW + '/#/xidach', 'Khách mới: ' + p.url());
    await p.goto(OLD + '/model/cards-int8.onnx-test');
    await p.waitForURL((u) => u.href.startsWith(NEW), { timeout: 20000 });
    ok(p.url().startsWith(NEW + '/model/'), 'Giữ đường dẫn con: ' + p.url());
    await ctx.close();
  }
  console.log(fails.length ? 'FAIL ' + fails.length : 'ALL PASS');
  await b.close(); process.exit(fails.length ? 1 : 0);
})();
