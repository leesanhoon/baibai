/* Card detector: YOLOv8n (52 classes) via onnxruntime-web, runs fully on device. */
(function () {
  'use strict';
  const NAMES = ['10C','10D','10H','10S','2C','2D','2H','2S','3C','3D','3H','3S','4C','4D','4H','4S','5C','5D','5H','5S','6C','6D','6H','6S','7C','7D','7H','7S','8C','8D','8H','8S','9C','9D','9H','9S','AC','AD','AH','AS','JC','JD','JH','JS','KC','KD','KH','KS','QC','QD','QH','QS'];
  const SIZE = 640;
  let session = null, loading = null;
  const canvas = document.createElement('canvas');
  canvas.width = SIZE; canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  async function load(onStatus) {
    if (session) return session;
    if (loading) return loading;
    loading = (async () => {
      onStatus && onStatus('Đang tải bộ nhận bài (3 MB)…');
      ort.env.wasm.wasmPaths = new URL('vendor/', location.href).href;
      ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
      session = await ort.InferenceSession.create('model/cards-int8.onnx?v=1', { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      onStatus && onStatus('Sẵn sàng');
      return session;
    })();
    try { return await loading; } catch (e) { loading = null; throw e; }
  }

  function iou(a, b) {
    const x1 = Math.max(a.x1, b.x1), y1 = Math.max(a.y1, b.y1), x2 = Math.min(a.x2, b.x2), y2 = Math.min(a.y2, b.y2);
    const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    const u = (a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - inter;
    return u > 0 ? inter / u : 0;
  }

  /** source: video/img/canvas. Returns [{name, card, conf, x1,y1,x2,y2}] in source pixels. */
  async function detect(source, minConf) {
    await load();
    const sw = source.videoWidth || source.naturalWidth || source.width;
    const sh = source.videoHeight || source.naturalHeight || source.height;
    if (!sw || !sh) return [];
    const scale = Math.min(SIZE / sw, SIZE / sh);
    const nw = Math.round(sw * scale), nh = Math.round(sh * scale);
    const px = (SIZE - nw) / 2, py = (SIZE - nh) / 2;
    ctx.fillStyle = 'rgb(114,114,114)';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.drawImage(source, px, py, nw, nh);
    const data = ctx.getImageData(0, 0, SIZE, SIZE).data;
    const area = SIZE * SIZE;
    const input = new Float32Array(3 * area);
    for (let i = 0, j = 0; i < area; i++, j += 4) {
      input[i] = data[j] / 255; input[i + area] = data[j + 1] / 255; input[i + 2 * area] = data[j + 2] / 255;
    }
    const feeds = {}; feeds[session.inputNames[0]] = new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]);
    const out = (await session.run(feeds))[session.outputNames[0]];
    const o = out.data, N = out.dims[2], C = out.dims[1] - 4;
    const th = minConf || 0.45;
    const boxes = [];
    for (let i = 0; i < N; i++) {
      let best = 0, bc = -1;
      for (let c = 0; c < C; c++) { const v = o[(4 + c) * N + i]; if (v > best) { best = v; bc = c; } }
      if (best < th) continue;
      const cx = o[i], cy = o[N + i], w = o[2 * N + i], h = o[3 * N + i];
      boxes.push({ cls: bc, conf: best, x1: (cx - w / 2 - px) / scale, y1: (cy - h / 2 - py) / scale, x2: (cx + w / 2 - px) / scale, y2: (cy + h / 2 - py) / scale });
    }
    boxes.sort((a, b) => b.conf - a.conf);
    const keep = [];
    for (const b of boxes) if (!keep.some((k) => k.cls === b.cls && iou(k, b) > 0.45)) keep.push(b);
    return keep.map((b) => Object.assign(b, { name: NAMES[b.cls], card: window.BB.parse(NAMES[b.cls]) }));
  }

  /** Temporal voting: a card is "stable" once seen in >= need of the last `win` frames. */
  function Stabilizer(win, need) {
    const hist = [];
    return {
      push(dets) {
        hist.push(new Set(dets.map((d) => d.card)));
        if (hist.length > win) hist.shift();
        const count = new Map();
        hist.forEach((s) => s.forEach((c) => count.set(c, (count.get(c) || 0) + 1)));
        return [...count.entries()].filter(([, n]) => n >= need).map(([c]) => c);
      },
      reset() { hist.length = 0; }
    };
  }

  window.CardDetector = { load, detect, Stabilizer, NAMES };
})();
