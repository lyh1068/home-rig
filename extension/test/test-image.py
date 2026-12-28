"""Tests server/make-image.sh and image.py against a stand-in ComfyUI and Ollama. Never touches the PC."""
import base64, json, pathlib, signal, subprocess, tempfile, threading, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = pathlib.Path(__file__).resolve().parent.parent
CODE, SCRIPT = (ROOT / 'server/image.py').read_text(), str(ROOT / 'server/make-image.sh')

class Fake:
    """One server playing both ComfyUI and Ollama. `stuck`: Ollama never unloads. `held`: GB used by others."""
    def __init__(s, model=None, stuck=False, slow=0, held=1.7, torch=0.0, keeps=False, broken=False, endless=False):
        s.model, s.stuck, s.slow, s.held, s.torch, s.keeps, s.broken, s.endless, s.log, s.seen = model, stuck, slow, held, torch, keeps, broken, endless, [], None
        fake = s
        class H(BaseHTTPRequestHandler):
            def log_message(self, *a): pass
            def send(self, d, raw=None):
                b = raw or json.dumps(d).encode(); self.send_response(200); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
            def do_GET(self):
                p = self.path.split('?')[0]
                if p == '/api/ps': self.send({'models': [{'name': fake.model}] if fake.model else []})
                elif p == '/system_stats':
                    free = 25.77 - fake.held - fake.torch
                    self.send({'devices': [{'vram_total': 25.77e9, 'vram_free': free * 1e9, 'torch_vram_total': fake.torch * 1e9, 'torch_vram_free': 0}]})
                elif p.startswith('/history/') and fake.endless: self.send({})
                elif p.startswith('/history/') and fake.broken: self.send({'p1': {'status': {'status_str': 'error', 'messages': [['execution_error', {'exception_message': 'out of memory'}]]}}})
                elif p.startswith('/history/'): self.send({'p1': {'status': {'status_str': 'success', 'messages': []}, 'outputs': {'10': {'images': [{'filename': fake.made, 'type': 'output', 'subfolder': ''}]}}}})
                elif p == '/view': self.send(None, b'\x89PNGpicture')
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers['Content-Length']))); fake.log.append((self.path, body, fake.model))
                if self.path == '/api/generate' and not fake.stuck: threading.Timer(fake.slow, lambda: setattr(fake, 'model', None)).start()
                if self.path == '/free' and not fake.keeps: threading.Timer(1.2, lambda: setattr(fake, 'torch', 0.1)).start()
                if self.path == '/prompt':   # like ComfyUI: opens the uploaded picture, leaves its own in the output folder
                    flow = body['prompt']; fake.made = flow['10']['inputs']['filename_prefix'] + '_00001_.png'; (fake.own / 'output' / fake.made).write_bytes(b'x')
                    if '11' in flow: fake.seen = (fake.own / 'input' / flow['11']['inputs']['image']).read_bytes()
                self.send({'prompt_id': 'p1'})
        s.srv = ThreadingHTTPServer(('127.0.0.1', 0), H); threading.Thread(target=s.srv.serve_forever, daemon=True).start()
        s.url = f'http://127.0.0.1:{s.srv.server_port}'

def run(fake, request, ollama=None, last=None, stop=False):
    """Sends the request the way the Mac does. Gives the exit code, the answers, the calls made, the files read ahead, stderr and what is left on the PC."""
    home = tempfile.mkdtemp(); fake.own = own = pathlib.Path(home, 'own'); read = pathlib.Path(home, 'read'); used = pathlib.Path(home, '.gpu-connector-comfyui')
    for d in 'input', 'output': (own / d).mkdir(parents=True)
    if last: used.write_text(last)
    reader = pathlib.Path(home, 'my comfy/python_embeded/python.exe'); reader.parent.mkdir(parents=True); reader.write_text(f'#!/bin/sh\nshift 3\nprintf "%s\\n" "$@" > {read}\n'); reader.chmod(0o755)
    code = CODE
    for old, new in ('http://127.0.0.1:8189', fake.url), ('http://127.0.0.1:11434', ollama or fake.url):
        assert code.count(old) == 1, old; code = code.replace(old, new)
    p = subprocess.Popen(['bash', SCRIPT], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env={'HOME': home, **({} if request.get('free') else {'WORK': str(own), 'COMFY': str(reader.parent.parent), 'MODELS_WIN': 'D:\\models'}), 'PATH': str(pathlib.Path(sys.executable).parent) + ':/usr/bin:/bin'})
    if stop: threading.Timer(4, lambda: p.send_signal(signal.SIGTERM)).start()
    out, err = p.communicate(json.dumps(code) + '\n' + json.dumps(request), timeout=50)
    fake.used = used.read_text() if used.exists() else None
    return p.returncode, [json.loads(l) for l in out.splitlines()], [x[0] for x in fake.log], read.read_text().split() if read.exists() else [], err, sorted(f.name for f in own.rglob('*.png'))

Q = {'prompt': 'a "crab"; $(id)', 'width': 1024, 'height': 1024, 'seed': 7}
def waits_for_ollama():
    f = Fake(model='m', slow=2.5); rc, out, log, read, err, left = run(f, Q)
    assert rc == 0 and 'image' in out[-1], (out, err); sent = [x for x in f.log if x[0] == '/prompt'][0]
    assert sent[2] is None, 'drew before Ollama had unloaded'; assert sent[1]['prompt']['5']['inputs']['text'] == Q['prompt']; assert read[0].endswith('qwen_3_4b.safetensors') and len(read) == 3 and left == [], (read, left); assert f.used == 'make'
def refuses_if_ollama_stays():
    rc, out, log, read, err, left = run(Fake(model='m', stuck=True), Q); assert rc == 1 and 'Ollama is still using' in out[-1]['error'], (out, err); assert '/prompt' not in log
def works_without_ollama():
    rc, out, log, read, err, left = run(Fake(), Q, 'http://127.0.0.1:9'); assert rc == 0 and 'image' in out[-1], (out, err)
def refuses_if_gpu_is_taken():
    rc, out, log, read, err, left = run(Fake(held=19.6), Q); assert rc == 1 and '20 GB' in out[-1]['error'], (out, err); assert '/prompt' not in log and not read
def no_second_read_when_loaded():
    rc, out, log, read, err, left = run(Fake(torch=20.4), Q, last='make'); assert rc == 0 and not read and '/free' not in log, (out, err)
def free_waits():
    f = Fake(torch=20.4); rc, out, log, read, err, left = run(f, {'free': True}); assert (rc, out) == (0, [{'freed': True}]), (out, err); assert f.torch < 1
def free_reports_failure():
    rc, out, log, read, err, left = run(Fake(torch=20.4, keeps=True), {'free': True}); assert rc == 1 and 'did not release' in out[-1]['error'], (out, err)
def free_when_off():
    f = Fake(); f.url = 'http://127.0.0.1:9'; rc, out, log, read, err, left = run(f, {'free': True}); assert (rc, out) == (0, [{'freed': False}]), (out, err)

E = {**Q, 'picture': base64.b64encode(b'\x89PNGmine').decode(), 'width': 880, 'height': 1184}
def edits_the_picture():
    f = Fake(); rc, out, log, read, err, left = run(f, E); assert rc == 0 and base64.b64decode(out[-1]['image']) == b'\x89PNGpicture', (out, err)
    assert f.seen == b'\x89PNGmine' and left == [] and f.used == 'edit', (f.seen, left, f.used); assert len(read) == 3 and 'qwen-image-edit' in read[1], read
    p = [x for x in f.log if x[0] == '/prompt'][0][1]['prompt']; assert (p['5']['inputs']['prompt'], p['7']['inputs']['width'], p['7']['inputs']['height'], p['8']['inputs']['steps']) == (E['prompt'], 880, 1184, 4)
    assert all(v[0] in p for x in p.values() for v in x['inputs'].values() if isinstance(v, list)), 'a step points to one that is not there'
def switches_models():
    for last, request, name in ('make', E, 'image-edit'), ('edit', Q, 'z_image'):
        rc, out, log, read, err, left = run(Fake(torch=18), request, last=last); assert rc == 0 and log.index('/free') < log.index('/prompt') and name in read[1], (out, err, log, read)
def second_edit_is_quick():
    rc, out, log, read, err, left = run(Fake(torch=18), E, last='edit'); assert rc == 0 and not read and '/free' not in log, (out, err)
def failed_edit_leaves_nothing():
    rc, out, log, read, err, left = run(Fake(broken=True), E); assert rc == 1 and 'out of memory' in out[-1]['error'], (out, err); assert left == [], left
def stopped_edit_leaves_nothing():
    f = Fake(endless=True); rc, out, log, read, err, left = run(f, E, stop=True); assert rc == 143 and f.seen, (rc, out, err); assert left == [], left

tests = [waits_for_ollama, refuses_if_ollama_stays, works_without_ollama, refuses_if_gpu_is_taken, no_second_read_when_loaded, free_waits, free_reports_failure, free_when_off, edits_the_picture, switches_models, second_edit_is_quick, failed_edit_leaves_nothing, stopped_edit_leaves_nothing]
failed = []
def go(t):
    try: t()
    except Exception as e: failed.append(t.__name__); print('FAIL', t.__name__, repr(e)[:600])
ts = [threading.Thread(target=go, args=(t,)) for t in tests]
[t.start() for t in ts]; [t.join() for t in ts]
print(f'{len(tests) - len(failed)} passed, {len(failed)} failed'); sys.exit(bool(failed))
