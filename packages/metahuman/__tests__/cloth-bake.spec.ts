import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BoxGeometry } from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditCloth, bakeClothFile } from "../scripts/cloth-bake/bake.js";
import { bakeClothMotion, readDrape } from "../src/clothing/bake/index.js";
import { type IPleatItem, applyKnifePleats, pleatedMesh } from "../src/clothing/patterns/index.js";
import { bakeTailoredGarment } from "../src/clothing/tailored/bake.js";

const native = fileURLToPath(new URL("../cpp/cloth-bake/", import.meta.url));
const nvcc = process.env.CUDACXX ?? "/opt/cuda/bin/nvcc";
const triangle = Uint32Array.of(0, 1, 2);
const cut = Float32Array.of(0, 1, 0, 0.3, 1, 0, 0, 1.3, 0);
const mesh = (geometry: BoxGeometry) => ({
  positions: Float32Array.from(geometry.getAttribute("position").array),
  triangles: Uint32Array.from(geometry.index?.array ?? []),
});
const wearer = mesh(new BoxGeometry(0.16, 0.7, 0.09).translate(0, 1, 0));

let temp: string;
let cpu: string;
let cuda: string;
const cudaArch = existsSync(nvcc)
  ? (() => {
      try {
        return execFileSync("nvidia-smi", ["--query-gpu=compute_cap", "--format=csv,noheader"], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        })
          .trim()
          .split("\n")
          .map((arch) => arch.replace(".", ""))
          .join(";");
      } catch {
        return "";
      }
    })()
  : "";

function build(name: string, flags: string[]) {
  const output = join(temp, name);
  execFileSync("cmake", ["-S", native, "-B", output, ...flags], { stdio: "pipe" });
  execFileSync("cmake", ["--build", output, "--parallel", "6", "--config", "Release"], {
    stdio: "pipe",
  });
  return join(output, process.platform === "win32" ? "Release/tn_cloth_bake.exe" : "tn_cloth_bake");
}

beforeAll(() => {
  temp = mkdtempSync(join(tmpdir(), "tn-cloth-"));
  cpu = build("cpu", ["-DCMAKE_BUILD_TYPE=Release"]);
  if (cudaArch) {
    cuda = build("cuda", [
      "-DCMAKE_BUILD_TYPE=Release",
      "-DTN_ENABLE_CLOTH_BAKE_CUDA=ON",
      `-DCMAKE_CUDA_COMPILER=${nvcc}`,
      `-DCMAKE_CUDA_ARCHITECTURES=${cudaArch}`,
    ]);
  }
}, 120_000);
afterAll(() => {
  if (temp) rmSync(temp, { recursive: true, force: true });
});

function query(
  executable: string,
  backend: string,
  body: typeof wearer,
  positions: Float32Array,
  faces: Uint32Array,
  env = process.env,
) {
  const record = [
    body.positions.length / 3,
    body.triangles.length / 3,
    positions.length / 3,
    faces.length / 3,
    ...body.positions,
    ...body.triangles,
    ...positions,
    ...faces,
  ].join(" ");
  return execFileSync(executable, [backend, "--detail"], { input: record, env, encoding: "utf8" })
    .trim()
    .split("\n")
    .map((line) => line.split(" ").map(Number));
}

function contact(positions: Float32Array, faces: Uint32Array, body = wearer) {
  return auditCloth(cpu, body, { positions, triangles: faces });
}

describe("cloth BVH", () => {
  const body = mesh(new BoxGeometry(2, 2, 1, 16, 16).translate(0, 0, -0.5));
  const points = Float32Array.from({ length: 2997 }, (_, i) => {
    const z = Math.floor(i / 9) % 2 === 0 ? -0.3 : 0.3;
    return [0.17, 0.11, 0.2, 0.23, 0.19, z, 0.31, 0.29, 0.4][i % 9] ?? 0;
  });
  const faces = Uint32Array.from({ length: points.length / 3 }, (_, i) => i);

  it("finds signed points and Möller–Trumbore crossings in a threaded batch", () => {
    const [summary, positive, negative] = query(cpu, "cpu", body, points, faces);
    expect(summary?.[0]).toBeCloseTo(-0.3, 6);
    expect(summary?.[1]).toBe(167);
    expect(positive?.[0]).toBeCloseTo(0.2, 6);
    expect(positive?.slice(1, 4)).toEqual([expect.closeTo(0.17, 6), expect.closeTo(0.11, 6), 0]);
    expect(negative?.[0]).toBeCloseTo(-0.3, 6);
    expect(negative?.slice(4)).toEqual([
      expect.closeTo(0, 6),
      expect.closeTo(0, 6),
      expect.closeTo(1, 6),
    ]);
  });

  it.skipIf(!cudaArch)("matches the CUDA kernel and uses CPU when CUDA devices are hidden", () => {
    const reference = query(cpu, "cpu", body, points, faces);
    const gpu = query(cuda, "cuda", body, points, faces);
    expect(gpu).toHaveLength(reference.length);
    expect(gpu[0]?.[1]).toBe(reference[0]?.[1]);
    gpu.forEach((row, i) =>
      row.forEach((value, j) => {
        expect(value).toBeCloseTo(reference[i]?.[j] ?? Number.NaN, 6);
      }),
    );
    expect(
      query(cuda, "auto", body, points, faces, { ...process.env, CUDA_VISIBLE_DEVICES: "" }),
    ).toEqual(reference);
  });
});

function garmentCut(garment: "knitCrew" | "hoodie" | "pleated skirt") {
  if (garment === "pleated skirt") {
    const skirt = applyKnifePleats<IPleatItem>({ type: "skirt" }).pattern;
    if (!skirt) throw new Error("Missing pleated cut");
    const pleats = pleatedMesh(skirt);
    expect(pleats.creases?.length).toBeGreaterThan(0);
    return { positions: pleats.positions, triangles: pleats.indices };
  }

  const parts = bakeTailoredGarment(garment).parts;
  let vertex = 0;
  return {
    positions: Float32Array.from(parts.flatMap((part) => Array.from(part.positions))),
    triangles: Uint32Array.from(
      parts.flatMap((part) => {
        const indices = Array.from(part.triangles, (index) => index + vertex);
        vertex += part.positions.length / 3;
        return indices;
      }),
    ),
  };
}

describe("cloth motion bake", () => {
  it.each(["knitCrew", "hoodie", "pleated skirt"] as const)(
    "certifies %s over 50 keys after packing",
    (garment) => {
      const { positions, triangles } = garmentCut(garment);
      const bodyY = { knitCrew: 1.2, hoodie: 1.34, "pleated skirt": 0.87 }[garment];
      const body = mesh(new BoxGeometry(0.12, 0.2, 0.08).translate(0, bodyY, 0));
      const poses = Array.from({ length: 50 }, (_, key) =>
        positions.map((value, i) =>
          i % 3 === 0
            ? value + (0.004 + 0.006 * value) * Math.sin((key / 50) * 2 * Math.PI)
            : value,
        ),
      );
      const solved = poses.map((pose, key) =>
        pose.map((value, i) =>
          i % 3 === 1 ? value + 0.001234 * Math.cos((key / 50) * 2 * Math.PI) : value,
        ),
      );
      const bodyKeys = poses.map((_, key) =>
        body.positions.map((value, i) =>
          i % 3 === 0 ? value + 0.002 * Math.sin((key / 50) * 2 * Math.PI) : value,
        ),
      );
      const asArrays = (keys: Float32Array[]) => keys.map((key) => Array.from(key));
      const packed = bakeClothFile(
        cpu,
        JSON.stringify({
          poses: asArrays(poses),
          solved: asArrays(solved),
          body: asArrays(bodyKeys),
          triangles: Array.from(triangles),
          bodyTriangles: Array.from(body.triangles),
        }),
      );
      expect(packed.byteLength).toBe(50 * positions.length * 2);
      const key = Int16Array.from(positions, (_, i) => packed.readInt16LE(i * 2));
      expect(key[1]).toBe(123);
      expect(packed.readInt16LE((25 * positions.length + 1) * 2)).toBe(-123);
      const replay = readDrape(poses[0] as Float32Array, key);
      expect(replay[1]).toBeCloseTo(solved[0]?.[1] ?? Number.NaN, 5);
    },
    60_000,
  );

  it("rejects a mid-key collapse even though the stored keys have equal signed area", () => {
    const a = Float32Array.of(0, 0, 0, 0.1, 0, 0, 0, 0.1, 0);
    const b = a.map((x) => -x);
    expect(() =>
      bakeClothMotion({
        poses: [a, a],
        solved: [a, b],
        triangles: triangle,
        contact: (positions, faces) => contact(positions, faces),
      }),
    ).toThrow(/swept fold/);
  });

  it("rejects a crossing and a fully enclosed triangle with zero crossings", () => {
    const crossing = Float32Array.of(-0.2, 1, 0, 0.2, 1, 0, 0.2, 1, 0.2);
    expect(() =>
      bakeClothMotion({
        poses: [crossing],
        solved: [crossing],
        triangles: triangle,
        contact: (positions, faces) => contact(positions, faces),
      }),
    ).toThrow(/crossing/);
    const enclosed = Float32Array.of(0, 1, 0, 0.02, 1, 0, 0, 1.02, 0);
    expect(() =>
      bakeClothMotion({
        poses: [enclosed],
        solved: [enclosed],
        triangles: triangle,
        contact: (positions, faces) => contact(positions, faces),
      }),
    ).toThrow(/gap/);
  });

  it("audits the decoded mesh when quantization moves a vertex through skin", () => {
    const body = mesh(new BoxGeometry(0.3, 0.3, 0.1).translate(0, 1, -0.049998));
    const pose = Float32Array.of(0, 1, 0, 0.05, 1, 0, 0, 1.05, 0.001);
    const solved = pose.map((value, i) => (i % 3 === 2 ? value + 0.000004 : value));
    expect(contact(solved, triangle, body).minGap).toBeGreaterThan(0);
    expect(contact(solved, triangle, body).crossings).toBe(0);
    expect(() =>
      bakeClothMotion({
        poses: [pose],
        solved: [solved],
        triangles: triangle,
        contact: (positions, faces) => contact(positions, faces, body),
      }),
    ).toThrow(/crossing/);
  });

  it("rejects an absent audit result and offset overflow", () => {
    expect(() =>
      bakeClothMotion({
        poses: [cut],
        solved: [cut],
        triangles: triangle,
        contact: () => ({ minGap: Number.NaN, crossings: 0 }),
      }),
    ).toThrow(/audit/);
    const shifted = cut.map((value) => value + 1);
    expect(() =>
      bakeClothMotion({
        poses: [cut],
        solved: [shifted],
        triangles: triangle,
        contact: (positions, faces) => contact(positions, faces),
      }),
    ).toThrow(/offset/);
  });
});
