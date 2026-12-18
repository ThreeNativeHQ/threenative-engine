"""Stage an FMR1 archive from Meta's official MHR v1.2.2 common and LOD 0 assets.

Adapted from Humanoit's MIT scripts/body/pack.py at 577032e.
Copyright (c) 2026 Avetis Zakharyan and Humanoit contributors.
"""

import argparse
import gzip
import hashlib
import json
import shutil
import struct
import tempfile
from pathlib import Path

import numpy as np

MAX_BYTES = 25_000_000
SLUG = "mhr-v122-body"
SOURCE = "https://github.com/facebookresearch/MHR/releases/tag/v1.2.2"


class Archive:
    def __init__(self):
        self.chunks = []
        self.descriptor = {"source": "MHR v1.2.2, LOD 0", "format": 1, "arrays": {}}
        self.offset = 0

    def add(self, key, a):
        a = np.ascontiguousarray(a)
        dtype = {
            "float32": "f32",
            "uint32": "u32",
            "int16": "i16",
            "uint16": "u16",
            "uint8": "u8",
        }[a.dtype.name]
        self.descriptor["arrays"][key] = [dtype, self.offset, a.size]
        raw = memoryview(a).cast("B")
        align = (-a.nbytes) % 4
        self.chunks.extend([raw, bytes(align)])
        self.offset += a.nbytes + align

    def sparse(self, key, matrix, keep):
        i, j = np.nonzero(keep)
        self.add(key + "Row", i.astype("<u2"))
        self.add(key + "Col", j.astype("<u2"))
        self.add(key + "Data", matrix[i, j].astype("<f4"))

    def vectors(self, key, vecs):
        # Pack contiguous occupied vertex intervals. Symmetric signed int16
        # quantisation per output direction keeps small correctives accurate.
        magnitudes = np.max(np.abs(vecs), axis=(1, 2)).astype("<f4")
        scales = np.maximum(magnitudes / 32766.0, 1e-8)
        runs, offsets, vectors = [], [0], []
        for vec, scale in zip(vecs, scales):
            mask = np.max(np.abs(vec), axis=1) > scale * 0.5
            if np.any(mask):
                ranges = np.flatnonzero(
                    np.diff(np.r_[False, mask, False].astype(np.int8))
                ).reshape((-1, 2))
                # Gaps of one vertex cost less as zeros than two extra indices.
                keep = np.r_[True, ranges[1:, 0] - ranges[:-1, 1] > 1]
                starts = ranges[keep, 0]
                ends = ranges[np.r_[keep[1:], True], 1]
                compiled = np.c_[starts * 3, ends * 3].astype("<u4")
                runs.extend(compiled.tolist())
                for start, end in zip(starts, ends):
                    mask[start:end] = True
                vectors.append(np.rint(vec[mask] / scale).astype("<i2"))
            offsets.append(len(runs) * 2)
        self.add(key + "Scales", scales.astype("<f4"))
        self.add(key + "Offsets", np.asarray(offsets, "<u4"))
        self.add(key + "Ranges", np.asarray(runs, "<u4"))
        packed = np.concatenate(vectors, axis=0) if vectors else np.empty((0, 3), "<i2")
        self.add(key + "Data", packed)
        print(f"{key} {len(runs):,} runs, {len(packed):,} vectors", flush=True)

    def write(self, path):
        header = json.dumps(self.descriptor, separators=(",", ":")).encode()
        header += b" " * (-len(header) % 4)
        temp = path.with_suffix(".pending")
        with (
            temp.open("wb") as handle,
            gzip.GzipFile(
                filename="", fileobj=handle, mode="wb", mtime=0, compresslevel=9
            ) as stream,
        ):
            stream.write(struct.pack("<4sI", b"FMR1", len(header)))
            stream.write(header)
            for chunk in self.chunks:
                stream.write(chunk)
        temp.replace(path)
        print(
            f"{path.name} {self.offset:,} raw bytes, {path.stat().st_size:,} bytes gzipped",
            flush=True,
        )


def pack(source, path):
    a = Archive()
    with np.load(source / "rig.npz", allow_pickle=False) as rig:
        a.descriptor["jointNames"] = rig["joint_names"].tolist()
        a.descriptor["parameterNames"] = rig["parameter_names"].tolist()[:204]
        a.add("parents", rig["joint_parents"].astype("<i2"))
        a.add("offset", rig["joint_offsets"].astype("<f4"))
        a.add("preRot", rig["joint_prerotations"].astype("<f4"))
        a.add("inverse", rig["inverse_bind_pose"].astype("<f4"))
        idx = rig["0.sparse_indices"]
        a.add("nnRow", idx[0].astype("<u2"))
        a.add("nnCol", idx[1].astype("<u2"))
        a.add("nnData", rig["0.sparse_weight"].astype("<f4"))
        transform = rig["parameter_transform"][:, :204]
        a.sparse("param", transform, transform != 0)
        lims = np.full((204, 2), (-np.inf, np.inf), dtype="<f4")
        lims[rig["limit_parameter_index"], 0] = rig["limit_min"]
        lims[rig["limit_parameter_index"], 1] = rig["limit_max"]
        a.add("limits", lims)
    with np.load(source / "lod0.npz", allow_pickle=False) as mesh:
        faces, uvFaces = mesh["faces"], mesh["texcoord_faces"]
        uv = mesh["texcoords"]
        remap = np.full(len(uv), -1, dtype=np.int32)
        remap[uvFaces.ravel()] = faces.ravel()
        if remap.min() < 0 or not np.array_equal(remap[uvFaces], faces):
            raise ValueError("UV vertices must map to exactly one welded vertex")
        if len(np.unique(remap)) != len(mesh["base_shape"]):
            raise ValueError("UV remap does not cover the welded mesh")
        a.add("uv", uv.astype("<f4"))
        a.add("baseIndex", remap.astype("<u4"))
        a.add("indices", uvFaces.astype("<u4"))
        a.add("base", mesh["base_shape"].astype("<f4"))
        skin = mesh["skin_weights"]
        if not np.all(skin[:, :-1] >= skin[:, 1:]):
            raise ValueError("Skin weights must be sorted in descending order")
        a.add("weights", skin.astype("<f4"))
        a.add("jointIds", mesh["skin_indices"].astype("u1"))
        a.vectors("shapes", mesh["shape_vectors"])
        a.vectors("pose", mesh["corrective_blendshapes"])
    a.write(path)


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
        pack(args.source, archive)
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
