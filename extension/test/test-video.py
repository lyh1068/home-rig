"""Tests server/make-video.sh and video.py against a stand-in ComfyUI. Never touches the PC."""
import base64, json, pathlib, re, signal, socket, subprocess, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
HERE = pathlib.Path(__file__).resolve(); ROOT = HERE.parent.parent

def serve(own, port, how):   # plays ComfyUI on the PC: ends when its standard input closes, like the real one with BOOT
    own, seen = pathlib.Path(own), []
    (own / 'pid').write_text(str(__import__('os').getpid())); print('Starting server', flush=True)
    if how == 'nostart': print('ModuleNotFoundError: torch', flush=True); sys.exit(1)
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def send(self, d, code=200): b = json.dumps(d).encode(); self.send_response(code); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
        def do_GET(self):
            i = int(self.path.split('/p')[-1]) if self.path.startswith('/history/') else 0
            if self.path == '/system_stats': self.send({})
            elif 'slow' in how or not i: self.send({})
            elif 'bad' in seen[i - 1]['scene']['inputs']['prompt']: self.send({f'p{i}': {'status': {'status_str': 'error', 'messages': [['execution_error', {'exception_message': 'out of memory'}]]}}})
            else: self.send({f'p{i}': {'status': {'status_str': 'success', 'messages': []}}})
        def do_POST(self):
            flow = json.loads(self.rfile.read(int(self.headers['Content-Length'])))['prompt']; seen.append(flow)
            if 'refuse' in flow['scene']['inputs']['prompt']: return self.send({'error': 'wrong value'}, 400)
            for v in flow.values():
                for i in v['inputs'].values(): assert not isinstance(i, list) or i[0] in flow, i
            picture = (own / 'input' / flow['file']['inputs']['image']).read_bytes() if 'file' in flow else None
            with open(own / 'log', 'a') as f: f.write(json.dumps({'flow': flow, 'picture': picture and base64.b64encode(picture).decode()}) + '\n')
            (own / 'output' / (flow['out']['inputs']['filename_prefix'] + '_00001_.mp4')).write_bytes(b'clip ' + str(len(seen)).encode())
            sys.stderr.write('\r 25%|##5       | 2/8 [00:20<01:00, 10.0s/it]'); sys.stderr.flush()
            if how == 'slow dies': print('\nCUDA error: device lost', flush=True); threading.Timer(1, lambda: __import__('os')._exit(1)).start()
            self.send({'prompt_id': f'p{len(seen)}'})
    s = ThreadingHTTPServer(('127.0.0.1', int(port)), H); threading.Thread(target=s.serve_forever, daemon=True).start(); sys.stdin.read()

def run(lines, how='', used='612', game_after=None, act=None, idle=600, swap=()):
    """Sends the requests the way the Mac does, then closes the connection. Gives exit code, answers, what ComfyUI was asked, files left, and whether it still runs."""
    home = pathlib.Path(tempfile.mkdtemp()); own = home / 'video'; comfy = home / 'comfy/python_embeded'; comfy.mkdir(parents=True)
    with socket.socket() as s: s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]
    def tool(p, text): p.write_text('#!/bin/bash\n' + text + '\n'); p.chmod(0o755); return str(p)
    tool(comfy / 'python.exe', f'exec "{sys.executable}" "{HERE}" --serve "{own}" {port} "{how}"')
    ps = tool(home / 'powershell', 'echo games:; ' + (f'sleep {game_after}; echo games:SomeGame_BE; ' if game_after else '') + 'exec sleep 60'); smi = tool(home / 'smi', 'echo ' + used)
    code = (ROOT / 'server/video.py').read_text()
    for old, new in ("PORT, IDLE,", "_, _,"), ("OWN, WIN =", f"PORT, IDLE = {port}, {idle}\nOWN, WIN ="), ('/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', ps), ('/usr/lib/wsl/lib/nvidia-smi', smi), ("cwd='/mnt/c'", "cwd='/'"), *swap:
        assert code.count(old) == 1, old; code = code.replace(old, new)
    p = subprocess.Popen(['bash', str(ROOT / 'server/make-video.sh')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env={'HOME': str(home), 'WORK': str(home), 'WORK_WIN': 'D:\\Work', 'COMFY': str(home / 'comfy'), 'MODELS_WIN': 'D:\\models', 'PATH': str(pathlib.Path(sys.executable).parent) + ':/usr/bin:/bin'})
    timer = threading.Timer(40, p.kill); timer.start(); p.stdin.write(json.dumps(code) + '\n'); out = []; ask = list(lines)
    def send():
        if ask: p.stdin.write(json.dumps(ask.pop(0)) + '\n'); p.stdin.flush()
        elif idle == 600: p.stdin.close()
    send()
    for l in p.stdout:
        o = json.loads(l); out.append(o)
        if act and 'step' in o: act(p)
        elif 'video' in o or 'error' in o:
            try: send()
            except (OSError, ValueError): pass
    p.wait(); timer.cancel(); err = p.stderr.read(); log = [json.loads(l) for l in (own / 'log').read_text().splitlines()] if (own / 'log').exists() else []
    alive = False
    if (own / 'pid').exists(): alive = subprocess.run(['ps', '-p', (own / 'pid').read_text()], capture_output=True).returncode == 0
    return p.returncode, out, log, [f.name for f in own.rglob('request-*')], alive, err

Q = {'prompt': 'a "fox"; $(id)', 'width': 864, 'height': 480, 'frames': 124, 'seed': 7}
P = {**Q, 'prompt': 'from a picture', 'picture': base64.b64encode(b'\x89PNGmine').decode(), 'seed': 8}
def two_clips_one_server():
    rc, out, log, left, alive, err = run([Q, P]); films = [base64.b64decode(o['video']) for o in out if 'video' in o]
    assert rc == 0 and films == [b'clip 1', b'clip 2'], (rc, out, err); assert not left and not alive, (left, alive); assert {'step': 2, 'of': 8} in out, out
    a, b = log; s = a['flow']['scene']['inputs']; assert (s['prompt'], s['width'], s['height'], s['length'], a['flow']['noise']['inputs']['noise_seed']) == (Q['prompt'], 864, 480, 124, 7) and 'first_frame' not in s
    assert b['flow']['scene']['inputs']['first_frame'] == ['fit', 0] and base64.b64decode(b['picture']) == b'\x89PNGmine'
def card_is_taken():
    rc, out, log, left, alive, err = run([Q], used='9000'); assert (rc, out) == (3, [{'busy': 9000, 'over': True}]), (rc, out, err); assert not log
def a_game_ends_it():
    rc, out, log, left, alive, err = run([P], 'slow', game_after=4); assert rc == 3 and out[-1] == {'game': 'SomeGame_BE', 'over': True} and log, (rc, out, err); assert not left and not alive, (left, alive)
def a_game_before_it_starts():
    rc, out, log, left, alive, err = run([Q], 'slow', game_after=0.1); assert rc == 3 and out[-1] == {'game': 'SomeGame_BE', 'over': True} and not log, (rc, out, err); time.sleep(1); assert not alive
def nothing_after_the_last_answer():   # another part of the script has something to say while it is ending
    say = "    out(stage='starting ComfyUI on the PC')\n"; late = "    while not ending: time.sleep(0.001)\n    time.sleep(0.03)\n"
    rc, out, log, left, alive, err = run([Q], 'slow', game_after=0.1, swap=[(say, late + say)]); assert rc == 3 and [list(o) for o in out] == [['game', 'over']], (rc, out, err)
def closing_ends_it():
    rc, out, log, left, alive, err = run([P], 'slow', act=lambda p: p.stdin.close()); assert rc == 0 and log, (rc, out, err); assert not left and not alive, (left, alive)
def a_signal_ends_it():
    rc, out, log, left, alive, err = run([P], 'slow', act=lambda p: p.send_signal(signal.SIGTERM)); assert rc == 143 and log, (rc, out, err); assert not left and not alive, (left, alive)
def a_signal_at_the_worst_moment():   # while the main program holds the lock that waiting for ComfyUI's end needs
    ask = "        if server.poll() is not None: break\n        try:\n            with"; hold = "        if '/history' in path:\n            with server._waitpid_lock: os.kill(os.getpid(), signal.SIGTERM); time.sleep(0.5)\n"
    began = time.time(); rc, out, log, left, alive, err = run([P], 'slow', swap=[(ask, hold + ask)]); assert rc == 143 and log and time.time() - began < 30, (rc, out, err); assert not left and not alive, (left, alive)
def one_failure_does_not_stop_the_rest():
    rc, out, log, left, alive, err = run([{**Q, 'prompt': 'bad'}, {**Q, 'prompt': 'refuse'}, Q]); e = [o['error'] for o in out if 'error' in o]
    assert rc == 0 and len(e) == 2 and 'out of memory' in e[0] and 'wrong value' in e[1] and 'video' in out[-1], (out, err); assert not left
def comfyui_dies():
    rc, out, log, left, alive, err = run([Q], 'slow dies'); assert rc == 1 and 'stopped by itself' in out[-1]['error'] and 'device lost' in out[-1]['error'], (rc, out, err); assert not left
def comfyui_does_not_start():
    rc, out, log, left, alive, err = run([Q], 'nostart'); assert rc == 1 and 'did not start' in out[-1]['error'] and 'torch' in out[-1]['error'], (rc, out, err)
def nothing_to_do():
    rc, out, log, left, alive, err = run([Q], idle=2); assert rc == 0 and 'video' in out[-1] and not alive, (rc, out, err)
def same_rule_for_games():
    gate, code = (ROOT.parent / 'command/pc/gate.ps1').read_text(), (ROOT / 'server/video.py').read_text()
    for v in 'gameDirs', 'notGames': assert "'" + re.search(rf"\${v}\s*= '(.*)'", gate)[1] + "'" in code, v

if sys.argv[1:2] == ['--serve']: serve(*sys.argv[2:])
else:
    tests = [two_clips_one_server, card_is_taken, a_game_ends_it, a_game_before_it_starts, nothing_after_the_last_answer, closing_ends_it, a_signal_ends_it, a_signal_at_the_worst_moment, one_failure_does_not_stop_the_rest, comfyui_dies, comfyui_does_not_start, nothing_to_do, same_rule_for_games]
    failed = []
    def go(t):
        try: t()
        except Exception as e: failed.append(t.__name__); print('FAIL', t.__name__, repr(e)[:900])
    ts = [threading.Thread(target=go, args=(t,)) for t in tests]
    [t.start() for t in ts]; [t.join() for t in ts]
    print(f'{len(tests) - len(failed)} passed, {len(failed)} failed'); sys.exit(bool(failed))
