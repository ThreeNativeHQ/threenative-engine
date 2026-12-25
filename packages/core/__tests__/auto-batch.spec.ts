import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import {
  Box3,
  BoxGeometry,
  Group,
  InstancedMesh,
  Layers,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Scene,
  Vector2,
  Vector3,
} from "three";
import { describe, expect, it, vi } from "vitest";
import {
  AUTO_BATCH_MARKER,
  AutoBatch,
  drawWorld,
  isAutoBatchMerged,
  isAutoBatchSource,
} from "../src/auto-batch.js";
import { Registry } from "../src/entities.js";
import { markStreamedGeometry, upgradeStreamedGeometry } from "../src/model-lod.js";
import { ScenePicker } from "../src/picking.js";
import { previousFrameEvents, rotateFrameEvents } from "../src/profiling/frame-events.js";
import { type IViewportSize, Viewport } from "../src/viewport.js";
import { warmUpScene } from "../src/warmup.js";
import { TerrainTiles } from "../src/world-tiles.js";

/** The layers a default camera renders. */
const cameraLayers = new Layers();

/** Whether core's world draw draws this object: visible, and in a layer the camera renders. */
function drawn(object: Object3D): boolean {
  return drawWorld(() => object.visible && object.layers.test(cameraLayers));
}

/** Meshes the renderer would draw: every visible mesh still in the graph that passes the layer test. */
function draws(scene: Scene): number {
  let count = 0;
  drawWorld(() =>
    scene.traverseVisible((object) => {
      if ((object as Mesh).isMesh === true && object.layers.test(cameraLayers)) count += 1;
    }),
  );
  return count;
}

const grey = new MeshStandardMaterial({ color: 0x888888, name: "grey" });
const red = new MeshStandardMaterial({ color: 0xaa2222, name: "red" });

/** A row of boxes, each its own geometry (a procedural town), alternating two materials. */
function town(count: number, parent: Object3D): Mesh[] {
  const meshes: Mesh[] = [];
  for (let at = 0; at < count; at += 1) {
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), at % 2 === 0 ? grey : red);
    mesh.position.set(at * 2, 0.5, 0);
    parent.add(mesh);
    meshes.push(mesh);
  }
  return meshes;
}

function run(batch: AutoBatch, frames: number): void {
  for (let frame = 0; frame < frames; frame += 1) batch.update();
}

function stubRenderer(canvas: HTMLCanvasElement = testCanvas()) {
  return {
    canvas,
    compileAsync: async () => undefined,
    compute: () => undefined,
    domElement: canvas,
    info: {},
    shadowMap: { enabled: false, type: 0 },
    kind: "webgl2" as const,
    raw: {},
    render: () => undefined,
    readback: async () => new ArrayBuffer(0),
    renderOverlay: () => undefined,
    setOutputNode: () => undefined,
    setSize: () => undefined,
    gpuFrameMs: () => undefined,
    resolveGpuFrame: () => undefined,
    setResolutionScale: () => undefined,
    surface: () => ({
      atFloor: false,
      drawingBufferHeight: 1,
      drawingBufferWidth: 1,
      resolutionScale: 1,
      sampleCount: 1,
      scaleSource: "pinned" as const,
    }),
    dispose: () => undefined,
  };
}

function testCanvas(width = 1280, height = 720): HTMLCanvasElement & { size: IViewportSize } {
  const canvas = new EventTarget() as HTMLCanvasElement & { size: IViewportSize };
  Object.defineProperties(canvas, {
    clientHeight: { configurable: true, get: () => canvas.size.height },
    clientWidth: { configurable: true, get: () => canvas.size.width },
  });
  canvas.size = { aspect: width / height, height, width };
  return canvas;
}

describe("AutoBatch", () => {
  it("does not count a second draw of the shape-change tick as a quiet tick", () => {
    const scene = new Scene();
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    batch.settleNow();
    town(8, scene);
    for (const tick of [1, 1, 2, 3, 4]) batch.update(tick);
    expect(draws(scene)).toBe(8);
    batch.update(5);
    expect(draws(scene)).toBe(2);
  });

  it("merges static meshes that share a material into one draw each, with nothing called by the game", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    town(40, group);
    const lines: string[] = [];
    const batch = new AutoBatch(scene, { settleFrames: 3, report: (line) => lines.push(line) });
    expect(draws(scene)).toBe(40);
    run(batch, 8);
    expect(draws(scene)).toBe(2);
    expect(lines.some((line) => line.startsWith(`${AUTO_BATCH_MARKER}:`))).toBe(true);
    expect(batch.census).toMatchObject({ meshes: 40, draws: 2, optedOut: 0, restored: 0 });
  });

  it("walks the scene once for any number of flag kinds, and bakes where each mesh stands now", () => {
    const scene = new Scene();
    const street = new Group();
    scene.add(street);
    const meshes = town(12, street);
    // Three kinds of draw: each merges on its own.
    meshes.forEach((mesh, at) => {
      mesh.castShadow = at % 3 === 0;
      mesh.receiveShadow = at % 3 === 1;
    });
    scene.position.x = 7; // the merge is placed in the scene's own space
    street.position.set(0, 0, 100); // moved since the last world update
    const walks = vi.spyOn(Object3D.prototype, "traverse");
    const batch = new AutoBatch(scene, { report: () => undefined });
    walks.mockClear();
    batch.settleNow();
    const walked = walks.mock.contexts.filter((root) => root === scene).length;
    walks.mockRestore();
    expect(walked).toBe(1);
    expect(batch.census).toMatchObject({ meshes: 12, draws: 6 });
    const merged = scene.children.filter(isAutoBatchMerged) as Mesh[];
    const box = new Box3();
    for (const { geometry } of merged)
      box.union(new Box3().setFromBufferAttribute(geometry.getAttribute("position") as never));
    expect([...box.min.toArray(), ...box.max.toArray()]).toEqual([-0.5, 0, 99.5, 22.5, 1, 100.5]);
  });

  it("bakes meshes with fixed matrices where a moved scene puts them, and in the scene's present order", () => {
    const scene = new Scene();
    const meshes = town(4, scene);
    for (const node of [scene, ...meshes]) {
      node.updateMatrix();
      node.matrixAutoUpdate = false;
    }
    scene.updateMatrixWorld(true);
    scene.position.x = 10;
    scene.updateMatrix();
    const batch = new AutoBatch(scene, { report: () => undefined });
    // Out and back in: it is the scene's last child now.
    const [moved] = meshes as [Mesh];
    scene.remove(moved);
    scene.add(moved);
    const order = [...new Set(scene.children.map((child) => (child as Mesh).material))];
    batch.settleNow();
    const merged = scene.children.filter(isAutoBatchMerged) as Mesh[];
    expect(merged.map((mesh) => mesh.material)).toEqual(order);
    const box = new Box3();
    for (const { geometry } of merged)
      box.union(new Box3().setFromBufferAttribute(geometry.getAttribute("position") as never));
    expect([box.min.x, box.max.x]).toEqual([-0.5, 6.5]);
  });

  it("asks each geometry once for its attribute names, and leaves out one with a channel it would lose", () => {
    const scene = new Scene();
    const meshes = town(5, scene);
    (meshes[4] as Mesh).geometry.setAttribute(
      "color",
      (meshes[4] as Mesh).geometry.getAttribute("normal"),
    );
    let asked = 0;
    for (const { geometry } of meshes) {
      const count = <T>(answer: T): T => {
        asked += 1;
        return answer;
      };
      geometry.attributes = new Proxy(geometry.attributes, {
        getOwnPropertyDescriptor: (names, name) =>
          count(Reflect.getOwnPropertyDescriptor(names, name)),
        ownKeys: (names) => count(Reflect.ownKeys(names)),
      });
    }
    const batch = new AutoBatch(scene, { report: () => undefined });
    asked = 0;
    batch.settleNow();
    expect(meshes.map(isAutoBatchSource)).toEqual([true, true, true, true, false]);
    // One listing for each geometry, and the merge's own listing of the first part of each group, twice.
    expect(asked).toBeLessThanOrEqual(5 + 2 * 2 * 4);
  });

  it("walks the scene under the observer mark, so the bridge census never bills the pass to the game", () => {
    // PR #595 run 41279573156: the walk landed on a census frame in collectathon-collect, and its
    // __attributeNames re-reads pushed TN_BRIDGE_WARNING to 0.029 (limit 0.02) on a timing flake.
    const host = globalThis as { __tnPlaytestObserving?: number };
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    town(4, group);
    const seen: (number | undefined)[] = [];
    const children = group.children;
    Object.defineProperty(group, "children", {
      get: () => {
        seen.push(host.__tnPlaytestObserving);
        return children;
      },
    });
    run(new AutoBatch(scene, { settleFrames: 3 }), 8);
    // Only the snapshot passes hold the mark; the merge itself stays billed.
    expect(seen.some((mark) => (mark ?? 0) > 0)).toBe(true);
    expect(host.__tnPlaytestObserving ?? 0).toBe(0);
  });

  it("keeps an opted-out subtree separate and reports it", () => {
    const scene = new Scene();
    const group = new Group();
    const kept = new Group();
    kept.userData.batch = "off";
    scene.add(group, kept);
    town(10, group);
    town(6, kept);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    expect(draws(scene)).toBe(2 + 6);
    expect(batch.census.optedOut).toBe(6);
  });

  it("leaves streamed terrain to its own block merge, so its ground stays visible to ray walks", () => {
    const scene = new Scene();
    const tiles = new TerrainTiles({
      residentByteBudget: 1,
      residentTileBudget: 1,
      sampleHeight: () => 0,
      surface: grey,
      tileResolution: 5,
      tileSize: 64,
    });
    scene.add(tiles);
    town(6, tiles);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    expect(draws(scene)).toBe(6);
    expect(batch.census.optedOut).toBe(6);
  });

  // Review of #643: the full model replaces a streamed coarse geometry in place, and a merged copy
  // of the coarse vertices would keep drawing coarse after it lands.
  it("leaves a streamed coarse model out of the merge until its full file lands", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    town(6, group);
    const coarse = group.children[0] as Mesh;
    markStreamedGeometry(coarse.geometry);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    expect(draws(scene)).toBe(3);
    expect(isAutoBatchSource(coarse)).toBe(false);
    upgradeStreamedGeometry(coarse.geometry, new BoxGeometry());
  });

  it("leaves a mesh that moves while the scene settles out of the merge", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    const meshes = town(10, group);
    const spinner = meshes[0] as Mesh;
    const batch = new AutoBatch(scene, { settleFrames: 4 });
    for (let frame = 0; frame < 8; frame += 1) {
      spinner.position.y += 0.1;
      spinner.updateMatrixWorld(true);
      batch.update();
    }
    expect(drawn(spinner as Mesh)).toBe(true);
    expect(draws(scene)).toBe(1 + 2);
    expect(batch.census.unsettled).toBe(1);
  });

  it("hides each source, keeps it in the graph, and gives it back when the game moves it", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    const meshes = town(10, group);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    const plate = meshes[4] as Mesh;
    // Still the game's object in the game's place, so rays and `userData` keep answering from it.
    expect(plate.parent).toBe(group);
    expect(drawn(plate as Mesh)).toBe(false);
    const merged = scene.children.find((child) => isAutoBatchMerged(child)) as Mesh;
    const position = merged.geometry.getAttribute("position");
    const before = Array.from(position.array as Float32Array).filter((value) => value !== 0).length;
    plate.position.y = -3;
    batch.update();
    expect(drawn(plate as Mesh)).toBe(true);
    expect(batch.census.restored).toBe(1);
    expect(draws(scene)).toBe(3);
    // Its 24 vertices collapsed to the origin, so the merged mesh no longer draws it.
    const after = Array.from(position.array as Float32Array).filter((value) => value !== 0).length;
    expect(before - after).toBeGreaterThan(0);
  });

  it("answers a scene ray from the authored mesh, never from the merged one", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    const meshes = town(10, group);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    const camera = new PerspectiveCamera(60, 1, 0.1, 100);
    const picker = new ScenePicker({
      camera,
      pointer: () => new Vector2(0, 0),
      scene,
      viewport: new Viewport({ camera, renderer: stubRenderer() }),
    });
    const hit = picker.raycast({
      origin: new Vector3(8, 0.5, 5),
      direction: new Vector3(0, 0, -1),
    });
    expect(hit?.object).toBe(meshes[4]);
  });

  it("answers a targeted ray with the farther target, not the nearer merged neighbour", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    const meshes = town(10, group);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    const camera = new PerspectiveCamera(60, 1, 0.1, 100);
    const picker = new ScenePicker({
      camera,
      pointer: () => new Vector2(0, 0),
      scene,
      viewport: new Viewport({ camera, renderer: stubRenderer() }),
    });
    const ray = { origin: new Vector3(-5, 0.5, 0), direction: new Vector3(1, 0, 0) };
    const target = meshes[6] as Mesh;
    const hit = picker.raycast({ ...ray, targets: [target] });
    expect(hit?.object).toBe(target);
    expect(hit?.face?.normal.x).toBeCloseTo(-1);
    expect(picker.raycast({ ...ray, targets: [target], exclude: target })).toBeUndefined();
    expect(picker.raycast(ray)?.object).toBe(meshes[0]);
    expect(picker.raycastAll(ray).map((each) => each.object)).toContain(meshes[9]);
  });

  it("gives a source back when the game removes it from the scene", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    const meshes = town(10, group);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    const gone = meshes[2] as Mesh;
    gone.removeFromParent();
    batch.update();
    expect(batch.census.restored).toBe(1);
    expect(draws(scene)).toBe(2);
  });

  it("gives a subtree back when an ancestor moves", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    const meshes = town(10, group);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    expect(draws(scene)).toBe(2);
    group.position.x = 5;
    batch.update();
    expect(meshes.every((mesh) => drawn(mesh))).toBe(true);
    expect(draws(scene)).toBe(10);
  });

  // The shooter turns matrixAutoUpdate off on its town pieces to keep their sight boxes. The guard
  // then stamped a piece's matrix into its shared buffer and read that tail back as the town
  // group's own, so the group "moved" and every source under it came back (8307 on the shooter).
  it("keeps a still parent merged when its children hold their own matrices", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    const pieces = town(12, group);
    group.updateMatrixWorld(true);
    for (const piece of pieces) piece.matrixAutoUpdate = false;
    const batch = new AutoBatch(scene, { settleFrames: 3, guard: "everyFrame" });
    run(batch, 20);
    expect(batch.census).toMatchObject({ meshes: 12, draws: 2, restored: 0 });
    expect(draws(scene)).toBe(2);
  });

  it("reads a manual matrix once per guard stamp", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    const pieces = town(12, group);
    group.updateMatrixWorld(true);
    for (const piece of pieces) piece.matrixAutoUpdate = false;
    const batch = new AutoBatch(scene, { settleFrames: 3, guard: "everyFrame" });
    run(batch, 20);
    const hidden = pieces[5] as Mesh;
    expect(drawn(hidden as Mesh)).toBe(false);
    const elements = hidden.matrix.elements;
    let reads = 0;
    Object.defineProperty(hidden.matrix, "elements", {
      configurable: true,
      get: () => {
        reads += 1;
        return elements;
      },
    });
    reads = 0;
    batch.update();
    expect(reads).toBe(1);
    elements[12] = (elements[12] as number) + 2;
    batch.update();
    expect(drawn(hidden as Mesh)).toBe(true);
    expect(batch.census.restored).toBe(1);
  });

  it("keeps a mesh a game entity holds out of the merge, and reports it", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    const meshes = town(10, group);
    const entities = new Registry();
    entities.add("plate", { parts: { plate: meshes[3] } });
    const batch = new AutoBatch(scene, { entities, settleFrames: 3 });
    run(batch, 8);
    expect(drawn(meshes[3] as Mesh)).toBe(true);
    expect(draws(scene)).toBe(1 + 2);
    expect(batch.census.heldByEntities).toBe(1);
  });

  it("merges at once on settleNow, before any frame has run", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    const meshes = town(10, group);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    batch.settleNow();
    expect(draws(scene)).toBe(2);
    // The scene did not change shape, so the frame loop starts no second pass over it.
    run(batch, 8);
    expect(draws(scene)).toBe(2);
    meshes[1]?.position.setY(4);
    batch.update();
    expect(batch.census.restored).toBe(1);
  });

  it("restarts the guard after a reset, so the next, smaller scene is not checked past its last source", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    town(20, group);
    const batch = new AutoBatch(scene, { settleFrames: 3, report: () => undefined });
    batch.settleNow();
    expect(batch.census.meshes).toBe(20);
    // A time-sliced lap: the budget runs out on the 16th source, so the cursor stops past that record.
    const clock = vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValue(1);
    batch.update();
    clock.mockRestore();
    expect(batch.census.guardStaleFrames).toBe(2);
    // The game leaves that scene and settles a smaller one: fewer records than the cursor names.
    batch.reset();
    scene.remove(group);
    const smaller = new Group();
    scene.add(smaller);
    for (let at = 0; at < 2; at += 1) smaller.add(new Mesh(new BoxGeometry(1, 1, 1), grey));
    batch.settleNow();
    expect(batch.census.meshes).toBe(2);
    expect(() => batch.update()).not.toThrow();
    expect(draws(scene)).toBe(1);
  });

  it("on the native engine has the engine compare its sources, a lap per settle window, and no JS stamp", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    const meshes = town(10, group);
    // The engine guard's contract (bindings_scene.cpp `__tnGuardWatch`, `__tnGuardCheck`), over y only.
    let watched: { mesh: Mesh; y: number; out: boolean }[] = [];
    let cursor = 0;
    const watches: number[] = [];
    const engine = scene as Scene & Record<string, unknown>;
    engine.__tnGuardWatch = (sources: readonly Mesh[]) => {
      watched = sources.map((mesh) => ({ mesh, y: mesh.position.y, out: false }));
      cursor = 0;
      watches.push(sources.length);
      return sources.length;
    };
    engine.__tnGuardCheck = (limit: number) => {
      const changed: number[] = [];
      for (let checked = 0; checked < Math.min(limit, watched.length); checked += 1) {
        const at = cursor;
        cursor = (cursor + 1) % watched.length;
        const entry = watched[at] as (typeof watched)[number];
        if (entry.out || entry.mesh.position.y === entry.y) continue;
        entry.out = true;
        changed.push(at);
      }
      return changed;
    };
    const cost: Record<string, number> = {};
    (globalThis as { __tnEngineCost?: Record<string, number> }).__tnEngineCost = cost;
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    expect(watches).toEqual([10]);
    // 10 sources over a 3-frame settle window: 4 a frame, a lap in 3 frames.
    expect(batch.census.guardStaleFrames).toBe(3);
    const plate = meshes[4] as Mesh;
    plate.position.y = -3;
    run(batch, 3);
    expect(drawn(plate as Mesh)).toBe(true);
    expect(batch.census.restored).toBe(1);
    expect(draws(scene)).toBe(3);
    // One hole in ten stays in the engine's list, and the check goes past it.
    expect(watches).toEqual([10]);
    run(batch, 3);
    expect(batch.census.restored).toBe(1);
    // With a quarter of the list back the engine gets it again, without those sources.
    for (const at of [1, 7]) (meshes[at] as Mesh).position.y = -3;
    run(batch, 3);
    expect(batch.census.restored).toBe(3);
    expect(watches.at(-1)).toBeLessThan(10);
    expect(cost.autoBatchJsSourceChecks).toBeUndefined();
  });

  it("on the native engine reads no source's pose at the merge, which on plain three it keeps itself", () => {
    const poseReads = (guarded: boolean): number => {
      const scene = new Scene();
      const group = new Group();
      scene.add(group);
      let reads = 0;
      for (const object of [group, ...town(10, group)]) {
        // With its own matrix, three's world update reads no pose either.
        object.updateMatrix();
        object.matrixAutoUpdate = false;
        const { quaternion } = object;
        Object.defineProperty(object, "quaternion", {
          get: () => {
            reads += 1;
            return quaternion;
          },
        });
      }
      if (guarded)
        Object.assign(scene, {
          __tnGuardCheck: () => [],
          __tnGuardCheckAncestors: () => [],
          __tnGuardWatch: (sources: readonly Mesh[]) => sources.length,
        });
      const batch = new AutoBatch(scene, { report: () => undefined });
      batch.settleNow();
      expect(batch.census.meshes).toBe(10);
      return reads;
    };
    expect(poseReads(true)).toBe(0);
    expect(poseReads(false)).toBe(11);
  });

  // PRD-828: the ancestors' stamps are the engine's to compare, not a JS read per ancestor per frame.
  it("on the native engine has the engine watch the sources' ancestors", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    town(10, group);
    let ancestors: readonly Object3D[] = [];
    let moved: number[] = [];
    const engine = scene as Scene & Record<string, unknown>;
    engine.__tnGuardWatch = (sources: readonly Mesh[], watchedAncestors: readonly Object3D[]) => {
      ancestors = watchedAncestors;
      return sources.length;
    };
    engine.__tnGuardCheck = () => [];
    engine.__tnGuardCheckAncestors = () => {
      const changed = moved;
      moved = [];
      return changed;
    };
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    expect(ancestors).toEqual([group]);
    expect(draws(scene)).toBe(2);
    // The engine reports the group moved; the group's own fields did not change, so only the engine's
    // answer can give its sources back.
    moved = [0];
    run(batch, 1);
    expect(batch.census.restored).toBe(10);
    expect(ancestors).toEqual([]);
  });

  it("does not send every source to the engine again for each one that comes back", () => {
    const scene = new Scene();
    town(100, scene);
    let watches = 0;
    let changed: number[] = [];
    let watched: readonly Mesh[] = [];
    Object.assign(scene, {
      __tnGuardCheck: () => changed.splice(0),
      __tnGuardCheckAncestors: () => [],
      __tnGuardWatch: (sources: readonly Mesh[]) => {
        watches += 1;
        watched = sources;
        return sources.length;
      },
    });
    const batch = new AutoBatch(scene, { report: () => undefined, settleFrames: 3 });
    run(batch, 8);
    const settled = watches;
    // The index is the source's place in the list that the engine holds, holes included.
    for (let frame = 0; frame < 10; frame += 1) {
      changed = [frame * 2];
      run(batch, 1);
    }
    expect(batch.census.restored).toBe(10);
    expect(watches).toBe(settled);
    // A second merge sends the list again, with the sources that are still in it and no empty place.
    town(4, scene);
    run(batch, 8);
    expect(watches).toBe(settled + 1);
    expect(watched.map((mesh) => mesh?.isMesh)).toEqual(Array(94).fill(true));
    changed = Array.from({ length: 40 }, (_, at) => 20 + at);
    run(batch, 1);
    expect(batch.census.restored).toBe(50);
    expect(watches).toBe(settled + 2);
  });

  it("stops a lap at its time budget also where sources came back", () => {
    const scene = new Scene();
    const meshes = town(1600, scene);
    for (const mesh of meshes) mesh.material = grey;
    const cost: Record<string, number> = {};
    (globalThis as { __tnEngineCost?: Record<string, number> }).__tnEngineCost = cost;
    const batch = new AutoBatch(scene, { report: () => undefined, settleFrames: 3 });
    run(batch, 8);
    expect(batch.census.meshes).toBe(1600);
    // Every 16th place in the list is empty, and that is where the guard reads the clock.
    for (let at = 15; at < 1600; at += 16) (meshes[at] as Mesh).position.y = -3;
    run(batch, 200);
    expect(batch.census.restored).toBe(100);
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => {
      now += 1;
      return now;
    });
    const before = cost.autoBatchJsSourceChecks ?? 0;
    run(batch, 1);
    clock.mockRestore();
    expect((cost.autoBatchJsSourceChecks ?? 0) - before).toBe(16);
  });

  it("holds nothing of a source that came back", async () => {
    const scene = new Scene();
    town(98, scene);
    const batch = new AutoBatch(scene, { report: () => undefined, settleFrames: 3 });
    const mergedThenRemoved = () => {
      const group = new Group();
      scene.add(group);
      const green = new MeshStandardMaterial({ color: 0x123456 });
      const pair = town(2, group);
      for (const mesh of pair) mesh.material = green;
      run(batch, 8);
      expect(batch.census.meshes).toBe(100);
      scene.remove(group);
      run(batch, 20);
      expect(batch.census.restored).toBe(2);
      return [group, ...pair].map((object) => new WeakRef(object));
    };
    const gone = mergedThenRemoved();
    setFlagsFromString("--expose_gc");
    const collect = runInNewContext("gc") as () => void;
    await new Promise((resolve) => setTimeout(resolve));
    collect();
    expect(gone.map((object) => object.deref())).toEqual([undefined, undefined, undefined]);
  });

  it("checks every source each frame on request", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    town(10, group);
    const cost: Record<string, number> = {};
    (globalThis as { __tnEngineCost?: Record<string, number> }).__tnEngineCost = cost;
    const exact = new AutoBatch(scene, { guard: "everyFrame", settleFrames: 3 });
    run(exact, 8);
    expect(exact.census.guardStaleFrames).toBe(1);
    // Plain three checks in JS; the engine-cost bag counts each source read.
    expect(cost.autoBatchJsSourceChecks).toBeGreaterThanOrEqual(10);
  });

  it("counts a merged mesh in the warm-up, not the hidden sources it replaced", async () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    town(10, group);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    const report = await warmUpScene({} as never, scene, {} as never, {
      granularity: "object",
      includeHidden: true,
    });
    expect(report.candidates).toBe(2);
  });

  it("reads no children list on a still frame, and still merges what the game adds later", () => {
    // On the native engine every `children` read wraps each child across the bridge: the shooter
    // town's 8,000 meshes cost 10 ms a frame when the pass polled the scene's shape.
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    town(10, group);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    expect(batch.census.meshes).toBe(10);
    let reads = 0;
    const watched = [scene, ...scene.children];
    for (const node of watched) {
      const list = node.children;
      Object.defineProperty(node, "children", {
        configurable: true,
        get: () => {
          reads += 1;
          return list;
        },
      });
    }
    run(batch, 20);
    expect(reads).toBe(0);
    for (const node of watched) {
      const list = node.children;
      Object.defineProperty(node, "children", { configurable: true, writable: true, value: list });
    }
    town(4, group);
    run(batch, 8);
    expect(batch.census.meshes).toBe(14);
  });

  it("does nothing when disabled, and says so", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    town(10, group);
    const lines: string[] = [];
    const batch = new AutoBatch(scene, {
      enabled: false,
      settleFrames: 3,
      report: (line) => lines.push(line),
    });
    run(batch, 8);
    expect(draws(scene)).toBe(10);
    expect(lines.join("\n")).toContain('"enabled":false');
  });
});

describe("AutoBatch leaves what the game reads as the game wrote it", () => {
  function merged(): { scene: Scene; group: Group; meshes: Mesh[]; batch: AutoBatch } {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    const meshes = town(10, group);
    const batch = new AutoBatch(scene, { settleFrames: 3, guard: "everyFrame" });
    run(batch, 8);
    return { scene, group, meshes, batch };
  }

  it("keeps a merged source out of the draw with its visible and layer mask untouched", () => {
    const { meshes } = merged();
    const stick = meshes[4] as Mesh;
    expect(isAutoBatchSource(stick)).toBe(true);
    expect(stick.visible).toBe(true);
    expect(stick.layers.mask).toBe(1);
    expect(drawn(stick)).toBe(false);
    // Outside the world draw a ray or the game's own layer test still finds it.
    expect(stick.layers.test(cameraLayers)).toBe(true);
  });

  it("a warm-up that shows hidden objects and hides them again leaves a merged source drawn", () => {
    // Midway's shader warm-up: show every hidden object, compile, put the hidden ones back. It hid the
    // cockpit's control stick and gauge needles for good while AutoBatch hid sources through `visible`.
    const { group, meshes, batch } = merged();
    const stick = meshes[4] as Mesh;
    const hidden: Object3D[] = [];
    group.traverse((object) => {
      if (!object.visible) {
        hidden.push(object);
        object.visible = true;
      }
    });
    batch.update();
    for (const object of hidden) object.visible = false;
    batch.update();
    expect(stick.visible).toBe(true);
    expect(drawn(stick) || isAutoBatchSource(stick)).toBe(true);
  });

  it("a clone of a merged source draws", () => {
    const { meshes } = merged();
    const copy = (meshes[4] as Mesh).clone();
    expect(copy.visible).toBe(true);
    expect(drawn(copy)).toBe(true);
  });

  it("a source the game hides stays hidden when it is given back", () => {
    const { scene, meshes, batch } = merged();
    const plate = meshes[4] as Mesh;
    plate.visible = false;
    batch.update();
    expect(isAutoBatchSource(plate)).toBe(false);
    expect(plate.visible).toBe(false);
    expect(draws(scene)).toBe(2);
  });

  it("a layer the game enables on a merged source writes through and gives it back", () => {
    const { meshes, batch } = merged();
    const plate = meshes[4] as Mesh;
    plate.layers.enable(3);
    batch.update();
    expect(isAutoBatchSource(plate)).toBe(false);
    expect(plate.layers.isEnabled(3)).toBe(true);
    expect(drawn(plate)).toBe(true);
  });
});

describe("AutoBatch scans what arrived, not the scene", () => {
  /** A settled town of 40 under one group, with a count of the reads of that group's `children`. */
  const settledTown = () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    town(40, group);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    expect(batch.census.meshes).toBe(40);
    const reads = { count: 0 };
    const list = group.children;
    Object.defineProperty(group, "children", {
      configurable: true,
      get: () => {
        reads.count += 1;
        return list;
      },
    });
    return { batch, group, reads, scene };
  };
  const bullet = () => new Mesh(new BoxGeometry(0.2, 0.2, 0.2), new MeshStandardMaterial());

  it("a spawn and a despawn every few frames never walk the settled town again", () => {
    // Stress lab `?play`, 2026-11-10: ten thrown objects a second re-walked 5,000 nodes after each add
    // and each remove, 4.1 ms of a 9.8 ms frame, and the bridge census hides that walk by design.
    const { batch, reads, scene } = settledTown();
    const live: Mesh[] = [];
    for (let frame = 0; frame < 120; frame += 1) {
      if (frame % 6 === 0) {
        const mesh = bullet();
        scene.add(mesh);
        live.push(mesh);
      }
      if (frame % 6 === 3 && live.length > 3) scene.remove(live.shift() as Mesh);
      for (const mesh of live) {
        mesh.position.x += 0.1;
        mesh.updateMatrixWorld(true);
      }
      batch.update();
    }
    expect(reads.count).toBe(0);
    expect(batch.census.meshes).toBe(40);
  });

  it("merges a mesh that moved while it was watched, once it rests and something else arrives", () => {
    const { batch, group } = settledTown();
    const material = new MeshStandardMaterial();
    const [a, b] = [new Mesh(new BoxGeometry(), material), new Mesh(new BoxGeometry(), material)];
    group.add(a, b);
    for (let frame = 0; frame < 8; frame += 1) {
      a.position.x += 1;
      a.updateMatrixWorld(true);
      batch.update();
    }
    expect(batch.census.meshes).toBe(40);
    group.add(new Group());
    run(batch, 8);
    expect(batch.census.meshes).toBe(42);
  });

  it("merges walls a builder places one at a time: a mesh with no partner waits for one", () => {
    const { batch, scene } = settledTown();
    const stone = new MeshStandardMaterial({ name: "stone" });
    scene.add(new Mesh(new BoxGeometry(), stone));
    run(batch, 8);
    expect(batch.census.meshes).toBe(40);
    scene.add(new Mesh(new BoxGeometry(), stone));
    run(batch, 8);
    expect(batch.census.meshes).toBe(42);
  });

  it("survives graph events that arrive without their child, and still merges what was added", () => {
    // Seen on the Wasm engine: a unit spawn threw "reading 'children'" out of `scene.add`.
    const scene = new Scene();
    const batch = new AutoBatch(scene, { report: () => {} });
    const level = new Group();
    scene.add(level);
    batch.settleNow();
    for (const parent of [scene, level]) {
      const dispatch = parent.dispatchEvent.bind(parent) as (event: { type: string }) => void;
      parent.dispatchEvent = (event: { type: string }) => dispatch({ type: event.type });
    }
    const top = [new Mesh(new BoxGeometry(), grey), new Mesh(new BoxGeometry(), grey)];
    const nested = [new Mesh(new BoxGeometry(), red), new Mesh(new BoxGeometry(), red)];
    scene.add(...top);
    level.add(...nested);
    batch.settleNow();
    for (const mesh of [...top, ...nested]) expect(isAutoBatchSource(mesh)).toBe(true);
    expect(() => scene.remove(top[0] as Mesh)).not.toThrow();
  });

  it("merges a hidden subtree after the game shows it and something else arrives", () => {
    const { batch, scene } = settledTown();
    const wing = new Group();
    wing.visible = false;
    town(6, wing);
    scene.add(wing);
    run(batch, 8);
    expect(batch.census.meshes).toBe(40);
    wing.visible = true;
    scene.add(new Group());
    run(batch, 8);
    expect(batch.census.meshes).toBe(46);
  });

  it("ignores streaming child churn inside opted-out containers and top-level non-batchable leaves", () => {
    const scene = new Scene();
    const optedOut = new Group();
    optedOut.userData.batch = "off";
    const active = new Group();
    const moving = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    let matrixReads = 0;
    const realMatrixWorld = moving.matrixWorld;
    Object.defineProperty(moving, "matrixWorld", {
      configurable: true,
      get: () => {
        matrixReads += 1;
        return realMatrixWorld;
      },
    });
    active.add(moving);
    scene.add(optedOut, active);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    const baselineReads = matrixReads;

    // Adding/removing meshes or instanced batches under an opted-out container must not wake
    // AutoBatch or re-snapshot pending scene subtrees.
    const streamedMesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    const streamedInstanced = new InstancedMesh(new BoxGeometry(), new MeshStandardMaterial(), 4);
    for (let frame = 0; frame < 10; frame += 1) {
      if (frame % 2 === 0) optedOut.add(streamedMesh, streamedInstanced);
      else optedOut.remove(streamedMesh, streamedInstanced);
      batch.update();
    }

    // Adding/removing top-level non-batchable leaves must also stay completely idle.
    const topInstanced = new InstancedMesh(new BoxGeometry(), new MeshStandardMaterial(), 2);
    for (let frame = 0; frame < 6; frame += 1) {
      if (frame % 2 === 0) scene.add(topInstanced);
      else scene.remove(topInstanced);
      batch.update();
    }

    expect(matrixReads).toBe(baselineReads);
  });
});

describe("AutoBatch state changes stay cheap", () => {
  /** A rigid character: torso under a root, four limb groups of `parts` meshes each, town materials. */
  function character(
    parent: Object3D,
    parts: number,
  ): { root: Group; limbs: Group[]; meshes: Mesh[] } {
    const root = new Group();
    const meshes: Mesh[] = [new Mesh(new BoxGeometry(1, 2, 1), grey)];
    root.add(meshes[0] as Mesh);
    const limbs: Group[] = [];
    for (let limb = 0; limb < 4; limb += 1) {
      const group = new Group();
      group.position.x = limb - 1.5;
      for (let part = 0; part < parts; part += 1) {
        const mesh = new Mesh(new BoxGeometry(0.2, 0.2, 0.2), part % 2 === 0 ? grey : red);
        mesh.position.y = -part * 0.2;
        group.add(mesh);
        meshes.push(mesh);
      }
      root.add(group);
      limbs.push(group);
    }
    parent.add(root);
    return { limbs, meshes, root };
  }

  it("marks a character dynamic when its first limb moves, and hands it back a few meshes a frame", () => {
    const scene = new Scene();
    const level = new Group();
    scene.add(level);
    const houses = town(80, level);
    const kid = character(scene, 9);
    const lines: string[] = [];
    const batch = new AutoBatch(scene, { report: (line) => lines.push(line), settleFrames: 3 });
    run(batch, 8);
    expect(batch.census.meshes).toBe(80 + kid.meshes.length);
    const back = () => kid.meshes.filter((mesh) => drawn(mesh) && !isAutoBatchSource(mesh)).length;
    // Limbs start one by one, as an idle pose blends into a walk. The moved limb is back that frame.
    rotateFrameEvents(true);
    (kid.limbs[0] as Group).rotation.x = 0.3;
    batch.update();
    const limb0 = kid.meshes.filter((mesh) => mesh.parent === kid.limbs[0]);
    expect(limb0.every((mesh) => drawn(mesh) && !isAutoBatchSource(mesh))).toBe(true);
    expect(back()).toBe(9);
    // The frame's hitch line can name it: the cause, and how many meshes came back.
    rotateFrameEvents(true);
    const noted = previousFrameEvents();
    expect(noted.causes.slice(0, noted.count)).toEqual(["autoBatch.giveBack"]);
    expect(noted.objects[0]).toBe(9);
    // The still rest follows at most eight a frame; a limb that moves meanwhile is back at once.
    batch.update();
    expect(back()).toBe(17);
    (kid.limbs[3] as Group).rotation.x = 0.3;
    batch.update();
    const limb3 = kid.meshes.filter((mesh) => mesh.parent === kid.limbs[3]);
    expect(limb3.every((mesh) => drawn(mesh) && !isAutoBatchSource(mesh))).toBe(true);
    run(batch, 4);
    expect(back()).toBe(kid.meshes.length);
    kid.root.position.z = 2;
    run(batch, 20);
    const given = lines
      .filter((line) => line.includes('"event":"restored"'))
      .map((line) => JSON.parse(line.slice(AUTO_BATCH_MARKER.length + 1)).given as number);
    // Every mesh came back exactly once, in a handful of frames, and none was merged in between.
    expect(given.reduce((sum, count) => sum + count, 0)).toBe(kid.meshes.length);
    expect(given.length).toBeLessThanOrEqual(6);
    expect(Math.max(...given)).toBeLessThanOrEqual(9 + 9);
    expect(houses.every((house) => isAutoBatchSource(house))).toBe(true);
    // Never merged again, however long it then stands still.
    run(batch, 40);
    expect(kid.meshes.some((mesh) => isAutoBatchSource(mesh))).toBe(false);
  });

  it("hands a character back whole the frame its root moves mid-hand-back, and drops a removed mesh", () => {
    const scene = new Scene();
    const level = new Group();
    scene.add(level);
    town(40, level);
    const kid = character(scene, 9);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    const back = () => kid.meshes.filter((mesh) => drawn(mesh) && !isAutoBatchSource(mesh)).length;
    (kid.limbs[0] as Group).rotation.x = 0.3;
    batch.update();
    expect(back()).toBe(9);
    // The game removes a still, staged mesh before its turn: it leaves the merge, drawn nowhere.
    const removed = kid.meshes.find((mesh) => mesh.parent === kid.limbs[2]) as Mesh;
    removed.removeFromParent();
    // The root walks off while most of the body is still staged: no mesh may stay drawn by the
    // merge at the old place, so the whole body is the game's again in this same frame.
    kid.root.position.x = 3;
    batch.update();
    const kept = kid.meshes.filter((mesh) => mesh !== removed);
    expect(kept.every((mesh) => drawn(mesh) && !isAutoBatchSource(mesh))).toBe(true);
    expect(isAutoBatchSource(removed)).toBe(false);
    expect(batch.census.meshes).toBe(40);
    // A scene change mid-hand-back drops the queue; nothing is handed back twice or left hidden.
    (kid.limbs[1] as Group).rotation.x = 0.2;
    batch.reset();
    expect(() => run(batch, 4)).not.toThrow();
  });

  it("gives back only the moved part of a level larger than one object", () => {
    const scene = new Scene();
    const level = new Group();
    scene.add(level);
    town(100, level);
    const door = new Group();
    level.add(door);
    const leaves = town(4, door);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    door.rotation.y = 1;
    batch.update();
    expect(leaves.every((leaf) => !isAutoBatchSource(leaf))).toBe(true);
    expect(batch.census.meshes).toBe(100);
  });

  it("collapses every source a group lost in one frame with one ranged upload", () => {
    const scene = new Scene();
    const kid = character(scene, 9);
    // A second character shares the groups, so the first one's sources are collapsed, not disposed.
    const other = character(scene, 9);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    run(batch, 8);
    expect([...kid.meshes, ...other.meshes].every((mesh) => isAutoBatchSource(mesh))).toBe(true);
    const groups = scene.children.filter((child) => isAutoBatchMerged(child)) as Mesh[];
    type Ranged = { version: number; updateRanges: Array<{ start: number; count: number }> };
    const attribute = (mesh: Mesh) => mesh.geometry.getAttribute("position") as unknown as Ranged;
    const before = groups.map((mesh) => attribute(mesh).version);
    kid.root.position.x = 3;
    batch.update();
    // One upload flag per group, and only the collapsed sources' vertices queued, not the buffer.
    groups.forEach((mesh, at) => expect(attribute(mesh).version).toBe((before[at] ?? 0) + 1));
    const ranges = groups.flatMap((mesh) => attribute(mesh).updateRanges);
    expect(ranges).toHaveLength(kid.meshes.length);
    const queued = ranges.reduce((sum, range) => sum + range.count, 0);
    const whole = groups.reduce(
      (sum, mesh) => sum + mesh.geometry.getAttribute("position").array.length,
      0,
    );
    expect(queued).toBeLessThan(whole);
    expect(other.meshes.every((mesh) => isAutoBatchSource(mesh))).toBe(true);
  });

  it("counts the settle window in simulation ticks, so a frame drawn between updates proves nothing", () => {
    const scene = new Scene();
    const sparks = town(12, scene);
    const batch = new AutoBatch(scene, { settleFrames: 3 });
    let tick = 0;
    for (let step = 0; step < 30; step += 1) {
      // Eight drawn frames per game update: nothing moves between them, everything moves each update.
      for (let frame = 0; frame < 8; frame += 1) batch.update(tick);
      tick += 1;
      for (const spark of sparks) spark.position.y += 0.1;
    }
    // Never merged, so never given back: a merge here costs a merge and a give-back per burst.
    expect(batch.census).toMatchObject({ meshes: 0, restored: 0 });
    // The control: the same town standing still for three ticks merges.
    const still = new Scene();
    town(12, still);
    const settled = new AutoBatch(still, { settleFrames: 3 });
    for (let at = 0; at < 6; at += 1) settled.update(at);
    expect(settled.census.meshes).toBe(12);
  });
});
