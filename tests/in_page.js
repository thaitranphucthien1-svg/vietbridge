// Chạy bên trong trang, trên Safari thật của iPhone giả lập
const post = (o) => fetch('/log', { method: 'POST', body: JSON.stringify(o) }).catch(() => {});
const log = (...a) => post({ log: a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') });
const shot = async (n) => { await sleep(350); await post({ shot: n }); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (s) => document.querySelector(s);
const wait = async (f, ms) => { const t = Date.now(); while (Date.now() - t < ms) { const r = f(); if (r) return r; await sleep(200); } return null; };
window.confirm = () => true; window.alert = () => {};
addEventListener('error', (e) => log('LOI TRANG:', e.message)); addEventListener('unhandledrejection', (e) => log('LOI TRANG:', String(e.reason)));
(async () => {
  await log('Trang da mo:', navigator.userAgent);
  await log('The chuc nang:', (await wait(() => document.querySelectorAll('.feat').length, 20000)) || 'LOI khong thay', '| mo trang ms:', Math.round(performance.now()), '| tran ngang px:', document.documentElement.scrollWidth - innerWidth);
  await shot('1-trang-chu');
  for (const t of ['translate', 'solve', 'chat', 'me']) { $(`[data-tab=${t}]`).click(); await shot('2-' + t); }
  const r = [];
  for (let i = 0; i < 20; i++) { const t = performance.now(); $(`[data-tab=${['translate', 'solve', 'chat', 'me', 'home'][i % 5]}]`).click(); await new Promise((f) => requestAnimationFrame(() => setTimeout(f))); r.push(performance.now() - t); }
  r.sort((a, b) => a - b); await log('Chuyen man hinh ms, thuong gap/cham nhat:', Math.round(r[10]), Math.round(r[18]));
  const E = await import('/js/engine.js'); const S = await import('/js/store.js');
  const g = await E.gpuInfo(); await log('WebGPU:', g);
  if (!g.ok) return post({ log: 'Het: khong co WebGPU', end: 1 });
  S.settings.model = 'qwen3-0.6b'; S.saveSettings();
  const t0 = Date.now(); let p0 = -1;
  try { await E.load(E.MODELS[0], (p, x) => { const k = Math.floor(p * 10); if (k !== p0) { p0 = k; log('tai', Math.round(p * 100) + '%', String(x).slice(0, 80)); } }); } catch (e) { await log('LOI nap mo hinh:', e.message, '|', String(e.cause).slice(0, 500)); return post({ log: 'Het', end: 1 }); }
  await log('Nap mo hinh OK, kieu', E.mode, Math.round((Date.now() - t0) / 1000) + 's, ngu canh', E.CTX);
  for (const [name, tab, mode, text] of [['giai', 'solve', 'solveDetail', 'She ____ to school every day.\nA. go\nB. goes\nC. going\nD. gone'], ['dich', 'translate', 'enVi', 'The children kept playing in the yard although it was raining.']]) {
    $(`[data-tab=${tab}]`).click(); $(`[data-mode=${mode}]`).click();
    $('#inp').value = text; $('#inp').dispatchEvent(new Event('input'));
    const gap = []; let on = true, l = performance.now(); requestAnimationFrame(function f() { const n = performance.now(); gap.push(n - l); l = n; if (on) requestAnimationFrame(f); });
    const t = Date.now(); $('#go').click();
    let first = 0; const watch = setInterval(() => { if (!first && $('#result .answer, #result .sec')) first = Date.now() - t; }, 50);
    const ok = await wait(() => $('[data-act=copyAll], #result .notice.err'), 240000); on = false; clearInterval(watch);
    const f = gap.slice(3).sort((a, b) => a - b);
    await log(ok ? '' : 'LOI qua gio', name, 'xong', (Date.now() - t) / 1000 + 's; ket qua dau tien', first / 1000 + 's; khung hinh: giua', Math.round(f[f.length >> 1]), 'ms, dai nhat', Math.round(f[f.length - 1]), 'ms, so khung >100ms', f.filter((x) => x > 100).length, '/', f.length);
    await log($('#result').innerText.slice(0, 700)); scrollTo(0, 430); await shot('3-' + name);
  }
  await post({ log: 'Het', end: 1 });
})().catch((e) => post({ log: 'LOI bai thu: ' + e.message + ' ' + (e.stack || '').slice(0, 300), end: 1 }));
