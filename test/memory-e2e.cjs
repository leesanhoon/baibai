// "Dự đoán từ ván trước" + "đi tiếp hay dừng" e2e. PW_CORE=... CHROME=... node test/memory-e2e.cjs <base> <outdir>
const { chromium } = require(process.env.PW_CORE);
const BASE = process.argv[2] || 'http://127.0.0.1:8112/';
const OUT = process.argv[3] || '/tmp';
(async () => {
  const args = ['--no-sandbox'];
  if (process.env.RESOLVE) args.push('--host-resolver-rules=' + process.env.RESOLVE);
  const b = await chromium.launch({ executablePath: process.env.CHROME, args });
  const fails = [], errs = [];
  const ok = (c, m) => { if (!c) fails.push(m); console.log(c ? '✓' : '✗', m); };
  for (const vp of [{ width: 390, height: 844 }, { width: 1920, height: 1080 }]) {
    const p = await (await b.newContext({ viewport: vp })).newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(BASE + '#/poker', { waitUntil: 'networkidle' });
    // Sổ: 6 ván thật giả lập, bàn 4 người, xào 2 lần; ván hiện tại là ván thứ 7
    const info = await p.evaluate(() => {
      for (let seed = 2024; ; seed++) {
        const rand = BB.rng(seed); const players = 4; const rounds = [];
        let r = BB.dealRound(BB.shuffleInPlace(BB.FULL.slice(), rand), players, true, true);
        for (let i = 0; i < 6; i++) {
          rounds.push({ id: i + 1, game: 'poker', players, heroSeat: 0, names: [], hands: r.hands, board: r.board });
          let d = BB.gather(r); for (let k = 0; k < 2; k++) d = BB.riffle(d, rand); d = BB.cutDeck(d, rand);
          r = BB.dealRound(d, players, true, true);
        }
        const last = rounds[5]; const seen = new Set(last.hands.flat().concat(last.board));
        const known = r.hands[0].concat(r.board.slice(0, 3));
        if (!known.some((c) => seen.has(c))) continue; // cần ít nhất 1 lá trùng ván trước
        BBApp.S.rounds = rounds;
        BBApp.S.poker = { players, hero: r.hands[0], board: r.board.slice(0, 3), dead: [], pot: 100, call: 20, mem: 'auto' };
        BBApp.save();
        return { turn: BB.label(r.board[3]), seed };
      }
    });
    await p.reload({ waitUntil: 'networkidle' });
    await p.waitForSelector('#pkRes .decide', { timeout: 30000 });
    const dec = await p.textContent('#pkRes .decide');
    ok(/Đi tiếp|Dừng/.test(dec) && /Cần ăn được ít nhất/.test(dec), `[${vp.width}] Có gợi ý đi tiếp/dừng: ` + dec.replace(/\s+/g, ' ').slice(0, 160));
    const memTxt = await p.textContent('#pkRes').then((t) => (t.match(/Dự đoán từ ván trước[\s\S]*?Đây chỉ là/) || [''])[0]);
    ok(/máy đoán bàn này xào/.test(memTxt) && /(gấp .* lần bình thường|Khó ra|Không có lá nào nổi bật)/.test(memTxt), `[${vp.width}] Dự đoán từ ván trước hiện ra (lá turn thật: ${info.turn})`);
    console.log('   ', memTxt.replace(/\s+/g, ' ').slice(0, 260));
    const sw = await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    ok(sw, `[${vp.width}] Không tràn ngang`);
    await p.screenshot({ path: `${OUT}/mem-${vp.width}.png`, fullPage: true });
    // Chọn "xào kỹ" → không dùng dữ liệu
    await p.click('[data-seg="mem"] button[data-v="7"]');
    await p.waitForSelector('#pkRes .decide');
    await p.waitForTimeout(300);
    ok(/không giúp đoán được gì/.test(await p.textContent('#pkRes')), `[${vp.width}] Xào kỹ → báo không dùng được`);
    // Không nhập tiền
    await p.fill('#pkPot', ''); await p.fill('#pkCall', ''); await p.dispatchEvent('#pkCall', 'change');
    await p.waitForTimeout(400);
    ok(/mức chia đều/.test(await p.textContent('#pkRes .decide')), `[${vp.width}] Không nhập tiền → so với mức chia đều`);
  }
  ok(errs.length === 0, 'Không lỗi JS ' + errs.join(' | '));
  console.log(fails.length ? 'FAIL ' + fails.length : 'ALL PASS');
  await b.close(); process.exit(fails.length ? 1 : 0);
})();
