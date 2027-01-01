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
    this.chunks = []; this.chunkIndex = 0; this.keyDone = false; this.key = []; this.warnings = []; this.historyId = null;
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
  get doc() { const d = (this.isSolve ? L.parseFor(this.input, this.raw, this.verifyRaw) : L.parseResult(this.raw, this.verifyRaw)); d.warnings.push(...this.warnings); return d; }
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
  return S.sha1(['v5', j.kind, j.detailed, j.quality, j.literal, S.settings.model, j.input].join('|'));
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
    const k = job.key[index];
    system = L.explainSystem(k.number, L.hasOptions(chunk));
    user = `Đề bài:\n${chunk}\n\nĐáp án đã chốt: ${k.answer}`;
  } else if (job.kind === 'bilingual') {
    system = L.translateSystem(L.detectLang(job.input) === 'vi' ? 'viEn' : 'enVi', job.literal, index > 0 ? job.chunks[index - 1].slice(-200) : '');
  } else {
    system = L.translateSystem(job.kind, job.literal, index > 0 ? job.chunks[index - 1].slice(-300) : '');
  }
  const msgs = [{ role: 'system', content: system }, { role: 'user', content: user }];
  if (prefix) {
    msgs.push({ role: 'assistant', content: prefix });
    msgs.push({ role: 'user', content: 'Viết TIẾP phần còn lại ngay sau chỗ đã dừng, giữ đúng định dạng, không lặp lại phần đã viết.' });
  }
  return msgs;
}

/** Bước 1: chỉ chốt đáp án (ngắn nên nhanh và chính xác hơn), để bảng đáp án hiện trước phần giải thích. */
async function answerAll(job) {
  const text = L.normalizeExercise(job.input);
  const maxOut = 600;
  // Đo thực tế: mô hình 0.6B làm tốt hơn với lời nhắc tiếng Việt, từ 1.7B trở lên hợp lời nhắc tiếng Anh ngắn
  const main = S.settings.model === 'qwen3-0.6b' ? null : L.EXAM_SYSTEM;
  const ask = async (t, label, system, temperature) => {
    const found = [];
    const parts = L.splitExercise(t, N_CTX - 400 - maxOut, 5);
    for (let i = 0; i < parts.length; i++) {
      const nums = L.questionNumbers(parts[i]);
      job.phase = label + (parts.length > 1 ? ` (phần ${i + 1}/${parts.length})` : '') + '…';
      job.progress = parts.length > 1 ? i / parts.length : null; job.tick(true);
      const r = await E.generate([{ role: 'system', content: system || L.solveSystem(L.countQuestions(parts[i]), nums) },
        { role: 'user', content: (system ? (nums.length ? '' : '1. ') : 'Đề bài:\n') + parts[i] }], { maxTokens: maxOut, temperature });
      if (r.stopped) return null;
      found.push(...L.parseAnswers(parts[i], L.stripThink(r.text)));
    }
    return found;
  };
  const halt = () => { job.stopped = true; job.running = false; job.phase = 'Đã dừng'; job.tick(true); return false; };
  const key = await ask(text, 'AI đang giải đề', main, 0.1);
  if (!key) return halt();
  const want = L.questionNumbers(text);
  if (want.length >= 2) {
    const missing = () => want.filter((n) => !key.some((k) => k.number === String(n)));
    if (missing().length && job.quality !== 'fast') {
      const more = await ask(L.pickQuestions(text, missing()), 'Đang giải bổ sung câu bị sót', main, 0.1);
      if (!more) return halt();
      key.push(...more);
    }
    if (missing().length) job.warnings.push(`AI chưa trả lời được các câu: ${missing().join(', ')}. Hãy kiểm tra lại đề (có thể bị mờ hoặc thiếu).`);
  }
  if (job.quality === 'accurate' && key.length) {
    // Giải lại từng câu, cho AI suy nghĩ trước khi chốt. Nghĩ chưa xong thì giữ đáp án giải nhanh.
    const lines = [], unsure = [];
    for (let i = 0; i < key.length; i++) {
      const k = key[i];
      const q = want.length >= 2 ? L.pickQuestions(text, [parseInt(k.number, 10)]) : text;
      const label = `AI đang suy nghĩ kỹ câu ${k.number} (${i + 1}/${key.length})`;
      const room = Math.min(1400, N_CTX - L.estimateTokens(q) - 150);
      if (room < 500) { unsure.push(`Câu ${k.number}: đoạn văn quá dài nên chưa kiểm tra lại được.`); continue; }
      job.phase = label + '…'; job.progress = i / key.length; job.tick(true);
      const r = await E.generate([{ role: 'system', content: L.THINK_SYSTEM }, { role: 'user', content: q }], {
        maxTokens: room, temperature: 0.6, topP: 0.95, think: true,
        onText: (t) => { job.progress = (i + Math.min(0.95, t.length / 4 / room)) / key.length; job.tick(); },
      });
      if (r.stopped) return halt();
      const end = r.text.lastIndexOf('</think>');
      const got = end < 0 ? '' : L.parseAnswers(q, r.text.slice(end + 8))[0]?.answer || '';
      if (!got) unsure.push(`Câu ${k.number}: AI suy nghĩ chưa ra kết luận, đang giữ đáp án giải nhanh. Nên xem lại câu này.`);
      else if (!L.sameAnswer(got, k.answer)) { lines.push(`${k.number}. ${got} (SỬA từ ${k.answer.replace(/[()]/g, '')})`); k.answer = got; }
    }
    job.verifyParts = [[lines.length ? '## BẢNG ĐÁP ÁN ĐÃ KIỂM TRA\n' + lines.join('\n') : '', unsure.length ? '## LƯU Ý\n' + unsure.join('\n') : ''].filter(Boolean).join('\n') || '## KIỂM TRA\nLượt giải kỹ cho cùng đáp án với lượt giải nhanh.'];
  }
  job.key = key; job.keyDone = true;
  if (key.length) job.outputs.push('## BẢNG ĐÁP ÁN\n' + key.map((k) => `${k.number}. ${k.answer}`).join('\n'));
  else job.warnings.push('AI không đưa ra được đáp án. Đề có thể thiếu dữ kiện hoặc chữ bị nhận diện sai; hãy kiểm tra lại nội dung.');
  job.tick(true);
  return true;
}

async function run(job, prefix = '') {
  if (job.isSolve) {
    if (!job.keyDone && !(await answerAll(job))) return;
    if (!job.detailed || !job.key.length) return finish(job, job.key.length > 0);
  }
  const b = budget(job);
  if (!job.chunks.length) {
    if (job.isSolve) {
      // Mỗi câu một lượt giải thích: mô hình nhỏ hay bỏ sót khi gộp nhiều câu
      const text = L.normalizeExercise(job.input);
      const many = L.questionNumbers(text).length >= 2;
      job.chunks = job.key.map((k) => {
        const c = many ? L.pickQuestions(text, [parseInt(k.number, 10)]) : text;
        return L.estimateTokens(c) <= b.inputBudget ? c : L.splitText(c, b.inputBudget).pop();
      });
    } else if (job.kind === 'bilingual') job.chunks = L.splitSentences(job.input.trim()); // từng câu một nên không bao giờ gộp hay sót câu
    else job.chunks = L.splitText(job.input.trim(), b.inputBudget);
  }
  const first = job.chunkIndex;
  const isTr = !job.isSolve && job.kind !== 'bilingual';
  const isBi = job.kind === 'bilingual';
  const dir = isBi ? (L.detectLang(job.input) === 'vi' ? 'viEn' : 'enVi') : job.kind;
  for (let i = first; i < job.chunks.length; i++) {
    job.chunkIndex = i;
    let pre = i === first ? prefix : '';
    if (isTr && !pre) pre = '## BẢN DỊCH\n';
    if (isBi) pre = dir === 'viEn' ? `VI: ${job.chunks[i]}\nEN: ` : `EN: ${job.chunks[i]}\nVI: `;
    if (job.isSolve) pre = await translateQuestion(job, i);
    if (pre === null) return;
    const part = job.chunks.length > 1 ? ` (phần ${i + 1}/${job.chunks.length})` : '';
    job.phase = `AI đang đọc nội dung${part}…`; job.progress = null; job.tick(true);
    const res = await E.generate(buildMessages(job, job.chunks[i], i, job.isSolve || isBi || pre === '## BẢN DỊCH\n' ? '' : pre), {
      maxTokens: b.maxOut,
      temperature: job.isSolve ? 0.2 : 0.3,
      onText: (t) => {
        job.partial = L.stripThink(pre ? pre + t : t);
        job.phase = `AI đang viết kết quả${part}… ${Math.round(job.partial.length / 4)} từ`;
        job.progress = (i + Math.min(1, job.partial.length / (b.maxOut * 3.2))) / job.chunks.length;
        job.tick();
      },
    });
    let full = L.stripThink(pre ? pre + res.text : res.text).trim();
    // Đáp án đã chốt ở bước 1: bỏ dòng đáp án lặp lại trong phần giải thích
    if (job.isSolve) full = full.replace(/^[\s*]*ĐÁP ÁN[^:\n]*:.*\n?/gm, '').replace(/^(#+ CÂU .*\n[\s\S]*?)^#+ CÂU .*\n/m, '$1');
    if (res.stopped) {
      job.partial = full; job.stopped = true; job.running = false; job.phase = 'Đã dừng'; job.tick(true);
      return;
    }
    if (job.isSolve && !res.stopped && !/GIẢI THÍCH:[ \t]*\n?[ \t]*(?!LOẠI TRỪ|KIẾN THỨC|#)\S/.test(full)) {
      // Mô hình nhỏ đôi khi bỏ trống mẫu: hỏi lại bằng một câu đơn giản
      const k = job.key[i];
      const w = await E.generate([{ role: 'system', content: 'Bạn là giáo viên tiếng Anh người Việt. Giải thích ngắn gọn bằng tiếng Việt, 2-3 câu, không dùng tiêu đề.' },
        { role: 'user', content: `${job.chunks[i]}\n\nVì sao đáp án đúng là "${k.answer}"?` }], { maxTokens: 220, temperature: 0.2 });
      const t = L.stripThink(w.text).replace(/^#+.*$/gm, '').trim();
      const rest = full.split(/^#+ CÂU .*\n/m).slice(0, 2).join('').replace(/^(GIẢI THÍCH|LOẠI TRỪ):[ \t]*$/gm, '').trim();
      if (!w.stopped && t) full = `## CÂU ${k.number}\n${rest.replace(/^(?=KIẾN THỨC:)/m, `GIẢI THÍCH: ${t}\n`)}${/^KIẾN THỨC:/m.test(rest) ? '' : `\nGIẢI THÍCH: ${t}`}`;
    }
    if (job.isSolve && !res.stopped) {
      // AI giải thích bằng tiếng Anh: dịch phần đó sang tiếng Việt, không để nguyên
      const fixed = await translateFields(full);
      if (fixed) full = fixed;
    }
    if (isBi) full = pre + res.text.trim().replace(/\s*\n\s*/g, ' ');
    if (isTr || isBi) {
      const head = isBi ? pre : '## BẢN DỊCH\n';
      if (!L.rightLang(dir, isBi ? res.text : full.replace(/^#+ BẢN DỊCH\s*/, ''))) {
        // AI chép lại nguyên văn: nhắc lại rõ hơn một lần
        job.phase = `Đang dịch lại${part}…`; job.tick(true);
        const to = dir === 'viEn' ? 'English' : 'Vietnamese';
        const r2 = await E.generate([{ role: 'system', content: L.translateSystem(dir, job.literal) },
          { role: 'user', content: `Translate into ${to}:\n${job.chunks[i]}\n\n${to} translation:` }], { maxTokens: b.maxOut, temperature: 0.6 });
        const again = L.stripThink(r2.text).trim();
        if (!r2.stopped && L.rightLang(dir, again)) full = head + (isBi ? again.replace(/\s*\n\s*/g, ' ') : again);
        else if (!job.warnings.length) job.warnings.push('AI chưa dịch được trọn vẹn đoạn này. Hãy bấm XỬ LÝ lại hoặc chọn mô hình lớn hơn.');
      }
    }
    job.partial = '';
    job.outputs.push(full);
    if (res.truncated) job.warnings.push(`Kết quả phần ${i + 1} có thể bị cắt do giới hạn độ dài. Hãy chia nhỏ đề.`);
    if (job.quality === 'accurate' && isTr) await verify(job, i, b.maxOut);
    if (isTr && i === 0 && job.quality !== 'fast') await addNotes(job, job.chunks[0]);
  }
  await finish(job, true);
}

/** Dịch câu hỏi và các phương án của câu thứ i, trả về phần đầu của thẻ kết quả (null nếu người dùng bấm Dừng). */
async function translateQuestion(job, i) {
  const k = job.key[i];
  const { q, options } = L.questionParts(job.input, k.number);
  const vi = L.detectLang(q) === 'vi';
  let head = `## CÂU ${k.number}\n`;
  if (q && !vi) {
    job.phase = `Đang dịch câu ${k.number}…`; job.progress = i / job.chunks.length; job.tick(true);
    const r = await E.generate([{ role: 'system', content: L.translateSystem('enVi', false) }, { role: 'user', content: q.slice(-900) }], { maxTokens: 300, temperature: 0.1 });
    if (r.stopped) { job.stopped = true; job.running = false; job.phase = 'Đã dừng'; job.partial = ''; job.tick(true); return null; }
    const t = L.stripThink(r.text).trim();
    if (L.rightLang('enVi', t)) head += `DỊCH CÂU HỎI: ${t}\n`;
    // Mô hình 0.6B dịch từ đơn sai quá nhiều: thà không hiện còn hơn hiện sai
    if (options.length && S.settings.model !== 'qwen3-0.6b') {
      const rows = [];
      for (const x of options) {
        const word = x.replace(/^\(?[A-Da-d][.)]\s*/, '');
        const o = await E.generate([{ role: 'system', content: 'You are a professional English–Vietnamese translator. Output only the Vietnamese translation.' },
          { role: 'user', content: `Translate into Vietnamese: "${word}"` }], { maxTokens: 60, temperature: 0.1 });
        if (o.stopped) { job.stopped = true; job.running = false; job.phase = 'Đã dừng'; job.partial = ''; job.tick(true); return null; }
        const m = L.stripThink(o.text).split('\n')[0].replace(/^.*(?:→|=)\s*/, '').replace(/["“”*]/g, '').trim().replace(/\.$/, '');
        rows.push(m && m.toLowerCase() !== word.toLowerCase().replace(/\.$/, '') ? `${x} → ${m}` : x);
      }
      if (rows.some((r) => r.includes('→'))) head += 'DỊCH PHƯƠNG ÁN:\n' + rows.join('\n') + '\n';
    }
  }
  return head;
}

/** Dịch sang tiếng Việt các mục giải thích mà AI lỡ viết bằng tiếng Anh. */
async function translateFields(md) {
  const out = [];
  for (const part of md.split(/^(?=(?:GIẢI THÍCH|LOẠI TRỪ|KIẾN THỨC|DỊCH CÂU HỎI|DỊCH PHƯƠNG ÁN):)/m)) {
    const m = part.match(/^(GIẢI THÍCH|LOẠI TRỪ|KIẾN THỨC):\s*([\s\S]+)$/);
    if (!m || m[2].trim().length < 40 || L.detectLang(m[2]) !== 'en') { out.push(part); continue; }
    const r = await E.generate([{ role: 'system', content: L.translateSystem('enVi', false) + ' Keep quoted English words in English.' }, { role: 'user', content: m[2].trim() }], { maxTokens: 350, temperature: 0.1 });
    if (r.stopped) return null;
    out.push(`${m[1]}: ${L.stripThink(r.text).trim()}\n`);
  }
  return out.join('');
}

/** Thẻ Từ vựng và Ngữ pháp đi kèm bản dịch. */
async function addNotes(job, text) {
  job.phase = 'Đang soạn từ vựng và ngữ pháp…'; job.progress = null; job.tick(true);
  const base = job.outputs[0];
  const r = await E.generate([{ role: 'system', content: L.notesSystem(text) }, { role: 'user', content: text }], {
    maxTokens: 500, temperature: 0.2, onText: (t) => { job.outputs[0] = base + '\n\n' + L.stripThink(t); job.tick(); },
  });
  const t = L.stripThink(r.text).trim();
  job.outputs[0] = /^#+\s*(TỪ VỰNG|NGỮ PHÁP)/m.test(t) ? base + '\n\n' + t.slice(t.search(/^#+\s*(TỪ VỰNG|NGỮ PHÁP)/m)) : base;
}

async function verify(job, i, maxOut) {
  const out = job.outputs[i];
  const part = job.chunks.length > 1 ? ` (phần ${i + 1}/${job.chunks.length})` : '';
  job.phase = `Đang kiểm tra lại${part}…`; job.progress = null; job.tick(true);
  if (job.kind !== 'bilingual') {
    const tr = L.translationText(L.parseResult(out));
    if (!tr) return;
    const r = await E.generate([{ role: 'system', content: L.VERIFY_TRANSLATE },
      { role: 'user', content: `BẢN GỐC:\n${job.chunks[i]}\n\nBẢN DỊCH:\n${tr}` }], {
      maxTokens: maxOut, temperature: 0.2,
      onText: (t) => { job.phase = `Đang biên tập lại bản dịch${part}… ${Math.round(t.length / 4)} từ`; job.tick(); },
    });
    const fixed = L.stripThink(r.text).trim();
    const fixedTr = L.translationText(L.parseResult(fixed));
    if (!r.stopped && fixedTr.length > tr.length * 0.6 && L.rightLang(job.kind, fixedTr)) {
      const idx = out.search(/^\s*#{1,4}\s*TỪ VỰNG/m);
      job.outputs[i] = idx >= 0 ? fixed + '\n\n' + out.slice(idx) : fixed;
    }
  }
}

async function finish(job, cache) {
  job.running = false; job.finished = true; job.progress = 1;
  job.phase = job.fromCache ? 'Lấy từ bộ nhớ đệm (đã xử lý trước đó)' : 'Hoàn tất';
  if (cache && job.record && !job.warnings.length) await S.cachePut(await cacheKey(job), job.raw, job.verifyRaw);
  if (job.record) job.historyId = await S.addHistory(job.kindLabel, job.input, job.raw, job.verifyRaw);
  job.tick(true);
}
