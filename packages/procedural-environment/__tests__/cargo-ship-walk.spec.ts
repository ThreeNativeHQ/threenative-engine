import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from "three";
import { expect, it } from "vitest";
import { shipWalker } from "../library/cargo-ship-walk.js";
import { buildCargoShip } from "../src/cargo-ship.js";

it("steps onto a tread, stops at a wall and stays on the deck edge", () => {
  const scene = new Group();
  const block = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const mesh = new Mesh(new BoxGeometry(w, h, d), new MeshBasicMaterial());
    mesh.position.set(x, y, z);
    scene.add(mesh);
  };
  block(4, 0.1, 6, 0, -0.05, 0);
  block(2, 0.2, 2, 0, 0.1, 0);
  block(3, 2, 0.1, 0, 1, 2);
  const move = shipWalker(scene);
  const eye = new Vector3(0, 1.65, -2);
  for (let n = 0; n < 10; n++) move(eye, 0, 0.15);
  expect(eye.y).toBeCloseTo(1.85);
  for (let n = 0; n < 25; n++) move(eye, 0, 0.15);
  expect(eye.y).toBeCloseTo(1.65);
  expect(eye.z).toBeGreaterThan(1.3);
  expect(eye.z).toBeLessThan(1.8);
  for (let n = 0; n < 30; n++) move(eye, 0.15, 0);
  expect(eye.x).toBeGreaterThan(1.7);
  expect(eye.x).toBeLessThan(2.13);
});

it("walks the baked ship from its service entrance to the forecastle at player height", async () => {
  const ship = await buildCargoShip("scene", { seed: 1, scale: 1, accent: "#e1a12b" });
  const move = shipWalker(ship);
  const eye = new Vector3(0, 8.65, -32);
  for (let step = 0; step < 40; step++) move(eye, 0, -0.2);
  expect(eye.z).toBeCloseTo(-40);
  for (const [x, start, end, sign] of [
    [-1.13, 0, 4.1, -1],
    [1.13, 4.1, 7.1, 1],
    [-1.13, 7.1, 10.1, -1],
  ] as const) {
    const stairs = new Vector3(x, 8.65 + start, -48 - sign * 4.2);
    for (let n = 0; n < 90; n++) move(stairs, 0, sign * 0.1);
    expect(stairs.z).toBeCloseTo(-48 + sign * 4.8);
    expect(stairs.y).toBeCloseTo(8.65 + end, 1);
  }
  for (const [x, z] of [
    [0, -18.3],
    [-3.4, -18.3],
    [-3.4, 32],
    [3.4, 32],
    [3.4, 54.4],
    [5.5, 54.4],
    [5.5, 75],
    [0, 75],
    [0, 88],
  ] as const) {
    const steps = Math.ceil(Math.hypot(x - eye.x, z - eye.z) / 0.18);
    const dx = (x - eye.x) / steps;
    const dz = (z - eye.z) / steps;
    for (let n = 0; n < steps; n++) move(eye, dx, dz);
    expect(eye.x, `target x at z ${z}`).toBeCloseTo(x);
    expect(eye.z, `target z at x ${x}`).toBeCloseTo(z);
  }
  expect(eye.z).toBeCloseTo(88);
  expect(eye.y).toBeGreaterThan(8.65);
});
