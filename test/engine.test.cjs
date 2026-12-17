const test = require('node:test');
const assert = require('node:assert');
const B = require('../site/engine.js');
const P = (s) => s.split(' ').map(B.parse);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('parse/label', () => {
  assert.equal(B.label(B.parse('10h')), '10♥');
  assert.equal(B.label(B.parse('AS')), 'A♠');
  assert.equal(B.parse('XX'), -1);
});

test('hand categories', () => {
  const cat = (s) => B.catOf(B.evaluate(P(s)));
  assert.equal(cat('As Ks Qs Js Ts 2d 3c'), 8);
  assert.equal(cat('Ah 2h 3h 4h 5h 9c Kd'), 8); // wheel straight flush
  assert.equal(cat('9c 9d 9h 9s 2c 3d 4h'), 7);
  assert.equal(cat('9c 9d 9h 2s 2c 3d 4h'), 6);
  assert.equal(cat('9c 9d 9h 2s 2c 3d 3h'), 6);
  assert.equal(cat('Ac 9c 7c 4c 2c Kd Qh'), 5);
  assert.equal(cat('Ac 2d 3h 4s 5c Kd Qh'), 4);
  assert.equal(cat('7c 7d 7h 2s 9c Kd Qh'), 3);
  assert.equal(cat('7c 7d 2h 2s 9c Kd Qh'), 2);
  assert.equal(cat('7c 7d 2h 3s 9c Kd Qh'), 1);
  assert.equal(cat('7c 8d 2h 3s 9c Kd Qh'), 0);
  // kickers
  assert.ok(B.evaluate(P('Ah Ad Kc 7s 3d 2c 4h')) > B.evaluate(P('Ah Ad Qc 7s 3d 2c 4h')));
  assert.ok(B.evaluate(P('6c 7d 8h 9s Tc 2d 2h')) > B.evaluate(P('Ac 2d 3h 4s 5c Kd Kh')));
});

test('equity matches known values', () => {
  // AA vs 1 random ~85.2%, 72o vs 1 ~34.6%, AKs vs 1 ~67%
  near(B.equity({ hero: P('Ah As'), opponents: 1, iters: 40000, seed: 1 }).equity, 0.852, 0.01, 'AA');
  near(B.equity({ hero: P('7h 2c'), opponents: 1, iters: 40000, seed: 2 }).equity, 0.346, 0.012, '72o');
  near(B.equity({ hero: P('Ah Kh'), opponents: 1, iters: 40000, seed: 3 }).equity, 0.67, 0.012, 'AKs');
  // AA vs 4 opponents ~ 55.9%
  near(B.equity({ hero: P('Ah As'), opponents: 4, iters: 30000, seed: 4 }).equity, 0.559, 0.015, 'AA 5-way');
});

test('outs: flush draw on flop = 9 outs, ~35% by river', () => {
  const o = B.outs(P('Ah Kh'), P('2h 7h 9c'), []);
  const flushOuts = o.outs.filter((x) => x.cat >= 5).length;
  assert.equal(flushOuts, 9);
  const d = B.riverDistribution(P('Ah Kh'), P('2h 7h 9c'), []);
  near(d.atLeast[5], 0.3497, 0.002, 'flush by river');
  // open-ended straight draw: 8 outs
  const s = B.outs(P('8c 9d'), P('Ts Jh 2c'), []);
  assert.equal(s.outs.filter((x) => x.cat === 4).length, 8);
});

test('hole facts exact', () => {
  const f = B.holeFacts(P('8c 8d'), []);
  near(f[0].p, 0.1184, 0.001, 'set on flop');
  const s = B.holeFacts(P('Ah Kh'), []);
  near(s.find((x) => x.text.startsWith('Lên thùng')).p, 0.0648, 0.001, 'flush by river suited');
});

test('xi dach VN scoring', () => {
  assert.equal(B.bjScore(P('Ah Ad'), 'vn').kind, 'xiban');
  assert.equal(B.bjScore(P('Ah Kd'), 'vn').kind, 'xidach');
  assert.deepEqual(B.bjScore(P('Ah 5d'), 'vn'), { total: 16, kind: 'ok' });
  assert.equal(B.bjScore(P('Ah 5d 5c'), 'vn').total, 20); // A = 10 with 3 cards
  assert.equal(B.bjScore(P('Ah 5d 9c'), 'vn').total, 15); // A = 1
  assert.equal(B.bjScore(P('Ah 5d 2c 3c'), 'vn').total, 11); // 4 lá A = 1
  assert.equal(B.bjScore(P('2h 3d 2c 4c 5s'), 'vn').kind, 'nguLinh');
  assert.equal(B.bjScore(P('Th 9d 5c'), 'vn').kind, 'quac');
  assert.equal(B.bjScore(P('Th 4d'), 'vn').kind, 'non');
  assert.equal(B.bjScore(P('Ah 6d'), 'intl').soft, true);
});

test('bust probability exact', () => {
  // player 10+6 (=16) single deck, nothing else seen: bust if card value >=6 (6..K): 6,7,8,9 (4 each, minus 6 seen) + 16 tens minus 1
  const r = B.bjNext(P('Th 6d'), 'intl', 1, []);
  const bust = (3 + 4 + 4 + 4 + 15); // sixes left 3, 7,8,9 = 4 each, tens 16-1
  near(r.pBust, bust / 50, 1e-9, 'bust 16');
  const adv = B.bjAdvise({ player: P('Th 2d'), rule: 'intl', decks: 6, iters: 8000, seed: 9 });
  assert.equal(adv.advice, 'rut'); // 12 → hit
  const adv2 = B.bjAdvise({ player: P('Th 9d'), rule: 'intl', decks: 6, iters: 8000, seed: 9 });
  assert.equal(adv2.advice, 'dan'); // 19 → stand
});

test('memory predictor: strong when no shuffle, ~random when shuffled well', () => {
  const r = B.simulateMemory({ players: 4, trials: 800, riffles: [0, 7], seed: 5 });
  assert.ok(r[0].lift > 1.35, 'no riffle lift ' + r[0].lift);
  near(r[1].lift, 1, 0.2, 'after 7 riffles');
});

test('evaluateRecords + stickiness run on manual rounds', () => {
  const rounds = [
    { id: 1, game: 'poker', players: 3, heroSeat: 0, hands: [P('Ah Kd'), P('2c 3c'), P('9h 9s')], board: P('4d 5d 6d Jc Qc') },
    { id: 2, game: 'poker', players: 3, heroSeat: 0, hands: [P('Ah 7s'), P('Kd 8c'), P('2c 4h')], board: P('Td Th Ts 3s 3h') }
  ];
  const e = B.evaluateRecords(rounds, 4);
  assert.ok(e.preds > 0);
  assert.ok(e.hits >= 1); // Kd was predicted (same hand as Ah last round)
  const s = B.stickiness(rounds);
  assert.ok(s.pairs >= 1);
});

test('nhớ bài: dự đoán lá chung kế tiếp tốt hơn đoán bừa khi xào ẩu, hết tác dụng khi xào kỹ', () => {
  const rate = (R) => {
    const m = B.memoryModel({ players: 4, boardLen: 3, riffles: R, trials: 8000 });
    const rand = B.rng(555 + R); let hit = 0; const N = 1500;
    for (let t = 0; t < N; t++) {
      const r1 = B.dealRound(B.shuffleInPlace(B.FULL.slice(), rand), 4, true, true);
      let d = B.gather(r1); for (let i = 0; i < R; i++) d = B.riffle(d, rand); d = B.cutDeck(d, rand);
      const r2 = B.dealRound(d, 4, true, true);
      const known = r2.hands[0].concat(r2.board.slice(0, 3)); const w = B.memoryWeights(m, r1, known);
      if (B.remainingDeck(known).sort((x, y) => w.board[y] - w.board[x]).slice(0, 5).includes(r2.board[3])) hit++;
    }
    return hit / N;
  };
  const base = 5 / 47;
  assert.ok(rate(2) > base * 1.6, 'xào 2 lần phải hơn hẳn đoán bừa');
  assert.ok(Math.abs(rate(7) - base) < 0.035, 'xào kỹ phải ngang đoán bừa');
});

test('equityWeighted không trọng số khớp equity chuẩn; decide theo pot odds', () => {
  const hero = ['Ah', 'Kh'].map(B.parse), board = ['2h', '7h', '9c'].map(B.parse);
  const a = B.equity({ hero, board, opponents: 3, iters: 20000, seed: 1 }).equity;
  const b = B.equityWeighted({ hero, board, opponents: 3, iters: 20000, seed: 2 }).equity;
  assert.ok(Math.abs(a - b) < 0.015, `${a} vs ${b}`);
  assert.equal(B.decide(0.30, 4, 100, 20).action, 'theo'); // cần 16,7%
  assert.equal(B.decide(0.10, 4, 100, 20).action, 'bo');
  assert.equal(B.decide(0.60, 4, 100, 20).action, 'to');
});

test('ước lượng số lần xào từ sổ', () => {
  const mk = (R, seed) => { const rand = B.rng(seed); const rs = [];
    let r = B.dealRound(B.shuffleInPlace(B.FULL.slice(), rand), 4, true, true);
    for (let i = 0; i < 15; i++) { rs.push({ id: i, game: 'poker', players: 4, heroSeat: 0, hands: r.hands, board: r.board });
      let d = B.gather(r); for (let k = 0; k < R; k++) d = B.riffle(d, rand); d = B.cutDeck(d, rand); r = B.dealRound(d, 4, true, true); }
    return rs; };
  assert.ok(B.estimateRiffles(mk(1, 77)).best <= 2);
  assert.ok(B.estimateRiffles(mk(7, 78)).best >= 4);
});
