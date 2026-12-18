#!/usr/bin/env python3
"""Generate the synthetic MHR FMR1 fixture and its dense reference vectors (PRD-1005).

The fixture is a tiny, closed, manifold body-shaped mesh over the real MHR v1.2.2 archive
layout (127 joints, 204 parameters, 45 identity + 72 expression shapes, 3000 pose-corrective
RLE rows), so offline CI can prove the TypeScript solver and sculpt pipeline without committing
the multi-megabyte momentum.fmr. The reference vectors come from a dense float64 NumPy port of
the MHR evaluation described in the PRD and in Humanoit's MIT-licensed src/body/rig.js.

Portions adapted from Humanoit (MIT, Copyright (c) 2026 Avetis Zakharyan and Humanoit
contributors), scripts/body/pack.py; Momentum Human Rig (MHR) v1.2.2, Copyright (c) Meta
Platforms, Inc. and affiliates, Apache-2.0.
"""

import gzip
import json
import math
import struct
import subprocess
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "fixtures"
JOINTS = 127
PARAMS = 204
SHAPES = 117
HIDDEN = 3000
SEGMENTS = 10
RINGS = 8


def skeleton():
    parents = [0] * JOINTS
    offsets = [(0.0, 0.0, 0.0)] * JOINTS

    def put(index, parent, offset):
        parents[index] = parent
        offsets[index] = offset

    put(0, -1, (0, 0, 0))
    put(1, 0, (0, 95, 0))
    # Left leg: hip 2, knee 3, ankle 4, foot 5, toes 6..8.
    put(2, 1, (9, -8, 0))
    put(3, 2, (0, -38, 0))
    put(4, 3, (2, -42, -2))
    put(5, 4, (0, -6, 8))
    put(6, 5, (0, 0, 5))
    put(7, 6, (0, 0, 1))
    put(8, 7, (0, 0, 1))
    # Spine 9..16.
    for index, offset in [
        (9, (0, 10, 0)),
        (10, (0, 10, 0)),
        (11, (0, 10, 0)),
        (12, (0, 10, 0)),
        (13, (0, 7, 0)),
        (14, (0, 4, 0)),
        (15, (0, 4, 0)),
        (16, (0, 5, 0)),
    ]:
        put(index, 1 if index == 9 else index - 1, offset)
    # Right leg: hip 17, knee 18, ankle 20, foot 21, toes 22..24.
    put(17, 1, (-9, -8, 0))
    put(18, 17, (0, -38, 0))
    put(19, 18, (0, -20, 0))
    put(20, 19, (-2, -22, -2))
    put(21, 20, (0, -6, 8))
    put(22, 21, (0, 0, 5))
    put(23, 22, (0, 0, 1))
    put(24, 23, (0, 0, 1))
    for k in range(9):
        put(25 + k, 18 if k % 2 == 0 else 2, (0.5 * (k + 1), -1 - 0.5 * k, 0.2 * k))
    for k in range(5):
        put(34 + k, 12, (0.6 * (k + 1), 0.5 * k, -0.4 * k))
    # Left arm 39..73 (39 shoulder, 40 upper arm, 41 elbow, 42 wrist, 43..64 fingers).
    put(39, 14, (20, -2, -3))
    put(40, 39, (4, -8, 0))
    put(41, 40, (12, -16, -3))
    put(42, 41, (18, -10, 16.5))
    for k in range(22):
        put(43 + k, 42 if k == 0 else 42 + k, (0.6, -0.2, 0.5) if k else (2, -1, 3))
    for k in range(9):
        put(65 + k, 42, (0.4 * (k + 1), -0.3 * k, 1 + 0.2 * k))
    put(74, 14, (0, 1, 0))
    # Right arm 75..109 (75 shoulder, 76 upper arm, 77 elbow, 78 wrist, 79..100 fingers).
    put(75, 14, (-20, -2, -3))
    put(76, 75, (-4, -8, 0))
    put(77, 76, (-12, -16, -3))
    put(78, 77, (-18, -10, 16.5))
    for k in range(22):
        put(79 + k, 78 if k == 0 else 78 + k, (-0.6, -0.2, 0.5) if k else (-2, -1, 3))
    for k in range(9):
        put(101 + k, 78, (-0.4 * (k + 1), -0.3 * k, 1 + 0.2 * k))
    for k in range(3):
        put(110 + k, 16 if k == 0 else 109 + k, (0.5 * k, 1, 0.4 * k))
    put(113, 16, (0, 8, 0))
    put(114, 113, (0, -6, 5))
    for k in range(12):
        put(115 + k, 113, (0.5 * ((k % 7) - 3), -2 - (k // 7), 4 + 0.5 * (k % 5)))
    return np.asarray(parents, dtype=np.int16), np.asarray(offsets, dtype=np.float32).reshape(-1)


def prerotations():
    rot = np.tile(np.asarray([0.0, 0.0, 0.0, 1.0], dtype=np.float32), JOINTS).reshape(JOINTS, 4)
    for joint, axis, angle in [
        (3, [0, 1, 0], 0.12),
        (18, [0, 1, 0], -0.12),
        (40, [0, 0, 1], 0.08),
        (76, [0, 0, 1], -0.08),
        (41, [1, 0, 0], 0.2),
        (77, [1, 0, 0], 0.2),
        (113, [0, 1, 0], 0.05),
        (114, [1, 0, 0], -0.1),
    ]:
        s = math.sin(angle / 2)
        rot[joint] = [axis[0] * s, axis[1] * s, axis[2] * s, math.cos(angle / 2)]
    return rot.reshape(-1)


def quat_mul(p, q):
    a, b, c, d = p
    x, y, z, w = q
    s = d * x + a * w + b * z - c * y
    t = d * y - a * z + b * w + c * x
    u = d * z + a * y - b * x + c * w
    v = d * w - a * x - b * y - c * z
    norm = 1.0 / math.sqrt(s * s + t * t + u * u + v * v)
    return [s * norm, t * norm, u * norm, v * norm]


def rotate_quat(q, v):
    a, b, c, d = q
    x, y, z = v
    e = b * z - c * y
    f = c * x - a * z
    g = a * y - b * x
    return [
        x + 2 * (d * e + b * g - c * f),
        y + 2 * (d * f + c * e - a * g),
        z + 2 * (d * g + a * f - b * e),
    ]


def fk_zero(offset, pre_rot, parents):
    """Bind-pose world transforms at zero parameters: positions and rotations."""
    pos = np.zeros((JOINTS, 3))
    rot = np.zeros((JOINTS, 4))
    for j in range(JOINTS):
        pre = [float(v) for v in pre_rot[j * 4 : j * 4 + 4]]
        parent = int(parents[j])
        x, y, z = (float(v) for v in offset[j * 3 : j * 3 + 3])
        if parent < 0:
            pos[j] = [x, y, z]
            rot[j] = quat_mul(pre, [0.0, 0.0, 0.0, 1.0])
        else:
            a, b, c, d = (float(v) for v in rot[parent])
            e = b * z - c * y
            f = c * x - a * z
            g = a * y - b * x
            pos[j] = [
                pos[parent, 0] + (x + 2 * (d * e + b * g - c * f)),
                pos[parent, 1] + (y + 2 * (d * f + c * e - a * g)),
                pos[parent, 2] + (z + 2 * (d * g + a * f - b * e)),
            ]
            rot[j] = quat_mul([a, b, c, d], quat_mul(pre, [0.0, 0.0, 0.0, 1.0]))
    return pos, rot


def inverse_bind(offset, pre_rot, parents):
    pos, rot = fk_zero(offset, pre_rot, parents)
    inv = np.zeros((JOINTS, 8), dtype=np.float32)
    for j in range(JOINTS):
        a, b, c, d = (float(v) for v in rot[j])
        conj = [-a, -b, -c, d]
        translation = rotate_quat(conj, [-float(v) for v in pos[j]])
        inv[j] = [*translation, conj[0], conj[1], conj[2], conj[3], 1.0]
    return inv, pos, rot


def transform():
    """Sparse parameter transform: a dense matrix turned into row-major nonzeros (like pack.py)."""
    a = np.zeros((JOINTS * 7, PARAMS), dtype=np.float32)

    def add(joint, axis, param, factor=1.0):
        a[joint * 7 + axis, param] = np.float32(factor)

    for axis, param in enumerate([0, 1, 2]):
        add(0, axis, param)
    for axis in range(3):
        add(1, 3 + axis, 3 + axis)  # p[5] is the pelvis roll (rz)
    for k in range(8):
        for d in range(3):
            add(9 + k, 3 + d, 6 + 3 * k + d)
    add(15, 4, 30)
    # Right arm 31..39 -> joints 75, 76, 77 (rx, rz, ry).
    for base, joint in [(31, 75), (34, 76), (37, 77)]:
        add(joint, 3, base)
        add(joint, 5, base + 1)
        add(joint, 4, base + 2)
    # Left arm 41..49 -> joints 39, 40, 41, mirrored ry/rz.
    for base, joint in [(41, 39), (44, 40), (47, 41)]:
        add(joint, 3, base)
        add(joint, 5, base + 1, -1.0)
        add(joint, 4, base + 2, -1.0)
    # Legs: slot 1 hip abduction (rz), slot 2 hip bend (rx), slot 3 knee bend (rx),
    # slot 5 ankle pitch (rx), slot 6 ankle roll (rz), slots 7-8 ankle yaw (ry).
    # Twist slots 0 and 4 land on leaf toe joints so a large twist cannot swing the chain.
    add(17, 5, 51)
    add(17, 3, 52)
    add(18, 3, 53)
    add(20, 3, 55)
    add(20, 5, 56)
    add(20, 4, 57)
    add(20, 4, 58)
    add(24, 4, 50)
    add(23, 4, 54)
    add(2, 5, 60, -1.0)
    add(2, 3, 61)
    add(3, 3, 62)
    add(4, 3, 64)
    add(4, 5, 65, -1.0)
    add(4, 4, 66, -1.0)
    add(4, 4, 67, -1.0)
    add(8, 4, 59, -1.0)
    add(7, 4, 63, -1.0)
    for k in range(27):
        add(42 + (k % 23), 3 if k < 23 else 4, 68 + k)
    for k in range(27):
        joint = 78 + (k % 23)
        add(joint, 3, 95 + k)
        if k >= 23:
            add(joint, 4, 95 + k, -1.0)
    for k in range(8):
        add(110 + k, 3, 122 + k)
    for k, (joint, axis) in enumerate(
        [(5, 3), (5, 5), (5, 4), (6, 3), (7, 3), (21, 3), (21, 5), (22, 3), (23, 3)]
    ):
        add(joint, axis, 130 + k)
    add(9, 1, 139)
    add(16, 1, 140)
    add(39, 0, 141)
    add(75, 0, 141, -1.0)
    add(41, 0, 142)
    add(77, 0, 142, -1.0)
    add(42, 0, 143)
    add(78, 0, 143, -1.0)
    add(43, 1, 144)
    add(79, 1, 145)
    add(2, 0, 146)
    add(17, 0, 146, -1.0)
    add(10, 1, 147)
    add(11, 1, 148)
    add(2, 1, 149, -1.0)
    add(17, 1, 149, -1.0)
    add(3, 1, 150, -1.0)
    add(18, 1, 150, -1.0)
    add(12, 1, 151)
    add(4, 1, 152)
    add(20, 1, 152)
    add(5, 1, 153)
    add(21, 1, 153)
    for k, joint in enumerate(
        [9, 10, 11, 12, 13, 14, 15, 16, 2, 3, 4, 5, 17, 18, 20, 21, 39, 41, 47, 75, 77, 83, 113, 114, 0]
    ):
        add(joint, 6, 154 + k)
    for k in range(25):
        add(43 + k, 3, 179 + k)
    return a


def mesh(joints_for_vertex):
    """Closed UV-sphere topology over the anatomical landmark positions."""
    welded = len(joints_for_vertex)
    assert welded == 2 + (RINGS - 1) * SEGMENTS
    triangles = []

    def ring(k, m):
        return 1 + (k - 1) * SEGMENTS + (m % SEGMENTS)

    south = 1 + (RINGS - 1) * SEGMENTS
    for m in range(SEGMENTS):
        triangles.append((0, ring(1, m), ring(1, m + 1)))
        for k in range(1, RINGS - 1):
            a, b = ring(k, m), ring(k, m + 1)
            c, d = ring(k + 1, m), ring(k + 1, m + 1)
            triangles.append((a, c, b))
            triangles.append((b, c, d))
        triangles.append((south, ring(RINGS - 1, m + 1), ring(RINGS - 1, m)))
    # UV seam: one welded vertex has a second expanded copy.
    expanded = welded + 1
    base_index = np.asarray(list(range(welded)) + [5], dtype=np.uint32)
    indices = np.asarray(triangles, dtype=np.uint32).reshape(-1)
    for position in range(len(indices)):
        if indices[position] == 5 and position < 18:
            indices[position] = welded
    uv = np.zeros(expanded * 2, dtype=np.float32)
    for i in range(expanded):
        uv[2 * i] = np.float32((i % SEGMENTS) / SEGMENTS)
        uv[2 * i + 1] = np.float32((i // SEGMENTS) / RINGS)
    weights = np.zeros((welded, 8), dtype=np.float32)
    ids = np.zeros((welded, 8), dtype=np.uint8)
    for i in range(welded):
        weights[i, 0] = 1.0
        ids[i, 0] = joints_for_vertex[i]
    return base_index, indices, uv, weights, ids


def landmarks():
    """(x, y, z) cm positions and skin joint per vertex, in UV-sphere vertex order."""
    head, jaw = 113, 114
    entries = [
        (0, 172, 2, head), (6, 168, 4, head), (-6, 168, 4, head), (0, 159.1, 15.7, head),
        (0, 155.68, 11.8, jaw), (2.3, 155.6, 11.8, jaw), (-2.3, 155.6, 11.8, jaw),
        (0, 150.45, 12.9, jaw), (3.2, 162.3, 11.8, head), (-3.2, 162.3, 11.8, head),
        (0, 163, 0, head),
        (0, 150, 0, 15), (4, 143, 2, 15), (-4, 143, 2, 15),
        (7.85, 148.8, -0.75, 16), (-7.85, 148.8, -0.75, 16),
        (0, 112, 16, 10), (18, 112, 0, 10), (-18, 112, 0, 10),
        (0, 129, 16.5, 12), (0, 129, -17, 12), (8.2, 128.7, 9.5, 12), (-8.2, 128.7, 9.5, 12),
        (12, 90, 2, 9), (-12, 90, 2, 9), (0, 81, 1.4, 9), (0, 91, -12, 9),
        (10, 88.4, 12.4, 9), (-10, 88.4, 12.4, 9),
        (18.86, 1.2, 12.79, 6), (-18.86, 1.2, 12.79, 22), (0, 140, -8, 14), (0, 100, -10, 9),
        (-19.7, 130.4, -3, 76), (19.7, 130.4, -3, 40),
        (-20, 132, -3, 76), (20, 132, -3, 40),
        (-35, 123, -2, 77), (35, 123, -2, 41),
        (-53, 111, -5, 78), (53, 111, -5, 42),
        (-62, 102, 22, 90), (62, 102, 22, 54),
        (-55, 108, 12, 79), (55, 108, 12, 43),
        (-13.8, 51.2, -10.25, 18), (13.8, 51.2, -10.25, 3),
        (-14, 69, 0, 17), (14, 69, 0, 2),
        (-16, 32.8, 0, 18), (16, 32.8, 0, 3),
        (-20, 11, -5, 20), (20, 11, -5, 4),
        (-20, 3, 2, 21), (20, 3, 2, 5),
        (-19, 2.5, 9, 21), (19, 2.5, 9, 5),
        (-12, 0.6, 2, 21), (12, 0.6, 2, 5),
        (-20, 0.9, -11.8, 21), (20, 0.9, -11.8, 5),
        (-17.68, 1.0, 12.04, 22), (17.68, 1.0, 12.04, 6),
        (-19.73, 1.0, 11.8, 22), (19.73, 1.0, 11.8, 6),
        (-21.18, 1.0, 11.12, 22), (21.18, 1.0, 11.12, 6),
        (-22.68, 1.0, 9.87, 22), (22.68, 1.0, 9.87, 6),
        (-23.98, 1.0, 8.22, 22), (23.98, 1.0, 8.22, 6),
        (0, 120, -12, 11),
    ]
    assert len(entries) == 2 + (RINGS - 1) * SEGMENTS
    positions = np.asarray([e[:3] for e in entries], dtype=np.float32).reshape(-1)
    joints = [e[3] for e in entries]
    return positions, joints


def mlp():
    """Sparse one-layer ReLU MLP: 750 local-rotation features -> 3000 hidden units."""
    entries = []
    for hidden_row, joint, weights in [
        (0, 3, [0.4, -0.2, 0.3, 0.15, -0.1, 0.25]),
        (1, 9, [-0.3, 0.25, 0.2, -0.15, 0.3, 0.1]),
        (2, 40, [0.35, 0.2, -0.25, 0.3, 0.15, -0.2]),
        (3, 76, [-0.25, 0.3, 0.15, 0.2, -0.3, 0.25]),
        (4, 18, [0.3, -0.15, 0.2, 0.25, 0.1, -0.25]),
        (5, 10, [0.2, 0.25, -0.3, 0.15, 0.25, -0.15]),
    ]:
        start = (joint - 2) * 6
        for offset, weight in enumerate(weights):
            entries.append((hidden_row, start + offset, weight))
    row = np.asarray([e[0] for e in entries], dtype=np.uint16)
    col = np.asarray([e[1] for e in entries], dtype=np.uint16)
    data = np.asarray([e[2] for e in entries], dtype=np.float32)
    return row, col, data


def shape_vectors(welded):
    vecs = np.zeros((SHAPES, welded, 3), dtype=np.float32)
    identity_vertices = [16, 19, 21, 23, 25, 27, 29, 33, 35, 37, 39, 41, 43, 45, 47, 49, 51, 53, 42]
    for slot, row in enumerate([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 20, 21, 22, 23, 24, 40]):
        vertex = identity_vertices[slot] % welded
        other = (vertex + 1) % welded
        vecs[row, vertex] = [0.35, -0.2, 0.25]
        vecs[row, other] = [-0.12, 0.18, 0.1]
    for row, vertex in [(45, 4), (46, 5), (48, 6), (55, 8), (85, 9)]:
        vecs[row, vertex % welded] = [0.3, 0.4, -0.25]
        vecs[row, (vertex + 2) % welded] = [-0.15, 0.2, 0.3]
    return vecs


def corrective_vectors(welded):
    vecs = np.zeros((HIDDEN, welded, 3), dtype=np.float32)
    for row in range(6):
        start = (row * 7 + 3) % welded
        vecs[row, start] = [0.6 + 0.05 * row, -0.35, 0.25]
        vecs[row, (start + 1) % welded] = [-0.2, 0.4, -0.15]
    # Two runs with a one-vertex gap, and a mirrored toe touch.
    vecs[3, 46] = [0.3, -0.4, 0.2]
    vecs[3, 48] = [-0.25, 0.35, 0.4]
    vecs[5, 62] = [0.0, 0.5, 0.0]
    return vecs


def pack_vectors(key, vecs, archive):
    magnitudes = np.max(np.abs(vecs), axis=(1, 2)).astype("<f4")
    scales = np.maximum(magnitudes / 32766.0, 1e-8)
    runs, offsets, vectors = [], [0], []
    for vec, scale in zip(vecs, scales):
        mask = np.max(np.abs(vec), axis=1) > scale * 0.5
        if np.any(mask):
            ranges = np.flatnonzero(np.diff(np.r_[False, mask, False].astype(np.int8))).reshape((-1, 2))
            keep = np.r_[True, ranges[1:, 0] - ranges[:-1, 1] > 1]
            starts = ranges[keep, 0]
            ends = ranges[np.r_[keep[1:], True], 1]
            compiled = np.c_[starts * 3, ends * 3].astype("<u4")
            runs.extend(compiled.tolist())
            for start, end in zip(starts, ends):
                mask[start:end] = True
            vectors.append(np.rint(vec[mask] / scale).astype("<i2"))
        offsets.append(len(runs) * 2)
    archive.add(key + "Scales", scales.astype("<f4"))
    archive.add(key + "Offsets", np.asarray(offsets, "<u4"))
    archive.add(key + "Ranges", np.asarray(runs, "<u4"))
    archive.add(key + "Data", np.concatenate(vectors, axis=0))


class Archive:
    def __init__(self):
        self.chunks = []
        self.descriptor = {"source": "MHR v1.2.2 synthetic fixture (PRD-1005)", "format": 1, "arrays": {}}
        self.offset = 0

    def add(self, key, array):
        array = np.ascontiguousarray(array)
        dtype = {"float32": "f32", "uint32": "u32", "int16": "i16", "uint16": "u16", "uint8": "u8"}[
            array.dtype.name
        ]
        self.descriptor["arrays"][key] = [dtype, self.offset, array.size]
        raw = memoryview(array).cast("B")
        align = (-array.nbytes) % 4
        self.chunks.extend([raw, bytes(align)])
        self.offset += array.nbytes + align

    def sparse(self, key, matrix, keep):
        i, j = np.nonzero(keep)
        self.add(key + "Row", i.astype("<u2"))
        self.add(key + "Col", j.astype("<u2"))
        self.add(key + "Data", matrix[i, j].astype("<f4"))

    def write(self, path):
        header = json.dumps(self.descriptor, separators=(",", ":")).encode()
        header += b" " * (-len(header) % 4)
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix(".pending")
        with temp.open("wb") as handle, gzip.GzipFile(
            filename="", fileobj=handle, mode="wb", mtime=0, compresslevel=5
        ) as stream:
            stream.write(struct.pack("<4sI", b"FMR1", len(header)))
            stream.write(header)
            for chunk in self.chunks:
                stream.write(chunk)
        temp.replace(path)


def build_fixture():
    parents, offset = skeleton()
    pre_rot = prerotations()
    inverse, _, _ = inverse_bind(offset, pre_rot, parents)
    positions, joints_for_vertex = landmarks()
    base_index, indices, uv, weights, joint_ids = mesh(joints_for_vertex)
    welded = len(positions) // 3
    nn_row, nn_col, nn_data = mlp()
    matrix = transform()
    archive = Archive()
    archive.descriptor["jointNames"] = [f"j{i}" for i in range(JOINTS)]
    archive.descriptor["parameterNames"] = [f"p{i}" for i in range(PARAMS)]
    archive.add("parents", parents)
    archive.add("offset", offset)
    archive.add("preRot", pre_rot)
    archive.add("inverse", inverse)
    archive.add("nnRow", nn_row)
    archive.add("nnCol", nn_col)
    archive.add("nnData", nn_data)
    archive.sparse("param", matrix, matrix != 0)
    limits = np.full((PARAMS, 2), (-np.inf, np.inf), dtype="<f4")
    archive.add("limits", limits.reshape(-1))
    archive.add("uv", uv)
    archive.add("baseIndex", base_index)
    archive.add("indices", indices)
    archive.add("base", positions)
    archive.add("weights", weights.reshape(-1))
    archive.add("jointIds", joint_ids.reshape(-1))
    pack_vectors("shapes", shape_vectors(welded), archive)
    pack_vectors("pose", corrective_vectors(welded), archive)
    archive.write(FIXTURES / "synthetic-mhr.fmr")
    return archive


# ---------------------------------------------------------------- dense reference solver


def unpack(path):
    raw = gzip.decompress(path.read_bytes())
    magic, header_size = struct.unpack_from("<4sI", raw, 0)
    assert magic == b"FMR1"
    descriptor = json.loads(raw[8 : 8 + header_size].decode())
    arrays = {}
    classes = {"u8": np.uint8, "i16": np.int16, "u16": np.uint16, "u32": np.uint32, "f32": np.float32}
    start = 8 + header_size
    for name, (kind, offset, count) in descriptor["arrays"].items():
        dtype = np.dtype(classes[kind]).newbyteorder("<")
        arrays[name] = np.frombuffer(raw, dtype=dtype, count=count, offset=start + offset)
    return descriptor, arrays


def unpack_vectors(data, key):
    ranges = data[key + "Ranges"]
    offsets = data[key + "Offsets"]
    scales = data[key + "Scales"]
    values = data[key + "Data"]
    starts = np.zeros(len(scales), dtype=np.int64)
    p = 0
    for j in range(len(scales)):
        starts[j] = p
        for i in range(int(offsets[j]), int(offsets[j + 1]), 2):
            p += int(ranges[i + 1]) - int(ranges[i])
    assert p == len(values)

    def apply(coefficients, out, start_row=0):
        for row in range(len(coefficients)):
            c = float(coefficients[row])
            if c == 0.0:
                continue
            j = row + start_row
            weight = c * float(scales[j])
            at = int(starts[j])
            for i in range(int(offsets[j]), int(offsets[j + 1]), 2):
                end = int(ranges[i + 1])
                for q in range(int(ranges[i]), end):
                    out[q] += float(values[at]) * weight
                    at += 1

    return apply


def reference_case(data, identity, parameters, expression, correctives):
    identity32 = np.asarray(identity, dtype=np.float32)
    params32 = np.asarray(parameters, dtype=np.float32)
    base = data["base"].astype(np.float64)
    apply_shapes = unpack_vectors(data, "shapes")
    apply_pose = unpack_vectors(data, "pose")
    shape = base.copy()
    apply_shapes(identity32, shape)
    if expression is not None:
        apply_shapes(np.asarray(expression, dtype=np.float64), shape, 45)

    def joint_state(params, features):
        local = np.zeros(JOINTS * 7)
        for i in range(len(data["paramData"])):
            local[int(data["paramRow"][i])] += float(data["paramData"][i]) * float(
                params[int(data["paramCol"][i])]
            )
        joints = np.zeros((JOINTS, 3))
        rots = np.zeros((JOINTS, 4))
        scales = np.zeros(JOINTS)
        feats = np.zeros(750) if features else None
        for j in range(JOINTS):
            i = j * 7
            parent = int(data["parents"][j])
            x = float(data["offset"][j * 3]) + local[i]
            y = float(data["offset"][j * 3 + 1]) + local[i + 1]
            z = float(data["offset"][j * 3 + 2]) + local[i + 2]
            ax, ay, az = local[i + 3], local[i + 4], local[i + 5]
            ar, br = math.cos(ax * 0.5), math.sin(ax * 0.5)
            ap, bp = math.cos(ay * 0.5), math.sin(ay * 0.5)
            aw, bw = math.cos(az * 0.5), math.sin(az * 0.5)
            local_q = [
                br * ap * aw - ar * bp * bw,
                ar * bp * aw + br * ap * bw,
                ar * ap * bw - br * bp * aw,
                ar * ap * aw + br * bp * bw,
            ]
            pre = [float(v) for v in data["preRot"][j * 4 : j * 4 + 4]]
            r = quat_mul(pre, local_q)
            scale = 2.0 ** local[i + 6]
            if parent < 0:
                joints[j] = [x, y, z]
                scales[j] = scale
            else:
                a, b, c, d = rots[parent]
                s = scales[parent]
                e = b * z - c * y
                f = c * x - a * z
                g = a * y - b * x
                joints[j] = [
                    joints[parent, 0] + s * (x + 2 * (d * e + b * g - c * f)),
                    joints[parent, 1] + s * (y + 2 * (d * f + c * e - a * g)),
                    joints[parent, 2] + s * (z + 2 * (d * g + a * f - b * e)),
                ]
                scales[j] = s * scale
                r = quat_mul([a, b, c, d], r)
            rots[j] = r
            if feats is not None and j > 1:
                n = (j - 2) * 6
                cx, cy, cz = math.cos(ax), math.cos(ay), math.cos(az)
                sx, sy, sz = math.sin(ax), math.sin(ay), math.sin(az)
                feats[n : n + 6] = [
                    cy * cz - 1,
                    cy * sz,
                    -sy,
                    sx * sy * cz - cx * sz,
                    cx * cz + sx * sy * sz - 1,
                    sx * cy,
                ]
        return joints, rots, scales, feats

    rest_params = np.zeros(PARAMS, dtype=np.float32)
    rest_params[130:] = params32[130:]
    rest_joints, rest_rots, rest_scales, _ = joint_state(rest_params, False)
    posed_joints, posed_rots, posed_scales, features = joint_state(params32, correctives)
    hidden = np.zeros(HIDDEN)
    if correctives:
        for i in range(len(data["nnData"])):
            hidden[int(data["nnRow"][i])] += features[int(data["nnCol"][i])] * float(data["nnData"][i])
        hidden = np.maximum(hidden, 0.0)

    def palette(joints, rots, scales):
        inv = data["inverse"].astype(np.float64)
        m = np.zeros((JOINTS, 12))
        for j in range(JOINTS):
            i = j * 8
            x, y, z = inv[i], inv[i + 1], inv[i + 2]
            a, b, c, d = rots[j]
            e = b * z - c * y
            f = c * x - a * z
            g = a * y - b * x
            s = scales[j]
            u, v, w, h = quat_mul([a, b, c, d], [inv[i + 3], inv[i + 4], inv[i + 5], inv[i + 6]])
            t = s * inv[i + 7]
            m[j] = [
                (1 - 2 * (v * v + w * w)) * t,
                2 * (u * v - w * h) * t,
                2 * (u * w + v * h) * t,
                joints[j, 0] + s * (x + 2 * (d * e + b * g - c * f)),
                2 * (u * v + w * h) * t,
                (1 - 2 * (u * u + w * w)) * t,
                2 * (v * w - u * h) * t,
                joints[j, 1] + s * (y + 2 * (d * f + c * e - a * g)),
                2 * (u * w - v * h) * t,
                2 * (v * w + u * h) * t,
                (1 - 2 * (u * u + v * v)) * t,
                joints[j, 2] + s * (z + 2 * (d * g + a * f - b * e)),
            ]
        return m

    def skin(joints, rots, scales, correctives_on):
        if correctives_on:
            corrected = shape.copy()
            apply_pose(hidden, corrected)
            source = corrected
        else:
            source = shape
        m = palette(joints, rots, scales)
        out = np.zeros_like(source)
        weights = data["weights"]
        ids = data["jointIds"]
        for v in range(0, len(source), 3):
            h = (v // 3) * 8
            x, y, z = source[v], source[v + 1], source[v + 2]
            X = Y = Z = 0.0
            for i in range(h, h + 8):
                w = float(weights[i])
                if w <= 1e-5:
                    break
                row = m[int(ids[i])]
                X += w * (row[0] * x + row[1] * y + row[2] * z + row[3])
                Y += w * (row[4] * x + row[5] * y + row[6] * z + row[7])
                Z += w * (row[8] * x + row[9] * y + row[10] * z + row[11])
            out[v], out[v + 1], out[v + 2] = X, Y, Z
        return out

    skin(rest_joints, rest_rots, rest_scales, False)
    v = skin(posed_joints, posed_rots, posed_scales, correctives)
    base_index = data["baseIndex"]
    positions = np.zeros(len(base_index) * 3, dtype=np.float32)
    for j in range(len(base_index)):
        k = int(base_index[j]) * 3
        positions[3 * j : 3 * j + 3] = v[k : k + 3] * 0.01
    joints_out = (posed_joints * 0.01).astype(np.float32)
    rots_out = posed_rots.astype(np.float32)
    scales_out = posed_scales.astype(np.float32)

    def rounded(values):
        return [float(f"{float(value):.9g}") for value in values]

    return {
        "positions": rounded(positions),
        "joints": rounded(joints_out.reshape(-1)),
        "rotations": rounded(rots_out.reshape(-1)),
        "scales": rounded(scales_out.reshape(-1)),
    }


def deterministic_cases():
    cases = []
    identity = [0.0] * 45
    params = [0.0] * PARAMS
    cases.append(
        {"name": "neutral", "identity": identity, "parameters": params, "expression": None, "correctives": True}
    )
    identity = [round(float(v), 6) for v in np.linspace(-0.8, 0.9, 45)]
    identity[0] = -1.2
    identity[1] = 1.5
    params = [0.0] * PARAMS
    params[1:6] = [1.0, -2.0, -0.11, 0.24, 0.072]
    params[139:154] = [
        0.2, 0.04, 0.09, 0.33, 0.23, 0.06, 0.06, 0.022, 0.0, 0.0, 0.36, 0.17, 0.0, 0.0, -0.043
    ]
    params[30:68] = [round(0.22 * math.sin(i * 1.7), 6) for i in range(38)]
    cases.append(
        {
            "name": "sculpted_identity",
            "identity": identity,
            "parameters": list(params),
            "expression": None,
            "correctives": True,
        }
    )
    params = [0.0] * PARAMS
    params[3:6] = [0.24, 0.072, -0.11]
    params[30:68] = [round(0.31 * math.cos(i * 0.9), 6) for i in range(38)]
    params[68:122] = [round(0.13 * math.sin(i * 0.6), 6) for i in range(54)]
    params[154:179] = [round(0.05 * math.cos(i), 6) for i in range(25)]
    cases.append(
        {
            "name": "pose_no_correctives",
            "identity": [0.0] * 45,
            "parameters": list(params),
            "expression": None,
            "correctives": False,
        }
    )
    identity = [round(0.15 * math.sin(i), 6) for i in range(45)]
    params = [0.0] * PARAMS
    params[50:68] = [round(0.4 * math.sin(i * 0.7), 6) for i in range(18)]
    params[31:50] = [round(0.3 * math.cos(i * 0.5), 6) for i in range(19)]
    expression = [round(0.2 * math.sin(i * 1.3), 6) for i in range(72)]
    cases.append(
        {
            "name": "expression",
            "identity": identity,
            "parameters": list(params),
            "expression": expression,
            "correctives": True,
        }
    )
    return cases


def main():
    archive = build_fixture()
    descriptor, data = unpack(FIXTURES / "synthetic-mhr.fmr")
    cases = []
    for case in deterministic_cases():
        result = reference_case(
            data, case["identity"], case["parameters"], case["expression"], case["correctives"]
        )
        cases.append({**case, **result})
    reference = {
        "comment": (
            "Reference vectors for fixtures/synthetic-mhr.fmr. Generated by scripts/synthetic-mhr.py: "
            "a dense float64 NumPy port of the MHR v1.2.2 solver (sparse parameter transform, FK, "
            "6D local-rotation features, sparse ReLU MLP, RLE int16 pose correctives and 8-weight LBS). "
            "Metres, expanded vertex order; rotations are xyzw quaternions."
        ),
        "tolerances": {
            "vertexMaxMM": 0.012,
            "vertexRMSMM": 0.002,
            "jointMaxMM": 0.001,
            "maxQuatError": 2e-6,
            "maxScaleError": 1e-6,
        },
        "cases": cases,
    }
    path = FIXTURES / "synthetic-mhr.reference.json"
    path.write_text(json.dumps(reference, separators=(",", ":")) + "\n")
    repo = ROOT.parents[1]
    subprocess.run(
        ["pnpm", "exec", "biome", "format", "--write", str(path.relative_to(repo))],
        cwd=repo,
        check=True,
    )
    size = (FIXTURES / "synthetic-mhr.fmr").stat().st_size
    print(f"synthetic-mhr.fmr {size} bytes, {len(cases)} reference cases {path.stat().st_size} bytes")
    print(f"arrays: {len(descriptor['arrays'])}, jointNames: {len(descriptor['jointNames'])}")
    assert size < 64 * 1024, "fixture exceeds the 64 KB CI fixture cap"
    assert archive.offset > 0


if __name__ == "__main__":
    main()
