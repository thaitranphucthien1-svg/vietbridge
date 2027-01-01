// Phúc Thiện AI (web app cho iPhone) — giao diện
import * as L from './logic.js';
import * as E from './engine.js';
import * as S from './store.js';
import * as IO from './io.js';
import { Job, MODE_LABELS, start, resume, stop } from './processor.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const icon = (n) => `<svg class="ic" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const view = $('#view');
const overlay = $('#overlay');

/** Chỉ thay những khối có nội dung đổi; khối người dùng đã mở/đóng thì giữ nguyên. blocks: [[khóa, html]] */
function patch(el, blocks) {
  const old = el._blocks && el._blocks.size && el.contains([...el._blocks.values()][0].node) ? el._blocks : new Map();
  if (!old.size) el.textContent = '';
  const next = new Map();
  let at = el.firstChild;
  for (const [key, html] of blocks) {
    let b = old.get(key);
    if (!b || b.html !== html) {
      const t = document.createElement('template');
      t.innerHTML = html.trim();
      const node = t.content.firstElementChild;
      if (!node) continue;
      if (b) {
        if (b.node.dataset.touched) { node.dataset.touched = '1'; node.classList.toggle('closed', b.node.classList.contains('closed')); }
        if (at === b.node) at = node;
        b.node.replaceWith(node);
      }
      b = { html, node };
    }
    next.set(key, b);
    old.delete(key);
    if (b.node === at) at = at.nextSibling;
    else el.insertBefore(b.node, at);
  }
  for (const b of old.values()) b.node.remove();
  el._blocks = next;
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2600);
}
async function copy(text, what) {
  try { await navigator.clipboard.writeText(text); toast('Đã sao chép ' + what); } catch { toast('Không sao chép được'); }
}
function applySettings() {
  document.documentElement.dataset.theme = S.settings.theme;
  document.documentElement.style.setProperty('--fs', S.settings.fontScale);
}

const state = {
  tab: 'home',
  ws: {
    translate: { title: 'Dịch thuật', modes: ['enVi', 'viEn', 'bilingual', 'auto'], mode: 'enVi', text: '', job: null, notice: null, busy: null },
    solve: { title: 'Giải bài tập', modes: ['auto', 'solveQuick', 'solveDetail', 'enVi', 'viEn', 'bilingual'], mode: 'auto', text: '', job: null, notice: null, busy: null },
  },
  chat: { msgs: [], ctx: null, busy: false, phase: null },
  modelReady: false,
};

// ---------------- Thanh điều hướng ----------------
const TABS = [['home', 'home', 'Trang chủ'], ['translate', 'translate', 'Dịch thuật'], ['solve', 'check', 'Giải bài'], ['chat', 'spark', 'Hỏi AI'], ['me', 'user', 'Cá nhân']];
function renderTabbar() {
  $('#tabbar').innerHTML = TABS.map(([k, i, l]) =>
    `<button data-tab="${k}" ${state.tab === k ? 'aria-current="page"' : ''} aria-label="${l}"><span class="pill">${icon(i)}</span>${l}</button>`).join('');
}
$('#tabbar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (b) go(b.dataset.tab);
});
const scrollOf = {};
function go(tab, after) {
  scrollOf[state.tab] = window.scrollY;
  const same = state.tab === tab;
  state.tab = tab;
  overlay.innerHTML = '';
  renderTabbar();
  render();
  window.scrollTo(0, same || after ? 0 : scrollOf[tab] || 0);
  if (after) setTimeout(after, 50);
}
function render() {
  view.style.animation = 'none'; void view.offsetWidth; view.style.animation = '';
  if (state.tab === 'home') renderHome();
  else if (state.tab === 'translate' || state.tab === 'solve') renderWorkspace(state.tab);
  else if (state.tab === 'chat') renderChat();
  else renderMe();
}

// ---------------- Trang chủ ----------------
async function refreshModelStatus() {
  const m = E.MODELS.find((x) => x.key === S.settings.model);
  const show = () => {
    const el = $('#modelStatus');
    if (el) el.innerHTML = `${icon(state.modelReady ? 'bolt' : 'download')}<span style="flex:1">${state.modelReady ? 'AI ngoại tuyến: ' + esc(m.name) : 'Chưa có mô hình AI — chạm để tải (1 lần)'}</span>${icon('chev')}`;
  };
  // Hiện ngay theo lần kiểm tra trước, rồi kiểm tra thật lúc máy rảnh
  state.modelReady = !!m && E.cachedHint(m);
  if (state.modelReady) show();
  await new Promise((r) => (window.requestIdleCallback ? requestIdleCallback(r, { timeout: 1500 }) : setTimeout(r, 400)));
  state.modelReady = !!m && await E.isCached(m);
  show();
}
function renderHome() {
  const F = [
    ['Dịch Anh – Việt', 'Từ, câu, đoạn văn', '<div class="langpair"><span>EN</span><span>VI</span></div>', 'var(--grad)', () => openWs('translate', 'enVi')],
    ['Dịch Việt – Anh', 'Tự nhiên, đúng ngữ cảnh', '<div class="langpair"><span>VI</span><span>EN</span></div>', 'linear-gradient(135deg,#14B8A6,#2563EB)', () => openWs('translate', 'viEn')],
    ['Giải bài tập', 'Đáp án + giải thích', icon('book'), 'linear-gradient(135deg,#16A34A,#14B8A6)', () => openWs('solve', 'auto')],
    ['Chụp ảnh giải đề', 'Camera → đáp án', icon('camera'), 'var(--grad-ai)', () => openWs('solve', 'auto', 'camera')],
    ['Đọc tài liệu', 'PDF, Word, TXT', icon('doc'), 'linear-gradient(135deg,#1E3A8A,#8B5CF6)', () => openWs('solve', 'auto', 'doc')],
    ['Hỏi AI', 'Hỏi thêm mọi điều', icon('spark'), 'linear-gradient(135deg,#8B5CF6,#2563EB)', () => go('chat')],
    ['Lịch sử', 'Bài đã làm, yêu thích', icon('clock'), 'linear-gradient(135deg,#0EA5E9,#14B8A6)', () => openHistory()],
    ['Cài đặt', 'Mô hình AI, giao diện', icon('gear'), 'linear-gradient(135deg,#475569,#1E3A8A)', () => go('me')],
  ];
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  view.innerHTML = `
    <div class="hero">
      <div class="brand"><img src="icons/icon-192.png" alt="Biểu tượng Phúc Thiện AI"><div><h2>Phúc Thiện AI</h2><p>Dịch thuật & giải bài tập tiếng Anh</p></div></div>
      <button class="status" id="modelStatus">${icon('download')}<span style="flex:1">Đang kiểm tra mô hình…</span></button>
    </div>
    ${standalone ? '' : `<div class="page" style="padding-bottom:0"><div class="notice">${icon('share')}<div><b>Cài lên Màn hình chính:</b> bấm nút <b>Chia sẻ</b> của Safari → <b>Thêm vào MH chính</b> → bật “Mở dưới dạng ứng dụng web”. Ứng dụng sẽ mở toàn màn hình như app thật.</div></div></div>`}
    <div class="grid">${F.map((f, i) => `<button class="feat" data-f="${i}" aria-label="${f[0]}. ${f[1]}"><div class="tile" style="background:${f[3]}">${f[2]}</div><b>${f[0]}</b><small>${f[1]}</small></button>`).join('')}</div>`;
  view.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => F[+b.dataset.f][4]()));
  $('#modelStatus').addEventListener('click', openModels);
  refreshModelStatus();
}
function openWs(tab, mode, action) {
  state.ws[tab].mode = mode;
  go(tab, () => {
    if (action === 'camera') $('#fCam')?.click();
    if (action === 'doc') $('#fDoc')?.click();
  });
}

// ---------------- Màn hình nhập + kết quả ----------------
const MODE_ICON = { auto: 'spark', enVi: 'translate', viEn: 'translate', solveQuick: 'bolt', solveDetail: 'check', bilingual: 'doc' };
function renderWorkspace(key) {
  const ws = state.ws[key];
  const tr = ['enVi', 'viEn', 'bilingual'].includes(ws.mode);
  view.innerHTML = `<div class="page">
    <div class="row"><h1 style="flex:1">${ws.title}</h1><button class="icon-btn" id="hist" aria-label="Lịch sử">${icon('clock')}</button></div>
    <div class="chips" role="group" aria-label="Chế độ xử lý">${ws.modes.map((m) => `<button class="chip" data-mode="${m}" aria-pressed="${m === ws.mode}">${icon(MODE_ICON[m])}${MODE_LABELS[m]}</button>`).join('')}</div>
    <div class="card" style="margin-top:12px;padding:10px">
      <textarea class="input" id="inp" aria-label="Nội dung cần xử lý" placeholder="Nhập, dán câu hỏi / đề bài / đoạn văn…&#10;Hoặc chụp ảnh đề bài bằng nút bên dưới.">${esc(ws.text)}</textarea>
      <div id="inNotice"></div>
      <div class="tools">
        <button data-tool="paste">${icon('paste')}Dán</button>
        <button data-tool="cam">${icon('camera')}Chụp ảnh</button>
        <button data-tool="gal">${icon('image')}Chọn ảnh</button>
        <button data-tool="doc">${icon('upload')}Tài liệu</button>
        ${tr ? `<button data-tool="swap">${icon('swap')}Đổi chiều</button>` : ''}
        <button data-tool="clear">${icon('clear')}Xóa</button>
      </div>
      <input type="file" id="fCam" accept="image/*" capture="environment" hidden>
      <input type="file" id="fGal" accept="image/*" multiple hidden>
      <input type="file" id="fDoc" accept=".pdf,.docx,.doc,.txt,image/*,application/pdf" hidden>
    </div>
    <div class="seg" role="group" aria-label="Mức xử lý">${[['fast', 'Nhanh'], ['balanced', 'Cân bằng'], ['accurate', 'Chính xác cao']].map(([q, l]) => `<button data-q="${q}" aria-pressed="${S.settings.quality === q}">${l}</button>`).join('')}</div>
    <div id="result" style="margin-top:16px"></div>
  </div>
  <div class="fab" id="fab"></div>`;
  const inp = $('#inp');
  inp.addEventListener('input', () => { ws.text = inp.value; warmUp(); });
  $('#hist').onclick = openHistory;
  view.querySelectorAll('[data-mode]').forEach((b) => b.onclick = () => { ws.mode = b.dataset.mode; ws.text = inp.value; renderWorkspace(key); });
  view.querySelectorAll('[data-q]').forEach((b) => b.onclick = () => {
    S.settings.quality = b.dataset.q; S.saveSettings();
    view.querySelectorAll('[data-q]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.q === b.dataset.q));
  });
  view.querySelectorAll('[data-tool]').forEach((b) => b.onclick = () => tool(key, b.dataset.tool));
  $('#fCam').onchange = (e) => { if (e.target.files.length) ocr(key, [...e.target.files]); e.target.value = ''; };
  $('#fGal').onchange = (e) => { if (e.target.files.length) ocr(key, [...e.target.files]); e.target.value = ''; };
  $('#fDoc').onchange = (e) => { if (e.target.files.length) readDoc(key, e.target.files[0]); e.target.value = ''; };
  renderInNotice(key);
  renderJob(key);
}

const warmUp = () => { const m = E.MODELS.find((x) => x.key === S.settings.model); if (m) E.warm(m); };

function renderInNotice(key) {
  const ws = state.ws[key];
  const el = $('#inNotice');
  if (!el || state.tab !== key) return;
  el.innerHTML = (ws.busy ? `<div class="row" style="margin-top:8px"><div class="spinner"></div><span>${esc(ws.busy)}</span></div>` : '') +
    (ws.notice ? `<div class="notice">${icon('warn')}<div>${esc(ws.notice)}</div></div>` : '');
}

async function tool(key, t) {
  const ws = state.ws[key];
  const inp = $('#inp');
  if (t === 'paste') {
    try {
      const s = await navigator.clipboard.readText();
      if (!s.trim()) return toast('Bộ nhớ tạm đang trống');
      inp.value = ws.text = s; ws.notice = null; renderInNotice(key); warmUp();
    } catch { toast('Hãy chạm giữ vào ô nhập rồi chọn Dán'); inp.focus(); }
  } else if (t === 'cam') $('#fCam').click();
  else if (t === 'gal') $('#fGal').click();
  else if (t === 'doc') $('#fDoc').click();
  else if (t === 'clear') {
    inp.value = ws.text = ''; ws.notice = null;
    if (!ws.job?.running) ws.job = null;
    renderInNotice(key); renderJob(key);
  } else if (t === 'swap') {
    const trans = ws.job?.finished ? L.translationText(ws.job.doc) : '';
    ws.mode = ws.mode === 'enVi' ? 'viEn' : ws.mode === 'viEn' ? 'enVi' : (L.detectLang(inp.value) === 'vi' ? 'enVi' : 'viEn');
    if (trans) { ws.text = trans; ws.job = null; } else ws.text = inp.value;
    renderWorkspace(key);
  }
}

async function ocr(key, files) {
  const ws = state.ws[key];
  ws.busy = 'Đang nhận diện chữ…'; renderInNotice(key);
  try {
    const t = await IO.ocrImages(files, (s) => { ws.busy = s; renderInNotice(key); });
    afterRead(key, t, `Đã nhận diện chữ từ ${files.length} ảnh. Hãy kiểm tra và sửa chỗ nhận sai (chữ mờ không được đoán).`);
  } catch (e) {
    ws.notice = 'Lỗi nhận diện chữ: ' + e.message + '. Lần đầu dùng cần có mạng để tải bộ nhận diện.';
  } finally { ws.busy = null; renderInNotice(key); }
}
async function readDoc(key, file) {
  const ws = state.ws[key];
  ws.busy = 'Đang đọc tài liệu…'; renderInNotice(key); warmUp();
  try {
    const r = await IO.readDocument(file, (s) => { ws.busy = s; renderInNotice(key); });
    afterRead(key, r.text, r.notice || `Đã đọc “${file.name}”.`);
  } catch (e) {
    ws.notice = 'Không đọc được tài liệu: ' + e.message;
  } finally { ws.busy = null; renderInNotice(key); }
}
function afterRead(key, text, notice) {
  const ws = state.ws[key];
  if (!text.trim()) { ws.notice = 'Không tìm thấy chữ. Ảnh có thể bị mờ, tối hoặc nghiêng — hãy chụp lại rõ hơn.'; return; }
  ws.text = ['auto', 'solveQuick', 'solveDetail'].includes(ws.mode) ? L.normalizeExercise(text) : text;
  ws.notice = notice;
  if (state.tab === key) $('#inp').value = ws.text;
  if (S.settings.autoOcr) process(key);
}

async function process(key, literal = false) {
  const ws = state.ws[key];
  const inp = $('#inp');
  if (inp) { ws.text = inp.value; inp.blur(); }
  const t = ws.text.trim();
  if (ws.starting) return;
  if (!t) return toast('Hãy nhập, dán hoặc chụp nội dung trước');
  if (ws.job?.running) return;
  const m = E.MODELS.find((x) => x.key === S.settings.model);
  ws.starting = true;
  let ready;
  try { ready = E.isLoaded() || await E.isCached(m); } finally { ws.starting = false; }
  if (!ready) {
    if (confirm(`Cần tải mô hình AI ${m.name} (khoảng ${m.downloadGB} GB, chỉ 1 lần, nên dùng Wi-Fi). Mở trình quản lý mô hình?`)) openModels();
    return;
  }
  const job = new Job(t, ws.mode, S.settings.quality, { literal });
  ws.job = job;
  job.addEventListener('change', () => { if (state.tab === key) renderJob(key); });
  renderJob(key);
  setTimeout(() => $('#result')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  await start(job);
}

function renderJob(key) {
  const ws = state.ws[key];
  const job = ws.job;
  const fab = $('#fab');
  const res = $('#result');
  if (!fab || !res) return;
  // Nút chỉ dựng lại khi đổi trạng thái: nếu dựng lại liên tục thì bấm DỪNG dễ bị hụt
  const st = job?.running ? 'run' : job?.stopped ? 'stop' : 'idle';
  if (fab.dataset.st !== st) {
    fab.dataset.st = st;
    fab.innerHTML = st === 'run' ? `<button class="btn-main stop" data-do="stop">${icon('stop')}DỪNG</button>`
      : st === 'stop' ? `<button class="btn-main" data-do="resume">${icon('play')}TIẾP TỤC</button><button class="btn-main ai" data-do="go" id="go">LÀM LẠI</button>`
        : `<button class="btn-main" data-do="go" id="go">${icon('play')}XỬ LÝ</button>`;
    fab.onclick = (e) => {
      const d = e.target.closest('[data-do]')?.dataset.do;
      if (d === 'go') process(key);
      else if (d === 'stop') { stop(); e.target.closest('[data-do]').style.opacity = '.6'; }
      else if (d === 'resume') resume(ws.job);
    };
  }
  if (!job) return patch(res, []);
  const doc = job.doc;
  const isTr = !job.isSolve && job.kind !== 'bilingual';
  const showProg = job.running || job.stopped;
  const blocks = [];
  if (showProg) blocks.push(['prog', `<div class="card"><div class="row">${icon('chip')}<b style="flex:1" class="ph"></b></div><div class="progress"><div></div></div></div>`]);
  if (job.error) blocks.push(['err', `<div class="notice err">${icon('warn')}<div>${esc(job.error)}</div></div>`]);
  if (job.isSolve && job.expected > 1) blocks.push(['count', `<p class="muted" style="margin:4px 2px 8px">Đã nhận diện ${job.expected} câu hỏi • ${job.kindLabel}</p>`]);
  if (isTr && job.finished) blocks.push(['lit', `<div class="seg" style="margin-bottom:10px"><button data-lit="0" aria-pressed="${!job.literal}">Dịch tự nhiên</button><button data-lit="1" aria-pressed="${job.literal}">Dịch sát nghĩa</button></div>`]);
  if (doc.key.length || doc.sections.length || doc.pairs.length) blocks.push(...resultBlocks(doc, !job.finished));
  else if (job.partial) blocks.push(['raw', `<div class="card" style="white-space:pre-wrap">${esc(job.partial)}</div>`]);
  if (job.fromCache) blocks.push(['cache', '<p class="muted" style="font-size:.8rem">Kết quả lấy từ bộ nhớ đệm vì nội dung này đã được xử lý trước đó.</p>']);
  patch(res, blocks);
  if (showProg) {
    // Cập nhật tại chỗ để thanh tiến trình trượt liền mạch
    const ph = $('.ph', res), bar = $('.progress', res);
    if (ph.textContent !== job.phase) ph.textContent = job.phase;
    bar.classList.toggle('indet', job.progress == null);
    bar.firstElementChild.style.transform = job.progress == null ? '' : `scaleX(${Math.min(1, job.progress || 0)})`;
  }
  bindResult(res, doc, job.input, job.kindLabel, job.historyId, (lit) => process(key, lit));
}

// ---------------- Thẻ kết quả ----------------
const NICE = { 'DỊCH CÂU HỎI': ['Dịch câu hỏi', 'translate'], 'DỊCH PHƯƠNG ÁN': ['Dịch các phương án', 'doc'], 'GIẢI THÍCH': ['Vì sao chọn đáp án này', 'spark'],
  'LOẠI TRỪ': ['Vì sao các phương án khác không phù hợp', 'clear'], 'KIẾN THỨC': ['Kiến thức liên quan', 'book'] };
const SEC = { translation: ['Bản dịch', 'translate', '#2563EB'], vocab: ['Từ vựng', 'book', '#8B5CF6'], grammar: ['Ngữ pháp', 'doc', '#14B8A6'],
  notes: [null, 'warn', '#F59E0B'], corrections: [null, 'check', '#14B8A6'], other: [null, 'doc', '#1E3A8A'] };
const shortAns = (a) => { const m = a.match(/^\(?([A-Da-d])[.)]/); return m ? m[1].toUpperCase() : (a.length > 40 ? a.slice(0, 40) + '…' : a); };

function secHTML(title, ic, color, body, { copyId, tint, closed } = {}) {
  return `<div class="card sec ${tint ? 'tint' : ''} ${closed ? 'closed' : ''}">
    <button class="sh" data-toggle><span class="badge" style="background:${color}22;color:${color}">${icon(ic)}</span><span class="t" style="color:${color}">${esc(title)}</span>
    ${copyId != null ? `<span class="icon-btn" data-copy="${copyId}" role="button" aria-label="Sao chép">${icon('copy')}</span>` : ''}<span class="chev">${icon('chev')}</span></button>
    <div class="sb">${body}</div></div>`;
}

function resultBlocks(doc, streaming) {
  const out = [];
  const copies = [];
  const addCopy = (t) => { copies.push(t); return copies.length - 1; };
  if (doc.key.length) {
    const single = doc.key.length === 1;
    out.push(['key', `<div class="answer"><div class="head">${icon('check')}<span class="sp">${single ? 'ĐÁP ÁN' : `BẢNG ĐÁP ÁN (${doc.key.length} câu)`}</span><button class="icon-btn" data-act="copyKey" aria-label="Sao chép đáp án" style="color:#fff">${icon('copy')}</button></div>
      ${single ? `<div class="big">${esc(doc.key[0].answer)}</div>` : `<div class="keys">${doc.key.map((k) => `<span class="${k.corrected ? 'fix' : ''}">${esc(k.number)}. ${esc(shortAns(k.answer))}</span>`).join('')}</div>`}</div>`]);
  }
  if (doc.pairs.length) {
    out.push(['pairs', secHTML(`Dịch song ngữ (${doc.pairs.length} câu)`, 'doc', '#2563EB',
      doc.pairs.map((p, i) => `<div class="pair"><div style="flex:1"><div class="o">${esc(p[0])}</div><div class="tr">${esc(p[1])}</div></div><button class="icon-btn" data-say="${i}" aria-label="Nghe câu tiếng Anh">${icon('sound')}</button></div>`).join(''),
      { copyId: addCopy(doc.pairs.map((p) => p[0] + '\n' + p[1]).join('\n\n')) })]);
  }
  // Theo số câu của đề (không theo số thẻ đã hiện) để thẻ không tự đóng lại giữa chừng
  const many = Math.max(doc.key.length, doc.sections.filter((s) => s.kind === 'question').length) > 1;
  for (const s of doc.sections) {
    if (s.kind === 'answerKey') continue;
    if (s.kind === 'question') {
      const ans = L.answerOf(s);
      const body = (s.note ? `<div class="notice" style="margin:0 0 8px">${icon('warn')}<div>${esc(s.note)}</div></div>` : '') +
        (s.body ? `<div>${esc(s.body)}</div>` : '') +
        s.fields.filter((f) => f.label !== 'ĐÁP ÁN' && f.text).map((f) => `<div class="field"><span class="fi">${icon((NICE[f.label] || [0, 'doc'])[1])}</span><div><b>${esc((NICE[f.label] || [f.label])[0])}</b>${esc(f.text.replace(/\*\*/g, ''))}</div></div>`).join('');
      out.push(['q' + s.title, `<div class="card sec ${many ? 'closed' : ''}"><button class="sh" data-toggle><span style="flex:1"><b style="color:var(--blue)">${esc(s.title.toUpperCase())}</b>${ans ? `<div class="q-ans">${esc(ans)}</div>` : ''}</span><span class="chev">${icon('chev')}</span></button><div class="sb">${body}</div></div>`]);
      continue;
    }
    if (!s.body) continue;
    const [t, ic, c] = SEC[s.kind] || SEC.other;
    out.push(['s' + s.kind + s.title, secHTML(t || s.title, ic, c, esc(s.body.replace(/\*\*/g, '')),
      { copyId: ['translation', 'vocab', 'grammar', 'other'].includes(s.kind) ? addCopy(s.body) : null, tint: s.kind === 'notes', closed: s.kind === 'corrections' })]);
  }
  doc.warnings.forEach((w, i) => out.push(['w' + i, secHTML('Lưu ý', 'warn', '#F59E0B', esc(w), { tint: true })]));
  if (!streaming && out.length) {
    const tr = L.translationText(doc);
    out.push(['actions', `<div class="card actions">
      ${doc.key.length ? `<button class="act" data-act="copyKey">${icon('check')}Chép đáp án</button>` : ''}
      ${tr ? `<button class="act" data-act="copyTr">${icon('translate')}Chép bản dịch</button>` : ''}
      <button class="act" data-act="copyAll">${icon('copy')}Chép tất cả</button>
      <button class="act" data-act="sayEn">${icon('sound')}Nghe tiếng Anh</button>
      <button class="act" data-act="sayVi">${icon('sound')}Đọc tiếng Việt</button>
      <button class="act" data-act="docx">${icon('word')}Xuất Word</button>
      <button class="act" data-act="pdf">${icon('pdf')}Xuất PDF</button>
      <button class="act" data-act="share">${icon('share')}Chia sẻ</button>
      <button class="act" data-act="fav">${icon('star')}Yêu thích</button>
      <button class="act" data-act="ask">${icon('spark')}Hỏi AI về bài này</button></div>`]);
  }
  resultBlocks._copies = copies;
  return out;
}

function bindResult(root, doc, input, title, historyId, onLit) {
  const copies = resultBlocks._copies || [];
  root.onclick = async (e) => {
    const lit = e.target.closest('[data-lit]');
    if (lit) return onLit && onLit(lit.dataset.lit === '1');
    const cp = e.target.closest('[data-copy]');
    if (cp) { e.stopPropagation(); return copy(copies[+cp.dataset.copy], 'nội dung'); }
    const tg = e.target.closest('[data-toggle]');
    if (tg && !e.target.closest('[data-act]')) { tg.parentElement.dataset.touched = '1'; return tg.parentElement.classList.toggle('closed'); }
    const say = e.target.closest('[data-say]');
    if (say) { const p = doc.pairs[+say.dataset.say]; const en = L.detectLang(p[0]) === 'vi' ? p[1] : p[0]; const er = IO.speak(en, true); if (er) toast(er); return; }
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const full = L.fullText(doc);
    const tr = L.translationText(doc);
    const inVi = L.detectLang(input) === 'vi';
    switch (a.dataset.act) {
      case 'copyKey': return copy(L.answerKeyText(doc), 'đáp án');
      case 'copyTr': return copy(tr, 'bản dịch');
      case 'copyAll': return copy(full, 'toàn bộ kết quả');
      case 'sayEn': { const er = IO.speak(inVi && tr ? tr : input, true); if (er) toast(er); return; }
      case 'sayVi': { const er = IO.speak(inVi ? input : (tr || full), false); if (er) toast(er); return; }
      case 'docx': return IO.exportDocx(title, input, full);
      case 'pdf': return IO.exportPdf(title, input, full);
      case 'share': if (!(await IO.shareText(full))) copy(full, 'kết quả để chia sẻ'); return;
      case 'fav':
        if (historyId == null) return toast('Kết quả chưa được lưu vào lịch sử');
        await S.setFavorite(historyId, true); return toast('Đã thêm vào yêu thích');
      case 'ask':
        state.chat.ctx = { title, input, output: full }; state.chat.msgs = [];
        return go('chat');
    }
  };
}

// ---------------- Hỏi AI ----------------
const SUGGEST = ['Tại sao câu này chọn B?', 'Giải thích ngữ pháp câu số 5.', 'Dịch câu này tự nhiên hơn.', 'Tại sao không chọn đáp án A?', 'Viết lại đoạn văn đơn giản hơn.', 'Phân tích cấu trúc câu.', 'Cho thêm ví dụ tương tự.'];
function renderChat() {
  const c = state.chat;
  view.innerHTML = `<div class="page"><div class="row"><h1 style="flex:1">Hỏi AI</h1>${c.msgs.length ? `<button class="icon-btn" id="newChat" aria-label="Cuộc trò chuyện mới">${icon('clear')}</button>` : ''}</div>
    ${c.ctx ? `<div class="ctx">${icon('doc')}<div style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">Đang hỏi về: ${esc(c.ctx.title)} — ${esc(c.ctx.input.split('\n')[0])}</div><button class="icon-btn" id="dropCtx" aria-label="Bỏ ngữ cảnh">${icon('clear')}</button></div>` : ''}
    <div class="chat" id="msgs"></div></div>
    <div class="chatbar"><textarea id="q" rows="1" placeholder="Hỏi thêm về bài vừa xử lý…" aria-label="Câu hỏi"></textarea><button id="send" aria-label="Gửi">${icon('send')}</button></div>`;
  $('#newChat') && ($('#newChat').onclick = () => { c.msgs = []; renderChat(); });
  $('#dropCtx') && ($('#dropCtx').onclick = () => { c.ctx = null; renderChat(); });
  $('#send').onclick = () => c.busy ? E.stop() : ask($('#q').value);
  $('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask($('#q').value); } });
  $('#q').addEventListener('focus', warmUp);
  renderMsgs();
}
/** Trong lúc AI viết: chỉ thay chữ của câu trả lời cuối, và chỉ cuộn theo nếu đang ở gần cuối trang. */
function streamMsg() {
  const c = state.chat, el = $('#msgs')?.lastElementChild;
  const m = c.msgs[c.msgs.length - 1];
  if (!c.busy || state.tab !== 'chat' || !el || !m?.t) return;
  const near = window.innerHeight + window.scrollY > document.body.scrollHeight - 140;
  if (el.dataset.live) el.textContent = m.t;
  else { el.dataset.live = '1'; el.textContent = m.t; }
  if (near) window.scrollTo(0, document.body.scrollHeight);
}
let chatFrame = 0;
const streamSoon = () => { if (!chatFrame) chatFrame = setTimeout(() => { chatFrame = 0; requestAnimationFrame(streamMsg); }, 60); };
function renderMsgs() {
  const c = state.chat, el = $('#msgs');
  if (!el) return;
  if (!c.msgs.length) {
    el.innerHTML = `<div style="text-align:center;margin-top:20px"><div class="tile" style="background:var(--grad-ai);margin:0 auto 12px;width:72px;height:72px">${icon('spark')}</div>
      <p class="muted">${c.ctx ? 'AI đã nhớ bài vừa xử lý. Bạn có thể hỏi ngay, ví dụ:' : 'Hỏi bất cứ điều gì về tiếng Anh. Hoặc xử lý một bài rồi bấm “Hỏi AI về bài này”.'}</p>
      <div class="actions" style="justify-content:center">${SUGGEST.map((s) => `<button class="act" data-sug="${esc(s)}">${esc(s)}</button>`).join('')}</div></div>`;
    el.querySelectorAll('[data-sug]').forEach((b) => b.onclick = () => ask(b.dataset.sug));
  } else {
    el.innerHTML = c.msgs.map((m, i) => `<div class="msg ${m.u ? 'u' : 'a'}">${m.t ? esc(m.t) : `<span class="row"><span class="spinner"></span>${esc(c.phase || 'AI đang suy nghĩ…')}</span>`}
      ${!m.u && m.t && !c.busy ? `<div class="row" style="margin-top:4px"><button class="icon-btn" data-mc="${i}" aria-label="Sao chép">${icon('copy')}</button><button class="icon-btn" data-ms="${i}" aria-label="Đọc to">${icon('sound')}</button></div>` : ''}</div>`).join('');
    el.querySelectorAll('[data-mc]').forEach((b) => b.onclick = () => copy(c.msgs[+b.dataset.mc].t, 'câu trả lời'));
    el.querySelectorAll('[data-ms]').forEach((b) => b.onclick = () => { const t = c.msgs[+b.dataset.ms].t; const er = IO.speak(t, L.detectLang(t) === 'en'); if (er) toast(er); });
  }
  if (state.tab !== 'chat') return;
  const s = $('#send');
  if (s) { s.className = c.busy ? 'stop' : ''; s.innerHTML = icon(c.busy ? 'stop' : 'send'); }
  window.scrollTo(0, document.body.scrollHeight);
}
async function ask(q) {
  const c = state.chat;
  q = (q || '').trim();
  if (!q || c.busy) return;
  if ($('#q')) $('#q').value = '';
  const history = c.msgs.slice();
  c.msgs.push({ u: true, t: q }, { u: false, t: '' });
  c.busy = true; c.phase = E.isLoaded() ? null : 'Đang nạp mô hình…';
  renderMsgs();
  const reply = c.msgs[c.msgs.length - 1];
  try {
    const m = E.MODELS.find((x) => x.key === S.settings.model);
    if (!E.isLoaded() && !(await E.isCached(m))) throw new Error('Chưa tải mô hình AI. Vào Cá nhân → Quản lý mô hình AI.');
    const g = await E.gpuInfo(); if (!g.ok) throw new Error(g.reason);
    await E.load(m, (p) => { c.phase = `Đang nạp mô hình… ${Math.round(p * 100)}%`; renderMsgs(); });
    const budget = (E.CTX - 1000) * 2.6;
    const trim = (s, n) => s.length <= n ? s : s.slice(0, n) + '\n…(đã rút gọn)';
    const msgs = [{ role: 'system', content: L.chatSystem(c.ctx && trim(c.ctx.input, budget * 0.35), c.ctx && trim(c.ctx.output, budget * 0.35)) }];
    const turns = [];
    let used = 0;
    for (let i = history.length - 1; i >= 0; i--) {
      used += history[i].t.length;
      if (used > budget * 0.3 && turns.length) break;
      turns.unshift({ role: history[i].u ? 'user' : 'assistant', content: history[i].t });
    }
    msgs.push(...turns, { role: 'user', content: q });
    c.phase = null;
    const r = await E.generate(msgs, { maxTokens: 900, temperature: 0.5, onText: (t) => { reply.t = L.stripThink(t); streamSoon(); } });
    reply.t = L.stripThink(r.text).trim() + (r.stopped ? '\n[đã dừng]' : '');
  } catch (e) {
    reply.t = 'Lỗi: ' + e.message;
  } finally {
    c.busy = false; c.phase = null; renderMsgs();
  }
}

// ---------------- Cá nhân ----------------
function renderMe() {
  const s = S.settings;
  const seg = (name, opts, cur) => `<div class="seg" data-set="${name}">${opts.map(([v, l]) => `<button data-v="${v}" aria-pressed="${String(cur) === String(v)}">${l}</button>`).join('')}</div>`;
  const item = (id, ic, t, sub) => `<button class="list-item" id="${id}"><span class="tile sm" style="background:var(--grad)">${icon(ic)}</span><span class="grow"><b>${t}</b><div class="muted" style="font-size:.85rem">${sub}</div></span>${icon('chev')}</button>`;
  view.innerHTML = `<div class="page"><h1>Cá nhân</h1>
    <p class="muted" style="font-weight:800;font-size:.8rem;letter-spacing:.8px">TRÍ TUỆ NHÂN TẠO</p>
    <div class="card" style="padding:0">${item('mModels', 'chip', 'Quản lý mô hình AI', 'Tải, chọn, xóa mô hình; xem cấu hình máy')}${item('mTest', 'flask', 'Kiểm thử độ chính xác', 'Chạy bộ đề có đáp án chuẩn trên máy này')}</div>
    <div class="card"><b>Chế độ xử lý mặc định</b><div style="margin-top:8px">${seg('quality', [['fast', 'Nhanh'], ['balanced', 'Cân bằng'], ['accurate', 'Chính xác cao']], s.quality)}</div>
      <p class="muted" style="font-size:.82rem;margin-bottom:0">Nhanh: chỉ kết quả chính. Cân bằng: kèm giải thích, tự giải bổ sung câu bị sót. Chính xác cao: thêm một lượt AI tự kiểm tra lại đáp án/bản dịch (chậm hơn khoảng 1,5–2 lần).</p>
      <label class="switch"><input type="checkbox" id="autoOcr" ${s.autoOcr ? 'checked' : ''}><span>Tự xử lý ngay sau khi chụp ảnh<br><small class="muted">Tắt nếu muốn sửa chữ nhận diện trước khi giải</small></span></label></div>
    <p class="muted" style="font-weight:800;font-size:.8rem;letter-spacing:.8px">GIAO DIỆN</p>
    <div class="card">${seg('theme', [['light', 'Sáng'], ['dark', 'Tối'], ['system', 'Theo máy']], s.theme)}
      <div class="row" style="margin-top:12px"><span>Cỡ chữ</span><input type="range" id="fs" min="0.85" max="1.6" step="0.05" value="${s.fontScale}" aria-label="Cỡ chữ"><b id="fsv">${Math.round(s.fontScale * 100)}%</b></div></div>
    <p class="muted" style="font-weight:800;font-size:.8rem;letter-spacing:.8px">DỮ LIỆU & QUYỀN RIÊNG TƯ</p>
    <div class="card" style="padding:0">${item('mHist', 'clock', 'Lịch sử & bài yêu thích', 'Tìm kiếm, xem lại, xóa')}${item('mClear', 'trash', 'Xóa toàn bộ dữ liệu', 'Lịch sử, yêu thích, bộ nhớ đệm')}</div>
    <p class="muted" style="font-size:.82rem">Mọi nội dung dịch và giải bài được xử lý trên điện thoại, không gửi lên máy chủ. Không quảng cáo, không theo dõi, không cần tài khoản. Internet chỉ dùng khi bạn đồng ý tải mô hình và bộ nhận diện chữ (1 lần).</p>
    <div class="card"><b>Phúc Thiện AI V1.0</b> <span class="tag">bản __BUILD__</span><div class="muted" style="font-size:.88rem">Tác giả: ThS. BS. Thái Trần Phúc Thiện<br>AI: Qwen3 (Apache-2.0) chạy bằng WebLLM/WebGPU • OCR: Tesseract (chạy trên máy)</div></div>
  </div>`;
  view.querySelectorAll('[data-set]').forEach((g) => g.querySelectorAll('button').forEach((b) => b.onclick = () => {
    S.settings[g.dataset.set] = b.dataset.v; S.saveSettings(); applySettings();
    g.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b));
  }));
  $('#autoOcr').onchange = (e) => { S.settings.autoOcr = e.target.checked; S.saveSettings(); };
  $('#fs').oninput = (e) => { S.settings.fontScale = +e.target.value; $('#fsv').textContent = Math.round(S.settings.fontScale * 100) + '%'; applySettings(); S.saveSettings(); };
  $('#mModels').onclick = openModels;
  $('#mTest').onclick = openSelfTest;
  $('#mHist').onclick = openHistory;
  $('#mClear').onclick = async () => {
    if (!confirm('Xóa vĩnh viễn lịch sử, bài yêu thích và bộ nhớ đệm? (Mô hình AI đã tải được giữ lại.)')) return;
    await S.clearAll(); toast('Đã xóa toàn bộ dữ liệu');
  };
}

// ---------------- Lớp phủ ----------------
function openOverlay(title, html, onBack) {
  overlay.innerHTML = `<div class="topbar"><button class="icon-btn" id="ovBack" aria-label="Quay lại">${icon('back')}</button><h2>${esc(title)}</h2></div><div class="page" style="padding-top:0" id="ovBody">${html}</div>`;
  $('#ovBack').onclick = () => { overlay.innerHTML = ''; onBack && onBack(); };
  return $('#ovBody');
}

async function openModels() {
  const body = openOverlay('Quản lý mô hình AI', '<div class="row"><div class="spinner"></div>Đang kiểm tra máy…</div>', () => state.tab === 'home' && refreshModelStatus());
  const g = await E.gpuInfo();
  let est = null;
  try { est = await navigator.storage?.estimate?.(); } catch { /* bỏ qua */ }
  const cards = [];
  for (const m of E.MODELS) {
    const cached = await E.isCached(m);
    const active = S.settings.model === m.key;
    cards.push(`<div class="card" style="${active ? 'border:2px solid var(--green)' : ''}">
      <div class="row"><span class="tile sm" style="background:var(--grad-ai)">${icon('chip')}</span><div style="flex:1"><b>${m.name}</b><div class="muted" style="font-size:.82rem">Tải ~${m.downloadGB} GB • cần ~${m.vramGB} GB bộ nhớ đồ họa</div></div></div>
      <p style="margin:8px 0">${m.note}</p>
      <div>${m.key === E.recommended ? '<span class="tag ok">Nên dùng cho máy này</span>' : ''}${active ? '<span class="tag ok">Đang chọn</span>' : ''}${cached ? '<span class="tag">Đã tải</span>' : ''}${m.key === 'qwen3-4b' ? `<span class="tag warn">${E.bigPhone ? 'Thử nghiệm' : 'Cần máy RAM 8 GB'}</span>` : ''}</div>
      <div data-prog="${m.key}"></div>
      <div class="actions" style="margin-top:10px">
        ${cached ? '' : `<button class="btn" data-dl="${m.key}">${icon('download')}Tải về (~${m.downloadGB} GB)</button>`}
        ${cached && !active ? `<button class="btn" data-use="${m.key}">Dùng mô hình này</button>` : ''}
        ${cached ? `<button class="btn danger" data-del="${m.key}">${icon('trash')}Xóa</button>` : ''}
      </div></div>`);
  }
  body.innerHTML = `<div class="card"><b>Cấu hình thiết bị</b><div class="kv" style="margin-top:8px">
      <b>WebGPU</b><span>${g.ok ? 'Có' + (g.f16 ? ' (hỗ trợ f16)' : ' (f32)') : 'Không — ' + esc(g.reason)}</span>
      ${est ? `<b>Bộ nhớ trình duyệt</b><span>đã dùng ${(est.usage / 1e9).toFixed(2)} GB / cho phép ~${(est.quota / 1e9).toFixed(1)} GB</span>` : ''}
      <b>Nhân CPU</b><span>${navigator.hardwareConcurrency || '?'}</span>
      <b>Ngữ cảnh</b><span>${E.CTX} token</span><b>Phiên bản app</b><span>__BUILD__</span></div></div>
    ${cards.join('')}
    <p class="muted" style="font-size:.82rem">Mô hình được lưu trong bộ nhớ của Safari/web app. Chỉ một mô hình được nạp vào bộ nhớ tại một thời điểm và tự giải phóng sau 3 phút không dùng. Nếu xóa dữ liệu trang web của Safari, mô hình sẽ phải tải lại.</p>`;
  body.querySelectorAll('[data-dl]').forEach((b) => b.onclick = async () => {
    const m = E.MODELS.find((x) => x.key === b.dataset.dl);
    const pe = body.querySelector(`[data-prog="${m.key}"]`);
    if (!g.ok) { pe.innerHTML = `<div class="notice err">${icon('warn')}<div>${esc(g.reason)}</div></div>`; return; }
    S.settings.model = m.key; S.saveSettings();
    body.querySelectorAll('button').forEach((x) => x.disabled = true);
    b.innerHTML = `<span class="spinner"></span>Đang tải…`;
    pe.innerHTML = `<div class="progress indet"><div></div></div><div class="muted" style="font-size:.8rem;margin-top:4px">Đang bắt đầu… Giữ màn hình sáng, dùng Wi-Fi.</div>`;
    try {
      await E.load(m, (p, text) => { pe.innerHTML = `<div class="progress"><div style="width:${Math.round(p * 100)}%"></div></div><div class="muted" style="font-size:.8rem;margin-top:4px">${Math.round(p * 100)}% — ${esc(String(text).slice(0, 110))}</div>`; });
      toast('Đã tải xong ' + m.name);
      openModels();
    } catch (e) {
      console.error(e);
      body.querySelectorAll('button').forEach((x) => x.disabled = false);
      b.innerHTML = `${icon('download')}Thử lại`;
      pe.innerHTML = `<div class="notice err">${icon('warn')}<div><b>Không tải được.</b> ${esc(e.message || e)}<br><small>Chi tiết: ${esc(String(e.cause || e.stack || '').slice(0, 300))}</small></div></div>`;
    }
  });
  body.querySelectorAll('[data-use]').forEach((b) => b.onclick = async () => { S.settings.model = b.dataset.use; S.saveSettings(); await E.unload(); openModels(); });
  body.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
    const m = E.MODELS.find((x) => x.key === b.dataset.del);
    if (!confirm(`Xóa ${m.name} khỏi máy?`)) return;
    await E.deleteModel(m); toast('Đã xóa ' + m.name); openModels();
  });
}

async function openHistory() {
  let fav = false, run = 0, last = null, timer = null;
  openOverlay('Lịch sử', `<input type="search" id="hq" placeholder="Tìm trong lịch sử…" aria-label="Tìm trong lịch sử">
    <div class="row" style="margin:10px 0"><button class="chip" id="hfav" aria-pressed="false">${icon('star')}Chỉ bài yêu thích</button><span style="flex:1"></span><button class="btn danger" id="hclr">${icon('trash')}Xóa tất cả</button></div>
    <div class="card" style="padding:0" id="hlist"></div><div id="hmore" style="height:1px"></div>`);
  const list = $('#hlist'), q = $('#hq'), end = $('#hmore');
  const row = (h) => `<div class="list-item" data-row="${h.id}"><button class="grow" style="text-align:left" data-open="${h.id}"><div class="title">${esc(h.title)}</div><div class="muted" style="font-size:.8rem">${esc(h.mode)} • ${new Date(h.created).toLocaleString('vi-VN')}</div></button>
      <button class="icon-btn" data-fav="${h.id}" aria-label="Yêu thích" aria-pressed="${!!h.favorite}" style="color:${h.favorite ? 'var(--orange)' : 'var(--muted)'}">${icon('star')}</button><button class="icon-btn" data-del="${h.id}" aria-label="Xóa">${icon('trash')}</button></div>`;
  let more = false, busy = false, index = null;
  const getIndex = () => (index ??= S.buildIndex(() => list.isConnected));
  const find = async (from) => {
    const t = q.value.trim().toLowerCase();
    if (!t && !fav) return S.pageHistory({ after: from });
    const hit = [];
    for (const h of await getIndex()) {
      if ((from != null && h.id >= from) || (fav && !h.favorite) || (t && !h.text.includes(t))) continue;
      if (hit.length === 30) return { items: hit, more: true };
      hit.push(h);
    }
    return { items: hit, more: false };
  };
  // Mỗi lần chỉ đọc 30 bài; kéo gần cuối thì đọc tiếp. Kết quả của lần gõ cũ bị bỏ.
  const load = async (fresh) => {
    if (!fresh && (busy || !more)) return;
    const id = fresh ? ++run : run;
    busy = true;
    const r = await find(fresh ? null : last);
    if (id !== run || !list.isConnected) return;
    busy = false; more = r.more;
    if (r.items.length) last = r.items[r.items.length - 1].id;
    const html = r.items.map(row).join('');
    if (fresh) list.innerHTML = html || '<p class="muted" style="padding:16px;margin:0">Chưa có mục nào</p>';
    else list.insertAdjacentHTML('beforeend', html);
    if (more && end.getBoundingClientRect().top < innerHeight + 600) load(false);
  };
  new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) load(false); }, { root: overlay, rootMargin: '600px' }).observe(end);
  list.onclick = async (e) => {
    const o = e.target.closest('[data-open]'), f = e.target.closest('[data-fav]'), d = e.target.closest('[data-del]');
    if (o) return openHistoryItem(+o.dataset.open);
    if (f) {
      const v = f.getAttribute('aria-pressed') !== 'true';
      await S.setFavorite(+f.dataset.fav, v);
      if (index) (await index).filter((h) => h.id === +f.dataset.fav).forEach((h) => { h.favorite = v; });
      f.setAttribute('aria-pressed', v); f.style.color = v ? 'var(--orange)' : 'var(--muted)';
    } else if (d) { await S.deleteHistory(+d.dataset.del); if (index) { const id = +d.dataset.del; index = index.then((a) => a.filter((h) => h.id !== id)); } d.closest('[data-row]').remove(); }
  };
  q.oninput = () => { clearTimeout(timer); timer = setTimeout(() => load(true), 80); };
  $('#hfav').onclick = () => { fav = !fav; $('#hfav').setAttribute('aria-pressed', fav); load(true); };
  $('#hclr').onclick = async () => { if (confirm('Xóa toàn bộ lịch sử, yêu thích và bộ nhớ đệm?')) { await S.clearAll(); index = null; load(true); } };
  load(true).then(() => setTimeout(() => list.isConnected && getIndex(), 400));
}

async function openHistoryItem(id) {
  const h = await S.getHistory(id);
  const doc = L.parseFor(h.input, h.output, h.verify);
  const body = openOverlay(h.mode, `<div class="card sec closed"><button class="sh" data-toggle><span class="t">Nội dung gốc</span><span class="chev">${icon('chev')}</span></button><div class="sb">${esc(h.input)}</div></div>
    <div id="hres"></div>`, openHistory);
  patch($('#hres'), resultBlocks(doc, false));
  body.querySelector('[data-toggle]').onclick = (e) => e.currentTarget.parentElement.classList.toggle('closed');
  bindResult($('#hres'), doc, h.input, h.mode, h.id);
}

async function openSelfTest() {
  const items = await (await fetch('data/test_set.json')).json();
  let running = false, cancel = false;
  const body = openOverlay('Kiểm thử độ chính xác', '');
  const draw = (idx) => {
    const done = items.filter((x) => x.pass != null);
    const ok = done.filter((x) => x.pass).length;
    body.innerHTML = `<div class="card"><p style="margin-top:0">Bộ đề chuẩn ${items.length} câu (thành ngữ, ngữ pháp, từ vựng, ngữ âm, âm vị, hình thái, cú pháp, ngữ nghĩa, đọc hiểu, tìm lỗi sai, biến đổi từ, viết lại câu). Ứng dụng giải từng câu bằng mô hình đang chọn (Giải nhanh) rồi so với đáp án chuẩn.</p>
      ${done.length ? `<div style="font-size:1.5rem;font-weight:900;color:var(--green)">Đúng ${ok}/${done.length} câu</div>` : ''}
      ${running ? `<div class="progress"><div style="width:${Math.round(idx / items.length * 100)}%"></div></div><p class="muted">Đang giải câu ${idx + 1}/${items.length}…</p>` : ''}
      <div class="actions" style="margin-top:10px"><button class="btn" id="tRun">${running ? icon('stop') + 'Dừng' : icon('flask') + 'Bắt đầu kiểm thử'}</button>${!running && done.length ? `<button class="btn outline" id="tRep">${icon('pdf')}Xuất báo cáo</button>` : ''}</div></div>
      <div class="card" style="padding:0">${items.map((x) => `<div class="list-item"><span style="color:${x.pass == null ? 'var(--muted)' : x.pass ? 'var(--green)' : 'var(--red)'};font-weight:900;width:1.2em">${x.pass == null ? '○' : x.pass ? '✓' : '✗'}</span><div class="grow"><b>${x.id}. ${esc(x.type)}</b><div class="muted" style="font-size:.82rem">${esc(x.question.split('\n')[0])}<br>Chuẩn: ${esc(x.answer)}${x.got != null ? ` • AI: ${esc(x.got)} • ${(x.ms / 1000).toFixed(1)} giây` : ''}</div></div></div>`).join('')}</div>`;
    $('#tRun').onclick = () => { if (running) { cancel = true; stop(); } else run(); };
    $('#tRep') && ($('#tRep').onclick = () => {
      const m = E.MODELS.find((x) => x.key === S.settings.model);
      const rep = `Mô hình: ${m.name}\nThiết bị: ${navigator.userAgent}\nKết quả: ${ok}/${done.length} câu đúng\n\n` + done.map((x) => `${x.id}. [${x.type}] ${x.pass ? 'ĐÚNG' : 'SAI'} — chuẩn: ${x.answer} | AI: ${x.got} | ${(x.ms / 1000).toFixed(1)} giây`).join('\n');
      IO.exportPdf('Báo cáo kiểm thử', `Bộ đề chuẩn ${items.length} câu`, rep);
    });
  };
  const check = (x, got) => {
    const g = got.trim(), lo = g.toLowerCase();
    if (/^[A-D]$/.test(x.answer)) { const m = g.match(/^\(?([A-Da-d])\b/); return !!m && m[1].toUpperCase() === x.answer; }
    if (x.answer === 'True' || x.answer === 'False') {
      const t = /^(true|đúng)/.test(lo), f = /^(false|sai)/.test(lo);
      return x.answer === 'True' ? t && !f : f && !t;
    }
    return lo.includes(x.answer.toLowerCase());
  };
  const run = async () => {
    const m = E.MODELS.find((x) => x.key === S.settings.model);
    if (!(await E.isCached(m))) return toast('Hãy tải mô hình AI trước');
    running = true; cancel = false;
    items.forEach((x) => { x.pass = null; x.got = null; });
    for (let i = 0; i < items.length && !cancel; i++) {
      draw(i);
      const t0 = performance.now();
      const job = new Job(items[i].question, 'solveQuick', 'fast', { record: false });
      await start(job);
      const d = job.doc;
      items[i].got = job.error ? 'Lỗi: ' + job.error : (d.key[0]?.answer || '(không có đáp án)');
      items[i].pass = !job.error && d.key.length > 0 && check(items[i], items[i].got);
      items[i].ms = performance.now() - t0;
    }
    running = false; draw(0);
  };
  draw(0);
}

// ---------------- Khởi động ----------------
window.addEventListener('error', (e) => toast('Lỗi: ' + (e.message || 'không rõ')));
window.addEventListener('unhandledrejection', (e) => toast('Lỗi: ' + ((e.reason && e.reason.message) || e.reason || 'không rõ')));
applySettings();
renderTabbar();
render();
// Lần trước trang bị Safari đóng giữa chừng (thiếu bộ nhớ)?
(() => {
  let flag = null;
  try { flag = localStorage.getItem('vb_running'); localStorage.removeItem('vb_running'); } catch { /* */ }
  if (!flag) return;
  const cur = S.settings.model;
  const smaller = cur === 'qwen3-4b' ? 'qwen3-1.7b' : cur === 'qwen3-1.7b' ? 'qwen3-0.6b' : null;
  const name = (k) => E.MODELS.find((x) => x.key === k).name;
  if (smaller && confirm(`Lần trước Safari đã tự đóng app vì ${name(cur)} cần nhiều bộ nhớ hơn mức iPhone cho phép.\n\nChuyển sang ${name(smaller)} (nhẹ hơn, tải ~${E.MODELS.find((x) => x.key === smaller).downloadGB} GB)?`)) {
    S.settings.model = smaller; S.saveSettings(); openModels();
  } else if (!smaller) {
    alert('Safari đã tự đóng app vì thiếu bộ nhớ. Hãy đóng bớt các ứng dụng khác (nhất là game, camera) rồi thử lại.');
  }
})();
if ('serviceWorker' in navigator) {
  // Tự nhận bản mới: khi có Service Worker mới thì tải lại trang một lần
  // Bỏ qua ở lần mở đầu tiên, và không tải lại khi AI đang tải/chạy (sẽ nhận bản mới ở lần mở sau)
  let reloaded = !navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!reloaded && !E.loading && !E.busy) { reloaded = true; location.reload(); }
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => {
    r.update();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') r.update(); });
  }).catch(() => { /* bỏ qua */ });
}
