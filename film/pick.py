"""Chooses other tries, and puts every caption's start in the pause before it.
Usage: pick.py OUTDIR [key=seed ...]   e.g. pick.py film/voice wednesday=0"""
import json, pathlib, re, shutil, sys
import numpy as np, soundfile as sf
from faster_whisper import WhisperModel
out = pathlib.Path(sys.argv[1]); pick = dict(x.split("=") for x in sys.argv[2:]); w = WhisperModel("small.en", compute_type="int8")
times = json.loads((out / "times.json").read_text())
norm = lambda s: "".join({"99": "ninetynine", "5": "five", "1st": "first"}.get(x, x) for x in re.findall(r"[a-z0-9]+", s.lower().replace("%", " percent").replace("'", "")))
for row in json.loads((pathlib.Path(__file__).parent / "lines.json").read_text()):
    key, spoken = row[0], (row[2] if len(row) > 2 else row[1])
    if key in pick: shutil.copy(out / "tries" / f"{key}-{pick[key]}.wav", out / f"{key}.wav")
    a, rate = sf.read(out / f"{key}.wav"); at = [0.0]
    if len(spoken) > 1:
        n = int(len(a) * 16000 / rate); b = np.interp(np.arange(n) * rate / 16000, np.arange(len(a)), a).astype("float32"); seen = 0; need = len(norm(spoken[0]))
        words = [x for s in w.transcribe(b, language="en", word_timestamps=True, initial_prompt="SignField, ASL, IRIS 5, Sign-Speak.")[0] for x in s.words]
        k = rate // 50; loud = np.sqrt(np.convolve(a ** 2, np.ones(k) / k, "same"))
        for x in words:
            if len(at) < len(spoken) and seen >= need - 2:
                lo, hi = int(max(0, x.start - .55) * rate), int((x.start + .25) * rate); quiet = loud[lo:hi] < max(.004, loud[lo:hi].min() * 1.6)
                runs, start = [], None  # the longest quiet stretch
                for i, q in enumerate(np.append(quiet, False)):
                    if q and start is None: start = i
                    if not q and start is not None: runs.append((i - start, start)); start = None
                size, start = max(runs); at.append(round((lo + start + max(size // 2, size - rate // 20)) / rate, 3)); print("  pause", round(size / rate, 2), "s before", x.word, "whisper", round(float(x.start), 2)); need += len(norm(spoken[len(at) - 1]))
            seen += len(norm(x.word))
    assert len(at) == len(spoken), key
    times[key] = {"s": round(len(a) / rate, 3), "at": at}; print(key, times[key], flush=True)
(out / "times.json").write_text(json.dumps(times, indent=1))
