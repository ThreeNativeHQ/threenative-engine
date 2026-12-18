import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
// Adapted from Humanoit character-maps/bake.mjs (MIT; see THIRD_PARTY_NOTICES.md).
// Both thickness and occlusion are quantized after single-precision ray
// tracing. Round intermediate operations too, including tangent transforms.
import { Worker, workerData } from "node:worker_threads";

const f = Math.fround;
const shared = (count) => new Float32Array(new SharedArrayBuffer(4 * count));
const point = (p, i) => [p[3 * i], p[3 * i + 1], p[3 * i + 2]];
const mul = (v, s) => [f(v[0] * s), f(v[1] * s), f(v[2] * s)];
const add = (a, b) => [f(a[0] + b[0]), f(a[1] + b[1]), f(a[2] + b[2])];
const cross = (a, b) => [
  f(f(a[1] * b[2]) - f(a[2] * b[1])),
  f(f(a[2] * b[0]) - f(a[0] * b[2])),
  f(f(a[0] * b[1]) - f(a[1] * b[0])),
];
const dot = (x, y, z, u, v, w) => f(f(f(x * u) + f(y * v)) + f(z * w));
const unit = ([x, y, z]) =>
  mul([x, y, z], f(1 / Math.max(f(1e-12), f(Math.sqrt(dot(x, y, z, x, y, z))))));

// Heap-order BVH. Each node stores a box and a range of packed triangles.
// One build serves every worker, with no per-ray allocations in traversal.
function build(p, triangles) {
  const count = triangles.length / 3;
  const leaves = 2 ** Math.ceil(Math.log2(Math.max(1, count / 8)));
  const boxes = shared(8 * 2 * leaves);
  const faces = shared(9 * count);
  const centres = new Float32Array(3 * count);
  const order = Uint32Array.from({ length: count }, (_, i) => i);
  for (let i = 0; i < triangles.length; i += 3) {
    const a = 3 * triangles[i];
    const b = 3 * triangles[i + 1];
    const c = 3 * triangles[i + 2];
    for (let k = 0; k < 3; k++) centres[i + k] = f(f(p[a + k] + p[b + k]) + p[c + k]) * f(1 / 3);
  }
  function split(node, start, end) {
    const box = 8 * node;
    boxes.fill(Number.POSITIVE_INFINITY, box, box + 3);
    boxes.fill(Number.NEGATIVE_INFINITY, box + 3, box + 6);
    for (let j = start; j < end; j++) {
      const i = 3 * order[j];
      const a = 3 * triangles[i];
      const b = 3 * triangles[i + 1];
      const c = 3 * triangles[i + 2];
      for (let k = 0; k < 3; k++) {
        const x = p[a + k];
        const u = f(p[b + k] - x);
        const v = f(p[c + k] - x);
        boxes[box + k] = Math.min(boxes[box + k], x, f(x + u), f(x + v));
        boxes[box + 3 + k] = Math.max(boxes[box + 3 + k], x, f(x + u), f(x + v));
        if (node >= leaves) {
          faces[9 * j + k] = x;
          faces[9 * j + 3 + k] = u;
          faces[9 * j + 6 + k] = v;
        }
      }
    }
    if (node >= leaves) {
      boxes[box + 6] = start * 9;
      boxes[box + 7] = end * 9;
      return;
    }
    const extent = (k) => f(boxes[box + 3 + k] - boxes[box + k]);
    let axis = extent(0) >= extent(1) ? 0 : 1;
    if (extent(2) > extent(axis)) axis = 2;
    order.subarray(start, end).sort((i, j) => centres[i * 3 + axis] - centres[j * 3 + axis]);
    const mid = (start + end) >>> 1;
    split(node * 2, start, mid);
    split(node * 2 + 1, mid, end);
  }
  split(1, 0, count);
  return { boxes, faces, leaves };
}

// Intersect a ray with a triangle specified by a corner and two edges.
function hit(a, i, x, y, z, dx, dy, dz, range) {
  const ux = a[i + 3];
  const uy = a[i + 4];
  const uz = a[i + 5];
  const vx = a[i + 6];
  const vy = a[i + 7];
  const vz = a[i + 8];
  const px = f(f(dy * vz) - f(dz * vy));
  const py = f(f(dz * vx) - f(dx * vz));
  const pz = f(f(dx * vy) - f(dy * vx));
  const det = dot(ux, uy, uz, px, py, pz);
  if (Math.abs(det) < f(1e-13)) return range;
  const ox = f(x - a[i]);
  const oy = f(y - a[i + 1]);
  const oz = f(z - a[i + 2]);
  const u = f(dot(ox, oy, oz, px, py, pz) / det);
  if (u < 0 || u > 1) return range;
  const qx = f(f(oy * uz) - f(oz * uy));
  const qy = f(f(oz * ux) - f(ox * uz));
  const qz = f(f(ox * uy) - f(oy * ux));
  const v = f(dot(dx, dy, dz, qx, qy, qz) / det);
  if (v < 0 || f(u + v) > 1) return range;
  const t = f(dot(vx, vy, vz, qx, qy, qz) / det);
  return t > f(0.00002) && t < range ? t : range;
}

function tracer({ boxes, faces, leaves }) {
  const stack = new Uint32Array(32);
  return function cast(start, dx, dy, dz, maxRange) {
    let range = maxRange;
    const [x, y, z] = start;
    stack[0] = 1;
    let count = 1;
    while (count) {
      const node = stack[--count];
      const i = 8 * node;
      let near = 0;
      let far = range;
      for (let axis = 0; axis < 3; axis++) {
        const d = axis === 0 ? dx : axis === 1 ? dy : dz;
        const origin = start[axis];
        const lo = boxes[i + axis];
        const hi = boxes[i + axis + 3];
        if (d === 0) {
          if (origin < lo || origin > hi) far = -1;
          continue;
        }
        const inverse = f(1 / d);
        const a = f(f(lo - origin) * inverse);
        const b = f(f(hi - origin) * inverse);
        near = Math.max(near, Math.min(a, b));
        far = Math.min(far, Math.max(a, b));
      }
      if (near > far) continue;
      if (node < leaves) {
        stack[count++] = node * 2 + 1;
        stack[count++] = node * 2;
      } else {
        for (let j = boxes[i + 6], stop = boxes[i + 7]; j < stop; j += 9)
          range = hit(faces, j, x, y, z, dx, dy, dz, range);
      }
    }
    return range;
  };
}

// Golden-angle disk projected onto each vertex's local tangent frame.
function directions(skin) {
  const count = skin ? 48 : 192;
  return Array.from({ length: count }, (_, i) => {
    const phase = f(f(2.39996323) * i);
    const t = f((i + 0.5) / count);
    const r = f((skin ? f(0.68) : 1) * f(Math.sqrt(t)));
    const h = skin ? -Math.sqrt(f(1 - f(r * r))) : Math.sqrt(f(1 - t));
    return [f(r * f(Math.cos(phase))), f(r * f(Math.sin(phase))), f(h)];
  });
}

const project = (t, b, n, d) => f(f(f(t * d[0]) + f(b * d[1])) + f(n * d[2]));
function trace({ p, normals, tree, skin, samples, out, first, stride }) {
  const depth = new Float32Array(48);
  const cast = tracer(tree);
  const range = skin ? f(0.055) : f(0.38);
  for (let i = first; i < p.length / 3; i += stride) {
    const n = unit(point(normals, i));
    const t = unit(cross(n, Math.abs(n[1]) < f(0.89) ? [0, 1, 0] : [1, 0, 0]));
    const b = cross(n, t);
    const origin = add(point(p, i), mul(n, skin ? f(-0.00012) : f(0.00026)));
    let far = 0;
    let near = 0;
    for (let k = 0; k < samples.length; k++) {
      const d = samples[k];
      const dx = project(t[0], b[0], n[0], d);
      const dy = project(t[1], b[1], n[1], d);
      const dz = project(t[2], b[2], n[2], d);
      const distance = cast(origin, dx, dy, dz, range);
      if (skin) {
        depth[k] = f(distance * -d[2]) + f(0.00012);
      } else {
        far = f(far + Math.max(0, f(1 - f(distance / range))));
        near = f(near + Math.max(0, f(1 - f(distance / f(0.028)))));
      }
    }
    if (skin) {
      // Short paths reduce the influence of outliers near thin features.
      out[2 * i + 1] = Math.round(f(255 * Math.min(1, f(depth.sort()[12] / f(0.032)))));
    } else {
      out[2 * i] = Math.round(f(255 * f(1 - f(far / samples.length))));
      out[2 * i + 1] = Math.round(f(255 * f(1 - f(near / samples.length))));
    }
  }
}

if (workerData?.task === "shade") trace(workerData);

async function probes(p, normals, tree, skin, workers, signal) {
  signal?.throwIfAborted();
  const stride = Math.min(workers, p.length / 3);
  const samples = directions(skin);
  const out = new Uint8Array(new SharedArrayBuffer((p.length / 3) * 2));
  const pool = [];
  try {
    // Interleave vertex indices to balance dense and open regions across
    // workers. Each worker writes a disjoint pair of bytes per vertex.
    await Promise.all(
      Array.from({ length: stride }, async (_, first) => {
        const worker = new Worker(new URL(import.meta.url), {
          workerData: { task: "shade", p, normals, tree, skin, samples, out, first, stride },
          execArgv: [],
        });
        pool.push(worker);
        const [code] = await once(worker, "exit", { signal });
        if (code) throw Error("Shading worker stopped.");
      }),
    );
    signal?.throwIfAborted();
    return Buffer.from(out);
  } catch (error) {
    await Promise.all(pool.map((worker) => worker.terminate()));
    signal?.throwIfAborted();
    throw error;
  }
}

const run = promisify(execFile);

async function cudaMaps(positions, normals, tree, signal) {
  const directory = await mkdtemp(join(tmpdir(), "tn-metahuman-cuda-"));
  try {
    const binary = join(directory, process.platform === "win32" ? "bake.exe" : "bake");
    const source = fileURLToPath(new URL("./bake-ray-maps.cu", import.meta.url));
    try {
      await run(
        "nvcc",
        ["-O3", "--fmad=false", "--gpu-architecture=compute_75", source, "-o", binary],
        {
          signal,
        },
      );
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
    const input = join(directory, "input");
    const output = join(directory, "output");
    const header = Buffer.alloc(12);
    header.writeUInt32LE(positions.length / 3);
    header.writeUInt32LE(tree.leaves, 4);
    header.writeUInt32LE(tree.faces.length, 8);
    const samples = Float32Array.from([...directions(false), ...directions(true)].flat());
    const bytes = (view) => Buffer.from(view.buffer, view.byteOffset, view.byteLength);
    await writeFile(
      input,
      Buffer.concat([header, ...[positions, normals, samples, tree.boxes, tree.faces].map(bytes)]),
      { signal },
    );
    try {
      await run(binary, [input, output], { signal });
    } catch (error) {
      if (error.code === 77) return null;
      throw error;
    }
    const maps = await readFile(output, { signal });
    const size = (positions.length / 3) * 2;
    if (maps.length !== 2 * size) throw new Error("CUDA bake returned incomplete maps");
    return { ao: maps.subarray(0, size), skin: maps.subarray(size), backend: "cuda" };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Bake two byte channels per vertex, using positions and normals in metres. */
export async function bakeRayMaps(
  { positions, normals, triangles },
  { backend = "auto", workers = Math.min(6, availableParallelism()), signal } = {},
) {
  signal?.throwIfAborted();
  if (
    !(positions instanceof Float32Array) ||
    positions.length === 0 ||
    positions.length % 3 !== 0 ||
    positions.length > 3_000_000 ||
    !positions.every((coordinate) => Math.abs(coordinate) <= 1000)
  ) {
    throw new Error("Invalid ray-map vertex positions");
  }
  if (
    !(normals instanceof Float32Array) ||
    normals.length !== positions.length ||
    !normals.every((coordinate) => Math.abs(coordinate) <= 2)
  ) {
    throw new Error("Invalid ray-map normals");
  }
  for (let i = 0; i < normals.length; i += 3) {
    if (Math.hypot(normals[i], normals[i + 1], normals[i + 2]) < 1e-6) {
      throw new Error("Invalid zero-length ray-map normal");
    }
  }
  if (
    !(triangles instanceof Uint32Array) ||
    triangles.length === 0 ||
    triangles.length % 3 !== 0 ||
    triangles.length > 1_800_000 ||
    !triangles.every((index) => index < positions.length / 3)
  ) {
    throw new Error("Invalid ray-map triangle indices");
  }
  if (
    !["auto", "cpu", "cuda"].includes(backend) ||
    !Number.isInteger(workers) ||
    workers < 1 ||
    workers > 32
  ) {
    throw new Error("Invalid ray-map backend or worker count");
  }
  const tree = build(positions, triangles);
  if (backend !== "cpu") {
    const maps = await cudaMaps(positions, normals, tree, signal);
    if (maps !== null) return maps;
    if (backend === "cuda") throw new Error("CUDA ray-map device or compiler unavailable");
  }
  const ao = await probes(positions, normals, tree, false, workers, signal);
  const skin = await probes(positions, normals, tree, true, workers, signal);
  return { ao, skin, backend: "cpu" };
}
