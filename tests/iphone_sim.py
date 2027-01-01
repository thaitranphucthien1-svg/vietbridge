"""Thử app trên Safari của iPhone giả lập (cần macOS + Xcode). Trang tự chạy bài thử rồi gửi kết quả về máy chủ nhỏ này."""
import http.server, json, os, re, subprocess, sys, threading, time
os.makedirs('shots', exist_ok=True)
T0 = time.time(); done = threading.Event(); last = [time.time()]; fails = []
def log(*a): print(f'{time.time()-T0:6.1f}s', *a, flush=True)
TEST = open('tests/in_page.js', encoding='utf-8').read()
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path.startswith('/?thu'):
            b = open('index.html', encoding='utf-8').read().replace('</body>', '<script type="module">' + TEST + '</script></body>').encode()
            self.send_response(200); self.send_header('content-type', 'text/html; charset=utf-8'); self.send_header('content-length', str(len(b))); self.end_headers(); self.wfile.write(b)
        else: super().do_GET()
    def do_POST(self):
        m = json.loads(self.rfile.read(int(self.headers['content-length']))); last[0] = time.time()
        if 'shot' in m: subprocess.run(['xcrun', 'simctl', 'io', UD, 'screenshot', f"shots/{m['shot']}.png"], capture_output=True)
        else:
            log(m['log'])
            if m['log'].startswith('LOI'): fails.append(m['log'])
        self.send_response(204); self.end_headers()
        if m.get('end'): done.set()
dev = json.loads(subprocess.check_output(['xcrun', 'simctl', 'list', 'devices', 'available', '-j']))['devices']
pool = [(tuple(map(int, re.findall(r'\d+', k.split('iOS-')[-1]))), d) for k, v in dev.items() if 'iOS-' in k for d in v if d['name'].startswith('iPhone')]
best = max(v for v, _ in pool)
d = next((d for v, d in pool if v == best and re.fullmatch(r'iPhone \d+ Pro', d['name'])), next(d for v, d in pool if v == best)); UD = d['udid']
log('May gia lap:', d['name'], 'iOS', '.'.join(map(str, best)))
threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1', 8000), H).serve_forever, daemon=True).start()
subprocess.run(['xcrun', 'simctl', 'boot', UD]); subprocess.run(['xcrun', 'simctl', 'bootstatus', UD, '-b'], stdout=subprocess.DEVNULL, timeout=420)
log('Da khoi dong')
for i in range(5):
    r = subprocess.run(['xcrun', 'simctl', 'openurl', UD, 'http://localhost:8000/?thu'], capture_output=True, text=True)
    log('Mo Safari:', r.returncode, r.stderr[:200])
    t = time.time(); last[0] = 0
    while time.time() - t < 60 and not last[0]: time.sleep(1)
    if last[0]: break
while not done.is_set() and time.time() - T0 < 1300 and last[0] and time.time() - last[0] < 400: time.sleep(1)
subprocess.run(['xcrun', 'simctl', 'io', UD, 'screenshot', 'shots/9-cuoi.png'], capture_output=True)
log('KET THUC' if done.is_set() else 'DUNG GIUA CHUNG (trang im lang hoac bi dong)')
sys.exit(0 if done.is_set() and not fails else 1)
