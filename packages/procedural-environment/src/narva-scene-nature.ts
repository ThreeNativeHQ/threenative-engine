import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  FrontSide,
  Group,
  MeshStandardMaterial,
} from "three";
import Arbor from "../vendor/arbor.js";
import ForestKit from "../vendor/forest-kit/index.js";
import type { NarvaSeason } from "./narva-kit.js";
import { type IScan, barkScan, coverScan, detailScan } from "./scans.js";
import { staticKitTexture } from "./static-kit-materials.js";
import { StaticKitMesh, type XYZ } from "./static-kit-mesh.js";
import { rgbaWebp } from "./webp.js";

export type NarvaSceneNaturePreset =
  | "birch"
  | "oak"
  | "hazel"
  | "tussock"
  | "reeds"
  | "rock"
  | "log";

export interface INarvaSceneNaturePlacement {
  readonly preset: NarvaSceneNaturePreset;
  readonly position: XYZ;
  readonly scale?: number;
  readonly rotationY?: number;
  readonly variant?: number;
}

/** Bank planting coordinates belong to the example scene; callers can supply their own lots. */
export function narvaSceneBankPlantings(): INarvaSceneNaturePlacement[] {
  const placements: INarvaSceneNaturePlacement[] = [];
  for (const side of [-1, 1]) {
    for (let row = 0; row < 17; row++) {
      const z = -166 + row * 20;
      // Leave crossing and stair axes open for the modular street network.
      if (Math.abs(z - Math.round(z / 40) * 40) < 12) continue;
      placements.push(
        {
          preset: row % 3 === 0 ? "oak" : "birch",
          position: [side * 49, 5, z],
          variant: row % 3,
          rotationY: row * 1.71,
          scale: 0.82 + (row % 3) * 0.09,
        },
        { preset: "hazel", position: [side * 49, 5, z + 5], variant: row % 2, scale: 0.8 },
      );
      for (let clump = 0; clump < 5; clump++) {
        placements.push({
          preset: "tussock",
          position: [side * (48.2 + (clump % 3)), 5, z - 3 + clump * 1.4],
          variant: clump % 2,
          scale: 1.1 + (clump % 3) * 0.35,
        });
      }
    }
    for (let row = 0; row < 62; row++) {
      const z = -173 + row * 5.6;
      if (Math.abs(z - Math.round(z / 40) * 40) < 8.5) continue;
      placements.push({
        preset: "rock",
        position: [side * (39.1 + Math.sin(row * 2.4) * 0.5), 0.12, z],
        variant: row % 3,
        scale: 0.55 + (row % 4) * 0.4,
        rotationY: row * 2.4,
      });
      if (row % 3 !== 0)
        placements.push({
          preset: "reeds",
          position: [side * 38.6, 0.1, z + 0.7],
          variant: row % 2,
          scale: 0.9 + (row % 3) * 0.4,
          rotationY: row * 1.3,
        });
    }
  }
  return placements;
}

async function natureMaterial(
  preset: NarvaSceneNaturePreset,
  season: NarvaSeason,
  scanned: boolean,
  tint: string,
): Promise<MeshStandardMaterial> {
  const grass = preset === "tussock" || preset === "reeds";
  const tree = preset === "birch" || preset === "oak" || preset === "hazel";
  const slot = tree
    ? preset === "birch"
      ? "birch"
      : "wood"
    : grass
      ? "ground"
      : preset === "rock"
        ? "stone"
        : "wood";
  const material = new MeshStandardMaterial({
    name: slot,
    roughness: 0.94,
    vertexColors: true,
    side: grass ? DoubleSide : FrontSide,
  });
  material.color.set(tint);
  if (grass && season !== "summer") material.color.multiply(new Color("#bca67e"));
  if (!scanned) return material;
  let scan: IScan | undefined;
  if (tree) {
    const source = Arbor.PRESETS[preset];
    if (!source) throw new Error(`Narva scene vegetation is missing Arbor ${preset}`);
    scan = await barkScan(source.bark);
    if (!scan) {
      const generated = Arbor.barkTexture(source.bark);
      scan = {
        id: `arbor-${source.bark}`,
        color: await rgbaWebp(generated.width, generated.height, generated.color),
        normal: await rgbaWebp(generated.width, generated.height, generated.normal),
      };
    }
  } else scan = grass ? await coverScan(preset) : await detailScan(preset);
  if (scan) {
    [material.map, material.normalMap] = await Promise.all([
      staticKitTexture(Buffer.from(scan.color), true, `${scan.id} color`),
      staticKitTexture(Buffer.from(scan.normal), false, `${scan.id} normal`),
    ]);
    material.normalScale.setScalar(0.55);
  }
  return material;
}

function naturePrototype(
  preset: NarvaSceneNaturePreset,
  seed: number,
  material: MeshStandardMaterial,
): Group {
  const geometry = new BufferGeometry();
  const tree = preset === "birch" || preset === "oak" || preset === "hazel";
  if (tree) {
    const source = Arbor.PRESETS[preset];
    if (!source) throw new Error(`Narva scene vegetation is missing Arbor ${preset}`);
    const height = preset === "hazel" ? 1.65 : preset === "oak" ? 11.5 : 10.5;
    const { bark } = Arbor.generate(
      { ...source, height: [height, height], leaves: [] },
      { seed, lod: 1 },
    );
    geometry.setAttribute("position", new BufferAttribute(bark.position, 3));
    geometry.setAttribute("normal", new BufferAttribute(bark.normal, 3));
    geometry.setAttribute("uv", new BufferAttribute(bark.uv, 2));
    geometry.setAttribute("color", new BufferAttribute(bark.color, 3));
    geometry.setIndex(new BufferAttribute(bark.index, 1));
  } else {
    const source = ForestKit.PRESETS[preset];
    if (!source) throw new Error(`Narva scene vegetation is missing forest-kit ${preset}`);
    const mesh = source.generate({ seed, lod: 1 });
    geometry.setAttribute("position", new Float32BufferAttribute(mesh.pos, 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(mesh.nor, 3));
    geometry.setAttribute("uv", new Float32BufferAttribute(mesh.uv, 2));
    geometry.setAttribute("color", new Float32BufferAttribute(mesh.col, 3));
    geometry.setIndex(mesh.idx);
    // Retain the existing generator's light/shade variation with a dormant winter palette.
    if (preset === "tussock" || preset === "reeds") {
      const color = geometry.getAttribute("color");
      for (let i = 0; i < color.count; i++) {
        const value = Math.max(color.getX(i), color.getY(i), color.getZ(i));
        color.setXYZ(i, value, value, value);
      }
    }
  }
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  if (!bounds || bounds.isEmpty())
    throw new Error(`Narva scene ${preset} generated empty geometry`);
  const position = geometry.getAttribute("position");
  let radius = 0;
  for (let i = 0; i < position.count; i++) {
    radius = Math.max(radius, Math.hypot(position.getX(i), position.getZ(i)));
  }
  const maximum = preset === "hazel" ? 1.4 : tree ? 3.5 : 2;
  const scale = Math.min(1, maximum / radius);
  geometry.scale(scale, scale, scale);
  const kit = new StaticKitMesh<string>();
  kit.add(material.name, geometry);
  const result = kit.finish(`nature-${preset}-${seed}`, { [material.name]: material });
  result.userData = {
    source: tree ? "Arbor" : "forest-kit",
    preset,
    seed,
    lod: 1,
    leafState: tree ? "bare" : "dormant",
  };
  return result;
}

/** Scene-only clones share geometry and materials; no additional public catalog assets are created. */
export async function buildNarvaSceneNature(
  seed: number,
  season: NarvaSeason,
  finish: "scanned" | "solid",
  tint: string,
  placements: readonly INarvaSceneNaturePlacement[] = narvaSceneBankPlantings(),
): Promise<Group> {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error("Narva scene nature seed must be an unsigned 32-bit integer");
  if (!["summer", "autumn", "winter", "thaw"].includes(season))
    throw new Error("Narva scene nature has an invalid season");
  if (!["scanned", "solid"].includes(finish) || !/^#[\da-f]{6}$/iu.test(tint))
    throw new Error("Narva scene nature has an invalid finish or tint");
  const group = new Group();
  group.name = "narva-scene-nature";
  const materials = new Map<NarvaSceneNaturePreset, MeshStandardMaterial>();
  const prototypes = new Map<string, Group>();
  for (const [index, placement] of placements.entries()) {
    const { preset, position, scale = 1, rotationY = 0, variant = 0 } = placement;
    if (
      position.length !== 3 ||
      !position.every(Number.isFinite) ||
      !Number.isFinite(scale) ||
      scale <= 0 ||
      !Number.isFinite(rotationY) ||
      !Number.isInteger(variant) ||
      variant < 0 ||
      variant > 2
    )
      throw new Error(`Invalid Narva nature placement ${index}`);
    const key = `${preset}-${variant}`;
    let prototype = prototypes.get(key);
    if (!prototype) {
      let material = materials.get(preset);
      if (!material) {
        material = await natureMaterial(preset, season, finish === "scanned", tint);
        materials.set(preset, material);
      }
      prototype = naturePrototype(preset, (seed + variant * 113) >>> 0, material);
      prototypes.set(key, prototype);
    }
    const instance = prototype.clone(true);
    instance.name = `${key}-${index}`;
    instance.position.set(...position);
    instance.rotation.y = rotationY;
    instance.scale.setScalar(scale);
    const bounds = new Box3().setFromObject(instance);
    instance.userData.bounds = { min: bounds.min.toArray(), max: bounds.max.toArray() };
    group.add(instance);
  }
  group.userData = { units: "m", up: "+Y", sourcePresets: [...prototypes.keys()], season };
  return group;
}
