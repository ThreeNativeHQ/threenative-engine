# Adapted from Humanoit (MIT; see THIRD_PARTY_NOTICES.md).
"""Build Humanoit's FACE v1 from a fixed set of locally verified data files.

The two DNA layer directories and geometry are network byte order. PCA and
generation records use little endian. Only the LOD 0 regions used by the
editor are read. No native code or scripts from the input cache are loaded.
"""
import hashlib
import io
import json
import struct
import sys

import numpy as np


class Cursor:
    def __init__(self, data, order="<"):
        self.data = data
        self.order = order
        self.at = 0

    def number(self, kind="I"):
        fmt = struct.Struct(self.order + kind)
        result, = fmt.unpack_from(self.data, self.at)
        self.at += fmt.size
        return result

    def vector(self, kind="f4", count=None):
        length = self.number() if count is None else count
        values = np.frombuffer(self.data, self.order + kind, length, self.at)
        self.at += values.nbytes
        return values.astype(kind, copy=False)

    def name(self):
        return self.vector("u1").tobytes().decode("utf-8")

    def names(self):
        return [self.name() for _ in range(self.number())]

    def columns(self, n=3):
        return np.column_stack([self.vector() for _ in range(n)])


def layers(data):
    table = struct.Struct(">4sIII")
    records, = struct.unpack_from(">I", data, 7)
    if data[:3] != b"DNA" or records > 16:
        raise ValueError("Unexpected DNA directory")
    result = {}
    for i in range(records):
        label, _, pos, size = table.unpack_from(data, 11+i*table.size)
        result[label.decode()] = Cursor(memoryview(data)[pos:pos+size], ">")
    return result


class FaceMesh:
    def __init__(self, src):
        self.xyz = src.columns()
        self.tex = src.columns(2)
        src.columns()  # normal
        self.vertices = src.vector("u4")
        self.texture_ids = src.vector("u4")
        src.vector("u4")  # normal indices
        self.polygons = [src.vector("u4") for _ in range(src.number())]
        src.number("H")  # maximum influences
        self.skin = [(src.vector(), src.vector("u2")) for _ in range(src.number())]

    def triangles(self):
        for face in self.polygons:
            for i in range(2, len(face)):
                yield (face[0], face[i-1], face[i])

    def uv_by_vertex(self):
        result = np.zeros((len(self.xyz), 2), "f4")
        result[self.vertices] = self.tex[self.texture_ids]
        return result

    def split_uv(self, save, prefix):
        # Lexicographic vertex/UV pairs retain both sides of a UV seam.
        pairs = np.column_stack((self.vertices, self.texture_ids))
        unique, layout = np.unique(pairs, return_inverse=True, axis=0)
        save(prefix+"Faces", layout.ravel()[list(self.triangles())], "u2")
        save(prefix+"Vertex", unique[:, 0], "u2")
        save(prefix+"UV", self.tex[unique[:, 1]])


def read_face(data):
    dna = layers(data)
    definition = dna["defn"]
    for _ in range(4):
        definition.vector("u2")
        for _ in range(definition.number()):
            definition.vector("u2")
    _, controls, names, _, _, parts = (definition.names() for _ in range(6))
    definition.vector("u2")
    definition.vector("u2")
    parents = definition.vector("u2")
    rest = np.column_stack((definition.columns(), definition.columns(), np.ones((len(names), 3))))
    geometry = dna["geom"]
    required = ("head", "teeth", "eyeLeft", "eyeRight", "eyelashes")
    found = {}
    if geometry.number() != len(parts):
        raise ValueError("Face mesh count")
    for part in parts:
        size = geometry.number()
        end = geometry.at+size
        label, _, lod = part.partition("_lod")
        if label in required and lod == "0_mesh":
            found[label] = FaceMesh(geometry)
        geometry.at = end
        if len(found) == len(required):
            break
    meshes = [found[label] for label in required]
    return controls, names, meshes, (dna["bhvr"], parents, rest)


def register(head, body):
    """Match the shared vertices above the neck and reject outlier rows."""
    geometry = layers(body)["geom"]
    geometry.at = 8
    target = geometry.columns()[:len(head)]
    source = np.column_stack((head, np.ones(len(head))))
    samples = np.flatnonzero(head[:, 1] > 138)
    for _ in range(3):
        fit, *_ = np.linalg.lstsq(source[samples], target[samples], rcond=None)
        errors = source[samples] @ fit - target[samples]
        samples = samples[np.sum(errors**2, axis=1) < 0.03**2]
    return fit.T


def canonical_rotations(values):
    """Remove sub-nanoradian noise after composing the full hierarchy."""
    if not np.isfinite(values).all():
        raise ValueError("Invalid bind rotation")
    # A quarter turn has entries close to zero. Even float32 retains the
    # differences between math libraries there, including the sign of zero.
    rounded = np.rint(values * 1e9) / 1e9
    rounded[rounded == 0] = 0
    return rounded


def rig_tables(save, controls, src, parents, rest):
    correctives = src.number("H")
    # Skip GUI-to-control map. The editor consumes raw controls.
    for kind in ("u2", "u2", "f4", "f4", "f4", "f4"):
        src.vector(kind)
    driver = [src.vector(kind) for kind in ("u2", "u2", "f4")]
    channels = src.number("H")
    src.number("H")  # group input count excludes some neck channels
    count = len(controls)+correctives
    response = np.zeros((count, channels), dtype="f4")
    for _ in range(src.number()):
        rows = src.vector("u2")[0]
        cols = src.vector("u2")
        ids = src.vector("u2")
        block = src.vector().reshape(len(ids), len(cols))
        src.vector("u2")
        active = cols < count
        response.T[np.ix_(ids[:rows], cols[active])] += block[:rows, active]
    # Sparse control-to-joint rows. The trailing neck controls are unused.
    i, j = np.nonzero(response)
    save("jointControlOffsets", np.searchsorted(i, np.arange(count+1)), "u4")
    save("jointChannels", j, "u2")
    save("jointValues", response[i, j])
    for name, values in zip(("psdRows", "psdCols", "psdValues"), driver):
        save(name, values, "f4" if name == "psdValues" else "u2")
    save("parents", parents, "u2")
    save("bindLocal", rest)
    # Compose local XYZ rotations as unit quaternions. Multiplication order
    # matters for the last bit of the serialized float32 bind transform.
    angles = np.deg2rad(rest[:, 3:6])/2
    sx, sy, sz = np.sin(angles).T
    cx, cy, cz = np.cos(angles).T
    x = cz*(cy*sx)-sz*(sy*cx)
    y = cz*(sy*cx)+sz*(cy*sx)
    z = sz*(cx*cy)-cz*(sx*sy)
    w = cz*(cx*cy)+sz*(sx*sy)
    orientation = np.column_stack((
        x*x-y*y-z*z+w*w, 2*(x*y-z*w), 2*(x*z+y*w),
        2*(x*y+z*w), y*y-x*x-z*z+w*w, 2*(y*z-x*w),
        2*(x*z-y*w), 2*(y*z+x*w), -x*x-y*y+z*z+w*w
    )).reshape(-1, 3, 3)
    origins = rest[:, :3].copy()
    for k, parent in enumerate(parents):
        if k:
            origins[k] = origins[parent] + orientation[parent].dot(origins[k])
            orientation[k] = orientation[parent].dot(orientation[k])
    save("bindRot", canonical_rotations(orientation))
    save("bindOrigin", origins)


def components(data):
    """Read the column-major neutral surface and regional principal components."""
    src = Cursor(data)
    if (src.number(), src.number()) != (0x88770001, 1):
        raise ValueError("Unknown calibration format")

    def block(kind="f4"):
        width, count = src.number(), src.number()
        return src.vector(kind, width*count).reshape(count, width)

    patches = {}
    count = src.number()
    reference = block()
    for _ in range(count):
        label = src.name()
        vectors = block()
        vertices = block("u4").ravel()
        blend = block().ravel()
        for _ in range(src.number("Q")):
            src.name()
        patches[label] = (vertices, blend, vectors.reshape(len(vectors), -1, 3))
    return reference, patches


def variants(data, offset, size):
    _, groups = components(data)
    indices, _, rows = groups["full"]
    ordered = np.argsort(indices)
    positions = np.searchsorted(indices[ordered], np.arange(offset, offset+size))
    if not np.array_equal(indices[ordered[positions]], np.arange(offset, offset+size)):
        raise ValueError("Missing vertex variants")
    return rows[:, ordered[positions]]


def write_identity(save, neutral, regions):
    metadata = []
    for key, (index, weights, modes) in regions.items():
        limit = np.max(np.abs(modes), axis=(1, 2))
        steps = np.where(limit > 1e-13, limit/8191, np.float32(1))
        save(key+"Ids", index, "u2")
        save(key+"Weights", weights)
        save(key+"Pca", np.round(modes/steps.reshape(-1, 1, 1)), "i2")
        save(key+"PcaScale", steps)
        metadata.append(dict(id=key, modes=len(modes),
                             origin=np.mean(neutral[index], axis=0, dtype=np.float64).tolist()))
    return metadata


def relief(save, mesh, data, mask):
    _, groups = components(data)
    indices, _, patterns = groups["full"]
    # Store relief relative to the mean, using a separate scale at each axis.
    ids = indices-870
    common = np.mean(patterns, axis=0)
    delta = patterns-common
    units = np.maximum(np.max(np.abs(delta), axis=0)/127, 1e-10)
    save("reliefIds", ids, "u2")
    save("reliefBase", common)
    save("reliefUnit", units)
    save("reliefVariants", 128+np.round(delta/units), "u1")
    mask = dict(mask)
    save("reliefMask", [mask[int(i)] for i in ids])
    # An edge with one incident quad marks a pinned border vertex. Store
    # sorted one-rings only for vertices free to move during smoothing.
    quads = mesh.vertices[np.array(mesh.polygons)]
    pairs = np.column_stack((quads.ravel(), np.roll(quads, 1, axis=1).ravel()))
    edges, counts = np.unique(np.sort(pairs, axis=1), axis=0, return_counts=True)
    border = np.unique(edges[counts == 1])
    directed = np.vstack((edges, edges[:, ::-1]))
    directed = directed[~np.isin(directed[:, 0], border)]
    a, b = directed[np.lexsort((directed[:, 1], directed[:, 0]))].T
    save("reliefIndex", b, "u2")
    save("reliefRow", np.searchsorted(a, np.arange(len(mesh.xyz)+1)), "u4")
    return len(patterns)


def lash_rows(indices, uv):
    # Equal UV coordinates occur on real ribbons. Use vertex ID as an
    # explicit tie breaker independent of the CPU's sorting implementation.
    columns = indices[np.lexsort((indices, uv[indices, 0]))].reshape(2, -1)
    return np.stack([c[np.lexsort((c, uv[c, 1]))] for c in columns], axis=1)


def attach_lashes(save, head, mesh, data):
    """Bind each lash ribbon to its root driver set and orient root to tip."""
    stream = Cursor(data)

    def vertices(label):
        marker = label.encode()+b"_lod0_mesh"
        stream.at = data.rindex(marker)+len(marker)
        if (stream.number("B"), stream.number(), stream.number()) != (1, 1, 3):
            raise ValueError("Missing generation surface")
        return stream.vector("f4", 3*stream.number()).reshape(-1, 3)

    offsets = head.astype(np.float64)-vertices("head")
    positions = vertices("eyelashes").copy()
    # Version 1, two absent references, followed by the 211 ribbon records.
    signature = struct.pack("<I2xQ", 1, 211)
    stream.at = data.index(signature)+len(signature)
    ribbons = []
    for _ in range(211):
        if stream.number() != 1 or stream.number("B") != 1:
            raise ValueError("Invalid ribbon record")
        strip = stream.vector("u4", stream.number("Q"))
        for _ in range(2):
            stream.vector("f4", stream.number()*stream.number())  # unused transform
        driver = stream.vector("u4", stream.number("Q"))
        ribbons.append((np.sort(strip), driver))
    ribbons.sort(key=lambda entry: entry[0][0])
    uv = mesh.uv_by_vertex()
    strips, drivers, upper = [], [], []
    for indices, roots in ribbons:
        # A strip's two columns have equal length. Compare endpoint distances
        # to the head to find which row belongs to the eyelid.
        rows = lash_rows(indices, uv)
        ends = mesh.xyz[rows[[0, -1]]].mean(axis=1)
        distance = (np.sum((head[None]-ends[:, None])**2, axis=2)).min(axis=1)
        if distance[0] > distance[1]:
            rows = rows[::-1]
        upper.append(mesh.xyz[rows[0], 1].mean() > 149.1)
        strips.append(rows)
        drivers.append(roots)
        positions[indices] += offsets[roots].mean(axis=0)
    save("strips", np.vstack(strips), "u2")
    save("stripCounts", list(map(len, strips)), "u1")
    save("stripTop", upper, "u1")
    save("rootIds", np.concatenate(drivers), "u2")
    save("rootOffsets", np.cumsum([0, *map(len, drivers)]), "u2")
    save("assetLashes", positions)


def encode(load):
    """Write table offsets relative to the aligned end of the JSON header."""
    info = {}
    body = io.BytesIO()

    def save(name, values, kind="f4"):
        data = np.asarray(values, dtype="<"+kind)
        body.write(bytes(-body.tell() % 4))
        info[name] = [kind, body.tell(), data.size]
        body.write(data.tobytes())

    def config(name):
        return json.loads(load(name+".json"))

    controls, names, meshes, rig = read_face(load("SKM_Face.dna"))
    head, teeth, left, right, lashes = meshes
    save("fit", register(head.xyz, load("body_model.dna")))
    save("native", np.vstack([m.xyz for m in meshes]))
    neutral, regions = components(load("geo_and_bindpose.pca"))
    save("mean", neutral)
    masks = config("masks_face")
    weights = np.ones(len(head.xyz))
    for vertex, fraction in masks["body_blend2"]:
        weights[vertex] = 1.0 - 0.62*fraction
    for vertex, _ in masks["neck_seam"]:
        weights[vertex] = 0
    height = np.clip((head.xyz[:, 1]-131.7)/6.3, 0, 1)
    save("mask", weights*height*height*(3-2*height))
    save("mirror", config("symmetry")["symmetry"], "u2")
    for name, mesh in (("teethFaces", teeth), ("eyeLeftFaces", left), ("eyeRightFaces", right)):
        save(name, mesh.vertices[list(mesh.triangles())], "u2")
    save("toothUV", teeth.uv_by_vertex())
    lashes.split_uv(save, "lashAtlas")
    tables = variants(load("eyelashes_variants.binary"), 31917, len(lashes.xyz))
    save("lashModes", tables)
    save("lashModesScale", np.ones(len(tables)))
    attach_lashes(save, head.xyz, lashes, load("asset_generation.binary"))
    influence, joint = zip(*(pair for mesh in meshes for pair in mesh.skin))
    save("skinOffsets", np.cumsum([0, *map(len, joint)]), "u4")
    save("skinIds", np.concatenate(joint), "u2")
    save("skinWeights", np.concatenate(influence))
    rig_tables(save, controls, *rig)
    patches = write_identity(save, neutral, regions)
    count = relief(save, head, load("hf_variants.binary"), masks["delta_mush"])
    markers = {name: record["vID"] for name, record in config("landmarks_config").items()}
    points = {}
    for name, entry in config("face_landmarks").items():
        if name.startswith("pt_tooth") or entry.get("mesh", "head_lod0_mesh") != "head_lod0_mesh":
            continue
        if "vID" in entry:
            points[name] = entry["vID"]
    meta = dict(version=1, tables=info, patches=patches, bounds=config("bounds_config"),
                raw=[s.rsplit(".", 1)[-1] for s in controls[:251]], jointNames=names,
                channelNames=controls, markers=markers, points=points, library={}, reliefCount=count)
    header = json.dumps(meta, separators=(",", ":"), allow_nan=False).encode()
    return struct.pack("<4sI", b"FACE", len(header))+header+bytes(-len(header) % 4)+body.getvalue()


def build(inputs):
    def load(name):
        path, size, digest = inputs[name]
        with open(path, "rb") as file:
            data = file.read(size+1)
        if len(data) != size or hashlib.sha256(data).hexdigest() != digest:
            raise ValueError("Input failed verification: "+name)
        return data

    # Companion checks the entire payload before using its own pinned
    # compressor. System zlib versions may produce different streams.
    sys.stdout.buffer.write(encode(load))


if __name__ == "__main__":
    build(json.load(sys.stdin.buffer))
