// PRD-1030: seeded worlds for the native and web physics bit comparison, after the world kinds of
// ThreeRT's physics-core/src/check.rs (MIT). Values come from an integer generator and exact float
// arithmetic, so the worlds themselves carry no platform math.
const TICKS = 120;

const DYNAMIC = 0;
const FIXED = 1;
const CHARACTER = 3;
const BOX = 0;
const SPHERE = 1;
const CAPSULE = 2;

const bits = new DataView(new ArrayBuffer(4));
export function f32(value) {
  bits.setFloat32(0, value, true);
  return bits.getUint32(0, true);
}

function random(kind, seed) {
  let state = (Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(kind + 1, 0x85ebca6b)) >>> 0 || 1;
  const unit = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return (state >>> 8) / 2 ** 23 - 1; // [-1, 1)
  };
  for (let index = 0; index < 4; index += 1) unit();
  const range = (low, high) => low + (unit() * 0.5 + 0.5) * (high - low);
  const vector = (scale) => [unit() * scale, unit() * scale, unit() * scale];
  const turn = () => [unit(), unit(), unit(), unit() + 1.5];
  return { range, turn, unit, vector };
}

const UPRIGHT = [0, 0, 0, 1];

/** `TnPhysicsBodyOptions`: the last word packs `sensor` false and `continuous_collision` true. */
function record(id, type, shape, position, rotation, size, mass) {
  return [id, type, shape, ...[...position, ...rotation, ...size, mass].map(f32), 1, 0xffff, 1 << 8];
}

const body = (...options) => ({ op: "body", words: record(...options) });
const floor = () => body(0, FIXED, BOX, [0, -0.5, 0], UPRIGHT, [200, 0.5, 200], 0);
const kick = (r, id) => ({ op: "impulse", words: [id, ...r.vector(1).map(f32)] });
const step = (ticks, moves = []) => ({
  floats: moves.flat().map(f32),
  op: "step",
  words: [ticks],
});

const hullPoints = (r) => Array.from({ length: 8 }, () => r.vector(0.5)).flat();

/**
 * Two boxes joined in one closed L-shaped mesh. The C ABI attaches one collider to a body, so this
 * concave mesh is its compound body: the inertia tensor is not diagonal in the body frame.
 */
function compoundMesh(r) {
  const [width, height, depth] = [r.range(0.3, 0.8), r.range(0.3, 0.8), r.range(0.2, 0.6)];
  const [arm, foot] = [width * r.range(0.3, 0.7), height * r.range(0.3, 0.7)];
  const outline = [
    [0, 0],
    [width, 0],
    [width, foot],
    [arm, foot],
    [arm, height],
    [0, height],
  ];
  const vertices = [0, depth].flatMap((z) => outline.flatMap(([x, y]) => [x, y, z]));
  const caps = [
    [0, 1, 2],
    [0, 2, 3],
    [0, 3, 4],
    [0, 4, 5],
  ];
  const indices = [
    ...caps.flatMap(([a, b, c]) => [a, c, b]),
    ...caps.flatMap(([a, b, c]) => [a + 6, b + 6, c + 6]),
    ...outline.flatMap((_, a) => {
      const b = (a + 1) % 6;
      return [a, b, b + 6, a, b + 6, a + 6];
    }),
  ];
  return { indices, vertices };
}

const KINDS = {
  boxes: (r) =>
    [1, 2, 3, 4].flatMap((id) => [
      body(
        id,
        DYNAMIC,
        BOX,
        [r.unit() * 0.4, id * 1.2, r.unit() * 0.4],
        r.turn(),
        [r.range(0.1, 0.6), r.range(0.1, 0.6), r.range(0.1, 0.6)],
        0,
      ),
      kick(r, id),
    ]),
  hulls: (r) =>
    [1, 2, 3, 4].flatMap((id) => [
      {
        floats: hullPoints(r).map(f32),
        op: "hull",
        words: record(
          id,
          DYNAMIC,
          BOX,
          [r.unit() * 0.4, id * 1.2, r.unit() * 0.4],
          r.turn(),
          [0, 0, 0],
          id % 2,
        ),
      },
      kick(r, id),
    ]),
  compounds: (r) =>
    [1, 2, 3, 4].flatMap((id) => {
      const { indices, vertices } = compoundMesh(r);
      return [
        {
          floats: vertices.map(f32),
          indices,
          op: "trimesh",
          words: record(
            id,
            DYNAMIC,
            BOX,
            [r.unit() * 0.4, id * 1.2, r.unit() * 0.4],
            r.turn(),
            [0, 0, 0],
            0,
          ),
        },
        kick(r, id),
      ];
    }),
  joints: (r) => {
    const joint = (id, type, bodyA, bodyB, limits) => ({
      op: "joint",
      words: [
        id,
        type,
        bodyA,
        bodyB,
        ...[...r.vector(0.5), ...r.vector(0.5), ...r.vector(1)].map(f32),
        limits ? 1 : 0,
        ...(limits ?? [0, 0]).map(f32),
        ...[...r.turn(), ...r.turn()].map(f32),
      ],
    });
    const at = (x) => [x, 3, r.unit()];
    return [
      body(1, FIXED, BOX, [0, 4, 0], r.turn(), [0.1, 0.1, 0.1], 0),
      body(2, DYNAMIC, BOX, at(1), r.turn(), [r.range(0.2, 0.6), 0.2, r.range(0.2, 0.6)], 0),
      { floats: hullPoints(r).map(f32), op: "hull", words: record(3, DYNAMIC, BOX, at(2.2), r.turn(), [0, 0, 0], 0) },
      body(4, DYNAMIC, CAPSULE, at(3.4), r.turn(), [0.3, 0.2, 0], 0),
      joint(1, 1, 1, 2, [r.range(-2, -0.2), r.range(0.2, 2)]),
      joint(2, 0, 2, 3),
      joint(3, 2, 3, 4),
      kick(r, 2),
      kick(r, 4),
    ];
  },
  // A capsule that walks into a ramp, a step and a loose box, up to 45 degrees.
  characters: (r) => [
    body(1, FIXED, BOX, [2, 0, 0], [0, 0, r.range(0.05, 0.4), 1], [1.5, 0.1, 3], 0),
    body(2, FIXED, BOX, [-2, r.range(0.05, 0.4), 0], UPRIGHT, [0.5, 0.1, 3], 0),
    body(3, DYNAMIC, BOX, [0, 0.35, 1.5], r.turn(), [0.3, 0.3, 0.3], 0),
    body(4, CHARACTER, CAPSULE, [0, 1, 0], UPRIGHT, [0.5, 0.3, 0], 80),
    {
      op: "character",
      words: [4, f32(0.02), f32(0.785), 1, f32(0.3), f32(0.1), 1 | (1 << 8), f32(0.2), 0, 1],
    },
    step(TICKS / 2, [[4, r.unit() * 0.08, -0.05, r.unit() * 0.08]]),
    step(TICKS / 2, [[4, r.unit() * 0.08, -0.05, r.unit() * 0.08]]),
  ],
  // The car of the crate's own vehicle tests, on a tilted slab, then reset to a random yaw.
  vehicles: (r) => {
    const wheel = (x, z, steering) => [x, -0.15, z, 0.34, 0.3, 100, 2.3, 4.4, 10.5, 0.3, steering, 1 - steering];
    const drive = () => ({
      op: "drive",
      words: [0, ...[r.range(1000, 4000), 0, r.unit() * 0.5].map(f32)],
    });
    return [
      body(1, DYNAMIC, BOX, [0, 0.85, 0], UPRIGHT, [0.8, 0.25, 1.8], 900),
      body(2, FIXED, BOX, [0, -0.1, -8], [r.range(0.02, 0.1), 0, 0, 1], [4, 0.2, 4], 0),
      body(3, DYNAMIC, SPHERE, [r.unit(), 0.5, -4], UPRIGHT, [0.4, 0, 0], 20),
      {
        floats: [wheel(-0.8, -1.2, 1), wheel(0.8, -1.2, 1), wheel(-0.8, 1.2, 0), wheel(0.8, 1.2, 0)]
          .flat()
          .map(f32),
        op: "vehicle",
        words: [0, 1, 2, f32(1), 0, 0, 4],
      },
      drive(),
      step(TICKS / 2),
      { op: "reset", words: [0, ...[r.unit() * 3, 0.85, 12, r.unit() * Math.PI].map(f32)] },
      drive(),
      step(TICKS / 2),
    ];
  },
};

/** `perKind` worlds of every kind: `{ kind, seed, bodies, commands }`. */
export function determinismWorlds(perKind) {
  return Object.entries(KINDS).flatMap(([kind, build], index) =>
    Array.from({ length: perKind }, (_, seed) => {
      const commands = [floor(), ...build(random(index, seed))];
      if (!commands.some(({ op }) => op === "step")) commands.push(step(TICKS));
      const bodies = commands.filter(({ op }) => ["body", "hull", "trimesh"].includes(op)).length;
      return { bodies, commands, kind, seed };
    }),
  );
}
