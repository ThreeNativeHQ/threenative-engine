import hashlib
import json
import pathlib
import statistics
import subprocess
import sys

root = pathlib.Path(sys.argv[1])
cpu = sys.argv[2]
out = {
    "baseline": "6cf07c6b8c0560ee21ebc75504eafd6767b5091d",
    "compiler": subprocess.check_output(["g++", "--version"], text=True).splitlines()[0],
    "cpu": int(cpu),
    "backend": "Dawn Null",
    "binaries": {a: hashlib.sha256((root / a).read_bytes()).hexdigest() for a in ["base-final", "grow-final"]},
    "workloads": {},
}
for n, shuffle in [(64, 0), (256, 0), (1024, 0), (4096, 0), (1024, 1), (4096, 1), (8192, 1)]:
    def run(arm):
        rows = [s.split() for s in subprocess.check_output(
            ["taskset", "-c", cpu, str(root / arm), str(n), "3", "32", str(shuffle)],
            text=True,
        ).splitlines()]
        assert len(rows) == 32
        return {"ms": [float(x[0]) for x in rows], "digest": [x[1] for x in rows]}

    def med(p):
        return statistics.median(p["ms"])

    aa = [run("base-final") for _ in range(3)]
    pairs = []
    for i in range(5):
        order = ["base-final", "grow-final"] if i % 2 == 0 else ["grow-final", "base-final"]
        pair = {arm: run(arm) for arm in order}
        assert pair["base-final"]["digest"] == pair["grow-final"]["digest"]
        pairs.append(pair)
    noise = max(map(med, aa)) - min(map(med, aa))
    b = [med(p["base-final"]) for p in pairs]
    c = [med(p["grow-final"]) for p in pairs]
    wins = sum(x - y > noise for x, y in zip(b, c))
    print(n, shuffle, noise, b, c, wins, flush=True)
    out["workloads"][f"{n}-{shuffle}"] = {
        "aa": aa, "pairs": pairs, "noise": noise,
        "base": statistics.median(b), "candidate": statistics.median(c), "wins": wins,
    }
(root / "results.json").write_text(json.dumps(out, indent=2) + "\n")
