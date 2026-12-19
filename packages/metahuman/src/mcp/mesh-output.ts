import { Box3, Color, PerspectiveCamera, Vector3 } from "three";
import { normals } from "../dna/mesh.js";
import { type IGlbAccessor, type IGlbBufferView, writeGlb } from "../rig/sparse.js";
import { linearPng } from "../studio/linear-png.js";
import { type StudioCrop, frameStudioCrop } from "../studio/view.js";
import type { CharacterSession } from "./session.js";

export function layers(session: CharacterSession) {
  const { mesh, color, garments, hair } = session.recipe;
  const attachments = [...garments, ...(hair ? [{ ...hair, id: "hair" }] : [])];
  return [
    {
      name: "body",
      positions: session.positions,
      triangles: Uint32Array.from(mesh.triangles),
      color,
    },
    ...attachments.map(({ id, color, mesh }) => ({
      name: id,
      positions: Float32Array.from(mesh.positions),
      triangles: Uint32Array.from(mesh.triangles),
      color,
    })),
  ];
}

function bounds(positions: Float32Array) {
  return new Box3().setFromArray(positions);
}

export function measure(session: CharacterSession) {
  const size = bounds(session.positions).getSize(new Vector3());
  return { heightMetres: size.y, widthMetres: size.x, depthMetres: size.z };
}

export function exportGlb(session: CharacterSession) {
  const accessors: IGlbAccessor[] = [];
  const bufferViews: IGlbBufferView[] = [];
  const parts: Uint8Array[] = [];
  let byteLength = 0;
  const accessor = (array: Float32Array | Uint32Array, type: "VEC3" | "SCALAR", range?: Box3) => {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    const bufferView =
      bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.length }) - 1;
    parts.push(bytes);
    byteLength += bytes.length;
    return (
      accessors.push({
        bufferView,
        componentType: type === "VEC3" ? 5126 : 5125,
        count: type === "VEC3" ? array.length / 3 : array.length,
        type,
        ...(range ? { min: range.min.toArray(), max: range.max.toArray() } : {}),
      }) - 1
    );
  };
  const meshes = layers(session).map(({ name, color, positions, triangles }, material) => ({
    name,
    color: new Color(color).toArray(),
    primitives: [
      {
        attributes: {
          POSITION: accessor(positions, "VEC3", bounds(positions)),
          NORMAL: accessor(normals(positions, triangles), "VEC3"),
        },
        indices: accessor(triangles, "SCALAR"),
        material,
      },
    ],
  }));
  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return writeGlb(
    {
      asset: { version: "2.0", generator: "ThreeNative Character MCP" },
      scene: 0,
      scenes: [{ nodes: meshes.map((_, i) => i) }],
      nodes: meshes.map(({ name }, mesh) => ({ name, mesh })),
      ...{
        meshes: meshes.map(({ name, primitives }) => ({
          name,
          primitives: primitives.map((primitive) => ({ ...primitive, targets: undefined })),
        })),
      },
      materials: meshes.map(({ color }) => ({
        doubleSided: true,
        pbrMetallicRoughness: {
          baseColorFactor: [...color, 1],
          metallicFactor: 0,
          roughnessFactor: 0.8,
        },
      })),
      buffers: [{ byteLength }],
      bufferViews,
      accessors,
    },
    bytes,
  );
}

const views = {
  front: [0, 0],
  threeQuarter: [30, 0],
  "45": [45, 0],
  left: [90, 0],
  right: [-90, 0],
  back: [180, 0],
  top: [0, 90],
  bottom: [0, -90],
} as const;
export const captureAngles = [
  "front",
  "threeQuarter",
  "45",
  "left",
  "right",
  "back",
  "top",
  "bottom",
  "triptych",
] as const;

function renderPanel(
  surfaces: ReturnType<typeof layers>,
  pixels: Uint8Array,
  frameWidth: number,
  startX: number,
  width: number,
  height: number,
  angle: keyof typeof views,
  focus: StudioCrop,
  side: "left" | "right" | "both",
) {
  const base = surfaces[0];
  if (!base) throw new Error("Missing character surface");
  const body = bounds(base.positions);
  const frame = frameStudioCrop(
    focus,
    { min: body.min.toArray(), max: body.max.toArray() },
    width / height,
  );
  const target = new Vector3(...frame.target);
  const center = body.getCenter(new Vector3());
  if (focus === "full" || focus === "far") {
    target.x = center.x;
    target.z = center.z;
  }
  if (side !== "both")
    target.x = center.x + (side === "left" ? 1 : -1) * (body.max.x - body.min.x) * 0.25;
  const [yaw, pitch] = views[angle].map((value) => (value * Math.PI) / 180) as [number, number];
  const camera = new PerspectiveCamera(frame.verticalFov, width / height, 0.001, 1000);
  camera.position.set(
    Math.cos(pitch) * Math.sin(yaw),
    Math.sin(pitch),
    Math.cos(pitch) * Math.cos(yaw),
  );
  camera.position.multiplyScalar(frame.distance).add(target);
  if (angle === "top" || angle === "bottom") camera.up.set(0, 0, angle === "top" ? -1 : 1);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  let coverageWork = 0;
  const depth = new Float32Array(width * height).fill(Number.POSITIVE_INFINITY);
  const edge = (a: Vector3, b: Vector3, x: number, y: number) =>
    (x - a.x) * (b.y - a.y) - (y - a.y) * (b.x - a.x);
  for (const { positions, triangles, color } of surfaces) {
    const projected = Array.from({ length: positions.length / 3 }, (_, i) => {
      const point = new Vector3().fromArray(positions, i * 3).project(camera);
      return point.set(((point.x + 1) * width) / 2, ((1 - point.y) * height) / 2, point.z);
    });
    const rgb = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
    for (let i = 0; i < triangles.length; i += 3) {
      const a = projected[triangles[i] as number] as Vector3;
      const b = projected[triangles[i + 1] as number] as Vector3;
      const c = projected[triangles[i + 2] as number] as Vector3;
      if (a.z < -1 || b.z < -1 || c.z < -1 || a.z > 1 || b.z > 1 || c.z > 1) continue;
      const area = edge(a, b, c.x, c.y);
      if (area === 0 || !Number.isFinite(area)) continue;
      const left = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)));
      const right = Math.min(width, Math.ceil(Math.max(a.x, b.x, c.x)));
      const top = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)));
      const bottom = Math.min(height, Math.ceil(Math.max(a.y, b.y, c.y)));
      coverageWork += Math.max(0, right - left) * Math.max(0, bottom - top);
      if (coverageWork > 100_000_000)
        throw new Error("Preview triangle coverage exceeds the capture budget");
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const u = edge(b, c, x + 0.5, y + 0.5) / area;
          const v = edge(c, a, x + 0.5, y + 0.5) / area;
          const w = 1 - u - v;
          if (u < 0 || v < 0 || w < 0) continue;
          const z = u * a.z + v * b.z + w * c.z;
          const index = y * width + x;
          if (z >= (depth[index] as number)) continue;
          depth[index] = z;
          pixels.set(rgb, 3 * (y * frameWidth + startX + x));
        }
      }
    }
  }
}

export function capture(
  session: CharacterSession,
  width: number,
  height: number,
  angle: (typeof captureAngles)[number],
  focus: StudioCrop,
  side: "left" | "right" | "both",
) {
  const surfaces = layers(session);
  const pixels = new Uint8Array(width * height * 3).fill(24);
  const angles = angle === "triptych" ? (["front", "threeQuarter", "left"] as const) : [angle];
  for (const [i, view] of angles.entries()) {
    const x = Math.floor((i * width) / angles.length);
    const end = Math.floor(((i + 1) * width) / angles.length);
    renderPanel(surfaces, pixels, width, x, end - x, height, view, focus, side);
  }
  return linearPng(pixels, width, height, 3);
}
