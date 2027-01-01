// VietBridge AI (web) — phân tích đề, lời nhắc, tách kết quả. Không phụ thuộc giao diện.

// ---------------- Phân tích văn bản ----------------
const VI_CHARS = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/gi;
const LETTERS = /[A-Za-zÀ-ỹđĐ]/g;
const OPTION_LINE = /^\s*\(?[A-Da-d][.)]\s+\S/gm;
const Q_NUMBER = /^\s*(?:Question|Câu|Cau|Q)?\s*(\d{1,3})\s*[.):]\s*\S/gim;
const TASK_HINTS = /(choose|circle|mark the letter|fill in|complete the|rewrite|true or false|\bT\/F\b|find the mistake|error|synonym|antonym|closest in meaning|opposite in meaning|pronounc|stress|which of the following|correct form|answer the question|_{3,}|\.{4,}|\bwhat is meant\b|according to the passage)/i;

export function detectLang(t) {
  const letters = (t.match(LETTERS) || []).length;
  if (!letters) return 'en';
  const ratio = (t.match(VI_CHARS) || []).length / letters;
  if (ratio > 0.06) return 'vi';
  if (ratio > 0.015) return 'mixed';
  return 'en';
}

export const looksLikeExercise = (t) =>
  (t.match(OPTION_LINE) || []).length >= 2 || TASK_HINTS.test(t) || t.trim().endsWith('?');

export function autoKind(t) {
  if (looksLikeExercise(t) && detectLang(t) !== 'vi') return 'solve';
  return detectLang(t) === 'vi' ? 'viEn' : 'enVi';
}

export function questionNumbers(t) {
  const nums = new Set();
  for (const m of t.matchAll(Q_NUMBER)) {
    const n = parseInt(m[1], 10);
    if (n > 0 && n < 300) nums.add(n);
  }
  const s = [...nums].sort((a, b) => a - b);
  if (s.length >= 2) return s.length >= (s[s.length - 1] - s[0] + 1) * 0.6 ? s : [];
  return s;
}

export function countQuestions(t) {
  const n = questionNumbers(t);
  if (n.length >= 2) return n.length;
  if ((t.match(OPTION_LINE) || []).length >= 2) return 1;
  return n.length === 1 ? 1 : 0;
}

export function normalizeExercise(t) {
  let s = t.replace(/\r\n/g, '\n').replace(/ /g, ' ');
  s = s.split('\n').map((line) => {
    // Ảnh chụp hay bị dính chữ: "A.on B.at C. in D. for"
    if (!/^\s*\(?A\s*[.)]\s*\S/.test(line)) return line;
    const l = line.replace(/^(\s*)\(?A\s*[.)]\s*/, '$1A. ');
    return /\s\(?B\s*[.)]\s*\S/.test(l) ? l.replace(/\s+\(?([B-D])\s*[.)]\s*(?=\S)/g, '\n$1. ') : /^\s*\(?A\s*[.)]\S*[.)]/.test(line) ? line : l;
  }).join('\n');
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

/** Chỉ giữ phần đầu đề (đoạn văn, yêu cầu) và các câu có số trong nums. */
export function pickQuestions(t, nums) {
  const q1 = /^\s*(?:Question|Câu|Cau|Q)?\s*(\d{1,3})\s*[.):]\s*\S/i;
  let keep = true;
  return t.split('\n').filter((l) => {
    const m = l.match(q1);
    if (m) keep = nums.includes(parseInt(m[1], 10));
    return keep;
  }).join('\n').trim();
}

export function splitSentences(t) {
  return t.replace(/\b(Mr|Mrs|Ms|Dr|Prof|St|vs|etc|e\.g|i\.e|TS|ThS|BS|GS|PGS|TP)\./g, '$1\u0001')
    .split(/\n+|(?<=[.!?…]["”’)]?)\s+(?=["“‘(]?[\p{Lu}\d])/u)
    .map((x) => x.replace(/\u0001/g, '.').trim()).filter(Boolean);
}

export const estimateTokens = (t) => Math.ceil(t.length / (detectLang(t) === 'vi' ? 2.2 : 3.4)) + 8;

export function splitText(t, maxTok) {
  if (estimateTokens(t) <= maxTok) return [t];
  const pieces = [];
  for (const p of t.split(/\n\s*\n/)) {
    if (estimateTokens(p) <= maxTok) pieces.push(p);
    else pieces.push(...p.split(/(?<=[.!?…])\s+/));
  }
  const out = [];
  let cur = '';
  for (const p of pieces) {
    if (cur && estimateTokens(cur + '\n\n' + p) > maxTok) { out.push(cur); cur = ''; }
    cur = cur ? cur + '\n\n' + p : p;
  }
  if (cur) out.push(cur);
  return out;
}

export function splitExercise(t, maxTok, maxQuestions = 999) {
  if (estimateTokens(t) <= maxTok && countQuestions(t) <= maxQuestions) return [t];
  const lines = t.split('\n');
  const starts = [];
  const q1 = /^\s*(?:Question|Câu|Cau|Q)?\s*(\d{1,3})\s*[.):]\s*\S/i;
  lines.forEach((l, i) => { if (q1.test(l)) starts.push(i); });
  if (starts.length < 2) return splitText(t, maxTok);
  const header = lines.slice(0, starts[0]).join('\n');
  const headerTok = estimateTokens(header);
  const useHeader = header.trim() && headerTok < maxTok / 2;
  const budget = maxTok - (useHeader ? headerTok : 0);
  const blocks = starts.map((s, k) => lines.slice(s, k + 1 < starts.length ? starts[k + 1] : lines.length).join('\n'));
  const groups = [];
  let cur = '', n = 0;
  for (const b of blocks) {
    if (cur && (estimateTokens(cur + '\n' + b) > budget || n >= maxQuestions)) { groups.push(cur); cur = ''; n = 0; }
    cur = cur ? cur + '\n' + b : b;
    n++;
  }
  if (cur) groups.push(cur);
  return useHeader ? groups.map((g) => header + '\n' + g) : groups;
}

// ---------------- Lời nhắc ----------------
const RULES = `- Chỉ dựa vào nội dung được cung cấp. Không tự ý thêm hoặc bỏ nội dung.
- Nếu đề thiếu dữ kiện, có chữ lỗi/khó đọc (thường do chụp ảnh), hoặc câu có nhiều cách hiểu: ghi rõ ở mục "## LƯU Ý". Tuyệt đối không bịa đáp án.
- Không ghi tỷ lệ phần trăm độ chính xác, không cam kết đúng 100%.`;

export function solveSystem(expected = 0, nums = []) {
  const count = nums.length
    ? `\n- Đề có các câu số: ${nums.join(', ')}. Trả lời đủ đúng các câu này, ghi đúng số câu, không thêm câu khác.`
    : expected === 1 ? '\n- Đề chỉ có 1 câu. Chỉ trả lời 1 câu, đánh số 1.'
    : expected > 0
    ? `\n- Đề có ${expected} câu: phải trả lời đủ ${expected} câu, đúng thứ tự.`
    : '\n- Giải TẤT CẢ các câu, đúng thứ tự, không bỏ câu nào.';
  return `Bạn là giáo viên tiếng Anh giỏi. Nhiệm vụ: giải nhanh bài tập tiếng Anh, chỉ đưa đáp án.
Quy tắc:${count}
${RULES}
- Trắc nghiệm: ghi chữ cái kèm nội dung phương án. Điền từ/viết lại câu/tự luận: ghi câu trả lời hoàn chỉnh. True/False: ghi True hoặc False.
Trình bày ĐÚNG định dạng:
## BẢNG ĐÁP ÁN
<số câu>. <đáp án>`;
}

/** Bước 2: giải thích đáp án đã chốt ở bước 1. Ghi sẵn số câu thật, không dùng ví dụ vì mô hình nhỏ hay chép lại. */
export function explainSystem(n, options) {
  return `Bạn là giáo viên tiếng Anh giỏi người Việt. Người dùng gửi đề bài kèm đáp án đã chốt. Hãy giải thích đáp án đó bằng tiếng Việt, ngắn gọn, mỗi mục 1-3 câu.
- GIẢI THÍCH: quy tắc ngữ pháp hoặc nghĩa của từ khiến đáp án đó đúng.
${options ? '- LOẠI TRỪ: vì sao các phương án còn lại sai.\n' : ''}- KIẾN THỨC: một điểm cần nhớ.
- Không bịa. Chỗ nào đề không rõ thì nói rõ là không đủ dữ kiện.
Điền vào đúng mẫu sau, giữ nguyên tiêu đề:
## CÂU ${n}
GIẢI THÍCH:
${options ? 'LOẠI TRỪ:\n' : ''}KIẾN THỨC:`;
}

/** Lời nhắc dịch: ngắn, bằng tiếng Anh. Bản dài bằng tiếng Việt khiến mô hình nhỏ hay chép lại nguyên văn. */
export function translateSystem(kind, literal, prev = '') {
  const vi = kind !== 'viEn';
  const to = vi ? 'Vietnamese' : 'English';
  const style = literal ? `accurate ${to}, staying close to the wording and structure of the original` : `natural, accurate ${to}`;
  return `You are a professional ${vi ? 'English–Vietnamese' : 'Vietnamese–English'} translator. Translate the text into ${style}. Translate every sentence, add nothing, keep numbers, names and line breaks. Translate idioms and phrasal verbs by meaning. Output only the ${to} translation.${prev ? `\nThe text continues this passage (context only, do not translate it): "${prev}"` : ''}`;
}
export const notesSystem = (input) => `Bạn là giáo viên tiếng Anh người Việt. Từ văn bản người dùng gửi, chọn các từ/cụm từ tiếng Anh và cấu trúc ngữ pháp đáng học, giải thích bằng tiếng Việt. Không dịch lại văn bản.
Trình bày đúng mẫu, mỗi mục một dòng bắt đầu bằng dấu "-":
## TỪ VỰNG
(tối đa ${input.length < 60 ? 3 : 8} dòng: từ tiếng Anh: nghĩa tiếng Việt, loại từ)
## NGỮ PHÁP
(tối đa 3 dòng: cấu trúc: giải thích ngắn)`;
/** Kết quả có đúng ngôn ngữ đích không (phát hiện AI chép lại nguyên văn). */
export const rightLang = (kind, text) => (kind === 'viEn' ? detectLang(text) !== 'vi' : detectLang(text) !== 'en') || (text.match(LETTERS) || []).length < 12;

/** Đề của riêng câu n: {q: phần hỏi, options: các phương án}. */
export function questionParts(input, n) {
  const t = normalizeExercise(input);
  const q1 = /^\s*(?:Question|Câu|Cau|Q)?\s*(\d{1,3})\s*[.):]\s*/i;
  let lines = t.split('\n');
  if (questionNumbers(t).length >= 2) {
    const at = lines.findIndex((l) => (l.match(q1) || [])[1] === String(n));
    if (at < 0) return { q: '', options: [] };
    let end = lines.findIndex((l, i) => i > at && q1.test(l));
    lines = lines.slice(at, end < 0 ? lines.length : end);
  }
  const opt = (l) => /^\s*\(?[A-Da-d][.)]\s+\S/.test(l);
  return { q: lines.filter((l) => l.trim() && !opt(l)).join('\n').replace(q1, '').trim(), options: lines.filter(opt).map((l) => l.trim()) };
}

/** Lời nhắc cho lượt giải có suy nghĩ trước (mức "Chính xác cao"). */
export const THINK_SYSTEM = `You are an expert English teacher. Work out the single best answer, checking every option. After thinking, reply with only the letter and text of the correct option (or True/False, or the full answer if there are no options).`;

/** Lời nhắc giải đề ngắn bằng tiếng Anh. */
export const EXAM_SYSTEM = `You are an expert English teacher taking an exam. For each question, choose the single best answer.
Reply with only the question number, the letter and the exact text of the correct option. For true/false questions reply True or False. If there are no options, reply with the missing word or the full answer. Do not explain.`;

export const VERIFY_TRANSLATE = `Bạn là biên tập viên dịch thuật. So sánh bản dịch với bản gốc: tìm chỗ thiếu ý, thêm ý, sai nghĩa, sai thuật ngữ, câu thiếu tự nhiên.
Xuất lại bản dịch HOÀN CHỈNH đã sửa và liệt kê các điểm đã sửa:
## BẢN DỊCH
(bản dịch đã sửa)
## ĐIỂM ĐÃ SỬA
- (không có thì ghi "Không phát hiện lỗi")`;

export function chatSystem(ctxIn, ctxOut) {
  const ctx = ctxIn ? `

NGỮ CẢNH BÀI ĐANG XỬ LÝ (người dùng hỏi tiếp về bài này, không cần họ nhập lại):
[ĐỀ/VĂN BẢN GỐC]
${ctxIn}
[KẾT QUẢ ĐÃ ĐƯA RA]
${ctxOut || ''}` : '';
  return `Bạn là trợ lý tiếng Anh thân thiện, giỏi giảng giải cho người Việt. Trả lời bằng tiếng Việt (ví dụ tiếng Anh giữ nguyên), rõ ràng, đúng trọng tâm.
Nếu câu hỏi thiếu dữ kiện hoặc bạn không chắc chắn, hãy nói rõ, không bịa.
Khi được yêu cầu "câu số N", hãy tra đúng câu N trong ngữ cảnh.${ctx}`;
}

export function stripThink(s) {
  let t = s.replace(/<think>[\s\S]*?<\/think>/g, '');
  const open = t.indexOf('<think>');
  if (open >= 0) t = t.slice(0, open);
  return t.replace(/<\|im_end\|>/g, '').replace(/^\s+/, '');
}

// ---------------- Tách kết quả ----------------
const FROM = 'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ';
const TO = 'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd';
export function fold(s) {
  let out = '';
  for (const ch of s.normalize('NFC').toLowerCase()) {
    const i = FROM.indexOf(ch);
    out += i >= 0 ? TO[i] : ch;
  }
  return out.toUpperCase().replace(/[*_#:]/g, '').trim();
}

const FIELD_LABELS = ['ĐÁP ÁN', 'DỊCH CÂU HỎI', 'DỊCH PHƯƠNG ÁN', 'GIẢI THÍCH', 'LOẠI TRỪ', 'KIẾN THỨC'];
const FOLDED_LABELS = FIELD_LABELS.map(fold);
const squash = (x) => x.replace(/[^A-Z]/g, '');
/** Lệch nhau tối đa 2 ký tự. */
function near(a, b) {
  if (Math.abs(a.length - b.length) > 2 || a.length < 6) return a === b;
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length] <= 2;
}
/** Nhận nhãn kể cả khi AI gõ sai nhẹ (vd "DỊCH PHƯƠN GÁN"). */
function labelIndex(raw) {
  const f = fold(raw);
  const i = FOLDED_LABELS.indexOf(f);
  return i >= 0 || raw !== raw.toUpperCase() ? i : FOLDED_LABELS.findIndex((l) => near(squash(l), squash(f)));
}
const KEY_LINE = /^\s*(?:Câu|Cau|Question)?\s*(\d{1,3})\s*[.):\-]\s*(.+)$/i;

function sectionKind(title) {
  const f = fold(title);
  if (f.startsWith('BANG DAP AN')) return 'answerKey';
  if (f.startsWith('CAU ') || f.startsWith('QUESTION')) return 'question';
  if (f.startsWith('BAN DICH')) return 'translation';
  if (f.startsWith('TU VUNG')) return 'vocab';
  if (f.startsWith('NGU PHAP')) return 'grammar';
  if (f.startsWith('LUU Y')) return 'notes';
  if (f.startsWith('DIEM DA SUA')) return 'corrections';
  return 'other';
}

export function parseResult(raw, verify) {
  const doc = { sections: [], key: [], pairs: [], warnings: [] };
  const merged = {};
  let cur = null;
  const pre = [];
  for (const line of raw.replace(/\r/g, '').split('\n')) {
    const h = line.match(/^\s*#{1,4}\s*(.+?)\s*$/);
    if (h) {
      const title = h[1].replace(/\*/g, '').trim();
      const kind = sectionKind(title);
      if (kind !== 'question' && kind !== 'other' && merged[kind]) {
        cur = merged[kind];
        cur.body += '\n';
      } else {
        cur = { kind, title, body: '', fields: [], note: null };
        doc.sections.push(cur);
        if (kind !== 'question' && kind !== 'other') merged[kind] = cur;
      }
      continue;
    }
    if (!cur) { pre.push(line); continue; }
    if (cur.kind === 'question') {
      const clean = line.replace(/\*\*/g, '');
      const m = clean.match(/^\s*([^:：]{3,22})[:：]\s*(.*)$/);
      const idx = m ? labelIndex(m[1]) : -1;
      if (idx >= 0) cur.fields.push({ label: FIELD_LABELS[idx], text: m[2].trim() });
      else if (cur.fields.length) {
        const f = cur.fields[cur.fields.length - 1];
        f.text = f.text ? f.text + '\n' + clean.trimEnd() : clean.trim();
      } else cur.body += line + '\n';
    } else cur.body += line + '\n';
  }
  for (const s of doc.sections) {
    s.body = s.body.trim();
    s.fields.forEach((f) => { f.text = f.text.trim(); });
  }
  for (const s of doc.sections.filter((x) => x.kind === 'answerKey')) {
    for (const l of s.body.split('\n')) {
      const m = l.replace(/\*\*/g, '').match(KEY_LINE);
      if (m) doc.key.push({ number: m[1], answer: m[2].trim(), corrected: false });
    }
  }
  if (!doc.key.length) {
    for (const s of doc.sections.filter((x) => x.kind === 'question')) {
      const n = (s.title.match(/\d+/) || [])[0];
      const a = answerOf(s);
      if (n && a) doc.key.push({ number: n, answer: a, corrected: false });
    }
  }
  const preText = pre.join('\n').trim();
  if (preText) {
    let a = null, aLabel = null;
    for (const l of preText.split('\n')) {
      const m = l.match(/^\s*(EN|VI)\s*[:：]\s*(.*)$/);
      if (!m) continue;
      if (a === null || m[1] === aLabel) { a = m[2]; aLabel = m[1]; } else { doc.pairs.push([a, m[2]]); a = null; aLabel = null; }
    }
    if (a !== null) doc.pairs.push([a, '']);
    if (!doc.pairs.length) doc.sections.unshift({ kind: 'other', title: 'Kết quả', body: preText, fields: [], note: null });
  }
  if (verify && verify.trim()) applyVerification(doc, verify);
  return doc;
}

export const hasOptions = (t) => (t.match(OPTION_LINE) || []).length >= 2;
/** Đáp án chỉ có chữ cái thì bổ sung nội dung phương án lấy từ đề. */
function fillOption(input, n, answer) {
  const m = answer.match(/^\(?([A-Da-d])[.)]?$/);
  if (!m) return answer;
  const t = normalizeExercise(input);
  const block = questionNumbers(t).length >= 2 ? pickQuestions(t, [parseInt(n, 10)]) : t;
  const o = [...block.matchAll(/^\s*\(?([A-Da-d])[.)]\s*(.+)$/gm)].filter((x) => x[1].toUpperCase() === m[1].toUpperCase()).pop();
  return o ? `${m[1].toUpperCase()}. ${o[2].trim()}` : answer;
}
/** Hai đáp án có giống nhau không (so chữ cái, hoặc nội dung nếu không phải trắc nghiệm). */
export function sameAnswer(a, b) {
  const L1 = (x) => (x.match(/^\(?([A-Da-d])(?:[.)]|$)/) || [])[1]?.toUpperCase();
  return L1(a) && L1(b) ? L1(a) === L1(b) : fold(a).replace(/[^A-Z0-9]/g, '') === fold(b).replace(/[^A-Z0-9]/g, '');
}
/** Đọc kết quả bước chốt đáp án: [{number, answer}]. */
export function parseAnswers(input, raw) {
  const text = /^\s*#/m.test(raw) ? raw : '## BẢNG ĐÁP ÁN\n' + raw;
  const key = parseFor(input, text).key;
  if (key.length || countQuestions(input) > 1 || questionNumbers(input).length > 1) return key;
  const line = raw.split('\n').map((l) => l.replace(/\*/g, '').trim()).find((l) => l && !l.startsWith('#'));
  return line ? [{ number: String(questionNumbers(input)[0] || 1), answer: fillOption(input, 1, line), corrected: false }] : [];
}

const numOf = (s) => (s.title.match(/\d+/) || [])[0];
/** Tách kết quả rồi đối chiếu với đề: mỗi câu đúng 1 đáp án, bỏ câu không có trong đề, bảng khớp với phần giải. */
export function parseFor(input, raw, verify) {
  const doc = parseResult(raw, verify);
  const qs = doc.sections.filter((s) => s.kind === 'question');
  if (!doc.key.length && !qs.length) return doc;
  for (const k of doc.key) k.answer = fillOption(input, k.number, k.answer);
  const want = questionNumbers(input).map(String);
  const single = countQuestions(input) === 1;
  const ok = (n) => want.length < 2 || want.includes(n);
  const seen = new Set();
  const drop = new Set();
  qs.forEach((s, i) => {
    const n = numOf(s);
    if (single ? i > 0 : (!ok(n) || seen.has(n))) drop.add(s);
    seen.add(n);
  });
  if (drop.size < qs.length) doc.sections = doc.sections.filter((s) => !drop.has(s));
  const key = new Map();
  for (const s of doc.sections.filter((x) => x.kind === 'question')) {
    const a = answerOf(s), n = numOf(s);
    if (!a || !n) continue;
    const fixed = doc.key.find((k) => k.number === n && k.corrected);
    key.set(n, fixed || { number: n, answer: a, corrected: false });
  }
  for (const k of doc.key) if (ok(k.number) && !key.has(k.number)) key.set(k.number, k);
  const list = [...key.values()];
  if (list.length) doc.key = single ? list.slice(0, 1) : list.sort((a, b) => a.number - b.number);
  for (const s of doc.sections.filter((x) => x.kind === 'question' && !answerOf(x))) {
    const k = single ? doc.key[0] : doc.key.find((x) => x.number === numOf(s));
    if (k) s.fields.unshift({ label: 'ĐÁP ÁN', text: k.answer });
  }
  return doc;
}

export function answerOf(s) {
  const f = s.fields.find((x) => x.label === 'ĐÁP ÁN');
  return f ? f.text : null;
}

function applyVerification(doc, verify) {
  const v = parseResult(verify);
  let changed = 0;
  for (const s of v.sections) {
    if (s.kind === 'answerKey') {
      for (const l of s.body.split('\n')) {
        const m = l.replace(/\*\*/g, '').match(KEY_LINE);
        if (!m) continue;
        const text = m[2].trim();
        if (!fold(text).includes('SUA')) continue;
        const num = m[1];
        const newAns = text.replace(/\s*\(.*$/, '').trim();
        const reason = (text.match(/\((.*)\)\s*$/) || [])[1] || '';
        changed++;
        doc.key.filter((k) => k.number === num).forEach((k) => { k.answer = newAns; k.corrected = true; });
        doc.sections.filter((q) => q.kind === 'question' && (q.title.match(/\d+/) || [])[0] === num).forEach((q) => {
          q.note = `Bước kiểm tra lại đã đổi đáp án thành: ${newAns}. ${reason}`;
        });
      }
    } else if (s.kind === 'notes' && s.body) {
      doc.sections.push({ kind: 'notes', title: 'LƯU Ý KHI KIỂM TRA', body: s.body, fields: [], note: null });
    }
  }
  if (!changed && !v.sections.some((s) => s.kind === 'notes' && s.body)) doc.sections.push({ kind: 'corrections', title: 'KIỂM TRA LẠI', body: 'Bước kiểm tra lại không phát hiện đáp án cần sửa.', fields: [], note: null });
}

export const answerKeyText = (doc) => doc.key.map((k) => `${k.number}. ${k.answer}`).join('\n');

export function translationText(doc) {
  const t = doc.sections.filter((s) => s.kind === 'translation').map((s) => s.body).join('\n\n');
  if (t) return t;
  return doc.pairs.map((p) => p[1]).join(' ');
}

export function fullText(doc) {
  const b = [];
  if (doc.key.length) b.push('BẢNG ĐÁP ÁN\n' + answerKeyText(doc) + '\n');
  for (const p of doc.pairs) b.push(`${p[0]}\n→ ${p[1]}\n`);
  for (const s of doc.sections) {
    if (s.kind === 'answerKey') continue;
    b.push(s.title.toUpperCase());
    if (s.note) b.push('[!] ' + s.note);
    for (const f of s.fields) b.push(`${f.label}: ${f.text}`);
    if (s.body) b.push(s.body);
    b.push('');
  }
  for (const w of doc.warnings) b.push('[!] ' + w);
  return b.join('\n').trim();
}
