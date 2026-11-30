/**
 * Node-side helpers for `scripts/bake-<name>.mjs`: build a procedural model in three.js, merge it
 * by material, ground it, and write one self-contained `.glb` stamped `tnOrigin: "procedural"`.
 *
 * Every bake script used to re-author the same 90 to 150 lines (a `FileReader` polyfill, the
 * `GLTFExporter` extras, material factories, a merge, a grounding check). Import this instead.
 * Nothing here decides how the model looks: the geometry, colours and finishes are the script's.
 */
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  type ColorRepresentation,
  Group,
  type Material,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  Vector3,
} from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { mergeByMaterial } from "./merge-parts.js";

/**
 * `mergeByMaterial` from `@threenative/core`, re-exported so a bake script has one import.
 * `exportProceduralGlb` already merges by material; call this only to merge before editing meshes.
 *
 * @situation merge a baked model's many boxes and cylinders into one mesh per material before export
 * @constraint returns new unparented meshes in root's local space; the originals stay in the tree
 * @example const merged = mergeByMaterial(root, { label: "lamp" });
 */
export { mergeByMaterial } from "./merge-parts.js";

export interface IPbrMaterialOptions {
  readonly metalness?: number;
  readonly name?: string;
  readonly roughness?: number;
}

/** The finishes a baked prop keeps asking for: a painted shell, glass, rubber, alloy and carbon. */
export type PbrPresetName = "alloy" | "carbon" | "glass" | "paint" | "rubber";

/** One preset's values: pass the whole object as `createPbrMaterial`'s options, `color` included. */
export interface IPbrPreset {
  readonly color: number;
  readonly metalness: number;
  readonly name: string;
  readonly roughness: number;
}

const PBR_PRESETS: Readonly<Record<PbrPresetName, IPbrPreset>> = {
  alloy: { color: 0xb9c0c8, metalness: 0.86, name: "alloy", roughness: 0.26 },
  // Not black: at 0x23262b every aero part went to the same void and the tail read as a hole.
  carbon: { color: 0x3a3f47, metalness: 0.24, name: "carbon", roughness: 0.46 },
  glass: { color: 0x3f5a70, metalness: 0.55, name: "glass", roughness: 0.1 },
  paint: { color: 0xd93a3a, metalness: 0.18, name: "paint", roughness: 0.3 },
  rubber: { color: 0x1a1d22, metalness: 0, name: "rubber", roughness: 0.94 },
};

/**
 * The racing kit's car finishes, as numbers a bake script can start from: a painted shell
 * (18% metal, 0.3 roughness), tinted glass, tyre rubber, polished alloy and a lit dark carbon.
 * These are the template's own values, so a preset adds no art direction of its own.
 * @requires import { pbrPreset } from "@threenative/core/bake"
 * @situation glass, rubber, alloy material for a baked prop
 * @situation paint, carbon and metal finish for a baked model
 * @constraint every field is an override: pbrPreset("paint", { color, roughness }) changes one value and keeps the rest
 * @example const paint = pbrPreset("paint"); const body = createPbrMaterial(paint.color, paint);
 */
export function pbrPreset(name: PbrPresetName, overrides: Partial<IPbrPreset> = {}): IPbrPreset {
  const preset = PBR_PRESETS[name];
  if (preset === undefined) {
    throw new Error(
      `pbrPreset(${String(name)}): expected one of ${Object.keys(PBR_PRESETS).join(", ")}.`,
    );
  }
  return { ...preset, ...overrides };
}

/** One cross-section of a lofted hull. */
export interface ILoftSection {
  /** The lowest point of the section, in metres. */
  readonly bottom: number;
  /** Half the widest width of the section, at its sill. */
  readonly halfWidth: number;
  /** The highest point of the section, in metres. */
  readonly top: number;
  /**
   * The width multiplier at the top of the section. Below 1 the section narrows towards its roof,
   * so its shoulder stays the widest part; at 1 it is a rounded slab.
   */
  readonly topScale: number;
  /** Where along the length this section sits, in metres. */
  readonly x: number;
}

export interface ILoftSectionOptions {
  /** Points around each section. Default 20; fewer is cheaper and reads harder-edged. */
  readonly segments?: number;
}

const LOFT_SEGMENTS = 20;
/** Superellipse exponent. 2 is an ellipse, large is a box; 3.4 keeps a crisp shoulder crease. */
const LOFT_SHARPNESS = 3.4;

function loftPoint(
  station: ILoftSection,
  index: number,
  segments: number,
): [number, number, number] {
  const theta = (index / segments) * Math.PI * 2;
  const cz = Math.cos(theta);
  const cy = Math.sin(theta);
  const exponent = 2 / LOFT_SHARPNESS;
  const sz = Math.sign(cz) * Math.abs(cz) ** exponent;
  const sy = Math.sign(cy) * Math.abs(cy) ** exponent;
  const halfHeight = (station.top - station.bottom) / 2;
  const centre = (station.top + station.bottom) / 2;
  // Lerp the half-width from full at the sill to `topScale` at the roof.
  const width = station.halfWidth * (1 + (station.topScale - 1) * ((sy + 1) / 2));
  return [station.x, centre + halfHeight * sy, width * sz];
}

/**
 * Stitch cross-sections along a length into a closed hull with capped ends: a car body from its
 * stations, a fuselage from its frames, a blade or a trunk from three profiles.
 * @requires import { loftSections } from "@threenative/core/bake"
 * @situation loft a car body from cross-sections
 * @situation sweep a profile of stations along a length into a closed hull
 * @constraint the sections are yours: every dimension comes from the array, so the shape changes without touching this
 * @override segments
 * @example const body = loftSections([{ x: 2, bottom: 0.2, top: 0.44, halfWidth: 0.36, topScale: 0.82 }, { x: -2, bottom: 0.3, top: 0.5, halfWidth: 0.4, topScale: 0.9 }], { segments: 24 });
 */
export function loftSections(
  input: readonly ILoftSection[],
  options: ILoftSectionOptions = {},
): BufferGeometry {
  if (input.length < 2) throw new Error("loftSections needs at least two sections.");
  const segments = options.segments ?? LOFT_SEGMENTS;
  if (!Number.isSafeInteger(segments) || segments < 3) {
    throw new Error(
      `loftSections(segments): expected a whole number of 3 or more, got ${String(segments)}.`,
    );
  }
  // Sorted, not taken as given. The winding that makes a face point outwards depends on the sign
  // of the step in x, so a station list authored nose-first builds the whole hull inside-out:
  // backface culling then hides the body and shows its interior, and every part mounted on it
  // appears to float in a hollow shell. Sorting here means the profile can be authored in
  // whichever direction is clearer.
  const stations = [...input].sort((a, b) => a.x - b.x);
  const positions: number[] = [];
  const push = (point: readonly [number, number, number]): void => {
    positions.push(point[0], point[1], point[2]);
  };
  for (let s = 0; s < stations.length - 1; s += 1) {
    const near = stations[s];
    const far = stations[s + 1];
    if (near === undefined || far === undefined) continue;
    for (let i = 0; i < segments; i += 1) {
      const next = (i + 1) % segments;
      const a = loftPoint(near, i, segments);
      const b = loftPoint(far, i, segments);
      const c = loftPoint(far, next, segments);
      const d = loftPoint(near, next, segments);
      push(a);
      push(b);
      push(c);
      push(a);
      push(c);
      push(d);
    }
  }
  const cap = (station: ILoftSection, outwards: boolean): void => {
    const centre: [number, number, number] = [station.x, (station.top + station.bottom) / 2, 0];
    for (let i = 0; i < segments; i += 1) {
      const next = (i + 1) % segments;
      push(centre);
      push(loftPoint(station, outwards ? i : next, segments));
      push(loftPoint(station, outwards ? next : i, segments));
    }
  };
  const first = stations[0];
  const last = stations[stations.length - 1];
  if (first !== undefined) cap(first, false);
  if (last !== undefined) cap(last, true);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * A plain PBR material (`MeshStandardMaterial`). Give each distinct finish its own `name`: the name
 * is the glTF material name and `inspect` lists it.
 * @requires import { createPbrMaterial } from "@threenative/core/bake"
 * @situation bake a procedural model to a glb: make a painted, metal or rubber material for a part
 * @example const paint = createPbrMaterial(0xcc2222, { name: "paint", metalness: 0.6, roughness: 0.3 });
 */
export function createPbrMaterial(
  color: ColorRepresentation,
  options: IPbrMaterialOptions = {},
): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color,
    metalness: options.metalness ?? 0,
    name: options.name ?? "",
    roughness: options.roughness ?? 0.7,
  });
}

/**
 * A glowing material: the colour is emitted at `intensity`, with the surface itself dark so it
 * reads as a light source (a lamp, a screen, a neon strip).
 * @requires import { createEmissiveMaterial } from "@threenative/core/bake"
 * @situation bake a procedural model to a glb: make a lamp, neon strip, window or screen glow
 * @example const neon = createEmissiveMaterial(0x33ffee, 2, { name: "neon" });
 */
export function createEmissiveMaterial(
  color: ColorRepresentation,
  intensity = 1,
  options: IPbrMaterialOptions = {},
): MeshStandardMaterial {
  const material = createPbrMaterial(0x000000, { roughness: 0.4, ...options });
  material.emissive.set(color);
  material.emissiveIntensity = intensity;
  return material;
}

export interface IPartPlacement {
  readonly name?: string;
  readonly position?: readonly [number, number, number];
  /** Euler angles in radians, XYZ order. */
  readonly rotation?: readonly [number, number, number];
  readonly scale?: number | readonly [number, number, number];
}

/**
 * Add one primitive to a model: geometry, material and where it sits. Returns the mesh.
 * @requires import { addPart } from "@threenative/core/bake"
 * @situation add a box, cylinder or sphere primitive to the group a bake script is building
 * @example addPart(root, new BoxGeometry(2, 0.5, 4), paint, { position: [0, 0.5, 0], name: "body" });
 */
export function addPart(
  parent: Object3D,
  geometry: BufferGeometry,
  material: Material,
  placement: IPartPlacement = {},
): Mesh {
  const mesh = new Mesh(geometry, material);
  if (placement.name !== undefined) mesh.name = placement.name;
  if (placement.position) mesh.position.set(...placement.position);
  if (placement.rotation) mesh.rotation.set(...placement.rotation);
  const scale = placement.scale;
  if (typeof scale === "number") mesh.scale.setScalar(scale);
  else if (scale) mesh.scale.set(...scale);
  parent.add(mesh);
  return mesh;
}

/**
 * Strip a donor model (a downloaded or Blender-exported scene) of its materials, textures and
 * vertex colours and put one `material` on every mesh, so the script paints it. Mutates and
 * returns `root`.
 * @requires import { prepareDonorWithoutMaterials } from "@threenative/core/bake"
 * @situation strip a donor mesh of its materials, textures and vertex colours before a bake script repaints it
 * @example prepareDonorWithoutMaterials(donor.scene, createPbrMaterial(0x888888, { name: "base" }));
 */
export function prepareDonorWithoutMaterials<T extends Object3D>(root: T, material: Material): T {
  root.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    for (const old of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (old !== material) old.dispose();
    }
    mesh.material = material;
    mesh.geometry.deleteAttribute("color");
  });
  return root;
}

export interface IExportProceduralGlbOptions {
  /** Shift the model up or down so its lowest point is y = 0. Default true. */
  readonly groundToZero?: boolean;
  /** Merge meshes that share a material into one. Default true. */
  readonly merge?: boolean;
  /** Written to the GLB as `asset.extras.tnPrompt`: what this model is. */
  readonly prompt: string;
  /** Refuse a model whose longest axis is outside `[min, max]` metres. A non-finite or empty bound always throws. */
  readonly validateBounds?: { readonly max?: number; readonly min?: number };
}

export interface IProceduralGlbReceipt {
  /** Draw groups (meshes) in the written file. */
  readonly drawGroups: number;
  readonly bytes: number;
  readonly materials: readonly string[];
  /** Lowest point in metres; 0 when grounded. */
  readonly minY: number;
  readonly path: string;
  readonly size: readonly [number, number, number];
  readonly triangles: number;
}

/** three's `GLTFExporter` reads its Blob through `FileReader`, which Node lacks. */
function ensureFileReader(): void {
  if (Reflect.has(globalThis, "FileReader")) return;
  Reflect.set(
    globalThis,
    "FileReader",
    class {
      result: ArrayBuffer | null = null;
      onloadend: (() => void) | null = null;
      readAsArrayBuffer(blob: Blob): void {
        void blob.arrayBuffer().then((buffer) => {
          this.result = buffer;
          this.onloadend?.();
        });
      }
    },
  );
}

function countTriangles(geometry: BufferGeometry): number {
  return Math.floor((geometry.index?.count ?? geometry.getAttribute("position")?.count ?? 0) / 3);
}

/** Three's writer typings leave out `json`, the glTF document it is building. */
function hasAssetJson(
  writer: object,
): writer is { json: { asset: { extras?: Record<string, unknown> } } } {
  return "json" in writer;
}

/**
 * Merge, ground, check and write a procedural model as a self-contained binary `.glb` whose
 * `asset.extras` carry `tnOrigin: "procedural"` and `tnPrompt`. Returns what it wrote.
 * @requires import { exportProceduralGlb } from "@threenative/core/bake"
 * @situation bake a procedural model to a glb under assets/ with a node script (scripts/bake-name.mjs)
 * @constraint node only (it writes a file); the model's look, colours and geometry come from the script
 * @example const receipt = await exportProceduralGlb(root, "assets/lamp.glb", { prompt: "street lamp" });
 */
export async function exportProceduralGlb(
  root: Object3D,
  outPath: string,
  options: IExportProceduralGlbOptions,
): Promise<IProceduralGlbReceipt> {
  ensureFileReader();
  const scene = new Group();
  scene.name = root.name;
  if (options.merge === false) scene.add(root);
  else for (const mesh of mergeByMaterial(root, { label: options.prompt })) scene.add(mesh);
  scene.updateMatrixWorld(true);
  const box = new Box3().setFromObject(scene);
  const size = box.getSize(new Vector3());
  if (box.isEmpty() || ![size.x, size.y, size.z, box.min.y].every(Number.isFinite)) {
    throw new Error(`exportProceduralGlb(${options.prompt}): the model has no finite bounds.`);
  }
  const longest = Math.max(size.x, size.y, size.z);
  const { max, min } = options.validateBounds ?? {};
  if ((max !== undefined && longest > max) || (min !== undefined && longest < min)) {
    throw new Error(
      `exportProceduralGlb(${options.prompt}): longest axis ${longest.toFixed(3)} m is outside [${min ?? 0}, ${max ?? "inf"}].`,
    );
  }
  if (options.groundToZero !== false) {
    scene.position.y -= box.min.y;
    scene.updateMatrixWorld(true);
  }
  const grounded = new Box3().setFromObject(scene);
  const meshes: Mesh[] = [];
  const materials = new Set<string>();
  let triangles = 0;
  scene.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    meshes.push(mesh);
    triangles += countTriangles(mesh.geometry);
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      materials.add(material.name || "(unnamed)");
    }
  });
  const exporter = new GLTFExporter();
  exporter.register((writer) => ({
    afterParse() {
      // `json` is the writer's document; three's typings leave it out.
      if (!hasAssetJson(writer)) throw new Error("GLTFExporter writer carries no glTF document.");
      writer.json.asset.extras = { tnOrigin: "procedural", tnPrompt: options.prompt };
    },
    name: "ThreeNativeProceduralOrigin",
  }));
  const glb = (await exporter.parseAsync(scene, { binary: true })) as ArrayBuffer;
  // Node only, and behind a specifier the bundler cannot resolve: a kit's render source imports
  // `loftSections` from this same module, and a literal `node:` import there made every browser
  // build of that kit warn `Module "fs/promises" has been externalized for browser compatibility`.
  // The browser never runs this path; the specifier is built at runtime so the graph stays clean.
  const node = "node:";
  const { mkdir, writeFile } = (await import(/* @vite-ignore */ `${node}fs/promises`)) as {
    readonly mkdir: typeof import("node:fs/promises").mkdir;
    readonly writeFile: typeof import("node:fs/promises").writeFile;
  };
  const { dirname } = (await import(/* @vite-ignore */ `${node}path`)) as {
    readonly dirname: typeof import("node:path").dirname;
  };
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, new Uint8Array(glb));
  return {
    bytes: glb.byteLength,
    drawGroups: meshes.length,
    materials: [...materials],
    minY: Math.abs(grounded.min.y) < 1e-6 ? 0 : grounded.min.y,
    path: outPath,
    size: [size.x, size.y, size.z],
    triangles,
  };
}
