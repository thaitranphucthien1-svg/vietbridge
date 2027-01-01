"""Thử app trên Safari của iPhone giả lập (cần macOS + Xcode)."""
import json, os, re, subprocess, time
from selenium import webdriver
from selenium.webdriver.safari.options import Options
os.makedirs('shots', exist_ok=True)
T0 = time.time()
def log(*a): print(f'{time.time()-T0:6.1f}s', *a, flush=True)
dev = json.loads(subprocess.check_output(['xcrun', 'simctl', 'list', 'devices', 'available', '-j']))['devices']
pool = [(tuple(map(int, re.findall(r'\d+', k.split('iOS-')[-1]))), d) for k, v in dev.items() if 'iOS-' in k for d in v if d['name'].startswith('iPhone')]
best = max(v for v, _ in pool)
d = next((d for v, d in pool if v == best and re.fullmatch(r'iPhone \d+ Pro', d['name'])), next(d for v, d in pool if v == best))
log('May gia lap:', d['name'], 'iOS', '.'.join(map(str, best)))
subprocess.run(['xcrun', 'simctl', 'boot', d['udid']]); subprocess.run(['xcrun', 'simctl', 'bootstatus', d['udid'], '-b'], stdout=subprocess.DEVNULL, timeout=420)
log('Da khoi dong')
o = Options()
o.set_capability('platformName', 'iOS'); o.set_capability('safari:useSimulator', True); o.set_capability('safari:deviceUDID', d['udid'])
b = webdriver.Safari(options=o); b.set_script_timeout(600)
def js(s, *a): return b.execute_script(s, *a)
def wait(s, t):
    e = time.time() + t
    while time.time() < e:
        r = js(s)
        if r: return r
        time.sleep(1)
    return None
def shot(n): b.save_screenshot(f'shots/{n}.png')
b.get('http://localhost:8000/')
js("window.ERR=[];addEventListener('error',e=>ERR.push(e.message));addEventListener('unhandledrejection',e=>ERR.push(String(e.reason)));window.confirm=()=>true;window.alert=()=>{}")
log('Giao dien:', wait("return document.querySelectorAll('.feat').length", 30), 'the;', js('return navigator.userAgent'))
shot('1-trang-chu')
for t in ['translate', 'solve', 'chat', 'me', 'home']:
    js(f"document.querySelector('[data-tab={t}]').click()"); time.sleep(.5); shot('2-' + t)
log('5 muc mo duoc; tran ngang:', js('return document.documentElement.scrollWidth-innerWidth'))
ms = b.execute_async_script("""const done=arguments[0];(async()=>{const r=[];for(let i=0;i<20;i++){const t=performance.now();document.querySelector('[data-tab='+['translate','solve','chat','me','home'][i%5]+']').click();await new Promise(f=>requestAnimationFrame(()=>setTimeout(f)));r.push(performance.now()-t)}r.sort((a,b)=>a-b);done([r[10],r[18]].map(Math.round))})()""")
log('Chuyen man hinh ms (thuong gap, cham nhat):', ms)
gpu = b.execute_async_script("const d=arguments[0];import('/js/engine.js').then(E=>E.gpuInfo()).then(d,e=>d({ok:false,reason:String(e)}))")
log('WebGPU:', gpu)
if gpu.get('ok'):
    js("const s=JSON.parse(localStorage.vb_settings||'{}');s.model='qwen3-0.6b';localStorage.vb_settings=JSON.stringify(s)")
    b.get('http://localhost:8000/?r=1'); time.sleep(2)
    js("window.ERR=[];addEventListener('error',e=>ERR.push(e.message));window.R=null;import('/js/engine.js').then(async E=>{const t=Date.now();try{await E.load(E.MODELS[0],(p,x)=>{window.P=Math.round(p*100)+'% '+x});R='OK '+E.mode+' '+(Date.now()-t)+'ms ctx '+E.CTX}catch(e){R='LOI '+e.message+' | '+String(e.cause).slice(0,400)}})")
    r = wait('return window.R', 600); log('Nap mo hinh:', r, '|', js('return window.P'))
    if r and r.startswith('OK'):
        for name, tab, mode, text in [('giai', 'solve', 'solveDetail', 'She ____ to school every day.\nA. go\nB. goes\nC. going\nD. gone'), ('dich', 'translate', 'enVi', 'The children kept playing in the yard although it was raining.')]:
            js("document.querySelector('[data-tab='+arguments[0]+']').click();document.querySelector('[data-mode='+arguments[1]+']').click();const i=document.querySelector('#inp');i.value=arguments[2];i.dispatchEvent(new Event('input'));window.GAP=[];let l=performance.now();window.GO=1;(function f(){const n=performance.now();GAP.push(n-l);l=n;window.GO&&requestAnimationFrame(f)})();document.querySelector('#go').click()", tab, mode, text)
            t = time.time(); ok = wait("return document.querySelector('[data-act=copyAll],#result .notice.err')?1:0", 240)
            g = js('GO=0;const g=GAP.slice(3);return [g.length,Math.round(Math.max(...g)),g.filter(x=>x>100).length]')
            log(name, 'xong' if ok else 'QUA GIO', f'{time.time()-t:.1f}s; khung hinh/dai nhat ms/so lan khung >100ms:', g); shot('3-' + name)
            print(js("return document.querySelector('#result').innerText")[:900], flush=True)
log('Loi trang:', js('return window.ERR'))
b.quit()
