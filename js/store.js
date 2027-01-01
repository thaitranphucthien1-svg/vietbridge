// Lưu lịch sử, yêu thích, bộ nhớ đệm và cài đặt — chỉ trên máy (IndexedDB + localStorage).
let dbp = null;
function db() {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open('vietbridge', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      const h = d.createObjectStore('history', { keyPath: 'id', autoIncrement: true });
      h.createIndex('created', 'created');
      d.createObjectStore('cache', { keyPath: 'k' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const tx = async (store, mode, fn) => {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out && 'result' in out ? out.result : out);
    t.onerror = () => rej(t.error);
  });
};

export async function addHistory(mode, input, output, verify) {
  const first = input.trim().split('\n')[0];
  const title = first.length > 90 ? first.slice(0, 90) + '…' : first;
  return tx('history', 'readwrite', (s) => s.add({ created: Date.now(), mode, title, input, output, verify: verify || null, favorite: false }));
}
/** Mục lục tìm kiếm trong bộ nhớ, mới nhất trước. Đọc từng lô 200 bài, nghỉ giữa các lô để màn hình không khựng. */
export async function buildIndex(alive = () => true) {
  const d = await db();
  const out = [];
  let hi = Infinity;
  for (;;) {
    const top = await new Promise((res, rej) => {
      const r = d.transaction('history', 'readonly').objectStore('history').openKeyCursor(hi === Infinity ? null : IDBKeyRange.upperBound(hi, true), 'prev');
      r.onsuccess = () => res(r.result ? r.result.key : null); r.onerror = () => rej(r.error);
    });
    if (top == null || !alive()) return out;
    const part = await tx('history', 'readonly', (s) => s.getAll(IDBKeyRange.bound(top - 199, top)));
    for (const h of part.reverse()) out.push({ id: h.id, title: h.title, mode: h.mode, created: h.created, favorite: h.favorite, text: (h.input + '\n' + h.output).toLowerCase() });
    hi = top - 199;
    await new Promise((r) => setTimeout(r));
  }
}
/** Đọc từng trang 30 bài, mới nhất trước. after: id cuối của trang trước. */
export async function pageHistory({ after = null, limit = 30 } = {}) {
  const d = await db();
  return new Promise((res, rej) => {
    const items = [];
    const r = d.transaction('history', 'readonly').objectStore('history').openCursor(after == null ? null : IDBKeyRange.upperBound(after, true), 'prev');
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const c = r.result;
      if (!c || items.length === limit) return res({ items, more: !!c });
      const { id, title, mode, created, favorite } = c.value;
      items.push({ id, title, mode, created, favorite });
      c.continue();
    };
  });
}
export async function getHistory(id) { return tx('history', 'readonly', (s) => s.get(id)); }
export async function setFavorite(id, v) {
  const h = await getHistory(id);
  if (h) { h.favorite = v; await tx('history', 'readwrite', (s) => s.put(h)); }
}
export const deleteHistory = (id) => tx('history', 'readwrite', (s) => s.delete(id));
export async function clearAll() {
  await tx('history', 'readwrite', (s) => s.clear());
  await tx('cache', 'readwrite', (s) => s.clear());
}
export const cacheGet = (k) => tx('cache', 'readonly', (s) => s.get(k));
export async function cachePut(k, output, verify) {
  await tx('cache', 'readwrite', (s) => s.put({ k, output, verify: verify || null, created: Date.now() }));
  // Chỉ dọn khi dư nhiều, để không phải đọc cả kho sau mỗi lần xử lý
  if (await tx('cache', 'readonly', (s) => s.count()) > 350) {
    const all = await tx('cache', 'readonly', (s) => s.getAll());
    const old = all.sort((a, b) => a.created - b.created).slice(0, all.length - 300);
    await tx('cache', 'readwrite', (s) => old.forEach((o) => s.delete(o.k)));
  }
}

const DEFAULTS = { theme: 'system', fontScale: 1, quality: 'balanced', model: 'qwen3-1.7b', autoOcr: true };
export const settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('vb_settings') || '{}') };
export function saveSettings() { localStorage.setItem('vb_settings', JSON.stringify(settings)); }

export async function sha1(s) {
  const b = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
