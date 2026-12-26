import hashlib
import json
import pathlib
import statistics
import subprocess
import sys

root = pathlib.Path(sys.argv[1])
cpu = sys.argv[2]
out = {
    "baseline": "1f3894dc47f7935fb19252c9b11dcb33cae13c8f",
    "compiler": subprocess.check_output(["g++", "--version"], text=True).splitlines()[0],
    "cpu": int(cpu),
    "binary": hashlib.sha256((root / "bench").read_bytes()).hexdigest(),
    "assets": {},
}
for name, src in [
    ("tree", "packages/terrain/starter-assets/fir_tree_01/fir-c-lod2.glb"),
    ("rig", "packages/create-threenative/template-assets/assets/mannequin.glb"),
]:
    def run(arm):
        rows = [s.split() for s in subprocess.check_output(
            ["taskset", "-c", cpu, str(root / "bench"), str(root / (name + ".bin")), str(arm)],
            text=True,
        ).splitlines()]
        assert len(rows) == 24
        return {"ms": [float(x[0]) for x in rows], "digest": [x[1] for x in rows]}

    def med(p):
        return statistics.median(p["ms"])

    aa = [run(0) for _ in range(3)]
    pairs = []
    for i in range(5):
        order = [0, 1] if i % 2 == 0 else [1, 0]
        pair = {arm: run(arm) for arm in order}
        assert pair[0]["digest"] == pair[1]["digest"]
        pairs.append(pair)
    noise = max(map(med, aa)) - min(map(med, aa))
    b = [med(p[0]) for p in pairs]
    c = [med(p[1]) for p in pairs]
    wins = sum(x - y > noise for x, y in zip(b, c))
    print(name, noise, statistics.median(b), statistics.median(c), wins, flush=True)
    out["assets"][name] = {
        "path": src, "sha256": hashlib.sha256(pathlib.Path(src).read_bytes()).hexdigest(),
        "payload": hashlib.sha256((root / (name+".bin")).read_bytes()).hexdigest(),
        "aa": aa, "pairs": pairs, "noise": noise,
        "base": statistics.median(b), "candidate": statistics.median(c), "wins": wins,
    }
(root / "results.json").write_text(json.dumps(out, indent=2) + "\n")
