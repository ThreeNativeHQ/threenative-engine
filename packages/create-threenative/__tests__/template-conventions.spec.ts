import { readFile } from "node:fs/promises";
import path from "node:path";
import { GroundSnap } from "@threenative/core";
import { BoxGeometry, Mesh, MeshBasicMaterial, type Object3D } from "three";
import { describe, expect, it } from "vitest";
import { preparePlayerConventions as prepareRpgConventions } from "../templates/action-rpg/src/conventions.js";
import { createSword } from "../templates/action-rpg/src/render/props.js";
import { preparePlayerConventions as prepareMinimalConventions } from "../templates/minimal/src/conventions.js";
import { prepareVehicleConventions } from "../templates/racing/src/conventions.js";
import { createMaterials as createRacingMaterials } from "../templates/racing/src/render/materials.js";
import { vehicle } from "../templates/racing/src/render/shapes.js";
import { measureHull, prepareShipConventions } from "../templates/sailing/src/conventions.js";
import { createHullModel } from "../templates/sailing/src/render/props.js";
import { preparePlayerConventions as prepareStarterConventions } from "../templates/starter/src/conventions.js";
import { templatedRig } from "./templated-rig.js";

const FRAME = 1 / 60;

function expectFactor(factor: number): void {
  expect(Number.isFinite(factor)).toBe(true);
  expect(Math.abs(factor - 1)).toBeGreaterThan(0.0001);
}

function expectGrounding(
  model: Object3D,
  conventions: {
    readonly applyGrounding: (surfaceY: number, dt: number) => void;
    readonly groundSnap: GroundSnap;
  },
): void {
  model.position.y = 0.5;
  const disabledMeasurement = new GroundSnap(model, { enabled: false });
  disabledMeasurement.apply(model, 0, FRAME);
  const before = disabledMeasurement.clearance;
  conventions.applyGrounding(0, FRAME);
  const after = conventions.groundSnap.clearance;
  expect(before).not.toBeNull();
  expect(after).not.toBeNull();
  if (before === null || after === null) throw new Error("Grounding did not report clearance.");
  expect(Number.isFinite(after)).toBe(true);
  expect(Math.abs(after)).toBeLessThan(Math.abs(before));
}

describe("generated template conventions", () => {
  it("grounds, scales, and attaches the action-rpg player", () => {
    // The three conventions a rigged character owes its level, in the order they depend on each
    // other: measure the crown, hold the prop by bone name, then keep the soles on the floor.
    const { scene } = templatedRig(["Sword_Idle"]);
    const conventions = prepareRpgConventions(scene, createSword());

    expectFactor(conventions.normaliseFactor);
    expect(conventions.boneNames).toContain("hand_r");
    expect(conventions.attachedBone).toBe("hand_r");
    expectGrounding(scene, conventions);
  });

  it("reports no attached bone for a bare-handed action-rpg fighter", () => {
    // The raiders swing bare fists, so `attachToBone` is skipped for them. Reporting the name of
    // a bone that was never asked for would be a lie the survives scenario would then assert.
    const { scene } = templatedRig(["Idle_Loop"]);

    expect(prepareRpgConventions(scene).attachedBone).toBe("");
  });

  it("measures disabled grounding while scaling the minimal player", () => {
    const model = new Mesh(new BoxGeometry(0.6, 1, 0.6), new MeshBasicMaterial());
    const conventions = prepareMinimalConventions(model);
    const beforeY = 0.5;
    model.position.y = beforeY;
    conventions.applyGrounding(0, FRAME);

    expectFactor(conventions.normaliseFactor);
    expect(conventions.groundSnap.clearance).not.toBeNull();
    expect(Number.isFinite(conventions.groundSnap.clearance)).toBe(true);
    expect(model.position.y).toBe(beforeY);
  });

  it("normalises the platformer runner to metres and seats its feet on the capsule", async () => {
    // The platformer's applicability row is N/A for both generated conventions. It stopped being a
    // primitive fox (PRD-929): the runner is the shared mannequin GLB, which cannot load in a node
    // test, so this reads what keeps it honest. `normaliseToMetres` sets the rig to the height the
    // capsule is built for, and the figure sits `FOOT_OFFSET` below the body, so no imported scale
    // and no visual offset is left to snap back.
    const runner = await readFile(
      path.resolve("packages/create-threenative/templates/platformer/src/entities/Runner.ts"),
      "utf8",
    );
    expect(runner).toMatch(
      /normaliseToMetres\(this\.character\.root, \{ axis: "height", metres: /u,
    );
    expect(runner).toContain("export const FOOT_OFFSET = CAPSULE.halfHeight + CAPSULE.radius;");
    expect(runner).toContain("this.#figure.position.y = -FOOT_OFFSET");
  });

  it("scales the racing vehicle", () => {
    const model = vehicle(createRacingMaterials());

    expectFactor(prepareVehicleConventions(model));
  });

  it("scales the sailing ship and measures its named hull", () => {
    // The hull is built from primitives, so no fixture is needed; the named "hull" node is what
    // `measureHull` reads, so a missing name would fall back to the whole rig and fail the draft.
    const model = createHullModel();

    expectFactor(prepareShipConventions(model));
    const hull = measureHull(model);
    expect(hull.halfLength).toBeGreaterThan(0);
    expect(hull.draft).toBeGreaterThan(0);
  });

  it("grounds and scales the starter player", () => {
    const model = new Mesh(new BoxGeometry(0.6, 1, 0.6), new MeshBasicMaterial());
    const conventions = prepareStarterConventions(model);

    expectFactor(conventions.normaliseFactor);
    expectGrounding(model, conventions);
  });
});
