// PW_CORE=... CHROME=... [CAM=/path.y4m] node test/e2e.cjs <base> <outdir>
const { chromium } = require(process.env.PW_CORE);
const BASE = process.argv[2] || 'http://127.0.0.1:8112/';
const OUT = process.argv[3] || '/tmp';
const W = +(process.env.W || 390), H = +(process.env.H || 844);
(async () => {
  const args = ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];
  if (process.env.CAM) args.push('--use-file-for-fake-video-capture=' + process.env.CAM);
  if (process.env.RESOLVE) args.push('--host-resolver-rules=' + process.env.RESOLVE);
  const b = await chromium.launch({ executablePath: process.env.CHROME, args });
  const errs = [], fails = [];
  const ok = (c, m) => { if (!c) fails.push(m); console.log(c ? '✓' : '✗', m); };
  const ctx = await b.newContext({ viewport: { width: W, height: H }, locale: 'vi-VN', permissions: ['camera'] });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  const pick = async (labels) => { await p.waitForSelector('#picker[open]'); await p.waitForTimeout(80); for (const l of labels) await p.click(`#pickerGrid [aria-label="${l}"]`); if (await p.locator('#picker[open]').count()) await p.click('#pickerOk'); };
  const overflow = () => p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);

  await p.goto(BASE + '#/poker', { waitUntil: 'networkidle' });
  ok((await p.title()).includes('BàiBài'), 'Trang mở');
  // Poker
  await p.click('[data-slot=hero]');
  await pick(['A Cơ', 'K Cơ']);
  await p.waitForSelector('#pkRes .kpi');
  const win = await p.textContent('#pkRes .val.win');
  ok(/%/.test(win), 'Poker trước flop có % thắng: ' + win);
  ok((await p.locator('#pkRes .list li').count()) >= 4, 'Có danh sách lá cần ra (AK cùng chất)');
  await p.screenshot({ path: OUT + '/1-poker.png', fullPage: true });
  await p.click('[data-slot=board]');
  await pick(['2 Cơ', '7 Cơ', '9 Chuồn']);
  await p.waitForSelector('text=Lá giúp bạn mạnh lên');
  const outsTxt = await p.textContent('#pkRes');
  ok(/Thùng \(9 lá\)/.test(outsTxt), 'Sau flop: 9 lá ra thùng');
  ok(/35,0%/.test(outsTxt), 'Ra thùng tới river ≈ 35,0%');
  await p.screenshot({ path: OUT + '/2-poker-flop.png', fullPage: true });
  await p.fill('#pkPlayers', '8'); await p.dispatchEvent('#pkPlayers', 'change');
  await p.waitForTimeout(400);
  ok((await p.textContent('#pkRes')).includes('7 đối thủ'), 'Đổi số người chơi → 7 đối thủ');
  ok(!(await overflow()), 'Poker không tràn ngang');

  // Xi dach
  await p.goto(BASE + '#/xidach');
  await p.locator('[data-slot=player]').first().click();
  await pick(['10 Bích', '6 Rô']);
  await p.waitForSelector('#xdRes .advice');
  const xd = await p.textContent('#xdRes');
  ok(/Bị quắc/.test(xd) && /Nên (rút thêm|dằn)/.test(xd), 'Xì dách có % quắc và gợi ý');
  await p.click('#xdNext');
  ok((await p.textContent('#view')).includes('(2 lá)'), 'Ván kế: 2 lá được cất vào lá đã lật');
  await p.screenshot({ path: OUT + '/3-xidach.png', fullPage: true });
  ok(!(await overflow()), 'Xì dách không tràn ngang');

  // So ghi bai
  await p.goto(BASE + '#/so');
  await p.fill('#soPlayers', '3'); await p.dispatchEvent('#soPlayers', 'change');
  await p.click('#soManual');
  await pick(['A Bích', 'K Rô']); await pick(['2 Chuồn', '3 Chuồn']); await pick(['9 Cơ', '9 Bích']);
  await pick(['4 Rô', '5 Rô', '6 Rô', 'J Chuồn', 'Q Chuồn']);
  await p.waitForTimeout(200); ok((await p.locator('tbody tr').count()) === 1, 'Nhập tay 1 ván 3 người: ' + (await p.locator('tbody tr').count()) + ' ' + (await p.evaluate(() => JSON.stringify(BBApp.S.rounds.map(r => r.hands.map(h => h.length).join('-') + '/' + r.board.length)))));
  await p.click('#soDemo');
  ok((await p.locator('tbody tr').count()) === 21, 'Thêm 20 ván mẫu');
  await p.screenshot({ path: OUT + '/4-so.png', fullPage: true });
  ok(!(await overflow()), 'Sổ không tràn ngang');

  // Nho bai
  await p.goto(BASE + '#/nho');
  const prevCard = await p.evaluate(() => { const r = BBApp.S.rounds.at(-1); return r.hands[1][0]; });
  const lbl = await p.evaluate((c) => { const l = BB.label(c); return l.slice(0, -1) + ' ' + ['Bích', 'Cơ', 'Rô', 'Chuồn'][BB.suitOf(c)]; }, prevCard);
  await p.locator('[data-slot=mine]').first().click();
  await pick([lbl]);
  await p.waitForSelector('#nhoRes .pred');
  ok((await p.locator('#nhoRes .pred').count()) >= 1, 'Nhớ bài đưa ra lá đoán');
  ok(/AI đoán trúng/.test(await p.textContent('#nhoAcc')), 'Có bảng chấm điểm AI trên dữ liệu');
  await p.screenshot({ path: OUT + '/5-nho.png', fullPage: true });
  ok(!(await overflow()), 'Nhớ bài không tràn ngang');

  // Mo phong
  await p.goto(BASE + '#/mophong');
  await p.selectOption('#smT', '500');
  await p.click('#smRun');
  await p.waitForSelector('#smRes table', { timeout: 30000 });
  ok((await p.locator('#smRes tbody tr').count()) === 9, 'Mô phỏng ra 9 mức xào');
  await p.screenshot({ path: OUT + '/6-mophong.png', fullPage: true });

  // Luyen
  await p.goto(BASE + '#/luyen');
  await p.click('#qzOk');
  ok((await p.locator('.big').count()) === 1, 'Luyện tập ra đáp án');
  await p.screenshot({ path: OUT + '/7-luyen.png', fullPage: true });

  // Camera (fake device streams a photo of A K Q J 10 hearts)
  if (process.env.CAM) {
    await p.goto(BASE + '#/poker');
    await p.click('#pkClear');
    await p.click('#pkCam');
    await p.waitForFunction(() => document.querySelectorAll('#camFound .pc').length >= 2 || /Lỗi|Không mở/.test(document.querySelector('#camStatus').textContent), null, { timeout: 60000 });
    const st = await p.textContent('#camStatus');
    const got = await p.$$eval('#camFound .pc', (els) => els.map((e) => e.getAttribute('aria-label')));
    await p.screenshot({ path: OUT + '/8-camera.png' });
    ok(got.length >= 2, 'Camera tự nhận 2 lá: ' + got.join(', ') + ' · ' + st);
    await p.waitForTimeout(2500);
    const board = await p.$$eval('#camFound .pc', (els) => els.map((e) => e.getAttribute('aria-label')));
    await p.click('#camNext');
    const hero = await p.evaluate(() => BBApp.S.poker.hero.map(BB.label));
    const all = hero.concat(await p.evaluate(() => BBApp.S.poker.board.map(BB.label)));
    ok(all.every((x) => /♥/.test(x)), 'Mọi lá nhận đều là Cơ: ' + all.join(' ') + ' (bước 2 thấy: ' + board.join(', ') + ')');
    ok(hero.length === 2, 'Camera điền vào 2 lá trên tay');
  }
  // file upload path
  await p.goto(BASE + '#/poker');
  await p.click('#pkClear');
  await p.click('#pkCam');
  await p.setInputFiles('#camFile', __dirname + '/royal-hearts.jpg');
  await p.waitForFunction(() => /Ảnh:/.test(document.querySelector('#camStatus').textContent), null, { timeout: 60000 });
  const fileSt = await p.textContent('#camStatus');
  await p.click('#camNext');
  const fileCards = await p.evaluate(() => BBApp.S.poker.hero.concat(BBApp.S.poker.board).map(BB.label));
  ok(/thấy [2-9] lá/.test(fileSt) && fileCards.length >= 4 && fileCards.every((x) => x.endsWith('♥')), 'Nhận bài từ ảnh: ' + fileSt + ' → ' + fileCards.join(', '));

  ok(errs.length === 0, 'Không lỗi JS: ' + errs.slice(0, 3).join(' | '));
  console.log(fails.length ? `FAIL ${fails.length}` : 'ALL PASS');
  await b.close();
  process.exit(fails.length ? 1 : 0);
})();
