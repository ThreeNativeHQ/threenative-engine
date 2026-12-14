import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import * as RAPIER from "@dimforge/rapier3d-compat";
import { expect, it } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";
import { createWebPhysicsSimulation } from "../src/simulation.js";
import scenario from "./fixtures/physics-parity.scenario.json";

const compiler = process.env.SCRIPTW_SRC;

it.runIf(compiler)(
  "links scriptw directly to Rapier and matches web poses, contacts and controller state",
  async () => {
    const out = makeTempDirSync("tn-scriptw-physics-");
    const { buildPhysics, physicsSource } = await import(
      // @ts-expect-error Plain ESM build helper, no declarations.
      "../../runtime-native/spikes/scriptc/physics.mjs"
    );
    const { compile } = await import(
      pathToFileURL(join(compiler ?? "", "packages/compiler/dist/index.js")).href
    );
    const ffiProfilePath = join(out, "ffi.json");
    // The profile also lists the kit plugin's bindings; this game compiles only the simulation.
    const profile = buildPhysics(out);
    const source = readFileSync(physicsSource, "utf8");
    profile.functions = profile.functions.filter(({ name }: { name: string }) =>
      source.includes(`declare function ${name}(`),
    );
    writeFileSync(ffiProfilePath, JSON.stringify(profile));
    const game = join(out, "game.ts");
    writeFileSync(
      game,
      `
import { ScriptwSimulation } from "./${relative(out, physicsSource).replace(/\.ts$/, ".js")}";
const world = new ScriptwSimulation(0,-9.81,0);
world.createBody(1,0,0,-0.25,0,6,0.25,6,0);
world.createBody(0,1,0,3,0,0.4,0,0,1);
world.createBody(3,2,1,0.5,0,0.2,0.3,0,0);
world.configureCharacter(2,0.01,Math.PI/4);
const transforms = new Float32Array(25).subarray(1);
const motion = new Float32Array([2,1,0.5,0,0,0,0,1]);
const states = new Float32Array(6);
const contacts = new Float32Array(8);
const candidates = new Uint32Array([1]);
let firstContact = -1;
for (let frame=0; frame<90; frame++){
  motion[1] = 1 + frame * 0.01;
  world.step(${scenario.deltaTime}, motion);
  if(world.readContacts(0,candidates,contacts)>0 && firstContact<0){
    firstContact = frame;
    console.log(frame,contacts[0],contacts[1],contacts[2],contacts[3],contacts[4],contacts[5],contacts[6],contacts[7]);
  }
}
console.log(world.readVisibleTransforms(transforms),world.readCharacterStates(states));
for(let i=0;i<24;i++) console.log(transforms[i]);
for(let i=0;i<6;i++) console.log(states[i]);
world.dispose();
world.dispose();
`,
    );
    const result = await compile(game, {
      outDir: out,
      outPath: join(out, "game"),
      outputKind: "exe",
      backend: "llvm",
      ffiProfilePath,
    });
    expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true);
    const actual = execFileSync(result.binaryPath, { encoding: "utf8" })
      .trim()
      .split(/\s+/)
      .map(Number);
    await RAPIER.init();
    expect(RAPIER.version()).toBe(scenario.expectedRapierVersions.web);
    const web = createWebPhysicsSimulation({
      world: new RAPIER.World({ x: 0, y: -9.81, z: 0 }),
      eventQueue: new RAPIER.EventQueue(true),
      rapier: RAPIER,
      version: RAPIER.version(),
    });
    try {
      const add = (
        type: "fixed" | "dynamic" | "character",
        kind: "box" | "sphere" | "capsule",
        x: number,
        y: number,
        sx: number,
        sy: number,
        sz: number,
        mass: number,
      ) =>
        web.createBody({
          type,
          position: { x, y, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          mass,
          sensor: false,
          shape: {
            kind,
            x: sx,
            y: sy,
            z: sz,
            sensor: false,
            collisionLayer: 1,
            collisionMask: 65535,
          },
        });
      const floor = add("fixed", "box", 0, -0.25, 6, 0.25, 6, 0);
      add("dynamic", "sphere", 0, 3, 0.4, 0, 0, 1);
      add("character", "capsule", 1, 0.5, 0.2, 0.3, 0, 0);
      web.configureCharacter(2, { offset: 0.01, maxSlopeClimbAngle: Math.PI / 4, oneWayLayers: 0 });
      const expected: number[] = [];
      const contact = new Float32Array(8);
      for (let frame = 0; frame < 90; frame++) {
        web.step(scenario.deltaTime, {
          kinematicCount: 1,
          kinematicTransforms: new Float32Array([2, 1 + frame * 0.01, 0.5, 0, 0, 0, 0, 1]),
        });
        if (!expected.length && web.readContacts?.(floor.collider, new Uint32Array([1]), contact))
          expected.push(frame, ...contact);
      }
      expect(expected).toHaveLength(9);
      const transforms = new Float32Array(25).subarray(1);
      const state = web.readCharacterState?.(2);
      expect(state?.grounded).toBe(true);
      expected.push(
        web.readVisibleTransforms(transforms),
        1,
        ...transforms,
        2,
        1,
        Number(state?.groundCollider),
        Number(state?.groundNormal?.x),
        Number(state?.groundNormal?.y),
        Number(state?.groundNormal?.z),
      );
      expect(actual).toHaveLength(expected.length);
      expected.forEach((value, i) =>
        expect(Math.abs(Number(actual[i]) - value), `component ${i}`).toBeLessThanOrEqual(0.02),
      );
    } finally {
      web.dispose();
    }
  },
  120_000,
);
