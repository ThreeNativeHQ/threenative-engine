import { BoxGeometry, Float32BufferAttribute } from "three";
import Outcrop from "../vendor/outcrop.js";
import { landmark } from "./narva-buildings.js";
import { NarvaMesh, type NarvaSeason, type narvaFinishes } from "./narva-kit.js";

interface IFortressHillOptions {
  readonly width: number;
  readonly depth: number;
  readonly height: number;
  readonly seed: number;
  readonly season: NarvaSeason;
  readonly finish: (typeof narvaFinishes)[number];
  readonly tint: string;
}

/** Scene composition of the existing mesa and limestone wall recipes. */
export async function buildFortressHill(options: IFortressHillOptions) {
  const { width, depth, height, seed, season, finish, tint } = options;
  for (const [key, value] of Object.entries({ width, depth, height })) {
    if (!Number.isFinite(value) || value <= 0)
      throw new Error(`Fortress hill ${key} must be positive`);
  }
  const recipe = {
    form: "mesa",
    biome: "hills",
    seed,
    detail: 0.18,
    size: [width, height, depth] as const,
  };
  const slope = new Outcrop.RockGenerator().geometry(recipe);
  slope.computeBoundingBox();
  const bounds = slope.boundingBox;
  if (!bounds) throw new Error("Fortress mesa produced no bounds");
  const position = slope.getAttribute("position");
  const spanX = bounds.max.x - bounds.min.x;
  const spanY = bounds.max.y - bounds.min.y;
  const spanZ = bounds.max.z - bounds.min.z;
  for (let i = 0; i < position.count; i++) {
    const x = ((position.getX(i) - bounds.min.x) / spanX - 0.5) * 2;
    const z = ((position.getZ(i) - bounds.min.z) / spanZ - 0.5) * 2;
    const radius = Math.hypot(x, z);
    const square = Math.max(Math.abs(x), Math.abs(z), 0.001);
    const rounded = Math.min(1.26, radius / square);
    const y = (position.getY(i) - bounds.min.y) / spanY;
    position.setXYZ(
      i,
      x * rounded * width * 0.48,
      Math.min(1, y / 0.82) * height,
      z * rounded * depth * 0.48,
    );
  }
  slope.computeBoundingBox();
  const reshaped = slope.boundingBox;
  if (!reshaped) throw new Error("Fortress hill lost its bounds");
  slope.translate(
    -(reshaped.max.x + reshaped.min.x) / 2,
    0,
    -(reshaped.max.z + reshaped.min.z) / 2,
  );
  slope.scale(
    (width * 0.98) / (reshaped.max.x - reshaped.min.x),
    1,
    (depth * 0.98) / (reshaped.max.z - reshaped.min.z),
  );
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const shoulder = Math.max(Math.abs(x) / width - 0.36, Math.abs(z) / depth - 0.28, 0);
    if (position.getY(i) > height * 0.12) {
      const bank = Math.max(0, 1 - shoulder / 0.13);
      const terraced = bank * 0.7 + (Math.floor(bank * 3) / 3) * 0.3;
      position.setY(i, Math.max(position.getY(i), terraced * height));
    }
    // Cut the earth behind each retaining tier so the masonry has an exposed face.
    const outsidePlateau = Math.abs(x) > width * 0.36 || Math.abs(z) > depth * 0.28;
    if (outsidePlateau) position.setY(i, Math.min(position.getY(i), height * 0.42));
    const outerBank = Math.max(Math.abs(x) / width, Math.abs(z) / depth);
    if (outerBank > 0.39) {
      const descent = Math.max(0, (0.49 - outerBank) / 0.1);
      position.setY(i, Math.min(position.getY(i), height * 0.3 * descent));
    }
    if (Math.abs(x) < width * 0.08 && z > depth * 0.275) {
      const ramp = Math.max(0, (height * (depth * 0.49 - z)) / (depth * 0.21) - 0.16);
      position.setY(i, Math.min(position.getY(i), ramp));
    }
  }
  for (const attribute of ["aRock", "aCover", "aWet"]) slope.deleteAttribute(attribute);
  slope.computeVertexNormals();
  slope.setAttribute("uv", new Float32BufferAttribute(new Float32Array(position.count * 2), 2));
  const earth = new NarvaMesh(seed, season);
  earth.add("ground", slope, 4, (_x, y, _z) => 0.77 + (0.18 * y) / height);
  // The level cap gives buildings and navigation one exact contact plane.
  earth.add(
    "ground",
    new BoxGeometry(width * 0.72, 0.3, depth * 0.56).translate(0, height - 0.15, 0),
    4,
    0.82,
  );
  const steps = Math.ceil(height / 0.18);
  const run = depth * 0.21;
  for (let i = 0; i < steps; i++) {
    const rise = ((i + 1) * height) / steps;
    const z = depth * 0.49 - ((i + 0.5) * run) / steps;
    earth.box(
      "stone",
      [Math.min(5, width * 0.08), rise, run / steps],
      [0, rise / 2, z],
      0,
      0.75 + earth.next() * 0.15,
    );
  }
  earth.anchor("base", [0, 0, 0]);
  earth.anchor("plateau", [0, height, 0]);
  earth.anchor("approach-base", [0, 0, depth * 0.49]);
  earth.anchor("approach-top", [0, height, depth * 0.28]);
  const group = await earth.finish("fortress-hill", finish === "scanned", tint);
  const lower: readonly (readonly [number, number])[] = [
    [-0.08, 0.4],
    [-0.29, 0.4],
    [-0.34, 0.46],
    [-0.45, 0.35],
    [-0.4, 0.28],
    [-0.4, -0.27],
    [-0.46, -0.33],
    [-0.34, -0.45],
    [-0.28, -0.4],
    [0.28, -0.4],
    [0.34, -0.45],
    [0.46, -0.33],
    [0.4, -0.27],
    [0.4, 0.28],
    [0.45, 0.35],
    [0.34, 0.46],
    [0.29, 0.4],
    [0.08, 0.4],
  ];
  const upper: readonly (readonly [number, number])[] = [
    [-0.08, 0.3],
    [-0.36, 0.3],
    [-0.36, -0.3],
    [0.36, -0.3],
    [0.36, 0.3],
    [0.08, 0.3],
  ];
  for (const [name, path, base, rise] of [
    ["lower", lower, height * 0.025, height * 0.64],
    ["upper", upper, height * 0.42, height * 0.58 - 0.02],
  ] as const) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1];
      const b = path[i];
      if (!a || !b) throw new Error("Missing fortress curtain segment");
      const dx = (b[0] - a[0]) * width;
      const dz = (b[1] - a[1]) * depth;
      const length = Math.hypot(dx, dz);
      const kit = new NarvaMesh(seed + i, season);
      landmark(
        kit,
        { width: length + 0.12, depth: 2.4, height: rise, floors: 1 },
        "rampart",
        "intact",
      );
      const supports = Math.max(1, Math.floor(length / 8));
      for (let support = 0; support < supports; support++) {
        const x = length * ((support + 0.5) / supports - 0.5);
        kit.box("stone", [1.6, rise * 0.83, 3.6], [x, rise * 0.415, 0], 0, 0.76);
      }
      const wall = await kit.finish(`fortress-${name}-curtain-${i}`, finish === "scanned", tint);
      wall.position.set(((a[0] + b[0]) * width) / 2, base, ((a[1] + b[1]) * depth) / 2);
      wall.rotation.y = -Math.atan2(dz, dx);
      group.add(wall);
    }
  }
  group.userData = {
    ...group.userData,
    sourceRecipe: recipe,
    plateauSize: [width * 0.72, depth * 0.56],
    dimensions: { width, depth, height },
  };
  return group;
}
