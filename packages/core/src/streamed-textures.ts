import { type Mesh, type Object3D, Texture } from "three";
import { yieldToHost } from "./warmup.js";

/** The material texture slots a model's images reach (glTF's own, plus the physical extensions). */
const TEXTURE_SLOTS = [
  "map",
  "normalMap",
  "roughnessMap",
  "metalnessMap",
  "aoMap",
  "emissiveMap",
  "alphaMap",
  "bumpMap",
  "lightMap",
  "displacementMap",
  "clearcoatMap",
  "clearcoatNormalMap",
  "clearcoatRoughnessMap",
  "sheenColorMap",
  "sheenRoughnessMap",
  "transmissionMap",
  "thicknessMap",
  "iridescenceMap",
  "specularColorMap",
  "specularIntensityMap",
] as const;

type SlottedMaterial = Record<string, unknown> & { needsUpdate?: boolean };

type Releasable = { dispose?: () => void };

/** Texture state a game sets after load (sampler, transform, tags); the whole file keeps it. */
const CARRIED = [
  "anisotropy",
  "wrapS",
  "wrapT",
  "magFilter",
  "minFilter",
  "colorSpace",
  "channel",
  "rotation",
  "matrixAutoUpdate",
  "userData",
] as const;
const CARRIED_VECTORS = ["offset", "repeat", "center", "matrix"] as const;

/** Gives `next` what the game set on `from`, so the swap changes the mips and nothing else. */
function carry(from: Record<string, unknown>, next: Record<string, unknown>): void {
  for (const name of CARRIED) if (name in from) next[name] = from[name];
  for (const name of CARRIED_VECTORS)
    (next[name] as { copy?: (value: unknown) => void } | undefined)?.copy?.(from[name]);
}

const materialsOf = (mesh: Mesh | undefined): SlottedMaterial[] =>
  ([] as unknown[]).concat(mesh?.material).filter(Boolean) as SlottedMaterial[];

/**
 * Visits each sampled texture of a mesh without rebuilding its material slots. A walk over many meshes
 * passes one `read` map: a slot read crosses the bridge on the owned engine, so a material that meshes
 * share is read once in the walk (`TN_BRIDGE_WARNING` named `clearcoatNormalMap`, 2 to 4 ms a scan).
 */
export function forEachMaterialTexture(
  mesh: Mesh,
  visit: (texture: Texture) => void,
  read?: Map<object, readonly Texture[]>,
): void {
  for (const material of materialsOf(mesh)) {
    let textures = read?.get(material);
    if (textures === undefined) {
      textures = TEXTURE_SLOTS.map((slot) => material[slot]).filter(
        (texture): texture is Texture => texture instanceof Texture,
      );
      read?.set(material, textures);
    }
    for (const texture of textures) visit(texture);
  }
}

/**
 * PRD-860 Phase 2: the coarse model drew with each texture's resident mips; the full model parses
 * with the whole files. Call this at the coarse load: it records the textures the coarse model
 * brought. The returned function takes the full model's meshes when they land and puts the whole
 * texture in every slot that still holds a recorded one, on whatever material the mesh has now, so a
 * clone of the material takes it too while a texture or material the game set meanwhile stays. The
 * whole texture takes what the game set on the resident one (anisotropy, wrap, transform). It
 * releases the replaced resident textures and every full-model texture nothing took. With
 * `swap: false` (no resident mips were served, so the coarse textures are already whole) it only
 * releases the full model's copies. Returns how many slots swapped.
 */
export function streamedTextureUpgrade(
  coarse: readonly Mesh[],
): (
  full: readonly Mesh[],
  swap: boolean,
  processed?: WeakSet<object>,
  shouldSwap?: (texture: Texture) => boolean,
) => number {
  const loaded = coarse.map((mesh) =>
    materialsOf(mesh).map((material) => TEXTURE_SLOTS.map((name) => material[name])),
  );
  return (full, swap, processed, shouldSwap) => {
    const whole = new Map<Releasable, Releasable>();
    const unused = new Set<Releasable>();
    full.forEach((mesh, index) =>
      materialsOf(mesh).forEach((material, slot) =>
        TEXTURE_SLOTS.forEach((name, at) => {
          const next = material[name] as Releasable | null | undefined;
          const resident = loaded[index]?.[slot]?.[at] as Releasable | null | undefined;
          if (!next || next === resident) return;
          if (swap && resident && (shouldSwap === undefined || shouldSwap(resident as Texture)))
            whole.set(resident, next);
          else unused.add(next);
        }),
      ),
    );
    const replaced = new Set<Releasable>();
    const taken = new Set<Releasable>();
    let swapped = 0;
    for (const mesh of whole.size > 0 ? coarse : [])
      for (const material of materialsOf(mesh)) {
        let changed = false;
        for (const name of TEXTURE_SLOTS) {
          const resident = material[name] as Releasable | null | undefined;
          const next = resident ? whole.get(resident) : undefined;
          if (resident === null || resident === undefined || next === undefined) continue;
          if (!taken.has(next))
            carry(resident as Record<string, unknown>, next as Record<string, unknown>);
          material[name] = next;
          replaced.add(resident);
          taken.add(next);
          swapped += 1;
          changed = true;
        }
        if (changed) material.needsUpdate = true;
      }
    for (const next of whole.values()) unused.add(next);
    for (const texture of replaced) texture.dispose?.();
    for (const texture of unused) {
      processed?.add(texture);
      if (!taken.has(texture)) texture.dispose?.();
    }
    return swapped;
  };
}

/** How long one task may send pictures before the page gets its turn. One 2048x2048 picture takes 2 ms. */
const UPLOAD_TASK_MS = 8;
/** One line for each renderer: ten models that arrive together must not send their pictures in one task each. */
const uploadLines = new WeakMap<object, Promise<void>>();

/** A compressed file streams its levels by itself, and a texture without a picture has nothing to send. */
function picturesOf(root: Object3D | Texture): Set<Texture> {
  const found = new Set<Texture>();
  const add = (texture: Texture): void => {
    if (texture.image && !("isCompressedTexture" in texture)) found.add(texture);
  };
  if (root instanceof Texture) add(root);
  else {
    const read = new Map<object, readonly Texture[]>();
    root.traverse((object) => forEachMaterialTexture(object as Mesh, add, read));
  }
  return found;
}

export async function uploadTextures(renderer: unknown, root: Object3D | Texture): Promise<void> {
  const target = renderer as { initTexture?: (texture: Texture) => void } | null | undefined;
  if (typeof target?.initTexture !== "function") return;
  const send = async (): Promise<void> => {
    let since = performance.now();
    for (const texture of picturesOf(root)) {
      if (performance.now() - since >= UPLOAD_TASK_MS) {
        await yieldToHost();
        since = performance.now();
      }
      target.initTexture?.(texture);
    }
  };
  const turn = (uploadLines.get(target) ?? Promise.resolve()).then(send);
  uploadLines.set(
    target,
    turn.catch(() => undefined),
  );
  return turn;
}

/** Stage externally decoded models for a single mutable consumer each. */
export function createModelQueue<T extends { scene: Object3D }>(
  loader: { loadAsync(path: string, progress?: (event: ProgressEvent) => void): Promise<T> },
  renderer: unknown,
): {
  preload(paths: readonly string[], progress?: (event: ProgressEvent) => void): void;
  loadAsync(path: string): Promise<T>;
} {
  const pending = new Map<string, Promise<T>>();
  async function load(path: string, progress?: (event: ProgressEvent) => void): Promise<T> {
    const model = await loader.loadAsync(path, progress);
    void uploadTextures(renderer, model.scene).catch(() => undefined);
    return model;
  }
  return {
    preload(paths, progress) {
      for (const path of paths) {
        if (pending.has(path)) continue;
        // Reserve before starting. A synchronous loader callback can itself request the model.
        let start!: () => void;
        const file = new Promise<T>((resolve) => {
          start = () => resolve(load(path, progress));
        });
        pending.set(path, file);
        // The owner still sees the original rejection when it takes this file.
        void file.catch(() => undefined);
        start();
      }
    },
    loadAsync(path) {
      const file = pending.get(path);
      if (!file) return load(path);
      pending.delete(path);
      return file;
    },
  };
}
