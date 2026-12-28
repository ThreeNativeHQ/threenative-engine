import hashlib
import json
import pathlib
import statistics
import subprocess
import sys

root = pathlib.Path(sys.argv[1])
cpu = sys.argv[2]
out = {
    "baseline": "870f376b2a5bf90c5f385bfef2854cb2593c8b4a",
    "compiler": subprocess.check_output(["g++", "--version"], text=True).splitlines()[0],
    "cpu": int(cpu),
    "binaries": {a: hashlib.sha256((root / a).read_bytes()).hexdigest() for a in ["base", "candidate"]},
    "workloads": {},
}
for n, stride, mode in [
    (8, 3, 0), (4096, 3, 0), (65536, 3, 0), (262144, 3, 0),
    (65536, 4, 0), (4096, 3, 1), (65536, 3, 1), (262144, 3, 1), (4096, 3, 2),
]:
    def run(arm):
        rows = [s.split() for s in subprocess.check_output(
            ["taskset", "-c", cpu, str(root / arm), str(n), str(stride), str(mode)],
            text=True,
        ).splitlines()]
        assert len(rows) == 24
        return {"ms": [float(x[0]) for x in rows], "digest": [x[1] for x in rows]}

    def med(p):
        return statistics.median(p["ms"])

    aa = [run("base") for _ in range(3)]
    pairs = []
    for i in range(5):
        order = ["base", "candidate"] if i % 2 == 0 else ["candidate", "base"]
        pair = {arm: run(arm) for arm in order}
        assert pair["base"]["digest"] == pair["candidate"]["digest"]
        pairs.append(pair)
    noise = max(map(med, aa)) - min(map(med, aa))
    b = [med(p["base"]) for p in pairs]
    c = [med(p["candidate"]) for p in pairs]
    wins = sum(x - y > noise for x, y in zip(b, c))
    print(n, stride, mode, noise, statistics.median(b), statistics.median(c), wins, flush=True)
    out["workloads"][f"{n}-{stride}-{mode}"] = {
        "aa": aa, "pairs": pairs, "noise": noise,
        "base": statistics.median(b), "candidate": statistics.median(c), "wins": wins,
    }
(root / "results.json").write_text(json.dumps(out, indent=2) + "\n")
