# Turns passages of text into vectors for the story search. Runs on the PC inside server/seal.sh.
# In:  {"bytes": N} on one line, then N bytes of JSON: a list of texts. Closing stdin stops the work.
# Out: JSON lines {"from": i, "count": n, "vectors": base64 of n x 1024 signed bytes}
import base64, json, os, subprocess, sys, threading, time
OUT = os.fdopen(os.dup(1), 'w', encoding='utf-8'); os.dup2(2, 1)
def out(**o): OUT.write(json.dumps(o) + '\n'); OUT.flush()
def main():
    q = json.loads(sys.stdin.buffer.readline()); body = sys.stdin.buffer.read(q['bytes'])
    if len(body) != q['bytes']: raise RuntimeError('the texts did not arrive completely')
    texts = json.loads(body)
    def watch():
        while os.read(0, 4096): pass
        os._exit(9)
    threading.Thread(target=watch, daemon=True).start()
    free = int(subprocess.run(['/usr/lib/wsl/lib/nvidia-smi', '--query-gpu=memory.free', '--format=csv,noheader,nounits'], capture_output=True, text=True).stdout.split()[0])
    if free < 8000: out(busy=free); return 3
    import numpy as np, torch
    from transformers import AutoModel, AutoTokenizer
    torch.cuda.set_per_process_memory_fraction(0.25)      # never more than about 6 GB
    here = os.path.dirname(os.path.abspath(__file__)) + '/model'
    tok = AutoTokenizer.from_pretrained(here); model = AutoModel.from_pretrained(here, dtype=torch.float16, attn_implementation='sdpa').cuda().eval()
    out(stage='indexing'); began = time.time(); tokens = 0; BLOCK = 2000
    for start in range(0, len(texts), BLOCK):              # answers come in order, a block at a time, so little is lost if this is stopped
        ids = tok(texts[start:start + BLOCK], truncation=True, max_length=4096)['input_ids']; order = sorted(range(len(ids)), key=lambda i: len(ids[i]))
        at = 0; vec = np.zeros((len(ids), 1024), dtype=np.int8)
        while at < len(order):
            n = 1
            while at + n < len(order) and n < 256 and len(ids[order[at + n]]) * (n + 1) <= 40000: n += 1
            part = order[at:at + n]; last = torch.tensor([len(ids[i]) - 1 for i in part]); b = torch.full((n, int(last.max()) + 1), tok.pad_token_id)
            for r, i in enumerate(part): b[r, :len(ids[i])] = torch.tensor(ids[i])
            # Padding goes at the end without a mask: this model only looks back, so it does not affect the result.
            with torch.inference_mode(): v = model(input_ids=b.cuda(), use_cache=False).last_hidden_state[torch.arange(n), last].float()
            vec[part] = torch.round(v * 127 / v.abs().amax(1, keepdim=True)).cpu().numpy()      # each vector uses the whole range of a byte
            tokens += sum(len(ids[i]) for i in part); at += n
        out(**{'from': start, 'count': len(ids), 'vectors': base64.b64encode(vec.tobytes()).decode()})
    out(done=True, took=round(time.time() - began, 1), tokens=tokens, peak_gb=round(torch.cuda.max_memory_allocated() / 1e9, 1)); return 0
try: code = main()
except BaseException as e: out(error=f'{type(e).__name__}: {e}'[:300]); code = 1
OUT.flush(); os._exit(code)
