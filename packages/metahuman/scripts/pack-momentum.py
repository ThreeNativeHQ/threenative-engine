"""Stage an FMR1 archive from Meta's official MHR v1.2.2 common and LOD 0 assets.

Adapted from Humanoit's MIT scripts/body/pack.py at 577032e.
Copyright (c) 2026 Avetis Zakharyan and Humanoit contributors.
"""

import argparse
import hashlib
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZipFile

import numpy as np

MAX_BYTES = 25_000_000
SLUG = "mhr-v122-body"
SOURCE = "https://github.com/facebookresearch/MHR/releases/tag/v1.2.2"


def extract(source, directory):
    # NumPy only handles NPZ/NPY I/O. Stream the two large deformation tables
    # directly so the staging process never loads 2.7 GB of directions at once.
    integers = {"0.sparse_indices", "joint_parents", "limit_parameter_index"}
    floats = {
        "0.sparse_weight", "joint_offsets", "joint_prerotations", "inverse_bind_pose",
        "limit_min", "limit_max", "parameter_transform",
    }
    with np.load(source / "rig.npz", allow_pickle=False) as rig:
        names = {
            "jointNames": rig["joint_names"].tolist(),
            "parameterNames": rig["parameter_names"].tolist(),
        }
        (directory / "names.json").write_text(json.dumps(names), encoding="utf-8")
        for key in sorted(integers | floats):
            array = rig[key]
            if key in integers and (
                array.dtype.kind != "i" or array.min() < -2**31 or array.max() >= 2**31
            ):
                raise ValueError(f"Invalid integer table {key}")
            array.astype("<i4" if key in integers else "<f4").tofile(directory / key)

    with np.load(source / "lod0.npz", allow_pickle=False) as mesh:
        vertices = len(mesh["base_shape"])
        for key in ("base_shape", "skin_weights", "texcoords"):
            mesh[key].astype("<f4").tofile(directory / key)
        for key in ("faces", "texcoord_faces", "skin_indices"):
            array = mesh[key]
            if array.dtype.kind != "i" or array.min() < -2**31 or array.max() >= 2**31:
                raise ValueError(f"Invalid integer table {key}")
            array.astype("<i4").tofile(directory / key)

    with ZipFile(source / "lod0.npz") as mesh:
        for key, rows in (("shape_vectors", 117), ("corrective_blendshapes", 3000)):
            with mesh.open(key + ".npy") as stream, (directory / key).open("wb") as out:
                version = np.lib.format.read_magic(stream)
                read_header = {
                    (1, 0): np.lib.format.read_array_header_1_0,
                    (2, 0): np.lib.format.read_array_header_2_0,
                }.get(version)
                if read_header is None:
                    raise ValueError(f"Unsupported NPY version {version}")
                shape, fortran, dtype = read_header(stream)
                if shape != (rows, vertices, 3) or fortran or dtype != np.dtype("<f4"):
                    raise ValueError(f"Unexpected deformation table layout: {key}")
                shutil.copyfileobj(stream, out, length=1024 * 1024)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True, help="directory with rig.npz, lod0.npz and LICENSE.txt")
    parser.add_argument("--out", type=Path, required=True, help="local staging directory")
    parser.add_argument("--dry-run", action="store_true", help="validate and write only the manifest")
    args = parser.parse_args()
    license_path = args.source / "LICENSE.txt"
    if not license_path.is_file():
        parser.error("the upstream LICENSE.txt is required")
    args.out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".pack-momentum-", dir=args.out) as directory:
        temp = Path(directory)
        archive = temp / "momentum.fmr"
        extract(args.source, temp)
        script = Path(__file__).resolve().with_suffix(".ts")
        subprocess.run(
            ["pnpm", "exec", "tsx", str(script), str(temp.resolve()), str(archive.resolve())],
            cwd=script.parents[3],
            check=True,
        )
        size = archive.stat().st_size
        if size > MAX_BYTES:
            parser.error(f"{SLUG} is {size:,} bytes, exceeds the {MAX_BYTES:,}-byte cap")
        with archive.open("rb") as stream:
            checksum = hashlib.file_digest(stream, "sha256").hexdigest()
        manifest = {
            "slug": SLUG,
            "file": archive.name,
            "bytes": size,
            "maxBytes": MAX_BYTES,
            "sha256": checksum,
            "source": SOURCE,
            "license": "Apache-2.0",
            "author": "Meta Platforms, Inc. and affiliates",
            "licenseFile": "LICENSE.txt",
        }
        summary = temp / "manifest.json"
        summary.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        if not args.dry_run:
            shutil.copyfile(license_path, temp / "LICENSE.txt")
            (temp / "LICENSE.txt").replace(args.out / "LICENSE.txt")
            archive.replace(args.out / archive.name)
        summary.replace(args.out / summary.name)
        print(f"{SLUG}: {size:,}/{MAX_BYTES:,} bytes, manifest at {args.out / summary.name}")


if __name__ == "__main__":
    main()
