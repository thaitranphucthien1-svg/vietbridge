#!/usr/bin/env bash
# Tải các thư viện chạy trên máy (AI, OCR, PDF, ZIP) về thư mục vendor/ để phục vụ cùng tên miền và dùng ngoại tuyến.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
cd "$TMP"
npm init -y >/dev/null
npm install --no-audit --no-fund \
  @mlc-ai/web-llm@0.2 tesseract.js@6 tesseract.js-core@6 \
  @tesseract.js-data/eng @tesseract.js-data/vie pdfjs-dist@4.10.38 jszip@3.10.1
N="$TMP/node_modules"
V="$ROOT/vendor"
rm -rf "$V"; mkdir -p "$V/web-llm" "$V/tesseract/core" "$V/tessdata" "$V/pdfjs"
cp "$N/@mlc-ai/web-llm/lib/"*.js "$V/web-llm/"
cp "$N/tesseract.js/dist/tesseract.esm.min.js" "$N/tesseract.js/dist/worker.min.js" "$V/tesseract/"
cp "$N/tesseract.js-core/"tesseract-core*.js "$N/tesseract.js-core/"tesseract-core*.wasm "$V/tesseract/core/" 2>/dev/null || true
cp "$(find "$N/@tesseract.js-data/eng" -name 'eng.traineddata.gz' | grep best_int | head -1)" "$V/tessdata/"
cp "$(find "$N/@tesseract.js-data/vie" -name 'vie.traineddata.gz' | grep best_int | head -1)" "$V/tessdata/"
cp "$N/pdfjs-dist/build/pdf.min.mjs" "$N/pdfjs-dist/build/pdf.worker.min.mjs" "$V/pdfjs/"
cp "$N/jszip/dist/jszip.min.js" "$V/"
# Kiểm tra: in ra mọi chỗ import tên gói trong thư viện AI để soát lại (chú thích ví dụ thì bỏ qua được)
node -e '
const s=require("fs").readFileSync(process.argv[1],"utf8");
const re=/import[^;]{0,120}?from\s*["\x27]([^."\x27\/][^"\x27]*)["\x27]/g; let m,n=0;
while((m=re.exec(s))){n++; console.log("IMPORT:",m[1],"| ...",s.slice(Math.max(0,m.index-80),m.index+60).replace(/\s+/g," "));}
console.log("So import ten goi:",n, "| kich thuoc:", s.length);
' "$V/web-llm/index.js"
ls "$N/@mlc-ai/web-llm/lib/"
echo "web-llm: $(node -p "require('$N/@mlc-ai/web-llm/package.json').version")"
find "$V" -type f -exec ls -la {} \; | awk '{print $5, $9}'
