// Engine AI chạy trong trình duyệt bằng WebGPU (WebLLM), tách ra Web Worker để giao diện không bị đơ.
import * as webllm from '../vendor/web-llm/index.js';

export const MODELS = [
  { key: 'qwen3-0.6b', name: 'Qwen3 0.6B', f16: 'Qwen3-0.6B-q4f16_1-MLC', f32: 'Qwen3-0.6B-q4f32_1-MLC', downloadGB: 0.35, vramGB: 1.4,
    note: 'Rất nhẹ, nhanh. Chỉ hợp dịch câu ngắn; giải bài kém chính xác.' },
  { key: 'qwen3-1.7b', name: 'Qwen3 1.7B', f16: 'Qwen3-1.7B-q4f16_1-MLC', f32: 'Qwen3-1.7B-q4f32_1-MLC', downloadGB: 1.0, vramGB: 2.0,
    note: 'Khuyên dùng cho iPhone 6 GB RAM (14 Pro/Pro Max, 15…). Dịch tốt, giải bài cơ bản – trung bình.' },
  { key: 'qwen3-4b', name: 'Qwen3 4B', f16: 'Qwen3-4B-q4f16_1-MLC', f32: 'Qwen3-4B-q4f32_1-MLC', downloadGB: 2.3, vramGB: 3.4,
    note: 'Chính xác hơn nhưng cần nhiều bộ nhớ. Trên iPhone 6 GB có thể bị Safari đóng trang — chỉ nên thử trên máy 8 GB.' },
];

let engine = null;
let worker = null;
let loadedId = null;
let hasF16 = null;
let idleTimer = null;
let noWorker = (() => { try { return localStorage.getItem('vb_noworker') === '1'; } catch { return false; } })();
export let mode = null;
// iPhone: Safari giới hạn bộ nhớ mỗi trang, dùng ngữ cảnh 2048 để giảm ~250 MB
export const CTX = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent)) ? 2048 : 4096;
export let busy = false;

export async function gpuInfo() {
  if (!('gpu' in navigator)) return { ok: false, reason: 'Trình duyệt chưa hỗ trợ WebGPU. Cần iOS 26 trở lên và dùng Safari.' };
  try {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return { ok: false, reason: 'Không truy cập được GPU của máy.' };
    hasF16 = adapter.features.has('shader-f16');
    return { ok: true, f16: hasF16, maxBufferMB: Math.round(adapter.limits.maxBufferSize / 1048576) };
  } catch (e) {
    return { ok: false, reason: 'Lỗi WebGPU: ' + e.message };
  }
}

export async function modelIdFor(m) {
  if (hasF16 === null) await gpuInfo();
  return hasF16 ? m.f16 : m.f32;
}

export async function isCached(m) {
  try { return await webllm.hasModelInCache(await modelIdFor(m)); } catch { return false; }
}

export async function deleteModel(m) {
  if (loadedId === (await modelIdFor(m))) await unload();
  await webllm.deleteModelAllInfoInCache(await modelIdFor(m));
}

/** Nạp mô hình (tải về lần đầu, các lần sau đọc từ bộ nhớ máy). onProgress(0..1, text). */
export async function load(m, onProgress) {
  const id = await modelIdFor(m);
  if (engine && loadedId === id) return;
  await unload();
  const cb = (r) => onProgress && onProgress(r.progress, r.text);
  try { localStorage.setItem('vb_running', m.key); } catch { /* */ }
  const tryLoad = async (useWorker) => {
    if (useWorker) {
      worker = new Worker(new URL('./llm-worker.js', import.meta.url), { type: 'module' });
      engine = new webllm.WebWorkerMLCEngine(worker, { initProgressCallback: cb });
    } else {
      engine = new webllm.MLCEngine({ initProgressCallback: cb });
    }
    if (!useWorker) return engine.reload(id, { context_window_size: CTX });
    // Với Worker: nếu Worker lỗi hoặc im lặng quá 30 giây thì coi như thất bại để chuyển cách chạy
    let lastBeat = Date.now();
    const prevCb = engine.initProgressCallback;
    engine.setInitProgressCallback((r) => { lastBeat = Date.now(); cb(r); });
    await Promise.race([
      engine.reload(id, { context_window_size: CTX }),
      new Promise((_, rej) => {
        worker.addEventListener('error', (ev) => rej(new Error('Worker lỗi: ' + (ev.message || 'không rõ'))));
        const t = setInterval(() => {
          if (!engine) return clearInterval(t);
          if (Date.now() - lastBeat > 30000) { clearInterval(t); rej(new Error('Worker không phản hồi')); }
        }, 2000);
        engine._vbTimer = t;
      }),
    ]);
    clearInterval(engine._vbTimer);
    void prevCb;
  };
  try {
    try {
      await tryLoad(!noWorker);
      mode = noWorker ? 'main' : 'worker';
    } catch (e) {
      // Một số bản Safari chưa cho WebGPU chạy trong Web Worker: chạy lại trực tiếp trên trang
      if (noWorker) throw e;
      console.warn('Worker lỗi, chuyển sang chạy trên trang:', e);
      await unload();
      noWorker = true;
      try { localStorage.setItem('vb_noworker', '1'); } catch { /* bỏ qua */ }
      await tryLoad(false);
      mode = 'main';
    }
  } catch (e) {
    await unload();
    const msg = String(e && e.message || e);
    let err;
    if (/memory|OOM|allocate|device lost|lost/i.test(msg)) {
      err = new Error('Không đủ bộ nhớ để chạy mô hình này. Hãy đóng bớt tab/ứng dụng hoặc chọn mô hình nhỏ hơn.');
    } else if (/fetch|network|Failed to fetch|Load failed/i.test(msg)) {
      err = new Error('Không tải được mô hình (mất mạng?). Hãy kết nối Wi-Fi rồi thử lại — phần đã tải sẽ được giữ lại.');
    } else {
      err = new Error('Không nạp được mô hình: ' + msg);
    }
    err.cause = msg + '\n' + (e && e.stack || '');
    throw err;
  }
  loadedId = id;
  try { localStorage.removeItem('vb_running'); } catch { /* */ }
  try { await navigator.storage?.persist?.(); } catch { /* bỏ qua */ }
}

export async function unload() {
  clearTimeout(idleTimer);
  if (engine) { try { await engine.unload(); } catch { /* bỏ qua */ } }
  if (worker) worker.terminate();
  engine = null; worker = null; loadedId = null;
}

export const isLoaded = () => !!engine;

/** Sinh văn bản theo luồng. Trả { text, stopped, truncated }. */
export async function generate(messages, { maxTokens = 1024, temperature = 0.3, topP = 0.8, onText } = {}) {
  if (!engine) throw new Error('Mô hình chưa được nạp.');
  clearTimeout(idleTimer);
  busy = true;
  try { localStorage.setItem('vb_running', 'gen'); } catch { /* */ }
  let text = '';
  let finish = null;
  try {
    const stream = await engine.chat.completions.create({
      messages,
      stream: true,
      temperature,
      top_p: topP,
      max_tokens: maxTokens,
      repetition_penalty: 1.05,
      extra_body: { enable_thinking: false },
    });
    for await (const chunk of stream) {
      const c = chunk.choices[0];
      if (c?.delta?.content) { text += c.delta.content; onText && onText(text); }
      if (c?.finish_reason) finish = c.finish_reason;
    }
  } catch (e) {
    const msg = String(e && e.message || e);
    if (/context|window|exceed/i.test(msg)) throw new Error('Nội dung quá dài so với bộ nhớ ngữ cảnh (4096 token). Hãy chia nhỏ đề.');
    throw new Error('Lỗi AI: ' + msg);
  } finally {
    busy = false;
    try { localStorage.removeItem('vb_running'); } catch { /* */ }
    // Tự giải phóng bộ nhớ GPU sau 3 phút không dùng
    idleTimer = setTimeout(() => { if (!busy) unload(); }, 3 * 60 * 1000);
  }
  return { text, stopped: finish === 'abort', truncated: finish === 'length' };
}

export async function stop() {
  if (engine) await engine.interruptGenerate();
}
