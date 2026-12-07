import { type ICtx, Scene, type SceneFrame } from "@threenative/core";
import {
  AmbientLight,
  BoxGeometry,
  DirectionalLight,
  Group,
  Mesh,
  MeshStandardMaterial,
  type PerspectiveCamera,
  SphereGeometry,
} from "three";

/**
 * A deterministic hitch workload, in fixed-step ticks:
 *
 * - a static town of distinct box geometries over five shared materials (what AutoBatch merges);
 * - six rigid "kids" that share those materials, stand still on a title screen, then start moving
 *   at {@link GAMEPLAY_TICK}: each limb starts swinging on its own tick, the root walks later;
 * - a 240-mesh burst every {@link BURST_EVERY} ticks that lives {@link BURST_LIFE} ticks, which carries
 *   the unbatched mesh count across the render projection's 200-mesh floor and back.
 */
export const GAMEPLAY_TICK = 240;
const BURST_START = GAMEPLAY_TICK + 180;
const BURST_EVERY = 150;
const BURST_LIFE = 60;
const BURST_COUNT = 240;
const TOWN_SIDE = 24;
const KIDS = 6;
const LIMB_PARTS = 9;

/** Deterministic pseudo-random sizes: the same scene on every run and engine. */
function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

interface IKid {
  readonly root: Group;
  readonly limbs: Group[];
  readonly start: number;
}

const STALL_MS = Number(new URLSearchParams(globalThis.location?.search).get("stall") ?? 0);

export class Lab extends Scene {
  static override readonly initialState = {};

  override enter(ctx: ICtx): SceneFrame {
    const camera = ctx.camera as PerspectiveCamera;
    camera.fov = 60;
    camera.near = 0.1;
    camera.far = 400;
    camera.position.set(0, 38, 62);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    ctx.add(camera);
    ctx.scene.add(new AmbientLight(0xffffff, 1.2));
    const sun = new DirectionalLight(0xffffff, 2.2);
    sun.position.set(20, 40, 15);
    ctx.scene.add(sun);

    const random = lcg(1337);
    const colors = [0xb86b4b, 0x6b8fb8, 0x8fb86b, 0xd8c27a, 0x9a7ab8];
    const materials = colors.map((color) => new MeshStandardMaterial({ color, roughness: 0.8 }));
    // `?shared`: the well-authored twin. One unit box, sized by scale, so nothing is unique
    // geometry; the default builds a geometry per box, the careless shape the A/B measures.
    const unit = globalThis.location?.search.includes("shared") === true ? new BoxGeometry() : null;
    const box = (w: number, h: number, d: number, material: number): Mesh => {
      const mesh = new Mesh(
        unit ?? new BoxGeometry(w, h, d),
        materials[material % materials.length],
      );
      if (unit !== null) mesh.scale.set(w, h, d);
      return mesh;
    };

    const town = new Group();
    town.name = "town";
    for (let x = 0; x < TOWN_SIDE; x += 1)
      for (let z = 0; z < TOWN_SIDE; z += 1) {
        const height = 0.5 + random() * 4;
        const building = box(1 + random(), height, 1 + random(), x * TOWN_SIDE + z);
        building.position.set((x - TOWN_SIDE / 2) * 3, height / 2, (z - TOWN_SIDE / 2) * 3 - 10);
        town.add(building);
      }
    ctx.scene.add(town);

    const kids: IKid[] = [];
    for (let k = 0; k < KIDS; k += 1) {
      const root = new Group();
      root.name = `kid-${k}`;
      root.position.set((k - KIDS / 2) * 5, 0, 22);
      const torso = box(1.2, 1.6, 0.6, k);
      torso.position.y = 2.6;
      const head = box(0.8, 0.8, 0.8, k + 1);
      head.position.y = 3.9;
      root.add(torso, head);
      const limbs: Group[] = [];
      for (let l = 0; l < 4; l += 1) {
        const limb = new Group();
        limb.position.set(
          l < 2 ? (l === 0 ? -0.8 : 0.8) : l === 2 ? -0.35 : 0.35,
          l < 2 ? 3.3 : 1.8,
          0,
        );
        for (let p = 0; p < LIMB_PARTS; p += 1) {
          const part = box(0.18 + random() * 0.1, 0.18, 0.18 + random() * 0.1, k + l + p);
          part.position.y = -p * 0.19;
          limb.add(part);
        }
        root.add(limb);
        limbs.push(limb);
      }
      ctx.scene.add(root);
      kids.push({ limbs, root, start: GAMEPLAY_TICK + k * 5 });
    }

    const sparkGeometry = new SphereGeometry(0.15, 6, 4);
    const sparkMaterial = new MeshStandardMaterial({ color: 0xffd27a, roughness: 0.4 });
    let burst: Mesh[] = [];
    let burstBorn = 0;
    // `?pool`: the fix the hitch bound asks for. The sparks are built once, hidden, opted out of
    // batching (they move), and a burst shows them instead of creating meshes mid-game.
    const pool: Mesh[] = [];
    if (globalThis.location?.search.includes("pool") === true)
      for (let s = 0; s < BURST_COUNT; s += 1) {
        const spark = new Mesh(sparkGeometry, sparkMaterial);
        spark.visible = false; // engine-override: pooled spark hidden until a burst shows it (not prewarm)
        spark.userData.batch = "off";
        ctx.scene.add(spark);
        pool.push(spark);
      }
    let tick = 0;
    const lab = (globalThis as { __hitchLab?: { tick: number } }).__hitchLab;

    return () => {
      tick += 1;
      if (lab !== undefined) lab.tick = tick;
      for (const kid of kids) {
        if (tick < kid.start) continue;
        const t = tick - kid.start;
        kid.limbs.forEach((limb, l) => {
          // Each limb starts on its own tick, the way an idle pose blends into a walk.
          if (t >= l * 3) limb.rotation.x = Math.sin((t - l * 3) * 0.15 + l * Math.PI) * 0.6;
        });
        if (t >= 90) kid.root.position.z = 22 - (((t - 90) * 0.05) % 20);
      }
      if (tick >= BURST_START && (tick - BURST_START) % BURST_EVERY === 0) {
        burstBorn = tick;
        // `?stall=<ms>`: the negative control's injected hitch, a busy wait in the spawn tick, so the
        // spike bound has one known frame to fail on and name.
        const until = performance.now() + STALL_MS;
        while (performance.now() < until);
        for (let s = 0; s < BURST_COUNT; s += 1) {
          // A careless game: a new Mesh per spark, shared geometry and material.
          const spark = pool[s] ?? new Mesh(sparkGeometry, sparkMaterial);
          spark.position.set(Math.cos(s) * 2, 1, 10 + Math.sin(s) * 2);
          if (pool.length === 0) ctx.scene.add(spark);
          else spark.visible = true;
          burst.push(spark);
        }
      }
      if (burst.length > 0) {
        const age = tick - burstBorn;
        for (let s = 0; s < burst.length; s += 1) {
          const spark = burst[s] as Mesh;
          spark.position.x += Math.cos(s * 1.7) * 0.08;
          spark.position.y = 1 + age * 0.12 - age * age * 0.002;
        }
        if (age >= BURST_LIFE) {
          for (const spark of burst)
            if (pool.length === 0) spark.removeFromParent();
            else spark.visible = false; // engine-override: return pooled spark to hidden state after burst ends (not prewarm)
          burst = [];
        }
      }
    };
  }
}
