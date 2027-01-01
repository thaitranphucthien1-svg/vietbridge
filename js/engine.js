// Engine AI chạy trong trình duyệt bằng WebGPU (WebLLM), tách ra Web Worker để giao diện không bị đơ.
// Thư viện 6,8 MB chỉ được đọc khi thật sự cần, để app mở lên là dùng được ngay.
let lib = null;
const getLib = () => (lib ??= import('../vendor/web-llm/index.js').catch((e) => { lib = null; throw e; }));

export const MODELS = [
  { key: 'qwen3-0.6b', name: 'Qwen3 0.6B', f16: 'Qwen3-0.6B-q4f16_1-MLC', f32: 'Qwen3-0.6B-q4f32_1-MLC', downloadGB: 0.35, vramGB: 1.4,
    note: 'Rất nhẹ, nhanh. Chỉ hợp dịch câu ngắn; giải bài kém chính xác.' },
  { key: 'qwen3-1.7b', name: 'Qwen3 1.7B', f16: 'Qwen3-1.7B-q4f16_1-MLC', f32: 'Qwen3-1.7B-q4f32_1-MLC', downloadGB: 1.0, vramGB: 2.0,
    note: 'Hợp với iPhone RAM 6 GB (14 Pro, 14 Pro Max, 15…). Dịch tốt, giải bài cơ bản – trung bình.' },
  { key: 'qwen3-4b', name: 'Qwen3 4B', f16: 'Qwen3-4B-q4f16_1-MLC', f32: 'Qwen3-4B-q4f32_1-MLC', downloadGB: 2.3, vramGB: 3.4,
    note: 'Giải đúng nhiều hơn rõ rệt nhưng cần nhiều bộ nhớ. Dành cho iPhone RAM 8 GB trở lên; máy 6 GB như 14 Pro Max dễ bị Safari đóng app. Nếu app tự đóng, hãy dùng Qwen3 1.7B.' },
];

/** Safari không cho biết RAM, nên đoán theo cỡ màn hình: 402×874, 420×912, 440×956 chỉ có từ iPhone 16 Pro trở đi (RAM từ 8 GB). */
export const bigPhone = (() => {
  if (typeof screen === 'undefined' || !/iPhone/.test(navigator.userAgent)) return false;
  return Math.min(screen.width, screen.height) >= 402 && [874, 912, 956].includes(Math.max(screen.width, screen.height));
})();
export const recommended = bigPhone ? 'qwen3-4b' : 'qwen3-1.7b';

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
export let loading = false;
const NET_ERR = /fetch|network|Load failed/i;
const within = (p, ms, msg) => {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(msg)), ms); })]).finally(() => clearTimeout(t));
};
// Người dùng tự đóng/tải lại trang thì không phải do thiếu bộ nhớ (khi bị hệ thống đóng, pagehide không chạy)
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => { try { localStorage.removeItem('vb_running'); } catch { /* */ } });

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
  try {
    const ok = await (await getLib()).hasModelInCache(await modelIdFor(m));
    try { ok ? localStorage.setItem('vb_has_' + m.key, '1') : localStorage.removeItem('vb_has_' + m.key); } catch { /* */ }
    return ok;
  } catch { return false; }
}
/** Lần kiểm tra trước mô hình đã có chưa (trả lời ngay, không phải đọc thư viện). */
export const cachedHint = (m) => { try { return localStorage.getItem('vb_has_' + m.key) === '1'; } catch { return false; } };
/** Nạp sẵn mô hình trong lúc người dùng còn đang nhập, để bấm XỬ LÝ là chạy ngay. */
let warming = false;
export async function warm(m) {
  if (engine || loading || warming || !cachedHint(m)) return;
  warming = true;
  // Kiểm tra thật: nếu Safari đã xóa mô hình thì không được tự ý tải lại
  const ok = await isCached(m);
  warming = false;
  if (!ok || engine || loading) return;
  load(m).then(() => armIdle()).catch(() => { /* lỗi sẽ được báo khi bấm XỬ LÝ */ });
}
function armIdle() {
  clearTimeout(idleTimer);
  // Tự giải phóng bộ nhớ GPU sau 3 phút không dùng
  idleTimer = setTimeout(() => { if (!busy) unload(); }, 3 * 60 * 1000);
}

export async function deleteModel(m) {
  if (loadedId === (await modelIdFor(m))) await unload();
  try { localStorage.removeItem('vb_has_' + m.key); } catch { /* */ }
  await (await getLib()).deleteModelAllInfoInCache(await modelIdFor(m));
}

/** Nạp mô hình (tải về lần đầu, các lần sau đọc từ bộ nhớ máy). onProgress(0..1, text). */
let pending = null; // lần nạp đang chạy: { id, p, cbs }
export async function load(m, onProgress) {
  const id = await modelIdFor(m);
  if (engine && loadedId === id) return;
  if (pending && pending.id === id) { if (onProgress) pending.cbs.add(onProgress); return pending.p; }
  if (pending) await pending.p.catch(() => {});
  loading = true;
  const cbs = new Set(onProgress ? [onProgress] : []);
  const p = loadInner(m, id, (v, t) => cbs.forEach((f) => f(v, t)));
  pending = { id, p, cbs };
  try {
    await p;
    try { localStorage.setItem('vb_has_' + m.key, '1'); } catch { /* */ }
  } finally { loading = false; pending = null; }
}

async function loadInner(m, id, onProgress) {
  await unload();
  const webllm = await getLib();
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
    // Worker hỏng có thể im lặng mãi: hỏi thử trước, không trả lời thì chuyển sang chạy trên trang.
    // Sau đó chỉ coi là treo nếu 5 phút không có tiến triển (mạng chậm vẫn được chờ).
    const crashed = new Promise((_, rej) => worker.addEventListener('error', (ev) => rej(new Error('Worker lỗi: ' + (ev.message || 'không rõ')))));
    crashed.catch(() => {});
    await Promise.race([within(engine.getMaxStorageBufferBindingSize(), 20000, 'Worker không phản hồi'), crashed]);
    let lastBeat = Date.now();
    let timer;
    engine.setInitProgressCallback((r) => { lastBeat = Date.now(); cb(r); });
    const stalled = new Promise((_, rej) => {
      timer = setInterval(() => { if (Date.now() - lastBeat > 300000) rej(new Error('Worker không phản hồi')); }, 2000);
    });
    try {
      await Promise.race([engine.reload(id, { context_window_size: CTX }), crashed, stalled]);
    } finally { clearInterval(timer); }
  };
  try {
    try {
      await tryLoad(!noWorker);
      mode = noWorker ? 'main' : 'worker';
    } catch (e) {
      // Một số bản Safari chưa cho WebGPU chạy trong Web Worker: chạy lại trực tiếp trên trang
      if (noWorker || NET_ERR.test(String(e && e.message || e))) throw e; // mất mạng thì đổi cách chạy cũng vô ích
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
    } else if (NET_ERR.test(msg)) {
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
  const e = engine, w = worker;
  engine = null; worker = null; loadedId = null;
  // Worker đã hỏng sẽ không bao giờ trả lời: chờ tối đa 3 giây rồi tắt hẳn
  if (e) { try { await within(e.unload(), 3000, 'hết giờ'); } catch { /* bỏ qua */ } }
  if (w) w.terminate();
}

export const isLoaded = () => !!engine;

/** Sinh văn bản theo luồng. Trả { text, stopped, truncated }. */
export async function generate(messages, { maxTokens = 1024, temperature = 0.3, topP = 0.8, think = false, onText } = {}) {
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
      extra_body: { enable_thinking: think },
    });
    for await (const chunk of stream) {
      const c = chunk.choices[0];
      if (c?.delta?.content) { text += c.delta.content; onText && onText(text); }
      if (c?.finish_reason) finish = c.finish_reason;
    }
  } catch (e) {
    const msg = String(e && e.message || e);
    if (/context|window|exceed/i.test(msg)) throw new Error(`Nội dung quá dài so với bộ nhớ ngữ cảnh (${CTX} token). Hãy chia nhỏ đề.`);
    throw new Error('Lỗi AI: ' + msg);
  } finally {
    busy = false;
    try { localStorage.removeItem('vb_running'); } catch { /* */ }
    armIdle();
  }
  return { text, stopped: finish === 'abort', truncated: finish === 'length' };
}

export async function stop() {
  if (engine) await engine.interruptGenerate();
}
