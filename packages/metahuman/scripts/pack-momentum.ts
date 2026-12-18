// FMR1 conversion follows Humanoit scripts/body/pack.py at 577032e.
// Copyright (c) 2026 Avetis Zakharyan and Humanoit contributors. MIT.
import { closeSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { type IMomentumArchive, packMomentumArchiveBytes } from "../src/body/momentum/archive.js";

const SHAPE_MIN_STEP_CM = 2.5e-5;
const POSE_MIN_STEP_CM = 1.5e-5;
const SOLE_POSE_MIN_STEP_CM = 8e-6;
const PARAMETER_COUNT = 204;
const JOINT_COUNT = 127;

interface IVectorTable {
  readonly scales: Float32Array;
  readonly offsets: Uint32Array;
  readonly ranges: Uint32Array;
  readonly data: Int16Array;
  readonly maxErrorCM: number;
}

function deformationDirections(
  path: string,
  rowCount: number,
  vertexCount: number,
  minimumStep: number,
  sole: readonly number[] = [],
): IVectorTable {
  const row = new Float32Array(vertexCount * 3);
  if (statSync(path).size !== rowCount * row.byteLength)
    throw new Error(`Direction table width or row count does not match ${path}`);
  const scales = new Float32Array(rowCount);
  const offsets = new Uint32Array(rowCount + 1);
  const ranges: number[] = [];
  const chunks: Int16Array[] = [];
  let size = 0;
  let maxErrorCM = 0;
  const fd = openSync(path, "r");
  try {
    const bytes = new Uint8Array(row.buffer);
    const quantized = new Int16Array(row.length);
    for (let i = 0; i < rowCount; i += 1) {
      let read = 0;
      while (read < bytes.length) {
        const n = readSync(fd, bytes, read, bytes.length - read, null);
        if (n === 0) throw new Error(`Truncated deformation direction in ${path}`);
        read += n;
      }
      let maximum = 0;
      for (const value of row) maximum = Math.max(maximum, Math.abs(value));
      if (!Number.isFinite(maximum)) throw new Error(`Non-finite deformation in ${path} row ${i}`);
      // A smaller step on sole-affecting rows preserves the measured pelvic balance.
      const stepFloor = sole.some((at) => Math.abs(row[at + 1] as number) > minimumStep / 2)
        ? SOLE_POSE_MIN_STEP_CM
        : minimumStep;
      const step = Math.fround(Math.max(maximum / 32766, stepFloor));
      scales[i] = step;
      for (const [j, value] of row.entries()) {
        const rounded = Math.sign(value) * Math.round(Math.abs(value) / step);
        quantized[j] = rounded;
        maxErrorCM = Math.max(maxErrorCM, Math.abs(value - rounded * step));
      }

      let start = -1;
      let end = -1;
      for (let j = 0; j < row.length; j += 3) {
        if (!(quantized[j] || quantized[j + 1] || quantized[j + 2])) continue;
        // One zero vertex costs less than an extra pair of range endpoints.
        if (j - end > 3 && start >= 0) {
          ranges.push(start, end);
          chunks.push(quantized.slice(start, end));
          size += end - start;
          start = -1;
        }
        if (start < 0) start = j;
        end = j + 3;
      }
      if (start >= 0) {
        ranges.push(start, end);
        chunks.push(quantized.slice(start, end));
        size += end - start;
      }
      offsets[i + 1] = ranges.length;
    }
  } finally {
    closeSync(fd);
  }
  const data = new Int16Array(size);
  let at = 0;
  for (const chunk of chunks) {
    data.set(chunk, at);
    at += chunk.length;
  }
  return { scales, offsets, ranges: Uint32Array.from(ranges), data, maxErrorCM };
}

function pack(source: string, out: string): void {
  const { jointNames, parameterNames } = JSON.parse(
    readFileSync(join(source, "names.json"), "utf8"),
  ) as { jointNames: string[]; parameterNames: string[] };
  const floats = (name: string) => {
    const bytes = Uint8Array.from(readFileSync(join(source, name)));
    return new Float32Array(bytes.buffer);
  };
  const integers = (name: string, inclusiveMin: number, exclusiveMax: number) => {
    const bytes = Uint8Array.from(readFileSync(join(source, name)));
    const values = new Int32Array(bytes.buffer);
    if (values.some((value) => value < inclusiveMin || value >= exclusiveMax))
      throw new Error(`Invalid index in ${name}`);
    return values;
  };

  const transform = floats("parameter_transform");
  const rows = JOINT_COUNT * 7;
  if (transform.length !== rows * parameterNames.length)
    throw new Error("Unexpected parameter transform dimensions");
  const paramRow: number[] = [];
  const paramCol: number[] = [];
  const paramData: number[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < PARAMETER_COUNT; col += 1) {
      const value = transform[row * parameterNames.length + col] as number;
      if (value === 0) continue;
      if (!Number.isFinite(value)) throw new Error("Non-finite parameter transform");
      paramRow.push(row);
      paramCol.push(col);
      paramData.push(value);
    }
  }

  const min = floats("limit_min");
  const max = floats("limit_max");
  const limited = integers("limit_parameter_index", 0, PARAMETER_COUNT);
  if (min.length !== limited.length || max.length !== limited.length)
    throw new Error("Unexpected parameter limit dimensions");
  const limits = Float32Array.from({ length: PARAMETER_COUNT * 2 }, (_, i) =>
    i % 2 === 0 ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
  );
  for (const [i, parameter] of limited.entries()) {
    limits[parameter * 2] = min[i] as number;
    limits[parameter * 2 + 1] = max[i] as number;
  }

  const base = floats("base_shape");
  const uv = floats("texcoords");
  const faces = integers("faces", 0, base.length / 3);
  const uvFaces = integers("texcoord_faces", 0, uv.length / 2);
  if (faces.length !== uvFaces.length) throw new Error("UV faces do not match welded faces");
  const remap = new Int32Array(uv.length / 2).fill(-1);
  for (const [i, seam] of uvFaces.entries()) {
    const welded = faces[i] as number;
    const previous = remap[seam];
    if (previous !== -1 && previous !== welded)
      throw new Error("UV vertices must map to exactly one welded vertex");
    remap[seam] = welded;
  }
  if (remap.includes(-1)) throw new Error("UV remap is missing vertices");

  const nnData = floats("0.sparse_weight");
  const activation = integers("0.sparse_indices", 0, 3000);
  if (activation.length !== nnData.length * 2)
    throw new Error("Unexpected sparse activation dimensions");
  const shape = deformationDirections(
    join(source, "shape_vectors"),
    117,
    base.length / 3,
    SHAPE_MIN_STEP_CM,
  );
  let floor = Number.POSITIVE_INFINITY;
  for (let i = 1; i < base.length; i += 3) floor = Math.min(floor, base[i] as number);
  const sole: number[] = [];
  // Match the evaluator's support vertices used for pelvis balancing.
  for (let i = 1; i < base.length; i += 3) if ((base[i] as number) < 2) sole.push(i - 1);
  const pose = deformationDirections(
    join(source, "corrective_blendshapes"),
    3000,
    base.length / 3,
    POSE_MIN_STEP_CM,
    sole,
  );
  const archive: IMomentumArchive = {
    source: "MHR v1.2.2, LOD 0",
    jointNames,
    parameterNames: parameterNames.slice(0, PARAMETER_COUNT),
    parents: Int16Array.from(integers("joint_parents", -1, JOINT_COUNT)),
    offset: floats("joint_offsets"),
    preRot: floats("joint_prerotations"),
    inverse: floats("inverse_bind_pose"),
    nnRow: Uint16Array.from(activation.subarray(0, nnData.length)),
    nnCol: Uint16Array.from(activation.subarray(nnData.length)),
    nnData,
    paramRow: Uint16Array.from(paramRow),
    paramCol: Uint16Array.from(paramCol),
    paramData: Float32Array.from(paramData),
    limits,
    uv,
    baseIndex: Uint32Array.from(remap),
    indices: Uint32Array.from(uvFaces),
    base,
    weights: floats("skin_weights"),
    jointIds: Uint8Array.from(integers("skin_indices", 0, JOINT_COUNT)),
    shapesScales: shape.scales,
    shapesOffsets: shape.offsets,
    shapesRanges: shape.ranges,
    shapesData: shape.data,
    poseScales: pose.scales,
    poseOffsets: pose.offsets,
    poseRanges: pose.ranges,
    poseData: pose.data,
  };
  const packed = gzipSync(packMomentumArchiveBytes(archive, true), { level: 9 });
  writeFileSync(out, packed);
  console.log(
    `Maximum source-component quantization error in cm: shape ${shape.maxErrorCM}, pose ${pose.maxErrorCM}`,
  );
}

const [source, out] = process.argv.slice(2);
if (!source || !out) throw new Error("Expected interchange directory and FMR1 destination");
pack(source, out);
