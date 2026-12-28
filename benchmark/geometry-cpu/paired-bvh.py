"""Record alternating component pairs with complete output checksums."""
import hashlib
import json
from pathlib import Path
from statistics import median
import subprocess
import sys

directory = Path(sys.argv[1])
cpu = sys.argv[2]
result = {
    "baseline": "a334b38be45e53aad0dccfbe30500ffaab12af82",
    "compiler": subprocess.check_output(["g++", "--version"], text=True).splitlines()[0],
    "cpu": int(cpu),
    "cpu_model": next(
        line.split(":", 1)[1].strip()
        for line in Path("/proc/cpuinfo").read_text().splitlines()
        if line.startswith("model name")
    ),
    "load_before": Path("/proc/loadavg").read_text().strip(),
    "binaries": {
        arm: hashlib.sha256((directory / arm).read_bytes()).hexdigest()
        for arm in ("baseline", "candidate")
    },
    "workloads": {},
}


def run(arm, mode, vertices):
    output = subprocess.check_output(
        ["taskset", "-c", cpu, str(directory / arm), str(vertices), "24"],
        text=True,
    )
    rows = [line.split() for line in output.splitlines()]
    assert len(rows) == 24 and all(row[0] == str(vertices) for row in rows)
    return {"ms": [float(row[1]) for row in rows], "checksum": [row[2] for row in rows]}


for vertices in (32, 64, 128):
    mode = "bvh-grid"
    aa = [run("baseline", mode, vertices) for _ in range(3)]
    pairs = []
    for i in range(5):
        order = ("baseline", "candidate") if i % 2 == 0 else ("candidate", "baseline")
        pair = {arm: run(arm, mode, vertices) for arm in order}
        assert pair["baseline"]["checksum"] == pair["candidate"]["checksum"]
        assert len(set(pair["baseline"]["checksum"])) == 1
        pairs.append(pair)
    a = [median(row["ms"]) for row in aa]
    b = [median(pair["baseline"]["ms"]) for pair in pairs]
    c = [median(pair["candidate"]["ms"]) for pair in pairs]
    noise = max(a) - min(a)
    result["workloads"][f"{mode}-{vertices}"] = {
        "aa": aa,
        "pairs": pairs,
        "noise_ms": noise,
        "baseline_ms": median(b),
        "candidate_ms": median(c),
        "wins_beyond_noise": sum(before - after > noise for before, after in zip(b, c)),
        "median_speedup": median(b) / median(c),
    }
    print(mode, vertices, "A/A", a, "baseline", b, "candidate", c, "noise", noise, flush=True)
result["load_after"] = Path("/proc/loadavg").read_text().strip()
(directory / "results.json").write_text(json.dumps(result, indent=2) + "\n")
