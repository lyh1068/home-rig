# transcribe.py - turns one recording into text. Runs sealed on the PC, with no network.
# Standard input: one line of JSON {"bytes": N, "language": "zh" or null}, then N bytes of plain sound
# (16 kHz, one channel, 16-bit), so nothing here has to take media files apart.
# The Mac keeps the input open while it wants the job; when it closes, this program stops by itself.
# Standard output: JSON lines. Nothing is written to disk.
import json, os, subprocess, sys, threading, time
def out(**k): print(json.dumps(k, ensure_ascii=False), flush=True)
def end(code): sys.stdout.flush(); os._exit(code)      # at once, without waiting for the watcher below
def main():
    src = sys.stdin.buffer
    q = json.loads(src.readline())
    sound = src.read(q['bytes'])
    if len(sound) != q['bytes']: out(error='The recording did not arrive completely.'); end(1)
    def watch():
        while os.read(0, 4096): pass
        os._exit(9)
    threading.Thread(target=watch, daemon=True).start()
    free = int(subprocess.run(['/usr/lib/wsl/lib/nvidia-smi', '--query-gpu=memory.free', '--format=csv,noheader,nounits'], capture_output=True, text=True).stdout.split()[0])
    if free < q.get('need_mb', 7000): out(busy=free); end(3)
    out(stage='loading the speech model')
    import numpy as np
    from faster_whisper import WhisperModel
    model = WhisperModel(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'model'), device='cuda', compute_type='float16')
    began = time.time()
    audio = np.frombuffer(sound, dtype='<i2').astype(np.float32) / 32768
    hint = {'zh': '以下是普通话的句子，使用简体中文和标点符号。'}.get(q.get('language'))
    # One passage at a time: the faster grouped mode dropped whole sentences.
    parts, info = model.transcribe(audio, language=q.get('language'), vad_filter=True, condition_on_previous_text=False, initial_prompt=hint)
    out(seconds=round(info.duration, 1), language=info.language, sure=round(info.language_probability, 2))
    for s in parts: out(start=round(s.start, 2), end=round(s.end, 2), text=s.text.strip())
    out(done=True, took=round(time.time() - began, 1)); end(0)
try: main()
except BaseException as e: out(error=f'{type(e).__name__}: {e}'[:300]); end(1)
