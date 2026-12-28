# Listens to passages for read-aloud.py and says what it heard. One JSON line in, one out.
import base64, json, os, sys
OUT = os.fdopen(os.dup(1), 'w', encoding='utf-8'); os.dup2(2, 1)      # libraries may print; only answers go to the reader
import numpy as np
from faster_whisper import WhisperModel
model = WhisperModel(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'listen/model'), device='cuda', compute_type='float16')
print('{"ready": true}', file=OUT, flush=True)
for line in sys.stdin:
    sound = np.frombuffer(base64.b64decode(json.loads(line)['sound']), dtype='<i2').astype(np.float32) / 32768      # 16 kHz
    parts, _ = model.transcribe(sound, language='zh', condition_on_previous_text=False, initial_prompt='以下是普通话的句子，使用简体中文和标点符号。')
    print(json.dumps({'heard': ''.join(p.text for p in parts)}, ensure_ascii=False), file=OUT, flush=True)
