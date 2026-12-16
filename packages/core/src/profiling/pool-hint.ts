import type { Object3D } from "three";

/** The marker a dev launch prints when a settled scene keeps creating geometry or materials. */
export const POOL_HINT_MARKER = "TN_POOL_HINT";

/** Short-lived geometries plus materials, over the settled windows, that earn the one hint per scene. */
const POOL_HINT_THRESHOLD = 16;

export interface IPoolHint {
  readonly geometries: number;
  readonly materials: number;
  /** Settled windows the count covers. */
  readonly windows: number;
  readonly hint: string;
}

/**
 * Dev-launch only: geometries and materials that appear in the scene after it settled and then leave.
 *
 * A fresh `BufferGeometry` or material mid-game is an upload and, on first draw, a pipeline compile:
 * the classic hitch behind a burst of `new Mesh(new SphereGeometry(), new MeshStandardMaterial())`.
 * The first settled window records what the scene already holds; each later window walks the scene
 * once, notes identities it has not seen, and counts the noted ones that are gone again. Content
 * that arrives late and stays (a fleet, a level, a streamed chunk) is not churn and no pool helps
 * it, so it never counts; telemetry on 0.3.42 showed 96 such geometries blamed in one window.
 * Retirements must land in two windows, so one level swap stays quiet. One line per scene, then
 * silent. Counts only, never a name. The game loop calls it only in a dev launch, so a shipped game
 * pays nothing.
 */
export class PoolHint {
  #owner: unknown;
  #seen = new WeakSet<object>();
  /** Post-baseline identities still in the scene at the last walk, with their kind. */
  #fresh = new Map<object, "geometry" | "material">();
  #retireWindows = 0;
  #geometries = 0;
  #materials = 0;
  #windows = -1;
  #reported = false;

  /** Walks `root` once for `owner` (the running scene); returns the hint the first time it is earned. */
  check(owner: unknown, root: Object3D): IPoolHint | undefined {
    if (owner !== this.#owner) {
      this.#owner = owner;
      this.#seen = new WeakSet();
      this.#fresh = new Map();
      this.#retireWindows = 0;
      this.#geometries = 0;
      this.#materials = 0;
      this.#windows = -1;
      this.#reported = false;
    }
    if (this.#reported) return undefined;
    const baseline = this.#windows < 0;
    this.#windows += 1;
    const present = new Set<object>();
    const note = (item: object, kind: "geometry" | "material"): void => {
      if (!this.#seen.has(item)) {
        this.#seen.add(item);
        if (!baseline) this.#fresh.set(item, kind);
      }
      if (this.#fresh.has(item)) present.add(item);
    };
    root.traverse((object) => {
      const { geometry, material } = object as {
        geometry?: object | null;
        material?: object | null | Array<object | null>;
      };
      // AutoBatch's merged meshes are the engine's, rebuilt when a source changes: not the game's churn.
      if (object.userData.autoBatch !== undefined) return;
      if (geometry != null) note(geometry, "geometry");
      // A WeakSet refuses null, and a game may leave either slot empty.
      for (const each of Array.isArray(material) ? material : [material])
        if (each != null) note(each, "material");
    });
    let retired = 0;
    for (const [item, kind] of this.#fresh) {
      if (present.has(item)) continue;
      this.#fresh.delete(item);
      retired += 1;
      if (kind === "geometry") this.#geometries += 1;
      else this.#materials += 1;
    }
    if (retired > 0) this.#retireWindows += 1;
    if (this.#retireWindows < 2) return undefined;
    if (this.#geometries + this.#materials < POOL_HINT_THRESHOLD) return undefined;
    this.#reported = true;
    this.#fresh = new Map();
    return {
      geometries: this.#geometries,
      materials: this.#materials,
      windows: this.#windows,
      hint: "create geometry and materials once in load() and reuse them; for short-lived objects keep a pool of meshes and toggle visible instead of new Mesh",
    };
  }
}
