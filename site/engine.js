/* BàiBài engine: pure logic, runs in browser (window.BB) and Node (require). */
(function (root) {
  'use strict';
  const RANKS = '23456789TJQKA';
  const SUITS = 'shdc'; // ♠ ♥ ♦ ♣
  const SUIT_SYM = ['♠', '♥', '♦', '♣'];
  const RANK_VN = { T: '10' };
  const card = (r, s) => r * 4 + s;
  const rankOf = (c) => c >> 2;
  const suitOf = (c) => c & 3;
  const label = (c) => (RANK_VN[RANKS[rankOf(c)]] || RANKS[rankOf(c)]) + SUIT_SYM[suitOf(c)];
  const code = (c) => RANKS[rankOf(c)] + SUITS[suitOf(c)];
  function parse(str) { // 'As', 'Th', '10h', 'AS' (model label), '10H'
    let s = String(str).trim();
    if (!s) return -1;
    s = s.replace(/^10/, 'T');
    const r = RANKS.indexOf(s[0].toUpperCase());
    const su = SUITS.indexOf(s[1].toLowerCase());
    return r < 0 || su < 0 ? -1 : card(r, su);
  }
  const FULL = Array.from({ length: 52 }, (_, i) => i);
  const isRed = (c) => suitOf(c) === 1 || suitOf(c) === 2;

  // ---------- RNG (seedable for tests) ----------
  function rng(seed) {
    if (seed == null) return Math.random;
    let a = seed >>> 0;
    return function () { // mulberry32
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffleInPlace(arr, rand) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  // ---------- Poker hand evaluation ----------
  const CATS = ['Mậu thầu', 'Đôi', 'Thú (2 đôi)', 'Sám cô', 'Sảnh', 'Thùng', 'Cù lũ', 'Tứ quý', 'Thùng phá sảnh'];
  const CATS_EXPLAIN = [
    'Không có bộ nào, so lá cao nhất',
    'Hai lá cùng số',
    'Hai đôi khác nhau',
    'Ba lá cùng số',
    'Năm lá liên tiếp (khác chất)',
    'Năm lá cùng chất',
    'Một bộ ba + một đôi',
    'Bốn lá cùng số',
    'Năm lá liên tiếp cùng chất'
  ];
  function straightHigh(m) {
    const b = (m << 1) | ((m >> 12) & 1); // bit0 = ace as low
    for (let hi = 13; hi >= 4; hi--) if (((b >> (hi - 4)) & 31) === 31) return hi - 1;
    return -1;
  }
  function topBits(m, n) {
    const out = [];
    for (let r = 12; r >= 0 && out.length < n; r--) if (m & (1 << r)) out.push(r);
    return out;
  }
  function pack(cat, ks) {
    let v = cat;
    for (let i = 0; i < 5; i++) v = v * 16 + (ks[i] == null ? 0 : ks[i]);
    return v;
  }
  function evaluate(cards) {
    const rc = new Array(13).fill(0);
    const sc = [0, 0, 0, 0], sm = [0, 0, 0, 0];
    let mask = 0;
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i], r = c >> 2, s = c & 3;
      rc[r]++; sc[s]++; sm[s] |= 1 << r; mask |= 1 << r;
    }
    let fs = -1;
    for (let s = 0; s < 4; s++) if (sc[s] >= 5) fs = s;
    if (fs >= 0) {
      const sf = straightHigh(sm[fs]);
      if (sf >= 0) return pack(8, [sf]);
    }
    const quads = [], trips = [], pairs = [];
    for (let r = 12; r >= 0; r--) {
      if (rc[r] === 4) quads.push(r);
      else if (rc[r] === 3) trips.push(r);
      else if (rc[r] === 2) pairs.push(r);
    }
    if (quads.length) {
      const q = quads[0];
      return pack(7, [q, topBits(mask & ~(1 << q), 1)[0]]);
    }
    if (trips.length && (trips.length > 1 || pairs.length)) {
      const t = trips[0];
      const p = Math.max(trips.length > 1 ? trips[1] : -1, pairs.length ? pairs[0] : -1);
      return pack(6, [t, p]);
    }
    if (fs >= 0) return pack(5, topBits(sm[fs], 5));
    const st = straightHigh(mask);
    if (st >= 0) return pack(4, [st]);
    if (trips.length) {
      const t = trips[0];
      return pack(3, [t].concat(topBits(mask & ~(1 << t), 2)));
    }
    if (pairs.length >= 2) {
      const a = pairs[0], b = pairs[1];
      return pack(2, [a, b, topBits(mask & ~(1 << a) & ~(1 << b), 1)[0]]);
    }
    if (pairs.length) {
      const p = pairs[0];
      return pack(1, [p].concat(topBits(mask & ~(1 << p), 3)));
    }
    return pack(0, topBits(mask, 5));
  }
  const catOf = (v) => Math.floor(v / 1048576);

  function remainingDeck(known) {
    const used = new Set(known);
    return FULL.filter((c) => !used.has(c));
  }

  /**
   * Monte Carlo equity.
   * opts: {hero:[c,c], board:[...], dead:[...], opponents:n, iters, seed}
   */
  function equity(opts) {
    const hero = opts.hero, board = opts.board || [], dead = opts.dead || [];
    const n = Math.max(1, Math.min(9, opts.opponents | 0 || 1));
    const iters = opts.iters || 20000;
    const rand = rng(opts.seed);
    const deck = remainingDeck(hero.concat(board, dead));
    const need = 2 * n + (5 - board.length);
    if (deck.length < need) throw new Error('Không đủ lá trong bộ bài');
    let win = 0, tie = 0, share = 0;
    const cats = new Array(9).fill(0);
    const hand = new Array(7), ob = new Array(7);
    for (let it = 0; it < iters; it++) {
      // partial Fisher-Yates for `need` cards
      for (let i = 0; i < need; i++) {
        const j = i + Math.floor(rand() * (deck.length - i));
        const t = deck[i]; deck[i] = deck[j]; deck[j] = t;
      }
      let k = 2 * n;
      const full = board.slice();
      while (full.length < 5) full.push(deck[k++]);
      hand[0] = hero[0]; hand[1] = hero[1];
      for (let i = 0; i < 5; i++) { hand[2 + i] = full[i]; ob[2 + i] = full[i]; }
      const hv = evaluate(hand);
      cats[catOf(hv)]++;
      let best = -1, nbest = 0;
      for (let p = 0; p < n; p++) {
        ob[0] = deck[2 * p]; ob[1] = deck[2 * p + 1];
        const v = evaluate(ob);
        if (v > best) { best = v; nbest = 1; } else if (v === best) nbest++;
      }
      if (hv > best) { win++; share += 1; }
      else if (hv === best) { tie++; share += 1 / (nbest + 1); }
    }
    const atLeast = new Array(9).fill(0);
    let acc = 0;
    for (let c = 8; c >= 0; c--) { acc += cats[c]; atLeast[c] = acc / iters; }
    return {
      iters, win: win / iters, tie: tie / iters, lose: 1 - (win + tie) / iters,
      equity: share / iters, cats: cats.map((x) => x / iters), atLeast
    };
  }

  /** Cards that improve hero's made hand on the next street (flop/turn only). */
  function outs(hero, board, dead) {
    if (board.length < 3 || board.length > 4) return null;
    const deck = remainingDeck(hero.concat(board, dead || []));
    const nowCat = catOf(evaluate(hero.concat(board)));
    const list = [];
    for (const c of deck) {
      const nb = board.concat([c]);
      const hc = catOf(evaluate(hero.concat(nb)));
      const bc = nb.length >= 5 ? catOf(evaluate(nb)) : (nb.length === 4 ? boardCat4(nb) : 0);
      if (hc > nowCat && hc > bc) list.push({ card: c, cat: hc });
    }
    const unseen = deck.length;
    const pNext = list.length / unseen;
    const pByRiver = board.length === 3
      ? 1 - ((unseen - list.length) * (unseen - list.length - 1)) / (unseen * (unseen - 1))
      : pNext;
    return { nowCat, outs: list, unseen, pNext, pByRiver };
  }
  function boardCat4(b) { // category made by 4 board cards alone (pairs/trips/quads only)
    const rc = {};
    b.forEach((c) => { rc[c >> 2] = (rc[c >> 2] || 0) + 1; });
    const v = Object.values(rc).sort((a, z) => z - a);
    if (v[0] === 4) return 7;
    if (v[0] === 3) return 3;
    if (v[0] === 2 && v[1] === 2) return 2;
    if (v[0] === 2) return 1;
    return 0;
  }

  /** Exact category distribution at river from flop/turn by enumeration. */
  function riverDistribution(hero, board, dead) {
    const deck = remainingDeck(hero.concat(board, dead || []));
    const cats = new Array(9).fill(0);
    let total = 0;
    if (board.length === 5) { cats[catOf(evaluate(hero.concat(board)))] = 1; total = 1; }
    else if (board.length === 4) {
      for (const c of deck) { cats[catOf(evaluate(hero.concat(board, [c])))]++; total++; }
    } else if (board.length === 3) {
      for (let i = 0; i < deck.length; i++) for (let j = i + 1; j < deck.length; j++) {
        cats[catOf(evaluate(hero.concat(board, [deck[i], deck[j]])))]++; total++;
      }
    } else return null;
    const p = cats.map((x) => x / total);
    const atLeast = new Array(9).fill(0);
    let acc = 0;
    for (let c = 8; c >= 0; c--) { acc += p[c]; atLeast[c] = acc; }
    return { cats: p, atLeast, total };
  }

  /** Preflop facts about the two hole cards (exact combinatorics on the flop). */
  function holeFacts(hero, dead) {
    const deck = remainingDeck(hero.concat(dead || []));
    const n = deck.length;
    const [a, b] = hero;
    const pair = rankOf(a) === rankOf(b);
    const suited = suitOf(a) === suitOf(b);
    const C = (x, k) => { if (k > x || k < 0) return 0; let r = 1; for (let i = 0; i < k; i++) r = (r * (x - i)) / (i + 1); return r; };
    const facts = [];
    const sameRank = (r) => deck.filter((c) => rankOf(c) === r).length;
    if (pair) {
      const k = sameRank(rankOf(a));
      facts.push({ text: 'Ra thêm 1 lá cùng số trên flop (lên Sám cô hoặc hơn)', p: 1 - C(n - k, 3) / C(n, 3) });
      facts.push({ text: 'Ra thêm 1 lá cùng số tới river (5 lá chung)', p: 1 - C(n - k, 5) / C(n, 5) });
    } else {
      const ka = sameRank(rankOf(a)), kb = sameRank(rankOf(b));
      facts.push({ text: `Flop có ít nhất 1 lá ${RANK_VN[RANKS[rankOf(a)]] || RANKS[rankOf(a)]} hoặc ${RANK_VN[RANKS[rankOf(b)]] || RANKS[rankOf(b)]} (bắt đôi)`, p: 1 - C(n - ka - kb, 3) / C(n, 3) });
      facts.push({ text: 'Bắt đôi với ít nhất 1 lá trên tay tới river', p: 1 - C(n - ka - kb, 5) / C(n, 5) });
    }
    if (suited) {
      const ks = deck.filter((c) => suitOf(c) === suitOf(a)).length;
      facts.push({ text: 'Flop ra đúng 3 lá cùng chất (thùng ngay)', p: C(ks, 3) / C(n, 3) });
      facts.push({ text: 'Flop ra 2 lá cùng chất (chờ thùng)', p: (C(ks, 2) * C(n - ks, 1)) / C(n, 3) });
      let p5 = 0; for (let k = 3; k <= 5; k++) p5 += C(ks, k) * C(n - ks, 5 - k);
      facts.push({ text: 'Lên thùng tới river', p: p5 / C(n, 5) });
    }
    return facts;
  }

  // ---------- Blackjack / Xì dách ----------
  const bjVal = (c) => { const r = rankOf(c); return r === 12 ? 1 : r >= 8 ? 10 : r + 2; };
  /** Returns {total, soft, kind} kind: 'xiban'|'xidach'|'nguLinh'|'quac'|'non'|'ok'|'bj' */
  function bjScore(cards, rule) {
    const n = cards.length;
    let hard = 0, aces = 0;
    for (const c of cards) { const v = bjVal(c); hard += v; if (v === 1) aces++; }
    if (rule === 'vn') {
      if (n === 2 && aces === 2) return { total: 21, kind: 'xiban' };
      if (n === 2 && aces === 1 && hard === 11) return { total: 21, kind: 'xidach' };
      let total = hard;
      if (aces) {
        // 2 lá: A = 11 hoặc 10; 3 lá: A = 10 hoặc 1; từ 4 lá: A = 1
        const bonus = n === 2 ? [10, 9] : n === 3 ? [9] : [];
        for (let a = 0; a < aces; a++) {
          const add = bonus.find((b) => total + b <= 21);
          if (add != null) total += add;
        }
      }
      if (total > 21) return { total, kind: 'quac' };
      if (n === 5) return { total, kind: 'nguLinh' };
      if (total < 16) return { total, kind: 'non' };
      return { total, kind: 'ok' };
    }
    let total = hard, soft = false;
    if (aces && total + 10 <= 21) { total += 10; soft = true; }
    if (n === 2 && total === 21) return { total, soft, kind: 'bj' };
    if (total > 21) return { total, soft, kind: 'quac' };
    return { total, soft, kind: 'ok' };
  }
  function shoeCounts(decks, seen) {
    const cnt = new Array(52).fill(decks);
    for (const c of seen) if (cnt[c] > 0) cnt[c]--;
    return cnt;
  }
  function drawFrom(cnt, total, rand) {
    let x = Math.floor(rand() * total);
    for (let i = 0; i < 52; i++) { x -= cnt[i]; if (x < 0) { cnt[i]--; return i; } }
    return -1;
  }
  /** Exact P(bust) and distribution of next card value. */
  function bjNext(player, rule, decks, seen) {
    const cnt = shoeCounts(decks, seen.concat(player));
    const total = cnt.reduce((a, b) => a + b, 0);
    let bust = 0, good = 0;
    const byVal = {};
    for (let c = 0; c < 52; c++) {
      if (!cnt[c]) continue;
      const s = bjScore(player.concat([c]), rule);
      if (s.kind === 'quac') bust += cnt[c];
      else good += cnt[c];
      const v = bjVal(c);
      byVal[v] = (byVal[v] || 0) + cnt[c];
    }
    return { total, pBust: bust / total, pSafe: good / total, byVal };
  }
  function strength(s, n) { // comparable strength for settle; quac = -1
    if (s.kind === 'quac') return -1;
    if (s.kind === 'xiban') return 1000;
    if (s.kind === 'xidach') return 900;
    if (s.kind === 'bj') return 900;
    if (s.kind === 'nguLinh') return 800 - s.total; // ngũ linh: ít điểm hơn thắng
    return s.total;
  }
  function settle(p, d, rule) {
    // returns +1 win, 0 push, -1 lose for player
    const ps = bjScore(p, rule), ds = bjScore(d, rule);
    if (rule === 'vn') {
      if (ps.kind === 'non') return -1; // người chơi chưa đủ tuổi (dưới 16) thì thua
      if (ps.kind === 'quac' && ds.kind === 'quac') return 0;
    }
    const a = strength(ps), b = strength(ds);
    if (a === -1) return -1;
    if (b === -1) return 1;
    return a > b ? 1 : a < b ? -1 : 0;
  }
  function dealerPlay(d, cnt, total, rand, rule) {
    const stand = rule === 'vn' ? 15 : 17;
    let t = total;
    while (true) {
      const s = bjScore(d, rule);
      if (s.kind === 'quac' || s.kind === 'xiban' || s.kind === 'xidach' || s.kind === 'bj' || s.kind === 'nguLinh') break;
      if (s.total >= stand) break;
      d.push(drawFrom(cnt, t, rand)); t--;
    }
    return t;
  }
  /**
   * MC compare: stand now vs draw one more (then stand) vs keep drawing to 17/16.
   * opts {player, dealerUp (optional), rule, decks, seen, iters, seed}
   */
  function bjAdvise(opts) {
    const rule = opts.rule || 'vn';
    const rand = rng(opts.seed);
    const iters = opts.iters || 20000;
    const up = opts.dealerUp != null && opts.dealerUp >= 0 ? [opts.dealerUp] : [];
    const seen = (opts.seen || []).concat(opts.player, up);
    const base = shoeCounts(opts.decks || 1, seen);
    const baseTotal = base.reduce((a, b) => a + b, 0);
    const res = { stand: [0, 0, 0], hit1: [0, 0, 0] };
    const add = (arr, r) => { arr[r + 1]++; };
    for (let it = 0; it < iters; it++) {
      for (const mode of ['stand', 'hit1']) {
        const cnt = base.slice();
        let t = baseTotal;
        const p = opts.player.slice();
        if (mode === 'hit1') { p.push(drawFrom(cnt, t, rand)); t--; }
        const d = up.slice();
        while (d.length < 2) { d.push(drawFrom(cnt, t, rand)); t--; }
        dealerPlay(d, cnt, t, rand, rule);
        add(res[mode], settle(p, d, rule));
      }
    }
    const norm = (a) => ({ lose: a[0] / iters, push: a[1] / iters, win: a[2] / iters, ev: (a[2] - a[0]) / iters });
    const stand = norm(res.stand), hit1 = norm(res.hit1);
    const ps = bjScore(opts.player, rule);
    let advice = hit1.ev > stand.ev ? 'rut' : 'dan';
    if (rule === 'vn' && ps.kind === 'non') advice = 'rut';
    if (ps.kind === 'quac' || ps.kind === 'xiban' || ps.kind === 'xidach' || ps.kind === 'bj' || ps.kind === 'nguLinh' || opts.player.length >= 5) advice = 'dan';
    return { stand, hit1, advice, score: ps };
  }
  /** Hi-Lo running/true count from public cards. */
  function hiLo(seen, decks) {
    let rc = 0;
    for (const c of seen) { const v = bjVal(c); if (v >= 2 && v <= 6) rc++; else if (v === 10 || v === 1) rc--; }
    const left = Math.max(1, decks * 52 - seen.length);
    return { running: rc, trueCount: rc / (left / 52), left };
  }

  // ---------- Shuffle model + "nhớ bài" predictor ----------
  /** Gilbert–Shannon–Reeds riffle. */
  function riffle(deck, rand) {
    const n = deck.length;
    let cut = 0; for (let i = 0; i < n; i++) if (rand() < 0.5) cut++;
    const L = deck.slice(0, cut), R = deck.slice(cut);
    const out = [];
    let i = 0, j = 0;
    while (i < L.length || j < R.length) {
      const a = L.length - i, b = R.length - j;
      if (rand() * (a + b) < a) out.push(L[i++]); else out.push(R[j++]);
    }
    return out;
  }
  function cutDeck(deck, rand) {
    const k = 10 + Math.floor(rand() * (deck.length - 20));
    return deck.slice(k).concat(deck.slice(0, k));
  }
  /** Deal a Hold'em round from top of `deck` (index 0 = top). Returns {hands, board, rest}. */
  function dealRound(deck, players, withBoard, burns) {
    const d = deck.slice();
    const hands = Array.from({ length: players }, () => []);
    for (let k = 0; k < 2; k++) for (let p = 0; p < players; p++) hands[p].push(d.shift());
    const board = [], burned = [];
    if (withBoard) {
      const take = (n) => { if (burns) burned.push(d.shift()); for (let i = 0; i < n; i++) board.push(d.shift()); };
      take(3); take(1); take(1);
    }
    return { hands, board, burned, rest: d };
  }
  /** Gather cards back: each hand in seat order, then board, on top of the rest. */
  function gather(round) {
    const top = [];
    round.hands.forEach((h) => top.push(...h));
    top.push(...round.board, ...(round.burned || []));
    return top.concat(round.rest);
  }
  /**
   * Predictor ("nhớ bài"): from the previous round's visible groups, score which unseen
   * cards are likely near the hero's current cards in the deck → likely in opponents' hands.
   * groups: array of arrays (each player's revealed hand, and the board). Seat order matters.
   */
  function predict(groups, myCards, exclude, topK) {
    const pos = new Map();
    groups.forEach((g, gi) => g.forEach((c, ci) => pos.set(c, { gi, ci })));
    const excl = new Set((exclude || []).concat(myCards));
    const score = new Map();
    const reasons = new Map();
    for (const m of myCards) {
      const pm = pos.get(m);
      if (!pm) continue;
      groups.forEach((g, gi) => {
        const dist = Math.abs(gi - pm.gi);
        const w = dist === 0 ? 1 : dist === 1 ? 0.35 : 0;
        if (!w) return;
        g.forEach((c) => {
          if (excl.has(c)) return;
          score.set(c, (score.get(c) || 0) + w);
          if (!reasons.has(c)) reasons.set(c, []);
          reasons.get(c).push({ from: m, same: dist === 0 });
        });
      });
    }
    const ranked = [...score.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .map(([c, s]) => ({ card: c, score: s, reasons: reasons.get(c) }));
    return topK ? ranked.slice(0, topK) : ranked;
  }
  /**
   * Simulate many rounds: accuracy of the predictor vs number of riffles.
   * Returns per-riffle {hitRate, baseline, lift, n}
   */
  function simulateMemory(opts) {
    const players = opts.players || 4, trials = opts.trials || 1500, k = opts.topK || 4;
    const rand = rng(opts.seed);
    const riffles = opts.riffles || [0, 1, 2, 3, 4, 5, 7];
    const out = [];
    for (const R of riffles) {
      let hits = 0, preds = 0, base = 0, rounds = 0;
      for (let t = 0; t < trials; t++) {
        let deck = shuffleInPlace(FULL.slice(), rand);
        const r1 = dealRound(deck, players, true, true);
        deck = gather(r1);
        for (let i = 0; i < R; i++) deck = riffle(deck, rand);
        deck = cutDeck(deck, rand);
        const r2 = dealRound(deck, players, true, true);
        const groups = r1.hands.concat([r1.board]);
        const hero = r2.hands[0];
        const pr = predict(groups, hero, [], k);
        if (!pr.length) continue;
        const opp = new Set(r2.hands.slice(1).flat());
        pr.forEach((p) => { if (opp.has(p.card)) hits++; });
        preds += pr.length;
        base += pr.length * (opp.size / 50);
        rounds++;
      }
      const hitRate = preds ? hits / preds : 0;
      const baseline = preds ? base / preds : 0;
      out.push({ riffles: R, hitRate, baseline, lift: baseline ? hitRate / baseline : 0, n: preds, rounds });
    }
    return out;
  }
  /** Evaluate predictor on recorded real rounds (consecutive pairs). */
  function evaluateRecords(rounds, topK) {
    const k = topK || 4;
    let hits = 0, preds = 0, base = 0;
    const detail = [];
    for (let i = 1; i < rounds.length; i++) {
      const prev = rounds[i - 1], cur = rounds[i];
      if (prev.game !== 'poker' || cur.game !== 'poker') continue;
      const me = cur.hands[cur.heroSeat || 0] || [];
      if (me.length < 2) continue;
      const others = cur.hands.filter((_, s) => s !== (cur.heroSeat || 0));
      const knownOthers = others.flat();
      if (!knownOthers.length) continue; // need revealed opponents to grade
      const groups = prev.hands.concat([prev.board || []]);
      const pr = predict(groups, me, cur.board || [], k);
      if (!pr.length) continue;
      const opp = new Set(knownOthers);
      const unknown = 52 - me.length - (cur.board || []).length;
      const oppSlots = 2 * (cur.players - 1);
      let h = 0;
      pr.forEach((p) => { if (opp.has(p.card)) h++; });
      // baseline: probability a random unseen card sits in a *revealed* opponent hand
      const b = pr.length * (knownOthers.length / unknown);
      hits += h; preds += pr.length; base += b;
      detail.push({ round: cur.id, hits: h, preds: pr.length, baseline: b, oppSlots });
    }
    const hitRate = preds ? hits / preds : 0, baseline = preds ? base / preds : 0;
    const p = preds ? binomTail(hits, preds, baseline) : 1;
    return { hits, preds, hitRate, baseline, lift: baseline ? hitRate / baseline : 0, pValue: p, detail };
  }
  function binomTail(k, n, p) { // P(X >= k)
    if (p <= 0) return k > 0 ? 0 : 1;
    let s = 0;
    let lc = 0; // log C(n,i)
    for (let i = 0; i <= n; i++) {
      if (i > 0) lc += Math.log(n - i + 1) - Math.log(i);
      if (i >= k) s += Math.exp(lc + i * Math.log(p) + (n - i) * Math.log(1 - p));
    }
    return Math.min(1, s);
  }

  /** Convert a recorded round to card positions for shuffle check: how many same-hand pairs survive. */
  function stickiness(rounds) {
    let pairs = 0, together = 0, expected = 0;
    for (let i = 1; i < rounds.length; i++) {
      const prev = rounds[i - 1], cur = rounds[i];
      const seatOf = new Map();
      cur.hands.forEach((h, s) => h.forEach((c) => seatOf.set(c, s)));
      (cur.board || []).forEach((c) => seatOf.set(c, 'b'));
      const known = seatOf.size;
      prev.hands.forEach((h) => {
        if (h.length < 2) return;
        const [a, b] = h;
        if (!seatOf.has(a) || !seatOf.has(b)) return;
        pairs++;
        const sa = seatOf.get(a), sb = seatOf.get(b);
        // adjacent seats (or same) in the new deal = sign the two cards stayed close
        const n = cur.players;
        const adj = sa === 'b' || sb === 'b' ? sa === sb : Math.min(Math.abs(sa - sb), n - Math.abs(sa - sb)) <= 1;
        if (adj) together++;
        // expectation under perfect shuffle, given both cards landed in known slots
        const slots = cur.hands.map((x) => x.length);
        let num = 0, den = 0;
        const all = slots.map((len, s) => ({ s, len })).concat([{ s: 'b', len: (cur.board || []).length }]);
        for (const x of all) for (const y of all) {
          const ways = x === y ? x.len * (x.len - 1) : x.len * y.len;
          if (!ways) continue;
          den += ways;
          const ok = x.s === 'b' || y.s === 'b' ? x.s === y.s : Math.min(Math.abs(x.s - y.s), n - Math.abs(x.s - y.s)) <= 1;
          if (ok) num += ways;
        }
        expected += den ? num / den : 0;
        void known;
      });
    }
    return { pairs, together, expected, rate: pairs ? together / pairs : 0, baseRate: pairs ? expected / pairs : 0 };
  }

  // ---------- Dự đoán lá sắp ra dựa trên ván trước ("data bài cũ") ----------
  // Ý tưởng: sau khi gom bài ván trước rồi xào, lá nào đứng gần các lá ta đang thấy (bài tay + bài chung)
  // trong thứ tự ván trước thì có khả năng nằm gần nhau ở ván này. Mô hình học tỉ lệ đó bằng giả lập
  // (xào GSR R lần + cắt), nên khi xào kỹ tỉ lệ tự về 1 (không khác gì xác suất chuẩn).
  // Đặc trưng: độ lệch CÓ DẤU (vị trí ván trước) giữa lá cần đoán và từng lá đang thấy; mỗi vai trò lá đang thấy
  // (lá tay 1, lá tay 2, lá chung 1..4) có bảng tỉ lệ riêng, gộp bằng cách nhân (naive Bayes).
  const MAXO = 40, NB = 2 * MAXO + 2;
  const bk = (d) => d == null ? NB - 1 : Math.max(-MAXO, Math.min(MAXO, d)) + MAXO;
  /** Thứ tự ván trước sau khi gom (giống gather): bài từng người theo chỗ ngồi (2 lá/người, úp thì bỏ trống), rồi bài chung. */
  function prevOrder(round) {
    const pos = new Map();
    const hs = round.hands || [];
    hs.forEach((h, s) => (h || []).forEach((c, k) => { if (c >= 0) pos.set(c, 2 * s + k); }));
    const n = Math.max(hs.length, round.players || 0);
    (round.board || []).forEach((c, j) => { pos.set(c, 2 * n + j); });
    return pos;
  }
  function simPair(players, R, rand) {
    const r1 = dealRound(shuffleInPlace(FULL.slice(), rand), players, true, true);
    let deck = gather(r1);
    for (let i = 0; i < R; i++) deck = riffle(deck, rand);
    deck = cutDeck(deck, rand);
    return [r1, dealRound(deck, players, true, true)];
  }
  const _memCache = new Map();
  /**
   * Học bằng giả lập: với R lần xào chẻ (riffle) + 1 lần cắt, lá đứng lệch d so với lá đang thấy ở ván trước
   * thì khả năng nó là lá chung KẾ TIẾP / nằm trong tay đối thủ gấp bao nhiêu lần bình thường.
   */
  function memoryModel(opts) {
    const players = opts.players, b = opts.boardLen || 0, R = opts.riffles, seat = opts.heroSeat || 0;
    const trials = opts.trials || 12000;
    const key = [players, b, R, seat, trials].join('|');
    if (_memCache.has(key)) return _memCache.get(key);
    const rand = rng(opts.seed || (7 + R * 13 + b));
    const K = 2 + b;
    const mk = () => Array.from({ length: K }, () => new Float64Array(NB));
    const all = mk(), cB = mk(), cO = mk();
    let tot = 0, hB = 0, hO = 0;
    for (let t = 0; t < trials; t++) {
      const [r1, r2] = simPair(players, R, rand);
      const pos = prevOrder(r1);
      const known = r2.hands[seat].concat(r2.board.slice(0, b));
      const ks = new Set(known);
      const nextC = r2.board[b];
      const opp = new Set(); r2.hands.forEach((h, s2) => { if (s2 !== seat) h.forEach((c) => opp.add(c)); });
      for (let c = 0; c < 52; c++) {
        if (ks.has(c)) continue;
        const pc = pos.get(c), yB = c === nextC, yO = opp.has(c);
        tot++; if (yB) hB++; if (yO) hO++;
        for (let j = 0; j < K; j++) {
          const pk = pos.get(known[j]);
          const o = bk(pc == null || pk == null ? null : pc - pk);
          all[j][o]++; if (yB) cB[j][o]++; if (yO) cO[j][o]++;
        }
      }
    }
    const ratio = (cnt, hit) => { const base = hit / tot; return cnt.map((cj, j) => Array.from(cj, (x, o) => ((x + 30 * base) / (all[j][o] + 30)) / base)); };
    const m = { board: ratio(cB, hB), opp: ratio(cO, hO), riffles: R, players, boardLen: b, trials };
    _memCache.set(key, m);
    return m;
  }
  /** Trọng số từng lá chưa thấy (1 = bình thường) cho 2 nhóm: lá chung kế tiếp, tay đối thủ. */
  function memoryWeights(model, prevRound, known) {
    const pos = prevOrder(prevRound);
    const ks = new Set(known);
    const w = { board: new Float64Array(52), opp: new Float64Array(52) };
    for (let c = 0; c < 52; c++) {
      if (ks.has(c)) continue;
      const pc = pos.get(c);
      let lb = 0, lo = 0;
      for (let j = 0; j < known.length && j < model.board.length; j++) {
        const pk = pos.get(known[j]);
        const o = bk(pc == null || pk == null ? null : pc - pk);
        lb += Math.log(model.board[j][o]); lo += Math.log(model.opp[j][o]);
      }
      // trộn 25% mức bình thường: phòng khi đoán sai cách xào (không làm đổi thứ tự lá, chỉ bớt tự tin)
      w.board[c] = 0.75 * Math.exp(lb) + 0.25; w.opp[c] = 0.75 * Math.exp(lo) + 0.25;
    }
    return w;
  }
  /**
   * Ước lượng bàn này xào mấy lần từ sổ: với từng cặp ván liền nhau (cùng số người, có đủ bài chung),
   * xem số lần xào R nào giải thích lá chung thật tốt nhất (log-likelihood). Trả {best, scores, pairs}.
   */
  function estimateRiffles(rounds, opts) {
    const cand = (opts && opts.candidates) || [0, 1, 2, 3, 4, 5, 7];
    const pairs = [];
    for (let i = 1; i < rounds.length; i++) {
      const a = rounds[i - 1], c = rounds[i];
      if (a.game !== 'poker' || c.game !== 'poker' || a.players !== c.players) continue;
      const me = c.hands[c.heroSeat || 0] || [];
      if (me.length < 2 || (c.board || []).length < 5) continue;
      pairs.push([a, c]);
    }
    if (!pairs.length) return { best: null, scores: [], pairs: 0 };
    const scores = cand.map((R) => {
      let ll = 0, n = 0;
      for (const [a, c] of pairs) {
        for (let b = 0; b <= 4; b++) {
          if (b === 1 || b === 2) continue;
          const m = memoryModel({ players: c.players, boardLen: b, riffles: R, heroSeat: c.heroSeat || 0, trials: 6000 });
          const known = c.hands[c.heroSeat || 0].concat(c.board.slice(0, b));
          const w = memoryWeights(m, a, known);
          const un = remainingDeck(known);
          let s = 0; un.forEach((x) => { s += w.board[x]; });
          ll += Math.log(w.board[c.board[b === 0 ? 0 : b]] / s) + Math.log(un.length); n++;
        }
      }
      return { riffles: R, gain: n ? ll / n : 0 };
    });
    const best = scores.reduce((x, y) => (y.gain > x.gain ? y : x));
    return { best: best.riffles, scores, pairs: pairs.length };
  }
  /**
   * Equity có dùng trọng số: đối thủ rút lá theo w.opp, bài chung còn lại theo w.board (không hoàn lại).
   * Trả thêm tần suất từng lá xuất hiện ở lá chung KẾ TIẾP.
   */
  function equityWeighted(opts) {
    const hero = opts.hero, board = opts.board || [], dead = opts.dead || [], w = opts.weights;
    const n = Math.max(1, Math.min(9, opts.opponents | 0 || 1));
    const iters = opts.iters || 12000;
    const rand = rng(opts.seed);
    const deck = remainingDeck(hero.concat(board, dead));
    const wo = deck.map((c) => (w ? w.opp[c] : 1)), wb = deck.map((c) => (w ? w.board[c] : 1));
    const used = new Uint8Array(deck.length);
    const pick = (ws) => {
      let tot = 0; for (let i = 0; i < deck.length; i++) if (!used[i]) tot += ws[i];
      let r = rand() * tot;
      for (let i = 0; i < deck.length; i++) { if (used[i]) continue; r -= ws[i]; if (r <= 0) { used[i] = 1; return i; } }
      for (let i = deck.length - 1; i >= 0; i--) if (!used[i]) { used[i] = 1; return i; }
    };
    let win = 0, tie = 0, share = 0;
    const nextFreq = new Float64Array(52), cats = new Array(9).fill(0);
    const hand = new Array(7), ob = new Array(7), opp = new Array(2 * n);
    for (let it = 0; it < iters; it++) {
      used.fill(0);
      for (let i = 0; i < 2 * n; i++) opp[i] = deck[pick(wo)];
      const full = board.slice();
      while (full.length < 5) full.push(deck[pick(wb)]);
      if (board.length < 5) nextFreq[full[board.length]]++;
      hand[0] = hero[0]; hand[1] = hero[1];
      for (let i = 0; i < 5; i++) { hand[2 + i] = full[i]; ob[2 + i] = full[i]; }
      const hv = evaluate(hand); cats[catOf(hv)]++;
      let best = -1, nbest = 0;
      for (let p = 0; p < n; p++) {
        ob[0] = opp[2 * p]; ob[1] = opp[2 * p + 1];
        const v = evaluate(ob);
        if (v > best) { best = v; nbest = 1; } else if (v === best) nbest++;
      }
      if (hv > best) { win++; share += 1; } else if (hv === best) { tie++; share += 1 / (nbest + 1); }
    }
    const atLeast = new Array(9).fill(0); let acc = 0;
    for (let c = 8; c >= 0; c--) { acc += cats[c]; atLeast[c] = acc / iters; }
    return { iters, win: win / iters, tie: tie / iters, lose: 1 - (win + tie) / iters, equity: share / iters,
      atLeast, next: Array.from(nextFreq, (x) => x / iters) };
  }
  /**
   * Gợi ý đi tiếp / dừng. equity = phần ăn trung bình; pot = tiền trên bàn trước khi theo; call = số phải bỏ thêm.
   * Không có tiền cược: so với mức chia đều.
   */
  function decide(equity, players, pot, call) {
    const fair = 1 / players;
    if (call > 0 && pot >= 0) {
      const need = call / (pot + call);
      const ev = equity * (pot + call) - call;
      const action = equity >= need + 0.15 && equity > fair * 1.5 ? 'to' : equity >= need ? 'theo' : 'bo';
      return { action, need, ev, fair, mode: 'pot' };
    }
    const action = equity >= Math.max(0.5, fair * 2) ? 'to' : equity >= fair * 1.1 ? 'theo' : equity >= fair * 0.8 ? 'xem' : 'bo';
    return { action, need: fair, ev: null, fair, mode: 'fair' };
  }

  const API = {
    RANKS, SUITS, SUIT_SYM, CATS, CATS_EXPLAIN, FULL, card, rankOf, suitOf, label, code, parse, isRed,
    rng, shuffleInPlace, evaluate, catOf, equity, outs, riverDistribution, holeFacts, remainingDeck,
    bjVal, bjScore, bjNext, bjAdvise, settle, hiLo,
    riffle, cutDeck, dealRound, gather, predict, simulateMemory, evaluateRecords, binomTail, stickiness,
    memoryModel, memoryWeights, equityWeighted, decide, prevOrder, estimateRiffles
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.BB = API;
})(typeof window !== 'undefined' ? window : globalThis);
