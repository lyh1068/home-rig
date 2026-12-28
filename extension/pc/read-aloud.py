# Reads a story aloud. Runs on the PC inside server/seal.sh, started by Home Rig on the Mac.
# In:  {"bytes": N, "voice": "Serena"} on one line, then N bytes of JSON: a list of [number, text].
#      stdin then stays open; closing it stops the work at once and frees the graphics card.
# Out: one JSON object per line, with the sound as 16-bit 24 kHz base64. Nothing is saved on the PC.
# The voice model sometimes skips a sentence, so every passage is listened to and compared with the text.
import base64, difflib, glob, json, os, re, subprocess, sys, threading, time
from concurrent.futures import ThreadPoolExecutor
OUT = os.fdopen(os.dup(1), 'w', encoding='utf-8'); os.dup2(2, 1)      # libraries print to stdout; keep them off it
lock = threading.Lock()
def out(**o):
    with lock: OUT.write(json.dumps(o, ensure_ascii=False) + '\n'); OUT.flush()
HERE = os.path.dirname(os.path.abspath(__file__))
STYLE = '用平静自然、娓娓道来的语气朗读小说，对话略带情绪，语速适中。'
SEEDS = (7, 11, 12)                             # a passage that goes wrong is read again, up to twice
longest = lambda t: len(t) * 0.40 + 3           # seconds; normal reading is about 0.26 s a character
plain = lambda t: re.sub(r'[^\u4e00-\u9fffA-Za-z0-9]', '', t)

def judge(text, heard):
    """How far the reading is from the text. Words that only sound alike do not count as skipped."""
    a, b = plain(text), plain(heard); lost = extra = same = 0; gap = ''
    for op, i, j, k, l in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op == 'equal': same += j - i; continue
        d = (j - i) - (l - k)
        if d > lost: lost, gap = d, a[i:j]
        extra = max(extra, -d)
    wrong = 1 - same / max(1, len(a))
    return dict(ok=lost < 4 and extra < 6 and (wrong < 0.4 or len(a) < 10), score=lost + extra + 10 * wrong, gap=gap[:40])

def groups(items):                              # similar lengths together, and no more at once than the card can hold
    g = []
    for it in sorted(items, key=lambda it: -len(it[1])):
        if g and (len(g) >= 24 or len(g[0][1]) * (len(g) + 1) > 1500): yield g; g = []
        g.append(it)
    if g: yield g

def main():
    q = json.loads(sys.stdin.buffer.readline()); body = sys.stdin.buffer.read(q['bytes'])
    if len(body) != q['bytes']: raise RuntimeError('the story did not arrive completely')
    story = [(n, t) for n, t in json.loads(body)]
    def watch():
        while os.read(0, 4096): pass
        os._exit(9)
    threading.Thread(target=watch, daemon=True).start()
    free = int(subprocess.run(['/usr/lib/wsl/lib/nvidia-smi', '--query-gpu=memory.free', '--format=csv,noheader,nounits'], capture_output=True, text=True).stdout.split()[0])
    if free < 20500: out(busy=free); return 3
    out(stage='loading the voice')
    ear = subprocess.Popen([HERE + '/listen/env/bin/python', HERE + '/check-reading.py'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding='utf-8')
    import numpy as np, torch
    from scipy.signal import resample_poly
    from qwen_tts import Qwen3TTSModel
    torch.cuda.set_per_process_memory_fraction(0.62)     # never more than about 15 GB; listening needs about 4 more
    model = Qwen3TTSModel.from_pretrained(glob.glob(HERE + '/hf/hub/models--Qwen--Qwen3-TTS-12Hz-1.7B-CustomVoice/snapshots/*')[0], device_map='cuda:0', dtype=torch.bfloat16, attn_implementation='sdpa')
    if not ear.stdout.readline(): raise RuntimeError('the listening software did not start')

    def read(group, seed):
        n = len(group); torch.manual_seed(seed); torch.cuda.empty_cache()
        try:
            w, sr = model.generate_custom_voice(text=[t for _, t in group], language=['Chinese'] * n, speaker=[q['voice']] * n, instruct=[STYLE] * n, max_new_tokens=int(longest(group[0][1]) * 12.5))
            if sr != 24000: raise RuntimeError(f'unexpected sample rate {sr}')
            return [np.asarray(x, dtype=np.float32) for x in w]
        except torch.OutOfMemoryError:
            if n == 1: raise
        return read(group[:n // 2], seed) + read(group[n // 2:], seed)

    best = {}; pcm = lambda x: base64.b64encode((np.clip(x, -1, 1) * 32767).astype('<i2').tobytes()).decode()
    def check(n, text, x, last):
        ear.stdin.write(json.dumps({'sound': pcm(resample_poly(x, 2, 3))}) + '\n'); ear.stdin.flush()
        line = ear.stdout.readline()
        if not line: raise RuntimeError('the listening software stopped')
        v = judge(text, json.loads(line)['heard'])
        if len(x) / 24000 >= longest(text) * 0.97: v['ok'] = False; v['score'] += 100      # it never came to an end
        if n not in best or v['score'] < best[n][0]['score']: best[n] = (v, x)
        if not v['ok'] and not last: return (n, text)
        v, x = best.pop(n); out(piece=n, sound=pcm(x), ok=v['ok'], gap=v['gap'])

    began = time.time(); todo = story; again = 0
    out(stage='reading')
    with ThreadPoolExecutor(1) as pool:         # listens to one group while the next is being read
        for seed in SEEDS:
            waiting = []
            for g in groups(todo):
                waiting += [pool.submit(check, n, t, x, seed == SEEDS[-1]) for (n, t), x in zip(g, read(g, seed))]
                for f in waiting:
                    if f.done(): f.result()     # stop at the first real problem
            todo = [r for r in (f.result() for f in waiting) if r]; again += len(todo)
            if not todo: break
    out(done=True, took=round(time.time() - began, 1), again=again, peak_gb=round(torch.cuda.max_memory_allocated() / 1e9, 1))
    return 0
try: code = main()
except BaseException as e: out(error=f'{type(e).__name__}: {e}'[:300]); code = 1
OUT.flush(); os._exit(code)
