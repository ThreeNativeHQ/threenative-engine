import { Quaternion, Vector3 } from "three";
import { tissue } from "./tissue.js";
const vec = () => new Vector3();
const N = 8;
const L = N + 1;
const indices: [number, number, number, number][] = [];
// Two layers of triangular prisms. Split shared faces using vertex order
// so that the tetrahedra on either side have the same diagonal.
for (let layer = 0; layer < 2; layer++)
  for (let j = 0; j < N; j++) {
    const a = layer * L;
    const b = a + 1 + j;
    const c = a + 1 + ((j + 1) % N);
    const i = Math.min(b, c);
    const k = Math.max(b, c);
    indices.push([a, i, k, k + L], [a, i, i + L, k + L], [a, a + L, i + L, k + L]);
  }
// The caller supplies a local frame and the material patch. Keep the
// particles in body space until the driving joint moves.
export interface ITissueVertex {
  readonly vertex: number;
  readonly u: number;
  readonly h: number;
  readonly edge: number;
}
export interface ITissuePatch {
  readonly center: Vector3;
  readonly vertices: readonly ITissueVertex[];
  readonly width?: number;
  readonly height?: number;
  readonly depth?: number;
  readonly firmness?: number;
  readonly damping?: number;
  readonly support?: number;
  readonly gravity?: number;
  readonly preload?: number;
}
interface ICageOptions {
  apex: Vector3;
  normal: Vector3;
  tangent: Vector3;
  width: number;
  height: number;
  depth: number;
  points: readonly ITissueVertex[];
  sign: number;
  damping: number;
  gravity: number;
  support: number;
  lowerSupport: number;
  mu: number;
  preload: number;
  limit: number;
}
function makeCage({
  apex,
  normal,
  tangent,
  width,
  height,
  depth,
  points,
  sign,
  ...material
}: ICageOptions) {
  const root = apex.clone().addScaledVector(normal, -depth);
  const rest = [];
  for (let k = 0; k < 3; k++) {
    rest.push(root.clone().addScaledVector(normal, depth * ([0, 0.5, 1][k] as number)));
    for (let i = 0; i < N; i++) {
      const theta = (i * 2 * Math.PI) / N;
      const r = [1, 0.93, 0.6][k] as number;
      const p = root.clone().addScaledVector(normal, depth * ([0, 0.34, 0.77][k] as number));
      p.addScaledVector(tangent, width * r * Math.cos(theta));
      p.y += height * r * Math.sin(theta);
      rest.push(p);
    }
  }
  const bindings = bindPatch(points, rest, root, tangent, normal, width, height, depth);
  return { rest, root, normal, sign, bindings, depth, height, ...material };
}
function bindPatch(
  points: readonly ITissueVertex[],
  rest: Vector3[],
  root: Vector3,
  tangent: Vector3,
  normal: Vector3,
  width: number,
  height: number,
  depth: number,
) {
  // Interpolate material displacements instead of snapping the render mesh
  // to a coarse proxy. The attached border fades to the original skin.
  // Project each cage node once, using this sculpt's dimensions and axes.
  const nodes = rest.slice(L).map((p) => {
    const d = p.clone().sub(root);
    return { u: d.dot(tangent) / width, h: d.y / height, z: d.dot(normal) / depth };
  });
  return points.map(({ vertex, edge, u, h }) => {
    const weights = new Float64Array(nodes.length);
    let sum = 0;
    for (let j = 0; j < nodes.length; j++) {
      const node = nodes[j] as (typeof nodes)[number];
      const du = node.u - u;
      const dv = node.h - h;
      const dz = node.z - edge;
      const w = Math.exp(-3.5 * (du * du + dv * dv + dz * dz));
      weights[j] = w;
      sum += w;
    }
    for (let j = 0; j < weights.length; j++) weights[j] = (weights[j] as number) / sum;
    return { i: vertex * 3, edge, weights };
  });
}
function solver(c: ReturnType<typeof makeCage>) {
  const sim = tissue(c.rest, indices, L);
  const { nodes } = sim;
  const delta = nodes.map(vec);
  const goal = nodes.map((p) => p.rest.clone());
  const before = vec();
  const direction = vec();
  const normal = vec();
  const origin = vec();
  const mid = vec();
  const lateral = vec();
  const up = vec();
  function setFrame(q: Quaternion, t: Vector3) {
    normal.copy(c.normal).applyQuaternion(q);
    lateral.set(c.sign, 0, 0).applyQuaternion(q);
    up.set(0, 1, 0).applyQuaternion(q);
    origin.copy(c.root).applyQuaternion(q).add(t);
    mid.copy(t);
  }
  function step(dt: number, q: Quaternion, t: Vector3, settle: boolean) {
    const drag = 1 - Math.exp(-(settle ? 48 : c.damping) * dt);
    setFrame(q, t);
    for (let i = 0; i < nodes.length; i++) {
      const p = nodes[i] as (typeof nodes)[number];
      const g = goal[i] as (typeof goal)[number];
      before.copy(g);
      g.copy(p.rest).applyQuaternion(q).add(t);
      if (p.pinned) {
        p.pos.copy(g);
        continue;
      }
      p.old.copy(p.pos);
      // Damp relative to the moving torso. Absolute damping drags a body
      // backwards even during constant-velocity translation.
      p.velocity
        .multiplyScalar(1 - drag)
        .addScaledVector(direction.subVectors(g, before), drag / dt);
      p.velocity.y -= dt * c.gravity;
      p.pos.addScaledVector(p.velocity, dt);
      // A supportive layer shares load over the skin. The upper tether
      // is tension-only so it slackens under upward acceleration.
      // Gluteal tissue has a broad attachment below the pelvis. Restrain
      // its inferior nodes more strongly than the mobile upper surface.
      const k =
        c.support * c.support * 2700 +
        (c.lowerSupport || 0) * Math.max(0, (c.root.y - p.rest.y) / c.height);
      p.pos.lerp(g, (k * dt * dt) / (1 + k * dt * dt));
      const anchor = goal[1 + N / 4] as (typeof goal)[number];
      const length = direction.subVectors(p.pos, anchor).length();
      const stretch =
        length - p.rest.distanceTo(c.rest[1 + N / 4] as (typeof c.rest)[number]) * 1.045;
      if (stretch > 0)
        p.pos.addScaledVector(direction, (-stretch / length) * Math.min(0.5, dt * dt * 620));
    }
    sim.step(dt, c.mu);
  }
  function projectContact() {
    for (let i = L; i < nodes.length; i++) {
      const p = nodes[i] as (typeof nodes)[number];
      // Unilateral contact with the base, midline and lower attachment.
      const wall = direction.subVectors(p.pos, origin).dot(normal);
      if (wall < 0.002) p.pos.addScaledVector(normal, 0.002 - wall);
      const gap = direction.subVectors(p.pos, mid).dot(lateral);
      if (gap < 0.002) p.pos.addScaledVector(lateral, 0.002 - gap);
      const y = direction.subVectors(p.pos, origin).dot(up);
      if (y < -c.height * 1.14) p.pos.addScaledVector(up, -c.height * 1.14 - y);
    }
  }
  function finish(dt: number) {
    for (const p of nodes)
      if (!p.pinned) {
        p.velocity.subVectors(p.pos, p.old).divideScalar(dt);
      }
  }
  function reset(q: Quaternion, t: Vector3) {
    for (let i = 0; i < nodes.length; i++) {
      const p = nodes[i] as (typeof nodes)[number];
      p.pos.copy((goal[i] as (typeof goal)[number]).copy(p.rest).applyQuaternion(q).add(t));
      p.velocity.setScalar(0);
    }
  }
  function offsets() {
    for (let i = L; i < nodes.length; i++)
      (delta[i] as (typeof delta)[number]).subVectors(
        (nodes[i] as (typeof nodes)[number]).pos,
        goal[i] as (typeof goal)[number],
      );
    return delta;
  }
  return {
    reset,
    setFrame,
    step,
    finish,
    offsets,
    nodes,
    goal,
    projectContact,
    preserveVolume: sim.preserveVolume,
    stats: () => ({
      ...sim.stats(),
      midlineGap: Math.min(
        ...nodes.slice(L).map((p) => direction.subVectors(p.pos, mid).dot(lateral)),
      ),
    }),
  };
}
// Opposing medial particles share a unilateral separation constraint.
// Limit the contact radii to their authored clearance at rest.
function pair(cages: readonly [ReturnType<typeof makeCage>, ReturnType<typeof makeCage>]) {
  const sims = [solver(cages[0]), solver(cages[1])] as const;
  const vectors = sims.flatMap((s) => [...s.goal, ...s.nodes.flatMap((p) => [p.pos, p.velocity])]);
  const host = (
    globalThis as typeof globalThis & {
      readonly __THREENATIVE_NATIVE__?: {
        readonly metahuman?: {
          readonly softTissue?: {
            step(
              cages: Float64Array,
              state: Float64Array,
              poses: Float64Array,
              reset: boolean,
            ): ArrayBuffer;
          };
        };
      };
    }
  ).__THREENATIVE_NATIVE__;
  const native = host?.metahuman?.softTissue;
  if (host !== undefined && typeof native?.step !== "function")
    throw new Error("TN_NATIVE_SOFT_TISSUE_MISSING: build the runtime with TN_ENABLE_METAHUMAN");
  const tables =
    native &&
    Float64Array.from(
      cages.flatMap((c) => [
        ...c.root.toArray(),
        ...c.normal.toArray(),
        c.height,
        c.mu,
        c.damping,
        c.gravity,
        c.support,
        c.lowerSupport,
        ...c.rest.flatMap((v) => v.toArray()),
      ]),
    );
  const state = native && new Float64Array(vectors.length * 3);
  const rotation = new Quaternion();
  const translation = vec();
  function nativeStep(poses: Float64Array, reset: boolean) {
    if (!native || !tables || !state) throw new Error("Missing native tissue tables");
    if (!reset) vectors.forEach((v, i) => v.toArray(state, i * 3));
    const next = new Float64Array(native.step(tables, state, poses, reset));
    vectors.forEach((v, i) => v.fromArray(next, i * 3));
    const last = poses.length - 8;
    rotation.fromArray(poses, last + 1);
    translation.fromArray(poses, last + 5);
    for (const s of sims) s.setFrame(rotation, translation);
  }
  type Particle = (typeof sims)[0]["nodes"][number];
  const contacts: {
    a: Particle;
    b: Particle;
    r: number;
  }[] = [];
  const axis = vec();
  for (const a of sims[0].nodes.slice(L))
    for (const b of sims[1].nodes.slice(L)) {
      const distance = a.rest.distanceTo(b.rest);
      if (distance < 0.095) contacts.push({ a, b, r: Math.min(0.035, distance * 0.98) });
    }
  function step(dt: number, q: Quaternion, t: Vector3, settle = false) {
    for (const s of sims) s.step(dt, q, t, settle);
    for (let pass = 0; pass < 6; pass++) {
      for (const s of sims) {
        s.preserveVolume();
        s.projectContact();
      }
      for (const { a, b, r } of contacts) {
        const length = axis.subVectors(a.pos, b.pos).length();
        if (length >= r || length < 1e-8) continue;
        const scale = (r - length) / (length * (a.inv + b.inv));
        a.pos.addScaledVector(axis, scale * a.inv);
        b.pos.addScaledVector(axis, -scale * b.inv);
      }
    }
    for (const s of sims) s.projectContact();
    for (const s of sims) s.finish(dt);
  }
  function advance(
    dt: number,
    count: number,
    fromQ: Quaternion,
    toQ: Quaternion,
    fromT: Vector3,
    toT: Vector3,
  ) {
    const poses = native && new Float64Array(count * 8);
    for (let i = 1; i <= count; i++) {
      rotation.slerpQuaternions(fromQ, toQ, i / count);
      translation.lerpVectors(fromT, toT, i / count);
      if (poses) {
        const offset = (i - 1) * 8;
        poses[offset] = dt;
        rotation.toArray(poses, offset + 1);
        translation.toArray(poses, offset + 5);
      } else {
        step(dt, rotation, translation);
      }
    }
    if (poses) nativeStep(poses, false);
  }
  function reset(q: Quaternion, t: Vector3) {
    if (native) {
      nativeStep(Float64Array.of(1 / 180, ...q.toArray(), ...t.toArray()), true);
      return;
    }
    for (const s of sims) s.reset(q, t);
    for (let i = 0; i < 50; i++) step(1 / 180, q, t, true);
  }
  return { reset, advance, sims, vectors };
}
function transfer(
  c: ReturnType<typeof makeCage>,
  p: Float32Array,
  delta: Vector3[],
  q: Quaternion,
  upright?: Vector3[],
) {
  const d = vec();
  const v = vec();
  const local = vec();
  for (const pt of c.bindings) {
    d.setScalar(0);
    for (let j = 0; j < pt.weights.length; j++) {
      const i = L + j;
      v.copy(delta[i] as (typeof delta)[number]);
      if (upright) v.sub(local.copy(upright[i] as (typeof upright)[number]).applyQuaternion(q));
      d.addScaledVector(v, pt.weights[j] as number);
    }
    // The cage already lowers the surface. A second shear proportional
    // to vertical travel creates a pointed ledge at the attached border.
    if (!upright) {
      d.multiplyScalar(1 - c.preload);
      d.x = 0;
    }
    const limit = c.limit ?? 0.033;
    d.multiplyScalar((pt.edge * limit) / Math.sqrt(limit * limit + d.lengthSq()));
    const i = pt.i;
    p[i] = (p[i] as number) + d.x;
    p[i + 1] = (p[i + 1] as number) + d.y;
    p[i + 2] = (p[i + 2] as number) + d.z;
  }
}
/**
 * Simulate bilateral Neo-Hookean tissue cages in metres and seconds.
 * @situation Add pose-driven displacement to breast or glute skin after skinning.
 * @requires npm i @threenative/metahuman
 * @example const chest = new SoftTissue3D("spine_04", restPositions, patches);
 */
export class SoftTissue3D {
  private readonly cages;
  private readonly system;
  private readonly upright;
  private readonly vectors;
  private readonly lastQ = new Quaternion();
  private readonly lastT = vec();
  private last = Number.NaN;
  private direction = 0;
  private readonly length;
  constructor(
    readonly joint: "spine_04" | "pelvis",
    rest: Float32Array,
    patches: readonly [ITissuePatch, ITissuePatch],
  ) {
    this.length = rest.length;
    const chest = joint === "spine_04";
    const cage = (patch: ITissuePatch, sign: number) => {
      const {
        center,
        vertices,
        width = chest ? 0.067 : 0.085,
        height = chest ? 0.07 : 0.09,
        depth = chest ? 0.065 : 0.07,
        firmness = 50,
        damping = 50,
        support = 0,
        gravity = 9.81,
        preload = 0.54,
      } = patch;
      if (
        ![
          ...center.toArray(),
          width,
          height,
          depth,
          firmness,
          damping,
          support,
          gravity,
          preload,
        ].every(Number.isFinite) ||
        center.x * sign < 0.002 ||
        Math.min(width, height, depth) <= 0 ||
        [firmness, damping, support].some((v) => v < 0 || v > 100) ||
        gravity < 0 ||
        preload < 0 ||
        preload > 1 ||
        vertices.some(
          ({ vertex, u, h, edge }) =>
            !Number.isInteger(vertex) ||
            vertex < 0 ||
            3 * vertex + 2 >= rest.length ||
            ![u, h, edge].every(Number.isFinite) ||
            Math.abs(u) > 2 ||
            Math.abs(h) > 2 ||
            edge < 0 ||
            edge > 1,
        )
      ) {
        throw new RangeError("Invalid soft tissue patch");
      }
      const normal = vec()
        .set((chest ? 0.39 : 0.22) * sign, 0, chest ? 0.921 : -0.975)
        .normalize();
      const tangent = vec()
        .set(Math.abs(normal.z) * sign, 0, chest ? -0.39 : 0.22)
        .normalize();
      return makeCage({
        apex: center,
        normal,
        tangent,
        width,
        height,
        depth,
        points: vertices,
        sign,
        preload,
        mu: (chest ? 550 : 1550) * (chest ? 6 : 5) ** ((firmness - 50) / 50),
        damping: chest ? 4 + 0.32 * damping : 8 + 0.38 * damping,
        support: support * 0.01,
        gravity,
        lowerSupport: chest ? 0 : 1550,
        limit: chest ? 0.033 : 0.023,
      });
    };
    if (rest.length % 3 || !rest.every(Number.isFinite))
      throw new RangeError("Invalid tissue surface");
    this.cages = [cage(patches[0], -1), cage(patches[1], 1)] as const;
    this.system = pair(this.cages);
    this.system.reset(this.lastQ, this.lastT);
    this.upright = [this.system.sims[0].offsets(), this.system.sims[1].offsets()].map((delta) =>
      delta.map((v) => v.clone()),
    );
    this.vectors = [this.lastT, ...this.system.vectors];
  }
  /** Add the upright rest preload to a fresh copy of the fitted body. */
  settle(positions: Float32Array) {
    this.checkSurface(positions);
    const q = new Quaternion();
    for (const [i, cage] of this.cages.entries())
      transfer(cage, positions, this.upright[i] as (typeof this.upright)[number], q);
  }
  /** Apply a bind-relative joint transform to freshly skinned positions. */
  apply(
    positions: Float32Array,
    rotation: Quaternion,
    translation: Vector3,
    time = 0,
    seek = false,
  ) {
    this.checkSurface(positions);
    if (
      ![time, ...rotation.toArray(), ...translation.toArray()].every(Number.isFinite) ||
      rotation.lengthSq() < 1e-12
    ) {
      throw new RangeError("Invalid tissue pose");
    }
    const q = rotation.clone().normalize();
    const elapsed = time - this.last;
    const dt = Math.abs(elapsed);
    if (
      !Number.isFinite(this.last) ||
      seek ||
      dt > 0.15 ||
      translation.distanceTo(this.lastT) > 0.45 ||
      q.angleTo(this.lastQ) > 0.65 ||
      this.direction * elapsed < 0 ||
      (!dt && (!q.equals(this.lastQ) || !translation.equals(this.lastT)))
    ) {
      this.system.reset(q, translation);
      this.direction = 0;
    } else if (dt > 0) {
      this.direction = Math.sign(elapsed);
      const count = Math.max(1, Math.ceil(dt * 180 - 1e-6));
      this.system.advance(dt / count, count, this.lastQ, q, this.lastT, translation);
    }
    for (const [i, cage] of this.cages.entries())
      transfer(
        cage,
        positions,
        (this.system.sims[i] as (typeof this.system.sims)[number]).offsets(),
        q,
        this.upright[i] as (typeof this.upright)[number],
      );
    this.last = time;
    this.lastQ.copy(q);
    this.lastT.copy(translation);
  }
  stats() {
    return this.system.sims.map((sim) => sim.stats());
  }
  snapshot() {
    if (!Number.isFinite(this.last)) return null;
    const state = new Float64Array(6 + this.vectors.length * 3);
    state.set([this.last, this.direction]);
    this.lastQ.toArray(state, 2);
    this.vectors.forEach((v, i) => v.toArray(state, 6 + 3 * i));
    return state;
  }
  restore(state: Float64Array | null) {
    if (state === null) {
      this.last = Number.NaN;
      return;
    }
    if (state.length !== 6 + this.vectors.length * 3 || !state.every(Number.isFinite)) {
      throw new RangeError("Invalid tissue snapshot");
    }
    this.last = state[0] as number;
    this.direction = state[1] as number;
    this.lastQ.fromArray(state, 2);
    this.vectors.forEach((v, i) => v.fromArray(state, 6 + 3 * i));
  }
  private checkSurface(positions: Float32Array) {
    if (positions.length !== this.length) throw new RangeError("Tissue surface topology changed");
  }
}
