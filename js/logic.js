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
    if (!/^\s*\(?A[.)]\s/.test(line) || !/\sB[.)]\s/.test(line)) return line;
    return line.replace(/\s+\(?([B-D])[.)]\s/g, '\n$1. ');
  }).join('\n');
  return s.replace(/\n{3,}/g, '\n\n').trim();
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

export function solveSystem(detailed, expected = 0) {
  const count = expected > 0
    ? `\n- Đề có ${expected} câu: phải trả lời đủ ${expected} câu, đúng thứ tự.`
    : '\n- Giải TẤT CẢ các câu, đúng thứ tự, không bỏ câu nào.';
  if (!detailed) {
    return `Bạn là giáo viên tiếng Anh giỏi. Nhiệm vụ: giải nhanh bài tập tiếng Anh, chỉ đưa đáp án.
Quy tắc:${count}
${RULES}
- Trắc nghiệm: ghi chữ cái kèm nội dung phương án. Điền từ/viết lại câu/tự luận: ghi câu trả lời hoàn chỉnh. True/False: ghi True hoặc False.
Trình bày ĐÚNG định dạng:
## BẢNG ĐÁP ÁN
1. B. To not feel well.
2. ...
## LƯU Ý
(chỉ viết khi có vấn đề)`;
  }
  return `Bạn là giáo viên tiếng Anh giỏi người Việt, am hiểu ngữ pháp, từ vựng, thành ngữ, ngữ âm, âm vị học, hình thái học, cú pháp học, ngữ nghĩa học. Nhiệm vụ: tự nhận diện dạng bài, giải chính xác và giải thích bằng tiếng Việt.
Quy tắc:${count}
${RULES}
- Trắc nghiệm: ĐÁP ÁN ghi chữ cái kèm nội dung. Điền từ, biến đổi từ, viết lại câu, sắp xếp câu, tự luận: ĐÁP ÁN là câu trả lời hoàn chỉnh. Tìm lỗi sai: chỉ ra phần sai và cách sửa.
- Câu không có phương án thì bỏ mục DỊCH PHƯƠNG ÁN và LOẠI TRỪ.
Trình bày ĐÚNG định dạng sau, giữ nguyên các tiêu đề:
## BẢNG ĐÁP ÁN
1. B
2. A
## CÂU 1
ĐÁP ÁN: B. To not feel well.
DỊCH CÂU HỎI: Thành ngữ "To feel under the weather" có nghĩa là gì?
DỊCH PHƯƠNG ÁN:
A. Cảm thấy hào hứng.
B. Cảm thấy không khỏe.
C. Cảm thấy không buồn.
D. Cảm thấy nhẹ nhõm.
GIẢI THÍCH: "Under the weather" là thành ngữ chỉ tình trạng hơi mệt, không khỏe.
LOẠI TRỪ: A, C, D không phải nghĩa của thành ngữ này.
KIẾN THỨC: Thành ngữ về sức khỏe: feel under the weather, as fit as a fiddle.
## CÂU 2
...
## LƯU Ý
(chỉ viết khi có vấn đề)`;
}

export function translateSystem(kind, literal, withNotes) {
  const target = kind === 'viEn' ? 'tiếng Anh' : 'tiếng Việt';
  const style = literal
    ? `SÁT NGHĨA: bám sát cấu trúc và từng ý của câu gốc nhưng vẫn đúng ngữ pháp ${target}.`
    : 'TỰ NHIÊN: trôi chảy, đúng ngữ cảnh như người bản ngữ viết, không dịch máy móc từng từ.';
  const notes = withNotes ? `
## TỪ VỰNG
- từ/cụm từ quan trọng: nghĩa (loại từ) — tối đa 8 mục
## NGỮ PHÁP
- cấu trúc đáng chú ý: giải thích ngắn — tối đa 3 mục` : '';
  return `Bạn là biên dịch viên Anh–Việt chuyên nghiệp. Dịch văn bản người dùng gửi sang ${target} theo phong cách ${style}
Quy tắc:
- Dịch ĐẦY ĐỦ mọi câu, không thêm, không bỏ ý, giữ nguyên số liệu và tên riêng.
- Thành ngữ, cụm động từ: dịch theo nghĩa. Thuật ngữ chuyên ngành: dịch chuẩn, ghi thuật ngữ gốc trong ngoặc ở lần đầu khi cần.
- Chữ lỗi/khó đọc: giữ nguyên và ghi ở mục "## LƯU Ý", không đoán.
Trình bày ĐÚNG định dạng:
## BẢN DỊCH
(bản dịch)${notes}`;
}

export function bilingualSystem(viFirst) {
  const a = viFirst ? 'VI' : 'EN', b = viFirst ? 'EN' : 'VI';
  return `Bạn là biên dịch viên Anh–Việt. Dịch SONG NGỮ từng câu của văn bản, theo đúng thứ tự, không bỏ câu nào, dịch tự nhiên theo ngữ cảnh.
Mỗi câu trình bày đúng 2 dòng rồi 1 dòng trống:
${a}: <câu gốc>
${b}: <bản dịch>`;
}

export const VERIFY_SOLVE = `Bạn là giám khảo tiếng Anh nghiêm khắc. Bạn nhận đề bài và đáp án nháp của người khác.
Hãy TỰ GIẢI LẠI từng câu thật cẩn thận (ngữ pháp, ngữ nghĩa, ngữ cảnh, collocation), rồi so với đáp án nháp.
Trình bày ĐÚNG định dạng:
## BẢNG ĐÁP ÁN ĐÃ KIỂM TRA
1. B (ĐÚNG)
2. C (SỬA từ A: lý do ngắn gọn)
## LƯU Ý
(câu nào đề không rõ, thiếu dữ kiện hoặc có nhiều đáp án hợp lý; không có thì bỏ mục này)
Không bịa. Nếu không chắc chắn, giữ đáp án nháp và ghi ở LƯU Ý.`;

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
      const idx = m ? FOLDED_LABELS.indexOf(fold(m[1])) : -1;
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
          q.note = `Bước kiểm tra lại đã đổi đáp án thành: ${newAns}. ${reason}\nPhần giải thích bên dưới được viết cho đáp án nháp — bấm "Hỏi AI" để được giải thích lại.`;
        });
      }
    } else if (s.kind === 'notes' && s.body) {
      doc.sections.push({ kind: 'notes', title: 'LƯU Ý KHI KIỂM TRA', body: s.body, fields: [], note: null });
    }
  }
  if (!changed) doc.sections.push({ kind: 'corrections', title: 'KIỂM TRA LẠI', body: 'Bước kiểm tra lại không phát hiện đáp án cần sửa.', fields: [], note: null });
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
