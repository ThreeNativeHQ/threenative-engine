import type { Object3D } from "three";

/** The marker a dev launch prints when a settled scene keeps creating geometry or materials. */
export const POOL_HINT_MARKER = "TN_POOL_HINT";

/** New geometries plus materials, over the settled windows, that earn the one hint per scene. */
const POOL_HINT_THRESHOLD = 16;

export interface IPoolHint {
  readonly geometries: number;
  readonly materials: number;
  /** Settled windows the count covers. */
  readonly windows: number;
  readonly hint: string;
}

/**
 * Dev-launch only: geometries and materials that first appear in the scene after it settled.
 *
 * A fresh `BufferGeometry` or material mid-game is an upload and, on first draw, a pipeline compile:
 * the classic hitch behind a burst of `new Mesh(new SphereGeometry(), new MeshStandardMaterial())`.
 * The first settled window records what the scene already holds; each later window walks the scene
 * once and counts identities it has not seen. One line per scene, then silent. Counts only, never a
 * name. The game loop calls it only in a dev launch, so a shipped game pays nothing.
 */
export class PoolHint {
  #owner: unknown;
  #seen = new WeakSet<object>();
  #geometries = 0;
  #materials = 0;
  #windows = -1;
  #reported = false;

  /** Walks `root` once for `owner` (the running scene); returns the hint the first time it is earned. */
  check(owner: unknown, root: Object3D): IPoolHint | undefined {
    if (owner !== this.#owner) {
      this.#owner = owner;
      this.#seen = new WeakSet();
      this.#geometries = 0;
      this.#materials = 0;
      this.#windows = -1;
      this.#reported = false;
    }
    if (this.#reported) return undefined;
    const baseline = this.#windows < 0;
    this.#windows += 1;
    root.traverse((object) => {
      const { geometry, material } = object as {
        geometry?: object | null;
        material?: object | null | Array<object | null>;
      };
      if (geometry != null && !this.#seen.has(geometry)) {
        this.#seen.add(geometry);
        if (!baseline) this.#geometries += 1;
      }
      for (const each of Array.isArray(material) ? material : [material]) {
        // A WeakSet refuses null, and a game may leave either slot empty.
        if (each == null || this.#seen.has(each)) continue;
        this.#seen.add(each);
        if (!baseline) this.#materials += 1;
      }
    });
    if (this.#geometries + this.#materials < POOL_HINT_THRESHOLD) return undefined;
    this.#reported = true;
    return {
      geometries: this.#geometries,
      materials: this.#materials,
      windows: this.#windows,
      hint: "create geometry and materials once in load() and reuse them; for short-lived objects keep a pool of meshes and toggle visible instead of new Mesh",
    };
  }
}
