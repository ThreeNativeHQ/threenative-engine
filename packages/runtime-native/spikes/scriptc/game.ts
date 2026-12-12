// PRD-974 workload: ordinary three.js game logic. It runs unchanged on V8 (tsx + three) and, compiled by scriptw,
// against the C++ engine through tn_abi.h. stdout: the checksum. stderr: the median frame time.
import { BoxGeometry, Mesh, MeshStandardMaterial, Scene } from "three";

interface IMover {
  mesh: Mesh;
  vx: number;
  vz: number;
  spin: number;
}

// The mesh count: 4,000 for the benefit workload, 100 for the per-call control (PRD-974 Solution step 5).
const COUNT = Number(process.argv[2] ?? "4000");
const FRAMES = 300;
const WARMUP = 30;
const BOUND = 40;

const scene = new Scene();
const geometry = new BoxGeometry(1, 1, 1);
const material = new MeshStandardMaterial({ color: 0x3366cc });
const movers = new Map<number, IMover>();
const steps: ((dt: number, t: number) => void)[] = [];

for (let i = 0; i < COUNT; i++) {
  const mesh = new Mesh(geometry, material);
  mesh.position.set((i % 64) - 32, 0, Math.floor(i / 64) - 32);
  scene.add(mesh);
  const mover: IMover = {
    mesh,
    vx: ((i * 7) % 13) / 13 - 0.5,
    vz: ((i * 11) % 17) / 17 - 0.5,
    spin: ((i * 5) % 9) / 9,
  };
  movers.set(i, mover);
  steps.push((dt: number, t: number) => {
    const p = mover.mesh.position;
    let x = p.x + mover.vx * dt * 10;
    let z = p.z + mover.vz * dt * 10;
    if (x > BOUND || x < -BOUND) {
      mover.vx = -mover.vx;
      x = Math.max(-BOUND, Math.min(BOUND, x));
    }
    if (z > BOUND || z < -BOUND) {
      mover.vz = -mover.vz;
      z = Math.max(-BOUND, Math.min(BOUND, z));
    }
    p.set(x, Math.sin(t + i * 0.01), z);
    mover.mesh.rotation.y += mover.spin * dt;
  });
}

const times: number[] = [];
const dt = 1 / 60;
for (let frame = 0; frame < FRAMES; frame++) {
  const start = performance.now();
  const t = frame * dt;
  for (const step of steps) step(dt, t);
  scene.updateMatrixWorld();
  if (frame >= WARMUP) times.push(performance.now() - start);
}

let checksum = 0;
for (const mover of movers.values()) {
  const e = mover.mesh.matrixWorld.elements;
  checksum += e[0] + e[12] + e[13] + e[14];
}
times.sort((a, b) => a - b);
// Rounded by hand: a native build with no JS engine has no Number.prototype.toFixed (scriptw SC2012).
const round = (value: number, digits: number): number =>
  Math.round(value * 10 ** digits) / 10 ** digits;
console.log(`checksum ${round(checksum, 6)} meshes ${scene.children.length}`);
console.error(`median_ms ${round(times[Math.floor(times.length / 2)], 3)} frames ${times.length}`);
