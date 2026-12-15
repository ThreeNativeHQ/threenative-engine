// PRD-974 AC-4: 10,000 rounds of a mesh whose onBeforeRender closure captures its own wrapper (a mesh <-> closure
// cycle), added to and removed from the scene. stdout: resident memory after round 1,000 and at the end.
import { BoxGeometry, Mesh, MeshStandardMaterial, Scene } from "three";

declare function spikeRss(): number;

const ROUNDS = 10000;
const WARM = 1000;
const FRAME = 10;

const scene = new Scene();
const geometry = new BoxGeometry(1, 1, 1);
const material = new MeshStandardMaterial({ color: 0x3366cc });
let hits = 0;

/** One frame: a turn of the event loop, then the flush call, where wrappers that are gone release their engine objects. */
async function turn(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  scene.updateMatrixWorld();
}

async function main(): Promise<void> {
  let warm = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const mesh = new Mesh(geometry, material);
    mesh.position.x = round;
    mesh.rotation.set(0, 0.25, 0, "YXZ");
    if (Math.abs(mesh.quaternion.y - Math.sin(0.125)) > 1e-10)
      throw new Error("Euler notification failed");
    mesh.quaternion.set(0, 0, 0, 1);
    if (mesh.rotation.y !== 0 || mesh.rotation.order !== "YXZ")
      throw new Error("Quaternion notification failed");
    if (round === 0) spikeRss();
    mesh.onBeforeRender = () => {
      hits += mesh.position.x;
    };
    scene.add(mesh);
    scene.remove(mesh);
    if (round % FRAME === FRAME - 1) await turn();
    if (round === WARM - 1) warm = spikeRss();
  }
  // The native cycle collector can leave a dead cycle for up to 256 turns.
  for (let i = 0; i < 300; i++) await turn();
  const end = spikeRss();
  const growth = Math.round(((end - warm) / warm) * 10000) / 100;
  console.log(
    `rss_warm ${warm} rss_end ${end} growth_pct ${growth} hits ${hits} children ${scene.children.length}`,
  );
}

main();
