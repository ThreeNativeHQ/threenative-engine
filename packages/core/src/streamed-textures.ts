import { type Mesh, type Object3D, Texture, TextureUtils } from "three";
import { uploadFrame } from "./streaming.js";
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
const UPLOAD_FRAME_BYTES = 16 * 1024 * 1024;

function uploadBytes(texture: Texture): number {
  const { image: source, format, type } = texture;
  const images = Array.isArray(source) ? source : [source];
  let bytes = 0;
  for (const image of images) {
    const mips = image.mipmaps ?? texture.mipmaps ?? [];
    if (mips.length && mips.every((mip: { data?: ArrayBufferView }) => mip.data)) {
      for (const mip of mips) bytes += mip.data.byteLength;
      continue;
    }
    let { width, height, depth = 1 } = image;
    if (!(width > 0 && height > 0)) return UPLOAD_FRAME_BYTES;
    const levels =
      mips.length ||
      (texture.generateMipmaps ? 1 + Math.floor(Math.log2(Math.max(width, height))) : 1);
    for (let i = 0; i < levels; i++) {
      try {
        bytes += TextureUtils.getByteLength(width, height, format, type) * depth;
      } catch {
        // The renderer may support a format that Three cannot size. Give it a whole frame.
        return UPLOAD_FRAME_BYTES;
      }
      width = Math.max(1, width >> 1);
      height = Math.max(1, height >> 1);
      if ("isData3DTexture" in texture) depth = Math.max(1, depth >> 1);
    }
  }
  return bytes;
}

/** One line for each renderer: ten models that arrive together must not send their pictures in one task each. */
const uploadLines = new WeakMap<object, { tail: Promise<void>; draw: number; bytes: number }>();

/** Leave incomplete compressed chains to the mip streamer. */
function picturesOf(root: Object3D | Texture): Set<Texture> {
  const found = new Set<Texture>();
  const add = (texture: Texture): void => {
    if (!texture.image) return;
    if (
      "isCompressedTexture" in texture &&
      (!uploadFrame.visible ||
        !texture.mipmaps?.length ||
        !texture.mipmaps.every((level) => "data" in level && level.data))
    )
      return;
    found.add(texture);
  };
  if (root instanceof Texture) add(root);
  else {
    const read = new Map<object, readonly Texture[]>();
    root.traverse((object) => forEachMaterialTexture(object as Mesh, add, read));
  }
  return found;
}

export async function uploadTextures(renderer: unknown, root: Object3D | Texture): Promise<void> {
  return warmTextures(renderer, root);
}

async function warmTextures(
  renderer: unknown,
  root: Object3D | Texture,
  stopped?: () => boolean,
): Promise<void> {
  const target = renderer as
    | {
        initTexture?: (texture: Texture) => void;
        info?: { engine?: { frameGateSkips?: number } };
      }
    | null
    | undefined;
  if (typeof target?.initTexture !== "function") return;
  const line = uploadLines.get(target) ?? { tail: Promise.resolve(), draw: -1, bytes: 0 };
  const fits = (bytes: number): boolean => {
    const draw = uploadFrame.count - (target.info?.engine?.frameGateSkips ?? 0);
    if (line.draw !== draw) {
      line.draw = draw;
      line.bytes = 0;
    }
    // An oversized picture can go first, but it gets the frame to itself.
    if (line.bytes && line.bytes + bytes > UPLOAD_FRAME_BYTES) return false;
    line.bytes += bytes;
    return true;
  };
  const send = async (): Promise<void> => {
    if (stopped?.()) return;
    let since = performance.now();
    for (const texture of picturesOf(root)) {
      if (performance.now() - since >= UPLOAD_TASK_MS) {
        await yieldToHost();
        since = performance.now();
      }
      if (stopped?.()) return;
      if (uploadFrame.visible) {
        const bytes = uploadBytes(texture);
        while (uploadFrame.visible && !fits(bytes)) {
          await uploadFrame.next();
          if (stopped?.()) return;
          since = performance.now();
        }
      }
      target.initTexture?.(texture);
    }
  };
  const turn = line.tail.then(send);
  line.tail = turn.catch(() => undefined);
  uploadLines.set(target, line);
  return turn;
}

/** Stage externally decoded models for a single mutable consumer each. */
export function createModelQueue<T extends { scene: Object3D }>(
  loader: { loadAsync(path: string, progress?: (event: ProgressEvent) => void): Promise<T> },
  renderer: unknown,
  resources?: Pick<import("./scene.js").ISceneResources, "own">,
): {
  preload(paths: readonly string[], progress?: (event: ProgressEvent) => void): void;
  loadAsync(path: string): Promise<T>;
  dispose(): void;
} {
  const pending = new Map<string, Promise<T>>();
  const waiting = new Set<(reason: Error) => void>();
  let closed: Error | undefined;
  const stopped = () => closed !== undefined;
  function close(): void {
    if (closed) return;
    closed = Object.assign(new Error("Model queue disposed"), { name: "AbortError" });
    pending.clear();
    for (const reject of waiting) reject(closed);
    waiting.clear();
  }
  const dispose = resources?.own("model queue", close) ?? close;

  function load(
    path: string,
    stage: boolean,
    progress?: (event: ProgressEvent) => void,
  ): Promise<T> {
    if (closed) return Promise.reject(closed);
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const result = new Promise<T>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    if (stage) {
      // A loader may synchronously report progress and reenter this queue.
      pending.set(path, result);
      void result.catch(() => undefined);
    }
    waiting.add(reject);
    // The external loader owns transport and decoded resources. Cancel the handoff,
    // progress and uploads without aborting other users of its LoadingManager.
    async function run(): Promise<void> {
      try {
        const model = await loader.loadAsync(
          path,
          progress &&
            ((event) => {
              if (!closed) progress(event);
            }),
        );
        if (closed) return;
        resolve(model);
        void warmTextures(renderer, model.scene, stopped).catch(() => undefined);
      } catch (error) {
        reject(error);
      } finally {
        waiting.delete(reject);
      }
    }
    void run();
    return result;
  }
  return {
    dispose,
    preload(paths, progress) {
      for (const path of paths) {
        if (closed) break;
        if (!pending.has(path)) void load(path, true, progress);
      }
    },
    loadAsync(path) {
      const file = pending.get(path);
      if (!file) return load(path, false);
      pending.delete(path);
      return file;
    },
  };
}
