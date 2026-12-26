import hashlib
import json
import pathlib
import statistics
import subprocess
import sys

directory = pathlib.Path(sys.argv[1])
cpu = sys.argv[2]
result = {
    "baseline": "5a7261174393fa59895cc71671d3919be33dd1f1",
    "compiler": subprocess.check_output(["g++", "--version"], text=True).splitlines()[0],
    "cpu": int(cpu),
    "cpu_model": next(s.split(":", 1)[1].strip() for s in pathlib.Path("/proc/cpuinfo").read_text().splitlines() if s.startswith("model name")),
    "binaries": {a: hashlib.sha256((directory / a).read_bytes()).hexdigest() for a in ["base", "candidate"]},
    "workloads": {},
}
for count, churn, flat in [(10000, 1, 0), (10000, 25, 0), (2000, 1, 0), (10000, 1, 1), (10000, 0, 0)]:
    def run(arm):
        rows = [s.split() for s in subprocess.check_output(["taskset", "-c", cpu, str(directory / arm), str(count), str(churn), str(flat), "32"], text=True).splitlines()]
        assert len(rows) == 32
        return {"ms": [float(s[0]) for s in rows], "checksum": [s[1] for s in rows]}

    aa = [run("base") for _ in range(3)]
    pairs = []
    for i in range(5):
        order = ["base", "candidate"] if i % 2 == 0 else ["candidate", "base"]
        pair = {arm: run(arm) for arm in order}
        assert pair["base"]["checksum"] == pair["candidate"]["checksum"]
        pairs.append(pair)
    def med(x):
        return statistics.median(x["ms"])
    a = [med(x) for x in aa]
    b = [med(x["base"]) for x in pairs]
    c = [med(x["candidate"]) for x in pairs]
    noise = max(a) - min(a)
    wins = sum(x - y > noise for x, y in zip(b, c))
    print(count, churn, flat, a, b, c, noise, wins, flush=True)
    result["workloads"][f"{count}-{churn}-{flat}"] = {
        "aa": aa, "pairs": pairs, "noise_ms": noise,
        "base_ms": statistics.median(b), "candidate_ms": statistics.median(c), "wins": wins,
    }
(directory / "results.json").write_text(json.dumps(result, indent=2) + "\n")
