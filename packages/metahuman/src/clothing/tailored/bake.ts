import { BoxGeometry, Vector3 } from "three";
import { tailoredSection } from "./blocks.js";
import {
  type GarmentId,
  type IGarmentControls,
  type IGarmentMaterial,
  tailoredGarments,
} from "./catalog.js";
import { welt } from "./trim.js";

type Point = [number, number, number];
type Ring = [number, number, number, number];

export interface IGarmentPart {
  readonly slot: string;
  readonly foot?: "left" | "right";
  readonly wallVertices?: number;
  readonly material: IGarmentMaterial;
  readonly positions: Float32Array;
  readonly triangles: Uint32Array;
}

interface IGeometry {
  positions: Float32Array;
  triangles: Uint32Array;
  wallVertices?: number;
}

// Rings are welded circumferentially. The opposing skin and rim make an open wearable shell.
function shell(
  rings: Ring[],
  depth: number,
  section: (p: Point, s: number, a: number) => Point,
  count = 32,
  opening = 0,
): IGeometry {
  const positions: number[] = [];
  const triangles: number[] = [];
  const thickness = Math.min(
    0.0015,
    depth * 0.04,
    Math.min(...rings.map((ring) => ring[3])) * 0.08,
  );
  const rows = rings.length;
  const layer = count * rows;
  for (let side = 0; side < 2; side++) {
    for (const [row, [x, y, z, radius]] of rings.entries()) {
      for (let column = 0; column < count; column++) {
        const a = opening
          ? Math.PI / 2 + opening / 2 + ((2 * Math.PI - opening) * column) / (count - 1)
          : (2 * Math.PI * column) / count;
        const ringDepth = (depth * radius) / (rings[0]?.[3] ?? radius);
        positions.push(
          ...section(
            [
              x + (radius - side * thickness) * Math.cos(a),
              y,
              z + (ringDepth - side * thickness) * Math.sin(a),
            ],
            row / (rows - 1),
            a,
          ),
        );
      }
    }
  }
  const quad = (a: number, b: number, c: number, d: number) => triangles.push(a, d, b, b, d, c);
  for (let column = 0; column < count; column++) {
    const next = (column + 1) % count;
    if (opening && next === 0) {
      for (let row = 0; row < rows - 1; row++) {
        const a = row * count;
        const b = a + count - 1;
        quad(a, a + count, layer + a + count, layer + a);
        quad(b + count, b, layer + b, layer + b + count);
      }
      continue;
    }
    for (let row = 0; row < rows - 1; row++) {
      const a = row * count + column;
      const b = row * count + next;
      quad(a, b, b + count, a + count);
      quad(layer + b, layer + a, layer + a + count, layer + b + count);
    }
    const last = layer - count;
    quad(next, column, layer + column, layer + next);
    quad(last + column, last + next, layer + last + next, layer + last + column);
  }
  return {
    positions: Float32Array.from(positions),
    triangles: Uint32Array.from(triangles),
    wallVertices: layer,
  };
}

const plain = (point: Point) => point;

const closedFrontBlocks: Partial<
  Record<GarmentId, readonly [block: "jacket" | "sweater", armholeDrop: number, hemEase: number]>
> = {
  sandTop: ["sweater", 0.026, 0.02],
  hoodie: ["sweater", 0.015, 0.14],
  meshTop: ["jacket", 0.02, 0.015],
  tourTee: ["sweater", 0.018, 0.09],
  plaidDress: ["jacket", 0.073, 0.36],
  slipDress: ["jacket", 0.091, 0.22],
};

function block(center: Point, size: Point): IGeometry {
  // A BoxGeometry splits its normal seams. Weld those position IDs before export.
  const geometry = new BoxGeometry(...size).translate(...center);
  const positions: number[] = [];
  const ids = new Map<string, number>();
  const p = geometry.getAttribute("position");
  const v = new Vector3();
  const triangles = Uint32Array.from(geometry.index?.array ?? [], (index) => {
    v.fromBufferAttribute(p, index);
    const key = [v.x, v.y, v.z].join(",");
    const existing = ids.get(key);
    if (existing !== undefined) return existing;
    const id = positions.length / 3;
    positions.push(v.x, v.y, v.z);
    ids.set(key, id);
    return id;
  });
  return { positions: Float32Array.from(positions), triangles };
}

function material(
  color: string,
  metalness: number,
  override: Partial<IGarmentMaterial> = {},
): IGarmentMaterial {
  const result = { color, metalness, roughness: metalness ? 0.32 : 0.72, opacity: 1, ...override };
  if (!/^#[\da-f]{6}$/i.test(result.color)) throw new Error("Invalid garment color");
  for (const value of [result.metalness, result.roughness, result.opacity]) {
    if (!Number.isFinite(value) || value < 0 || value > 1)
      throw new Error("Invalid garment material factor");
  }
  for (const key of [
    "colorMap",
    "normalMap",
    "roughnessMap",
    "metalnessMap",
    "occlusionMap",
  ] as const) {
    if (result[key] !== undefined && (typeof result[key] !== "string" || !result[key]?.length)) {
      throw new Error("Invalid garment material map");
    }
  }
  return result;
}

export function bakeTailoredGarment(id: GarmentId, options: IGarmentControls = {}) {
  if (!Object.hasOwn(tailoredGarments, id)) throw new Error("Unknown tailored garment");
  const recipe = tailoredGarments[id];
  const {
    width = recipe.width,
    depth = recipe.depth,
    length = recipe.length,
    ease = 0,
    sleeve = recipe.sleeve,
    hem = 1,
    materials = {},
  } = options;
  if (
    [width, depth, length].some((v) => !Number.isFinite(v) || v < 0.01 || v > 1.6) ||
    !Number.isFinite(ease) ||
    ease < 0 ||
    ease > 0.2 ||
    !Number.isFinite(sleeve) ||
    sleeve < 0 ||
    sleeve > 1 ||
    !Number.isFinite(hem) ||
    hem < 0.25 ||
    hem > 1.5
  )
    throw new Error("Invalid garment dimensions");
  if (Object.keys(materials).some((slot) => !recipe.slots.includes(slot)))
    throw new Error("Unknown garment material slot");

  const x = width / 2 + ease;
  const z = depth / 2 + ease;
  const height = length * hem;
  const parts: IGarmentPart[] = [];
  const add = (slot: string, geometry: IGeometry, foot?: IGarmentPart["foot"]) => {
    const metal = /hardware|zipper|chain|pendant|clasp|eyelets|buckle/.test(slot) ? 0.85 : 0;
    parts.push({
      ...geometry,
      slot,
      foot,
      material: material(
        slot === "lenses" ? "#aca3a9" : recipe.color,
        metal,
        slot === "lenses" ? { opacity: 0.24, ...materials[slot] } : materials[slot],
      ),
    });
  };
  const [main = "shell"] = recipe.slots;
  let waist = 1.02;
  let top = 1.47;
  let front = z;
  switch (recipe.cut) {
    case "top":
    case "coat":
    case "dress": {
      const flare = recipe.cut === "dress" ? 1.43 : 0.91;
      waist = top - height;
      const [closedBlock, armholeDrop = 0, hemEase = 0] = closedFrontBlocks[id] ?? [];
      const block =
        closedBlock ??
        (id === "jacket" || id === "motoJacket"
          ? "jacket"
          : id === "sweater" || id === "knitCrew"
            ? "sweater"
            : undefined);
      const sections = Array.from({ length: 31 }, (_, i) => {
        // Extra skirt length extends below the torso instead of stretching its bust profile.
        const fromShoulder = height * (1 - i / 30);
        return (
          block &&
          tailoredSection(block, closedBlock ? Math.max(0, 1 - fromShoulder / 0.43) : i / 30)
        );
      });
      const rings: Ring[] = sections.map((section, i) => {
        const t = i / 30;
        const profile = section
          ? section.width + hemEase * (1 - t) ** 2
          : flare * (1 - t) + t + 0.14 * Math.sin(Math.PI * t) - 0.1 * Math.sin(2 * Math.PI * t);
        return [0, waist + t * height, 0, x * profile];
      });
      add(
        main,
        shell(
          rings,
          z * flare,
          ([px, py, pz], t, a) => {
            const section = sections[Math.round(t * 30)];
            const seam = section ? (z * section.seam) / 125 : 0;
            const multiplier = section
              ? (Math.sin(a) >= 0 ? section.front - section.seam : section.seam - section.back) /
                125
              : 1;
            const rib = id === "sweater" || id === "knitCrew" ? 17 : 5;
            return [
              px,
              py +
                (id === "sweater" ? 0.032 * Math.cos(a) * t ** 4 : 0) -
                armholeDrop * Math.cos(a) ** 2 * t ** 4 +
                (id === "plaidDress" ? 0.045 * Math.cos(4 * a) * (1 - t) ** 4 : 0),
              seam + pz * multiplier + 0.003 * Math.cos(rib * a) * Math.sin(Math.PI * t),
            ];
          },
          40,
          recipe.cut === "coat" ? 0.14 : 0,
        ),
      );
      if (recipe.slots.includes("sleeves") && sleeve > 0) {
        for (const sign of [-1, 1]) {
          add(
            "sleeves",
            shell(
              [
                [0, 0, 0, x * 0.34],
                [0, sleeve * 0.48, 0, x * 0.3],
                [0, sleeve, 0, x * 0.22],
              ],
              z * 0.49,
              ([u, v, w]) => [
                sign * (x * 0.9 + v * 0.92) - u * 0.3,
                top - 0.06 - v * 0.35 - sign * u * 0.92,
                w,
              ],
            ),
          );
        }
      }
      break;
    }
    case "trousers":
      top = 1.05;
      waist = top - height;
      add(
        main,
        shell(
          [
            [0, top - height * 0.22, 0, x * 0.95],
            [0, top, 0, x],
          ],
          z,
          plain,
        ),
      );
      for (const sign of [-1, 1]) {
        add(
          main,
          shell(
            [
              [sign * x * 0.53, waist, 0, x * 0.37],
              [sign * x * 0.54, top - height * 0.51, 0, x * 0.43],
              [sign * x * 0.5, top - height * 0.16, 0, x * 0.49],
            ],
            z * 0.65,
            plain,
          ),
        );
      }
      break;
    case "skirt":
      top = 1.06;
      waist = top - height;
      add(
        main,
        shell(
          [
            [0, waist, 0, x * 1.42],
            [0, waist + height * 0.62, 0, x * 1.16],
            [0, top, 0, x],
          ],
          z * 1.28,
          ([px, py, pz], t, a) => [
            px * (1 + 0.045 * (1 - t) * Math.cos(a * 12)),
            py,
            pz * (1 + 0.045 * (1 - t) * Math.cos(a * 12)),
          ],
        ),
      );
      break;
    case "shoe":
      top = 0.035 + height;
      waist = 0.018;
      front = z * 1.48;
      for (const sign of [-1, 1]) {
        const foot = sign * 0.1;
        const side = sign > 0 ? "left" : "right";
        add(
          main,
          shell(
            [
              [foot, waist, z * 0.55, x],
              [foot, waist + 0.045, z * 0.54, x * 0.98],
              [foot, waist + 0.1, 0, x * 0.75],
              [foot, top, -z * 0.12, x * 0.85],
            ],
            z,
            plain,
          ),
          side,
        );
        add("sole", block([foot, 0.012, z * 0.55], [x * 2.03, 0.018, z * 2.05]), side);
      }
      break;
    case "hat":
      top = 1.78;
      waist = top - height;
      add(
        main,
        shell(
          [
            [0, waist, 0, x],
            [0, top - height * 0.23, 0, x * 0.94],
            [0, top, 0, x * 0.07],
          ],
          z,
          plain,
        ),
      );
      break;
    case "frames":
      waist = 1.61;
      top = waist + height;
      for (const sign of [-1, 1]) {
        const cx = sign * x * 0.55;
        const cy = (top + waist) / 2;
        add(
          main,
          shell(
            [
              [0, 0, 0, x * 0.42],
              [0, 0.004, 0, x * 0.43],
            ],
            height * 0.47,
            ([px, py, pz]) => [px + cx, -pz + cy, py + z],
          ),
        );
        add("lenses", block([cx, cy, z + 0.002], [x * 0.76, height * 0.78, 0.002]));
        add("temples", block([sign * x * 0.96, cy, 0], [0.004, 0.007, 2 * z]));
      }
      add(main, block([0, waist + height * 0.72, z], [x * 0.35, 0.005, 0.006]));
      break;
    case "band":
    case "chain":
      top = id === "hipChain" || id === "eyeletBelt" ? 1.04 : 1.48;
      waist = top - height;
      if (recipe.cut === "band") {
        add(
          main,
          shell(
            [
              [0, waist, 0, x],
              [0, top, 0, x],
            ],
            z,
            plain,
          ),
        );
      } else {
        const chain = Array.from({ length: 35 }, (_, i) => (i * Math.PI) / 17.5);
        for (const [i, a] of chain.entries()) {
          const sin = Math.sin(a);
          const cos = Math.cos(a);
          const scale = Math.hypot(x * sin, z * cos);
          const tx = (-x * sin) / scale;
          const tz = (z * cos) / scale;
          const cx = x * cos;
          const cy = top - height * (0.5 + 0.5 * sin);
          const cz = z * sin;
          const alternate = i % 2 !== 0;
          add(
            main,
            shell(
              [
                [0, -0.001, 0, 0.009],
                [0, 0.001, 0, 0.009],
              ],
              0.005,
              ([u, v, w]) => {
                const up = alternate ? -w : v;
                const inward = alternate ? v : w;
                return [cx + u * tx - inward * tz, cy + up, cz + u * tz + inward * tx];
              },
              16,
            ),
          );
        }
      }
      break;
  }

  for (const slot of recipe.slots) {
    if (parts.some((part) => part.slot === slot) || slot === "sleeves") continue;
    if (slot === "lapels") {
      for (const sign of [-1, 1]) {
        add(
          slot,
          welt(
            [
              [sign * x * 0.48, top, z * 0.44],
              [sign * x * 0.5, top - height * 0.12, z * 0.7],
              [sign * x * 0.38, top - height * 0.25, z],
              [sign * x * 0.07, waist + height * 0.23, z],
            ],
            x * 0.12,
            0.002,
          ),
        );
      }
      continue;
    }
    if (slot === "bows") {
      for (const sign of [-1, 1]) {
        const y = waist + height * 0.53;
        add(
          slot,
          welt(
            [
              [0, y, front],
              [sign * x * 0.19, y + 0.024, front + 0.012],
              [sign * x * 0.23, y - 0.01, front + 0.018],
            ],
            0.009,
            0.001,
            true,
          ),
        );
        add(
          slot,
          welt(
            [
              [0, y, front],
              [sign * x * 0.09, y - 0.025, front + 0.01],
              [sign * x * 0.17, y - 0.058, front + 0.005],
            ],
            0.008,
            0.001,
          ),
        );
      }
      continue;
    }
    if (slot === "hood") {
      add(
        slot,
        shell(
          [
            [0, top - 0.02, -z * 0.36, x * 0.62],
            [0, top + 0.12, -z * 0.27, x * 0.54],
            [0, top + 0.22, -z * 0.24, x * 0.3],
            [0, top + 0.28, -z * 0.27, x * 0.04],
          ],
          z * 0.7,
          plain,
          40,
          0.97,
        ),
      );
      continue;
    }
    if (slot === "cords" || (slot === "straps" && recipe.cut === "dress")) {
      for (const sign of [-1, 1]) {
        const span = recipe.cut === "dress" ? 0.12 : 0.05;
        const reach = recipe.cut === "dress" ? x * 0.7 : x * 0.16;
        add(
          slot,
          welt(
            [
              [sign * reach, top, z * 0.83],
              [sign * reach, top + span * 0.31, z * 0.35],
              [sign * reach, top - 0.03, recipe.cut === "dress" ? -z * 0.76 : z],
            ],
            recipe.cut === "dress" ? 0.008 : 0.002,
            0.0015,
          ),
        );
      }
      continue;
    }
    if (recipe.cut === "shoe" && (slot === "laces" || slot === "straps" || slot === "hardware")) {
      for (const sign of [-1, 1]) {
        const foot = sign * 0.1;
        const owner = sign > 0 ? "left" : "right";
        const levels = slot === "straps" ? 2 : id === "highTops" ? 5 : 7;
        for (let row = 0; row < levels; row++) {
          const t = row / levels;
          const y = waist + height * (0.14 + 0.61 * t);
          const front = z * (1.43 - 0.53 * t);
          if (slot === "hardware") {
            for (const side of [-1, 1])
              add(slot, block([foot + x * 0.7 * side, y, front], [0.009, 0.007, 0.007]), owner);
          } else {
            add(
              slot,
              welt(
                [
                  [foot - x * 0.7, y, front * 0.89],
                  [foot, y + 0.006, front],
                  [foot + x * 0.7, y + 0.008, front * 0.89],
                ],
                slot === "straps" ? 0.008 : 0.0019,
                0.0014,
              ),
              owner,
            );
          }
        }
      }
      continue;
    }
    if (slot === "eyelets") {
      for (let j = 0; j < 29; j++) {
        const a = ((j + 1) * Math.PI * 2) / 30;
        const cx = x * Math.cos(a);
        const cz = z * Math.sin(a);
        const ring: Point[] = Array.from({ length: 8 }, (_, i) => {
          const u = (i * Math.PI) / 4;
          const shift = Math.cos(u) * 0.004;
          return [
            cx - Math.sin(a) * shift,
            waist + height * 0.5 + Math.sin(u) * 0.004,
            cz + Math.cos(a) * shift,
          ];
        });
        add(slot, welt(ring, 0.0012, 0.0012, true));
      }
      continue;
    }
    if (slot === "fray") {
      for (const sign of [-1, 1]) {
        for (let j = 0; j < 48; j++) {
          const a = (j * Math.PI * 2) / 48;
          const v = sign * x * 0.53 + x * 0.37 * Math.cos(a);
          const d = z * 0.65 * Math.sin(a);
          const lift = 0.005 + 0.003 * Math.cos(j * 4.72);
          add(
            slot,
            welt(
              [
                [v, waist, d],
                [v + 0.001, waist - lift * 0.67, d + 0.001],
                [v, waist - lift, d],
              ],
              0.00045,
              0.0004,
            ),
          );
        }
      }
      continue;
    }
    if (slot === "cuffs") {
      for (const sign of [-1, 1]) {
        if (recipe.cut === "trousers") {
          add(
            slot,
            shell(
              [
                [sign * x * 0.53, waist, 0, x * 0.375],
                [sign * x * 0.53, waist + 0.018, 0, x * 0.384],
              ],
              z * 0.66,
              plain,
            ),
          );
        } else if (sleeve) {
          add(
            slot,
            shell(
              [
                [0, sleeve - 0.017, 0, x * 0.24],
                [0, sleeve, 0, x * 0.225],
              ],
              z * 0.34,
              ([u, v, w]) => [
                sign * (x * 0.9 + v * 0.92) - u * 0.3,
                top - 0.06 - v * 0.35 - sign * u * 0.92,
                w,
              ],
            ),
          );
        }
      }
      continue;
    }
    if (slot === "pouch" || slot === "pockets" || slot === "print") {
      const y = waist + height * (slot === "print" ? 0.67 : slot === "pouch" ? 0.25 : 0.62);
      const width = x * (slot === "pouch" ? 1.12 : slot === "print" ? 0.95 : 0.43);
      for (const side of slot === "pockets" ? [-1, 1] : [0]) {
        const center = side * x * 0.45;
        add(
          slot,
          welt(
            [
              [center - width / 2, y - height * 0.08, front * 0.95],
              [center, y - height * 0.1, front * 1.015],
              [center + width / 2, y - height * 0.08, front * 0.95],
              [center + width * 0.39, y + height * 0.08, front * 0.96],
              [center - width * 0.39, y + height * 0.08, front * 0.96],
            ],
            Math.min(height * 0.065, 0.024),
            0.0014,
            true,
          ),
        );
      }
      continue;
    }
    if (slot === "zipper") {
      for (const [u, h] of [
        [0, 0.66],
        [-0.57, 0.2],
        [0.57, 0.2],
        [-0.8, 0.1],
        [0.8, 0.1],
      ]) {
        const y = waist + height * 0.11;
        const cx = (u ?? 0) * x;
        add(
          slot,
          welt(
            [
              [cx, y, front],
              [cx + x * 0.13, y + height * (h ?? 0) * 0.52, front + 0.002],
              [cx + x * 0.24, y + height * (h ?? 0), front],
            ],
            0.003,
            0.0015,
          ),
        );
      }
      continue;
    }
    if (slot === "lace") {
      const y = waist + 0.015;
      const ring: Point[] = Array.from({ length: 40 }, (_, i) => {
        const a = (i * Math.PI) / 20;
        return [x * 1.43 * Math.cos(a), y + 0.009 * Math.cos(8 * a), z * 1.43 * Math.sin(a)];
      });
      add(slot, welt(ring, 0.006, 0.001, true));
      continue;
    }
    if (slot === "pendant") {
      const y = waist - 0.006;
      if (id === "crossChain") {
        add(
          slot,
          welt(
            [
              [0, y - 0.015, front],
              [0, y + 0.017, front],
            ],
            0.004,
            0.0018,
          ),
        );
        add(
          slot,
          welt(
            [
              [-0.011, y + 0.004, front],
              [0.011, y + 0.004, front],
            ],
            0.003,
            0.0018,
          ),
        );
      } else {
        const path: Point[] = [
          [-0.009, y - 0.004, front],
          [0, y + 0.01, front],
          [0.009, y - 0.004, front],
          [0, y - 0.019, front],
        ];
        add(slot, welt(path, 0.003, 0.0018, true));
        if (id === "lockChain") add(slot, block([0, y - 0.015, front], [0.016, 0.015, 0.005]));
      }
      continue;
    }
    if (slot === "clasp" || slot === "buckle" || slot === "knot") {
      const y = (waist + top) * 0.5;
      const w = slot === "knot" ? 0.025 : 0.015;
      const sign = slot === "buckle" || slot === "knot" ? 1 : -1;
      add(
        slot,
        welt(
          [
            [-w, y - 0.01, sign * front],
            [w, y - 0.01, sign * front],
            [w, y + 0.01, sign * front],
            [-w, y + 0.01, sign * front],
          ],
          0.003,
          0.002,
          true,
        ),
      );
      continue;
    }
    if (["waist", "cuff", "hem", "collar", "binding"].includes(slot)) {
      const y = slot === "hem" || slot === "binding" || slot === "cuff" ? waist : top;
      const radius = slot === "hem" && recipe.cut === "skirt" ? x * 1.42 : x;
      add(
        slot,
        shell(
          [
            [0, y - 0.006, 0, radius * 1.005],
            [0, y + 0.006, 0, radius * 1.005],
          ],
          ((z * radius) / x) * 1.005,
          plain,
        ),
      );
      continue;
    }
    throw new Error(`Missing garment cut for material slot ${slot}`);
  }

  return {
    id,
    parts,
    anchors: { waist: [0, waist, 0] as Point, neckline: [0, top, 0] as Point },
    seam: "welded" as const,
  };
}
