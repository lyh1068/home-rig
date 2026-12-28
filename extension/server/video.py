"""Makes short video clips with ComfyUI 0.50.0 and MiniMax H3 on the PC. Runs in Ubuntu there, started by make-video.sh,
with its folders from settings.js. Reads one JSON request per line from standard input, never from the command line, and
writes JSON lines back. The workflow and the models are fixed here. It starts a ComfyUI of its own, reachable only from the
PC itself, which keeps the models loaded between clips. All of it ends when standard input closes, when a game starts, or
after 10 minutes without a request."""
import base64, collections, json, os, pathlib, queue, re, signal, subprocess, sys, threading, time, urllib.error, urllib.request, uuid
PORT, IDLE, LONGEST, STEPS = 8190, 600, 3600, 8
OWN, WIN = pathlib.Path(os.environ['WORK'], 'video'), os.environ['WORK_WIN'] + '\\video'
COMFY, MODELS = os.environ['COMFY'], os.environ['MODELS_WIN']
POWERSHELL, SMI = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', '/usr/lib/wsl/lib/nvidia-smi'
FULL = 3000   # MB of GPU memory that other programs may use; the model needs the rest of the card
# Runs inside the Windows process: ends it as soon as this script is gone, whatever the reason, so it can never stay behind.
# It only peeks at the pipe, because on Windows a waiting read can block the programs that ComfyUI starts.
BOOT = r'''import ctypes, msvcrt, os, runpy, sys, threading, time
pipe, peek = msvcrt.get_osfhandle(0), ctypes.windll.kernel32.PeekNamedPipe
def watch():
    while peek(ctypes.c_void_p(pipe), None, 0, None, None, None): time.sleep(1)
    os._exit(0)
threading.Thread(target=watch, daemon=True).start()
sys.path.insert(0, os.path.abspath('ComfyUI')); sys.argv[0] = os.path.join(sys.path[0], 'main.py')
runpy.run_path(sys.argv[0], run_name='__main__')'''
# Asks Windows every 5 seconds whether a game is running, by the same rule as gate.ps1. Games come first, and one cannot
# run well next to this model, so the minute between the checks from the Mac would be too long.
GAMES = r"""$ErrorActionPreference='Stop'; while ($true) { $g = @(Get-Process | Where-Object { $_.Path -and $_.Path -match 'steamapps\\common\\|\\Ubisoft Games\\|^D:\\Games\\|\\Epic Games\\(?!Launcher)|\\XboxGames\\|\\EA Games\\' -and $_.Path -notmatch 'wallpaper_engine|Steamworks Shared|SteamVR' } | Select-Object -Expand ProcessName -Unique); [Console]::Out.WriteLine('games:' + ($g -join ', ')); [Console]::Out.Flush(); Start-Sleep 5 }"""

lock, ending, children, last, server = threading.RLock(), [], [], collections.deque(maxlen=30), None
def out(**k):   # once the script is ending, only the last answer goes out
    with lock:
        if not ending or 'over' in k: sys.stdout.write(json.dumps(k) + '\n'); sys.stdout.flush()
def tidy(name='request-'):   # nothing of a request stays on the PC
    for f in [*OWN.glob(f'input/{name}*'), *OWN.glob(f'output/{name}*')]: f.unlink(missing_ok=True)
def end(code, **say):   # the only way out, from any part of this script
    with lock: first = not ending; ending.append(1)
    while not first: time.sleep(1)   # another part is already ending it
    try:
        if say: out(**say, over=True)   # no more answers after this one
    except OSError: pass   # the Mac is gone
    for p in children:
        try: p.stdin and p.stdin.close(); p.wait(8 if p is server else 0.1)
        except (OSError, subprocess.TimeoutExpired): p.kill()
    try: tidy()
    finally: os._exit(code)
# A signal interrupts the main program anywhere, also while it holds a lock that end() needs, and then end() would wait
# for itself. So the signal only leaves a message, and a thread of its own does the work.
stops = queue.SimpleQueue()
for s in signal.SIGTERM, signal.SIGHUP, signal.SIGINT: signal.signal(s, lambda *_: stops.put(1))
def stop(): stops.get(); end(143)

requests = queue.Queue()
def read():
    for line in sys.stdin: requests.put(json.loads(line))
    end(0)   # the Mac closed the connection: the work is done, or has to stop
def games():
    p = subprocess.Popen([POWERSHELL, '-NoProfile', '-Command', GAMES], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, errors='replace', cwd='/mnt/c')
    children.append(p)
    for line in p.stdout:
        if line.startswith('games:') and line[6:].strip(): end(3, game=line[6:].strip())
def listen():   # what ComfyUI prints, for its progress and for the reason if it fails
    text = ''
    while part := server.stdout.read1(4096):
        *lines, text = re.split(r'[\r\n]+', text + part.decode('utf-8', 'replace'))
        for l in lines + [text]:
            step = re.search(r'\b(\d+)/(\d+) \[', l)
            if step and int(step[2]) == STEPS: out(step=int(step[1]), of=STEPS)
        last.extend(l.strip()[:300] for l in lines if l.strip() and '%|' not in l)
def call(path, data=None):
    """While it works, ComfyUI can be slow to answer a question, so ask again. A clip is sent only once."""
    body = None if data is None else json.dumps(data).encode()
    for tries in range(10 if data is None else 1):
        if server.poll() is not None: break
        try:
            with urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{PORT}{path}', body, {'Content-Type': 'application/json'}), timeout=60 if data is None else 300) as r: return json.loads(r.read())
        except urllib.error.HTTPError: raise
        except OSError as e: why = e; time.sleep(2)
    end(1, error='ComfyUI stopped by itself: ' + ' | '.join(list(last)[-3:]) if server.poll() is not None else f'ComfyUI does not answer: {why}')
def start():
    global server
    used = int(subprocess.run([SMI, '--query-gpu=memory.used', '--format=csv,noheader,nounits'], capture_output=True, text=True, timeout=30, check=True).stdout.split()[0])
    if used > FULL: end(3, busy=used)
    out(stage='starting ComfyUI on the PC')
    for d in 'input', 'output', 'user': (OWN / d).mkdir(parents=True, exist_ok=True)
    tidy()   # left over only if the PC went off in the middle
    (OWN / 'models.yaml').write_text(f"video:\n    base_path: '{MODELS}'\n" + ''.join(f'    {d}: {d}\n' for d in ('diffusion_models', 'text_encoders', 'vae', 'loras')))
    server = subprocess.Popen(['./python_embeded/python.exe', '-s', '-c', BOOT, '--listen', '127.0.0.1', '--port', str(PORT), '--disable-auto-launch', '--disable-all-custom-nodes',
        '--offline', '--disable-assets', '--disable-product-tips', '--database-url', 'sqlite:///:memory:', '--extra-model-paths-config', WIN + '\\models.yaml', '--input-directory', WIN + '\\input',
        '--output-directory', WIN + '\\output', '--temp-directory', WIN, '--user-directory', WIN + '\\user'], cwd=COMFY, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1', 'WSLENV': 'PYTHONDONTWRITEBYTECODE'})   # leave no new files in ComfyUI itself
    children.append(server); threading.Thread(target=listen, daemon=True).start()
    for _ in range(300):
        time.sleep(1)
        if server.poll() is not None: break
        try: urllib.request.urlopen(f'http://127.0.0.1:{PORT}/system_stats', timeout=5).close(); return
        except OSError: pass
    end(1, error='ComfyUI did not start: ' + ' | '.join(list(last)[-3:]))

n = lambda c, **i: {'class_type': c, 'inputs': i}
def flow(q, name):
    w, h, first = int(q['width']), int(q['height']), {}
    g = {
      'model': n('UNETLoader', unet_name='minimax_h3_fl2va_pruned_w6a8.safetensors', weight_dtype='default'),
      'fast': n('LoraLoaderModelOnly', model=['model', 0], lora_name='minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors', strength_model=1.0),   # 8 steps instead of 20
      'reader': n('CLIPLoader', clip_name='qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', type='minimax', device='default'),
      'see': n('VAELoader', vae_name='minimax_h3_video_vae_int8_convrot.safetensors'),
      'hear': n('VAELoader', vae_name='minimax_h3_audio_vae_fp32.safetensors') }
    if q.get('picture'):
        g['file'] = n('LoadImage', image=name + '.png'); first = {'first_frame': ['fit', 0]}
        g['fit'] = n('ImageScale', image=['file', 0], upscale_method='lanczos', width=w, height=h, crop='center')
    g.update({
      'scene': n('MiniMaxH3ImageToVideo', clip=['reader', 0], vae=['see', 0], prompt=str(q['prompt']), width=w, height=h, length=int(q['frames']), **first),
      'guide': n('BasicGuider', model=['fast', 0], conditioning=['scene', 0]),
      'steps': n('BasicScheduler', model=['fast', 0], scheduler='simple', steps=STEPS, denoise=1.0),
      'way': n('KSamplerSelect', sampler_name='res_multistep'),
      'noise': n('RandomNoise', noise_seed=int(q['seed'])),
      'draw': n('SamplerCustomAdvanced', noise=['noise', 0], guider=['guide', 0], sampler=['way', 0], sigmas=['steps', 0], latent_image=['scene', 1]),
      'frames': n('VAEDecode', samples=['draw', 0], vae=['see', 0]),
      'sound': n('VAEDecodeAudio', samples=['draw', 0], vae=['hear', 0]),
      'clip': n('CreateVideo', images=['frames', 0], fps=24.0, audio=['sound', 0]),
      'out': n('SaveVideo', video=['clip', 0], filename_prefix=name, format='mp4', codec='h264') })
    return g
def draw(q):
    name, began = 'request-' + uuid.uuid4().hex, time.time()   # a new name each time, or ComfyUI would point to an earlier result that is gone
    try:
        if q.get('picture'): (OWN / 'input' / (name + '.png')).write_bytes(base64.b64decode(q['picture']))
        out(stage='loading the video model')
        try: pid = call('/prompt', {'prompt': flow(q, name)})['prompt_id']
        except urllib.error.HTTPError as e: return out(error='ComfyUI refused the request: ' + e.read().decode()[:600])
        while time.time() - began < LONGEST:
            h = call('/history/' + pid).get(pid)
            if h:
                if h['status']['status_str'] != 'success':
                    why = ' '.join(m[1].get('exception_message', '') for m in h['status']['messages'] if m[0] == 'execution_error')
                    return out(error='ComfyUI could not make the clip: ' + (why[:600].strip() or 'it was cancelled.'))
                return out(video=base64.b64encode(max(OWN.glob(f'output/{name}*.mp4')).read_bytes()).decode(), seconds=round(time.time() - began, 1))
            time.sleep(1)
        end(1, error='The clip took more than an hour, so it was stopped.')
    finally: tidy(name)

for f in stop, read, games: threading.Thread(target=f, daemon=True).start()
try:
    start()
    while True: draw(requests.get(timeout=IDLE))
except queue.Empty: end(0)
except Exception as e: end(1, error=f'{type(e).__name__}: {e}'[:600])
