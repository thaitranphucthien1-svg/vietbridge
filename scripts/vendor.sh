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
# Kiểm tra: thư viện AI không được còn import tên gói (phải là bản đã đóng gói)
if grep -Eo 'from"[a-z@][^"./][^"]*"|from "[a-z@][^"./][^"]*"' "$V/web-llm/index.js" | head -3 | grep -q .; then
  echo "LOI: web-llm con import goi ngoai:"; grep -Eo 'from ?"[a-z@][^"./][^"]*"' "$V/web-llm/index.js" | sort -u | head; exit 1
fi
echo "web-llm: $(node -p "require('$N/@mlc-ai/web-llm/package.json').version")"
find "$V" -type f -exec ls -la {} \; | awk '{print $5, $9}'
