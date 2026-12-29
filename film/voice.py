"""Reads lines.json aloud: a few tries a line, each checked by a speech recogniser, which also says when each caption starts.
Usage: voice.py OUTDIR [keys...]   (needs mlx-audio, soundfile, faster-whisper). Voice: Aiden, Qwen3-TTS, Apache-2.0."""
import json, pathlib, re, sys
import numpy as np, soundfile as sf, mlx.core as mx
from mlx_audio.tts.utils import load_model
from faster_whisper import WhisperModel
out, only = pathlib.Path(sys.argv[1]), sys.argv[2:]; (out / "tries").mkdir(parents=True, exist_ok=True)
m = load_model("mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-bf16"); w = WhisperModel("small.en", compute_type="int8")
HOW = "Calm, warm and plain, like showing your own project to a friend. Clear words, unhurried, no selling."
tj = out / "times.json"; times = json.loads(tj.read_text()) if tj.exists() else {}
NUM = {"99": "ninetynine", "5": "five", "1st": "first", "1": "one"}
def norm(s): return "".join(NUM.get(x, x) for x in re.findall(r"[a-z0-9]+", s.lower().replace("%", " percent").replace("'", "")))
def close(a, b):  # letters that differ
    d = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        p, d[0] = d[0], i
        for j, y in enumerate(b, 1): p, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, p + (x != y))
    return d[-1]
for row in json.loads((pathlib.Path(__file__).parent / "lines.json").read_text()):
    key, spoken = row[0], (row[2] if len(row) > 2 else row[1])
    if only and key not in only: continue
    tries, want = [], norm(" ".join(spoken))
    for seed in range(7):
        mx.random.seed(700 + seed); r = list(m.generate_custom_voice(text=" ".join(spoken), speaker="Aiden", language="English", instruct=HOW))
        a = np.concatenate([np.array(x.audio).reshape(-1) for x in r]); rate = r[0].sample_rate
        loud = np.flatnonzero(np.abs(a) > .012 * np.abs(a).max()); a = a[max(0, loud[0] - rate // 25): loud[-1] + rate // 7].copy()
        f = rate // 30; a[-f:] *= np.linspace(1, 0, f); a = np.clip(a * (.13 / float(np.sqrt(np.mean(a ** 2)))), -.97, .97)
        n = int(len(a) * 16000 / rate); b = np.interp(np.arange(n) * rate / 16000, np.arange(len(a)), a).astype("float32")
        words = [x for s in w.transcribe(b, language="en", word_timestamps=True, initial_prompt="SignField, ASL, IRIS 5, Sign-Speak.")[0] for x in s.words]
        miss = close(norm(" ".join(x.word for x in words)), want); starts, seen, need = [0.0], 0, len(norm(spoken[0]))
        for k, x in enumerate(words):  # when does each caption begin?
            if len(starts) < len(spoken) and seen >= need - 2: starts.append(round(max(0, x.start - .06), 2)); need += len(norm(spoken[len(starts) - 1]))
            seen += len(norm(x.word))
        tries.append((miss + 9 * (len(starts) != len(spoken)), len(a) / rate, seed, a, starts, " ".join(x.word.strip() for x in words)))
        if sum(t[0] <= 1 for t in tries) >= 3: break
    good = [t for t in tries if t[0] <= min(x[0] for x in tries) + 1]; mid = sorted(good, key=lambda t: t[1])[len(good) // 2]  # not the fastest, not the slowest
    for t in tries: sf.write(out / "tries" / f"{key}-{t[2]}.wav", t[3], rate)
    sf.write(out / f"{key}.wav", mid[3], rate); times[key] = {"s": round(mid[1], 2), "at": mid[4]}
    print(key, mid[0], round(mid[1], 2), mid[4], mid[5], "| all", [(t[0], round(t[1], 2)) for t in tries], flush=True); tj.write_text(json.dumps(times, indent=1))
print(round(sum(t["s"] for t in times.values()), 1), "s in all")
