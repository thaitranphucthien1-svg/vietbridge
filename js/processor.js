// Điều phối xử lý: chia nhỏ, sinh kết quả, kiểm tra lại, giải bổ sung câu sót, bộ nhớ đệm, lịch sử.
import * as L from './logic.js';
import * as E from './engine.js';
import * as S from './store.js';

export const MODE_LABELS = {
  auto: 'TỰ ĐỘNG', enVi: 'ANH – VIỆT', viEn: 'VIỆT – ANH',
  solveQuick: 'GIẢI NHANH', solveDetail: 'GIẢI CHI TIẾT', bilingual: 'DỊCH SONG NGỮ',
};

import { CTX as N_CTX } from './engine.js';

export class Job extends EventTarget {
  constructor(input, mode, quality, { literal = false, record = true } = {}) {
    super();
    Object.assign(this, { input, mode, quality, literal, record });
    this.running = false; this.stopped = false; this.finished = false; this.fromCache = false;
    this.phase = ''; this.progress = null; this.error = null;
    this.outputs = []; this.verifyParts = []; this.partial = '';
    this.chunks = []; this.chunkIndex = 0; this.warnings = []; this.historyId = null;
    this.detailed = true;
    if (mode === 'auto') this.kind = L.autoKind(input);
    else if (mode === 'solveQuick') { this.kind = 'solve'; this.detailed = false; }
    else if (mode === 'solveDetail') this.kind = 'solve';
    else this.kind = mode; // enVi, viEn, bilingual
    if (this.kind === 'solve' && quality === 'fast' && mode === 'auto') this.detailed = false;
    this.expected = this.kind === 'solve' ? L.countQuestions(input) : 0;
    this._t = 0;
  }
  get isSolve() { return this.kind === 'solve'; }
  get kindLabel() {
    return { solve: this.detailed ? 'Giải chi tiết' : 'Giải nhanh',
      enVi: this.literal ? 'Dịch Anh–Việt (sát nghĩa)' : 'Dịch Anh–Việt',
      viEn: this.literal ? 'Dịch Việt–Anh (sát nghĩa)' : 'Dịch Việt–Anh',
      bilingual: 'Dịch song ngữ' }[this.kind];
  }
  get raw() { return [...this.outputs, ...(this.partial ? [this.partial] : [])].join('\n\n'); }
  get verifyRaw() { return this.verifyParts.length ? this.verifyParts.join('\n\n') : null; }
  get doc() { const d = L.parseResult(this.raw, this.verifyRaw); d.warnings.push(...this.warnings); return d; }
  tick(force) {
    const now = performance.now();
    if (force || now - this._t > 90) { this._t = now; this.dispatchEvent(new Event('change')); }
    else if (!this._pending) {
      this._pending = setTimeout(() => { this._pending = null; this._t = performance.now(); this.dispatchEvent(new Event('change')); }, 100);
    }
  }
}

const modelSpec = () => E.MODELS.find((m) => m.key === S.settings.model) || E.MODELS[1];

async function cacheKey(j) {
  return S.sha1([j.kind, j.detailed, j.quality, j.literal, S.settings.model, j.input].join('|'));
}

export async function ensureModel(onProgress) {
  const g = await E.gpuInfo();
  if (!g.ok) throw new Error(g.reason);
  await E.load(modelSpec(), onProgress);
}

export async function start(job) {
  job.running = true; job.phase = 'Đang chuẩn bị…'; job.tick(true);
  try {
    if (job.record) {
      const c = await S.cacheGet(await cacheKey(job));
      if (c) {
        job.outputs.push(c.output);
        if (c.verify) job.verifyParts.push(c.verify);
        job.fromCache = true;
        return await finish(job, false);
      }
    }
    job.phase = E.isLoaded() ? 'Đang chuẩn bị…' : 'Đang nạp mô hình AI vào bộ nhớ…';
    job.tick(true);
    await ensureModel((p, text) => {
      job.phase = p < 1 && /Fetch|Loading model from cache/i.test(text) ? `Đang nạp mô hình AI… ${Math.round(p * 100)}%` : 'Đang khởi động AI…';
      job.progress = p; job.tick();
    });
    await run(job);
  } catch (e) {
    job.error = e.message || String(e); job.running = false; job.tick(true);
  }
}

export async function resume(job) {
  if (!job.stopped) return;
  job.stopped = false; job.running = true; job.error = null; job.tick(true);
  try {
    await ensureModel();
    const prefix = job.partial;
    job.partial = '';
    await run(job, prefix);
  } catch (e) {
    job.error = e.message || String(e); job.running = false; job.tick(true);
  }
}

export const stop = () => E.stop();

function budget(j) {
  const sys = 850;
  const desired = j.kind === 'solve' ? (j.detailed ? 2000 : 600) : j.kind === 'bilingual' ? 1800 : 1600;
  const maxOut = Math.min(desired, N_CTX - sys - (N_CTX < 4096 ? 350 : 500));
  return { maxOut, inputBudget: N_CTX - sys - maxOut };
}

function buildMessages(job, chunk, index, prefix) {
  let system, user = chunk;
  if (job.kind === 'solve') {
    const exp = job.chunks.length === 1 ? job.expected : L.countQuestions(chunk);
    system = L.solveSystem(job.detailed, exp);
    user = 'Đề bài:\n' + chunk;
  } else if (job.kind === 'bilingual') {
    system = L.bilingualSystem(L.detectLang(chunk) === 'vi');
  } else {
    system = L.translateSystem(job.kind, job.literal, job.quality !== 'fast' && index === 0);
    if (index > 0) {
      const prev = job.chunks[index - 1];
      user = `(Đoạn trước để giữ ngữ cảnh, KHÔNG dịch lại: …${prev.slice(-400)})\n\nVĂN BẢN CẦN DỊCH:\n${chunk}`;
    }
  }
  const msgs = [{ role: 'system', content: system }, { role: 'user', content: user }];
  if (prefix) {
    msgs.push({ role: 'assistant', content: prefix });
    msgs.push({ role: 'user', content: 'Viết TIẾP phần còn lại ngay sau chỗ đã dừng, giữ đúng định dạng, không lặp lại phần đã viết.' });
  }
  return msgs;
}

async function run(job, prefix = '') {
  const b = budget(job);
  if (!job.chunks.length) {
    const text = job.isSolve ? L.normalizeExercise(job.input) : job.input.trim();
    const perChunk = job.detailed ? Math.max(1, Math.floor(b.maxOut / 330)) : Math.max(1, Math.floor(b.maxOut / 30));
    job.chunks = job.isSolve ? L.splitExercise(text, b.inputBudget, perChunk) : L.splitText(text, b.inputBudget);
  }
  const first = job.chunkIndex;
  for (let i = first; i < job.chunks.length; i++) {
    job.chunkIndex = i;
    const pre = i === first ? prefix : '';
    const part = job.chunks.length > 1 ? ` (phần ${i + 1}/${job.chunks.length})` : '';
    job.phase = `AI đang đọc nội dung${part}…`; job.progress = null; job.tick(true);
    const res = await E.generate(buildMessages(job, job.chunks[i], i, pre), {
      maxTokens: b.maxOut,
      temperature: job.isSolve ? 0.2 : 0.3,
      onText: (t) => {
        job.partial = L.stripThink(pre ? pre + t : t);
        job.phase = `AI đang viết kết quả${part}… ${Math.round(job.partial.length / 4)} từ`;
        job.progress = (i + Math.min(1, job.partial.length / (b.maxOut * 3.2))) / job.chunks.length;
        job.tick();
      },
    });
    const full = L.stripThink(pre ? pre + res.text : res.text).trim();
    if (res.stopped) {
      job.partial = full; job.stopped = true; job.running = false; job.phase = 'Đã dừng'; job.tick(true);
      return;
    }
    job.partial = '';
    job.outputs.push(full);
    if (res.truncated) job.warnings.push(`Kết quả phần ${i + 1} có thể bị cắt do giới hạn độ dài. Hãy chia nhỏ đề.`);
    if (job.quality === 'accurate') await verify(job, i, b.maxOut);
  }
  if (job.isSolve && job.quality !== 'fast') await fillMissing(job, b.maxOut);
  await finish(job, true);
}

async function verify(job, i, maxOut) {
  const out = job.outputs[i];
  const part = job.chunks.length > 1 ? ` (phần ${i + 1}/${job.chunks.length})` : '';
  job.phase = `Đang kiểm tra lại${part}…`; job.progress = null; job.tick(true);
  if (job.isSolve) {
    const key = L.answerKeyText(L.parseResult(out));
    if (!key) return;
    const r = await E.generate([{ role: 'system', content: L.VERIFY_SOLVE },
      { role: 'user', content: `ĐỀ BÀI:\n${job.chunks[i]}\n\nĐÁP ÁN NHÁP:\n${key}` }], { maxTokens: Math.min(800, maxOut), temperature: 0.1 });
    if (!r.stopped) job.verifyParts.push(L.stripThink(r.text).trim());
  } else if (job.kind !== 'bilingual') {
    const tr = L.translationText(L.parseResult(out));
    if (!tr) return;
    const r = await E.generate([{ role: 'system', content: L.VERIFY_TRANSLATE },
      { role: 'user', content: `BẢN GỐC:\n${job.chunks[i]}\n\nBẢN DỊCH:\n${tr}` }], {
      maxTokens: maxOut, temperature: 0.2,
      onText: (t) => { job.phase = `Đang biên tập lại bản dịch${part}… ${Math.round(t.length / 4)} từ`; job.tick(); },
    });
    const fixed = L.stripThink(r.text).trim();
    if (!r.stopped && fixed.includes('BẢN DỊCH')) {
      const idx = out.search(/^\s*#{1,4}\s*TỪ VỰNG/m);
      job.outputs[i] = idx >= 0 ? fixed + '\n\n' + out.slice(idx) : fixed;
    }
  }
}

async function fillMissing(job, maxOut) {
  const want = L.questionNumbers(job.input);
  if (want.length < 2) {
    const d = job.doc;
    if (job.expected > 0 && d.key.length < job.expected) {
      job.warnings.push(`Đề có khoảng ${job.expected} câu nhưng AI mới trả lời ${d.key.length} câu. Hãy kiểm tra lại.`);
    }
    return;
  }
  const have = new Set(job.doc.key.map((k) => parseInt(k.number, 10)));
  const missing = want.filter((n) => !have.has(n));
  if (!missing.length) return;
  const input = L.normalizeExercise(job.input);
  if (L.estimateTokens(input) > N_CTX - 850 - Math.min(maxOut, 1200)) {
    job.warnings.push(`AI chưa trả lời các câu: ${missing.join(', ')}. Hãy dán riêng các câu này để giải.`);
    return;
  }
  job.phase = `Đang giải bổ sung câu bị sót: ${missing.join(', ')}…`; job.tick(true);
  const r = await E.generate([{ role: 'system', content: L.solveSystem(job.detailed) },
    { role: 'user', content: `Đề bài:\n${input}\n\nCHỈ GIẢI CÁC CÂU CÒN THIẾU: ${missing.join(', ')}. Không giải lại các câu khác. Giữ đúng định dạng.` }],
  { maxTokens: Math.min(maxOut, 1200), temperature: 0.2, onText: (t) => { job.partial = L.stripThink(t); job.tick(); } });
  job.partial = '';
  if (!r.stopped) job.outputs.push(L.stripThink(r.text).trim());
  const keys = job.doc.key;
  const still = want.filter((n) => !keys.some((k) => k.number === String(n)));
  if (still.length) job.warnings.push(`AI chưa trả lời được các câu: ${still.join(', ')}. Hãy kiểm tra lại đề (có thể bị mờ hoặc thiếu).`);
}

async function finish(job, cache) {
  job.running = false; job.finished = true; job.progress = 1;
  job.phase = job.fromCache ? 'Lấy từ bộ nhớ đệm (đã xử lý trước đó)' : 'Hoàn tất';
  if (cache && job.record && !job.warnings.length) await S.cachePut(await cacheKey(job), job.raw, job.verifyRaw);
  if (job.record) job.historyId = await S.addHistory(job.kindLabel, job.input, job.raw, job.verifyRaw);
  job.tick(true);
}
