"""Makes a picture with ComfyUI on the PC, or changes the one that came with the request.
Runs in Ubuntu there, started by make-image.sh, with its folders from settings.js. Reads one JSON request from standard input, never from
the command line, and writes JSON lines back. The workflows and the models are fixed here."""
import base64, json, os, pathlib, signal, subprocess, sys, time, urllib.error, urllib.parse, urllib.request, uuid
API, OLLAMA = 'http://127.0.0.1:8189', 'http://127.0.0.1:11434'
OWN, USED = pathlib.Path(os.environ.get('WORK', '')), pathlib.Path.home() / '.gpu-connector-comfyui'
EDITOR = 'svdq-int4_r128-qwen-image-edit-2509-lightningv2.0-4steps.safetensors'
FILES = {'make': ['qwen_3_4b.safetensors', 'z_image_turbo_bf16.safetensors', 'ae.safetensors'],
         'edit': ['qwen_2.5_vl_7b_fp8_scaled.safetensors', EDITOR, 'qwen_image_vae.safetensors']}
READ = '''import os, sys
for f in sys.argv[2:]:
    for d in 'text_encoders', 'clip', 'diffusion_models', 'unet', 'vae':
        p = os.path.join(sys.argv[1], d, f)
        if os.path.exists(p):
            with open(p, 'rb', 0) as h:
                while h.read(1 << 23): pass'''
def out(**k): print(json.dumps(k), flush=True)
def call(url, data=None, t=10):
    body = None if data is None else json.dumps(data).encode()
    with urllib.request.urlopen(urllib.request.Request(url, body, {'Content-Type': 'application/json'}), timeout=t) as r: return r.read()
def up():
    try: call(API + '/system_stats', t=3); return True
    except Exception: return False
def fail(why): out(error=why); sys.exit(1)
def gpu():   # GPU memory in use by ComfyUI, and by everything else
    d = json.loads(call(API + '/system_stats'))['devices'][0]
    return d['torch_vram_total'], d['vram_total'] - (d['vram_free'] - d['torch_vram_free']) - d['torch_vram_total']
def wait(test, secs):
    end = time.time() + secs
    while time.time() < end:
        if test(): return True
        time.sleep(1)
    return False
q = json.load(sys.stdin)
if q.get('free'):
    on = up()
    if on:
        call(API + '/free', {'unload_models': True, 'free_memory': True})
        if not wait(lambda: gpu()[0] < 1e9, 20): fail('ComfyUI did not release the GPU.')
    out(freed=on); sys.exit()
kind = 'edit' if q.get('picture') else 'make'
last = USED.read_text() if USED.exists() else ''   # which of the two was loaded last
USED.touch()   # tells the server it is needed
def loaded():   # the models Ollama has in memory; none if Ollama is not running
    try: return [m['name'] for m in json.loads(call(OLLAMA + '/api/ps', t=3)).get('models') or []]
    except urllib.error.URLError as e:
        if isinstance(e.reason, ConnectionRefusedError): return []
        raise
def unload():   # both kinds of model do not fit on the GPU together
    for m in loaded(): call(OLLAMA + '/api/generate', {'model': m, 'keep_alive': 0}, 60)
    return wait(lambda: not loaded(), 30)
try: gone = unload()
except OSError: gone = False
if not gone: fail('Ollama is still using the GPU, so the picture would be very slow. Nothing was drawn. Try again in a minute.')
out(stage='starting ComfyUI on the PC')
if not wait(up, 180): fail('ComfyUI did not start.')
mine, others = gpu()
if others > 8e9: fail(f'Another program on the PC is using {others / 1e9:.0f} GB of GPU memory, so the picture would be very slow. Nothing was drawn.')
if mine < 1e9 or last != kind:   # read the files in order first: ComfyUI alone reads in small pieces, much slower from a hard disk
    if mine >= 1e9: call(API + '/free', {'unload_models': True, 'free_memory': True})   # make room for the other model
    out(stage='reading the image model from the disk')
    subprocess.run([os.environ['COMFY'] + '/python_embeded/python.exe', '-c', READ, os.environ['MODELS_WIN'], *FILES[kind]], cwd=os.environ['COMFY'], stdout=subprocess.DEVNULL, timeout=600)
USED.write_text(kind)
name = 'request-' + uuid.uuid4().hex   # new each time, or ComfyUI would point to an earlier result that is gone
n = lambda c, **i: {'class_type': c, 'inputs': i}
flow = {
  '1': n('UNETLoader', unet_name='z_image_turbo_bf16.safetensors', weight_dtype='default'),
  '2': n('CLIPLoader', clip_name='qwen_3_4b.safetensors', type='lumina2', device='default'),
  '3': n('VAELoader', vae_name='ae.safetensors'),
  '4': n('ModelSamplingAuraFlow', model=['1', 0], shift=3.0),
  '5': n('CLIPTextEncode', clip=['2', 0], text=str(q['prompt'])),
  '6': n('ConditioningZeroOut', conditioning=['5', 0]),
  '7': n('EmptySD3LatentImage', width=int(q['width']), height=int(q['height']), batch_size=1),
  '8': n('KSampler', model=['4', 0], positive=['5', 0], negative=['6', 0], latent_image=['7', 0], seed=int(q['seed']), steps=8, cfg=1.0, sampler_name='res_multistep', scheduler='simple', denoise=1.0),
  '9': n('VAEDecode', samples=['8', 0], vae=['3', 0]),
  '10': n('SaveImage', images=['9', 0], filename_prefix=name) }
def tidy():   # the pictures of this request do not stay on the PC
    for f in [*OWN.glob('input/' + name + '*'), *OWN.glob('output/' + name + '*')]: f.unlink(missing_ok=True)
for s in signal.SIGTERM, signal.SIGHUP: signal.signal(s, lambda *_: (tidy(), sys.exit(143)))
if kind == 'edit':
    (OWN / 'input' / (name + '.png')).write_bytes(base64.b64decode(q['picture']))
    flow.update({
      '1': n('NunchakuQwenImageDiTLoader', model_name=EDITOR, cpu_offload='auto'),
      '2': n('CLIPLoader', clip_name='qwen_2.5_vl_7b_fp8_scaled.safetensors', type='qwen_image', device='default'),
      '3': n('VAELoader', vae_name='qwen_image_vae.safetensors'),
      '5': n('TextEncodeQwenImageEditPlus', clip=['2', 0], prompt=str(q['prompt']), image1=['11', 0], vae=['3', 0]),
      '11': n('LoadImage', image=name + '.png') })
    flow['8']['inputs'].update(steps=4, sampler_name='euler')
try:
  try: pid = json.loads(call(API + '/prompt', {'prompt': flow}, 30))['prompt_id']
  except urllib.error.HTTPError as e: out(error='ComfyUI refused the request: ' + e.read().decode()[:600]); sys.exit(1)
  out(stage='loading the image model and drawing')
  start = time.time()
  while time.time() - start < 840:
      h = json.loads(call(API + '/history/' + pid, t=30)).get(pid)
      if h:
          if h['status']['status_str'] != 'success':
              why = [m[1].get('exception_message', '') for m in h['status']['messages'] if m[0] == 'execution_error']
              out(error='ComfyUI could not make the image: ' + (' '.join(why)[:600] or 'it was cancelled.')); sys.exit(1)
          im = h['outputs']['10']['images'][0]
          png = call(API + '/view?' + urllib.parse.urlencode(im), t=60)
          out(image=base64.b64encode(png).decode(), seconds=round(time.time() - start, 1)); sys.exit()
      time.sleep(1)
  out(error='The image took too long.'); sys.exit(1)
finally: tidy()
