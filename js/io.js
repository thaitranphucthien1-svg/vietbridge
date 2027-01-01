// Nhập/xuất: OCR ảnh (Tesseract, chạy trên máy), PDF, Word, TXT; xuất Word/PDF; chia sẻ; đọc to.
const V = (p) => new URL('../vendor/' + p, import.meta.url).href;

// ---------- OCR ----------
let ocrWorker = null;
async function getOcr(onStatus) {
  if (ocrWorker) return ocrWorker;
  const mod = await import(V('tesseract/tesseract.esm.min.js'));
  const T = mod.default || mod;
  onStatus && onStatus('Đang chuẩn bị bộ nhận diện chữ (lần đầu cần mạng, sau đó dùng ngoại tuyến)…');
  ocrWorker = await T.createWorker(['vie', 'eng'], 1, {
    workerPath: V('tesseract/worker.min.js'),
    corePath: V('tesseract/core'),
    langPath: V('tessdata'),
    gzip: true,
  });
  return ocrWorker;
}

/** Tiền xử lý ảnh: thu nhỏ nếu quá lớn, chuyển xám, tăng tương phản nhẹ. */
async function prepImage(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 2600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  const g = c.getContext('2d');
  g.filter = 'grayscale(1) contrast(1.25)';
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

export async function ocrImages(files, onStatus) {
  const w = await getOcr(onStatus);
  const parts = [];
  for (let i = 0; i < files.length; i++) {
    onStatus && onStatus(`Đang nhận diện chữ (${i + 1}/${files.length} ảnh)…`);
    const src = files[i] instanceof HTMLCanvasElement ? files[i] : await prepImage(files[i]);
    const { data } = await w.recognize(src);
    parts.push(data.text || '');
  }
  return parts.filter((p) => p.trim()).join('\n\n');
}

// ---------- Tài liệu ----------
export async function readDocument(file, onStatus) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf')) return readPdf(file, onStatus);
  if (name.endsWith('.docx')) return { text: await readDocx(file) };
  if (name.endsWith('.doc')) return { text: '', notice: 'File .doc (Word 97–2003) chưa hỗ trợ. Hãy lưu lại thành .docx hoặc PDF.' };
  if (/\.(png|jpe?g|webp|heic|heif)$/.test(name)) return { text: await ocrImages([file], onStatus) };
  return { text: await file.text() };
}

async function readPdf(file, onStatus) {
  onStatus && onStatus('Đang đọc PDF…');
  const pdfjs = await import(V('pdfjs/pdf.min.mjs'));
  pdfjs.GlobalWorkerOptions.workerSrc = V('pdfjs/pdf.worker.min.mjs');
  const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const tc = await (await pdf.getPage(p)).getTextContent();
    let line = '', out = '';
    for (const it of tc.items) { line += it.str; if (it.hasEOL) { out += line + '\n'; line = ''; } }
    pages.push(out + line);
  }
  const text = pages.join('\n\n');
  if (text.replace(/\s/g, '').length > 20 * pdf.numPages) return { text: text.trim() };
  // PDF dạng ảnh: dựng từng trang thành ảnh rồi OCR
  const canvases = [];
  const n = Math.min(pdf.numPages, 20);
  for (let p = 1; p <= n; p++) {
    onStatus && onStatus(`PDF dạng ảnh: đang dựng trang ${p}/${n}…`);
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale: 2 });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    canvases.push(c);
  }
  const ocr = await ocrImages(canvases, onStatus);
  return { text: ocr, notice: (pdf.numPages > 20 ? 'PDF dài, chỉ nhận diện 20 trang đầu. ' : '') + 'PDF dạng ảnh đã được nhận diện bằng OCR — hãy kiểm tra lại chữ.' };
}

async function jszip() {
  if (!window.JSZip) {
    await new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = V('jszip.min.js'); s.onload = res; s.onerror = rej;
      document.head.appendChild(s);
    });
  }
  return window.JSZip;
}

async function readDocx(file) {
  const Z = await jszip();
  const zip = await Z.loadAsync(await file.arrayBuffer());
  const f = zip.file('word/document.xml');
  if (!f) return '';
  const xml = await f.async('string');
  const doc = new DOMParser().parseFromString(
    xml.replace(/<\/w:p>/g, '</w:p>\n').replace(/<w:tab\/>/g, '<w:t>\t</w:t>').replace(/<w:br[^>]*\/>/g, '<w:t>\n</w:t>'),
    'application/xml');
  const out = [];
  for (const p of doc.getElementsByTagName('w:p')) {
    out.push([...p.getElementsByTagName('w:t')].map((t) => t.textContent).join(''));
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------- Xuất file ----------
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const isHeading = (l) => /^(BẢNG ĐÁP ÁN|CÂU \d+|BẢN DỊCH|TỪ VỰNG|NGỮ PHÁP|LƯU Ý|KẾT QUẢ|NỘI DUNG GỐC)/.test(l);
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');

export async function exportDocx(title, input, result) {
  const para = (t, bold, color, size = 22) =>
    `<w:p><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>${bold ? '<w:b/>' : ''}${color ? `<w:color w:val="${color}"/>` : ''}<w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r></w:p>`;
  let body = para('Phúc Thiện AI — ' + title, true, '1E3A8A', 32) + para(new Date().toLocaleString('vi-VN'), false, null, 18) + para('NỘI DUNG GỐC', true);
  for (const l of input.split('\n')) body += para(l);
  body += para('KẾT QUẢ', true);
  for (const l of result.split('\n')) body += isHeading(l) ? para(l, true, '1E3A8A') : para(l);
  const Z = await jszip();
  const zip = new Z();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`);
  const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  await shareOrDownload(new File([blob], `PhucThienAI_${stamp()}.docx`, { type: blob.type }));
}

/** Xuất PDF: mở bản in, trên iPhone chọn Chia sẻ → Lưu vào Tệp (PDF). */
export function exportPdf(title, input, result) {
  const lines = (t) => t.split('\n').map((l) => l.trim() ? `<p class="${isHeading(l) ? 'h' : ''}">${esc(l)}</p>` : '<br>').join('');
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>PhucThienAI_${stamp()}</title>
<style>body{font-family:-apple-system,Helvetica,Arial,sans-serif;margin:28px;color:#111;font-size:12pt}h1{color:#1E3A8A;font-size:18pt;margin:0}
.meta{color:#666;font-size:9pt}p{margin:2px 0;white-space:pre-wrap}.h{font-weight:700;color:#1E3A8A;margin-top:8px}hr{border:0;border-top:1px solid #ccc;margin:14px 0}</style></head>
<body><h1>Phúc Thiện AI — ${esc(title)}</h1><div class="meta">${new Date().toLocaleString('vi-VN')}</div><hr>
<p class="h">NỘI DUNG GỐC</p>${lines(input)}<hr><p class="h">KẾT QUẢ</p>${lines(result)}
<script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body></html>`;
  const w = window.open('', '_blank');
  if (w) { w.document.write(html); w.document.close(); }
  else {
    const f = document.createElement('iframe');
    f.style.display = 'none'; document.body.appendChild(f);
    f.contentDocument.write(html.replace(/<script[\s\S]*?<\/script>/, '')); f.contentDocument.close();
    setTimeout(() => { f.contentWindow.print(); setTimeout(() => f.remove(), 2000); }, 300);
  }
}

export async function shareOrDownload(file) {
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: file.name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export async function shareText(text) {
  if (navigator.share) { try { await navigator.share({ text }); return true; } catch (e) { return e.name === 'AbortError'; } }
  return false;
}

// ---------- Đọc to (giọng có sẵn của iPhone) ----------
export function speak(text, english) {
  if (!('speechSynthesis' in window)) return 'Trình duyệt không hỗ trợ đọc to.';
  const lang = english ? 'en' : 'vi';
  const voices = speechSynthesis.getVoices();
  const voice = voices.find((v) => v.lang.toLowerCase().startsWith(lang));
  if (voices.length && !voice) {
    return english ? 'Máy chưa có giọng đọc tiếng Anh.' : 'Máy chưa có giọng đọc tiếng Việt. Vào Cài đặt → Trợ năng → Nội dung được đọc → Giọng nói → Tiếng Việt để tải.';
  }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = english ? 'en-US' : 'vi-VN';
  if (voice) u.voice = voice;
  u.rate = english ? 0.9 : 1;
  speechSynthesis.speak(u);
  return null;
}
export const stopSpeak = () => window.speechSynthesis && speechSynthesis.cancel();
