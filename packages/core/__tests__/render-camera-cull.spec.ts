import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import {
  BatchedMesh,
  BufferAttribute,
  BufferGeometry,
  Frustum,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Ray,
  Scene,
  Sphere,
  SphereGeometry,
  Vector3,
} from "three";
import { describe, expect, it, vi } from "vitest";
import { COPY_MATRIX_WORLD_HOOK } from "../src/engine-hooks.js";
import { formatProjectionWindow } from "../src/projection-marker.js";
import {
  DEFAULT_MINIMUM_PROJECTED_PIXELS,
  type IAnimationRateState,
  RenderCameraCull,
  alwaysRender,
  inFrustum,
  rayMeetsSphere,
  setFrustumPlanes,
  trackAnimationRate,
  untrackAnimationRate,
} from "../src/render-camera-cull.js";

// The camera pass tests its frustum and forward ray in plain numbers: on the web engine three's Frustum,
// Ray and Sphere are engine objects, one boundary call per test, 70 a frame on the shooter.
describe("the cull's plain frustum and ray math", () => {
  // The win is the class, not the answer: the equivalence test below passes just as well if the math is
  // right while an engine Ray, Frustum or Sphere comes back to hold it, which is the cost the lever
  // removed (66e637840: cull 0.78 -> 0.66 ms on the laptop, about 70 boundary calls a shooter frame).
  // So count what a real cull frame constructs, not what the source spells: on the web engine each of
  // these is an object across the boundary, whichever helper or alias reaches it.
  it("constructs no three Frustum, Ray or Sphere in a real cull frame", () => {
    // One frame of a small scene, one object per plain-math path: a rig part on the camera's forward
    // ray (near band), a rig part off it (the band test), an off-camera shadow caster (the frustum
    // test) and a sub-pixel prop to cull.
    const onRay = new Group();
    onRay.add(ball(1, -60));
    const lateral = ball(1, -60);
    lateral.position.x = 8;
    const offRay = new Group();
    offRay.add(lateral);
    const onRayState = rateState();
    const offRayState = rateState();
    trackAnimationRate(onRay, onRayState);
    trackAnimationRate(offRay, offRayState);
    const caster = ball(0.01, -1_000);
    caster.position.set(100_000, 0, -1_000);
    caster.castShadow = true;
    const scene = sceneWith(onRay, offRay, caster, ball(0.1, -1_000));
    const view = camera();

    // The scene above is scaffolding. Everything from here is the cull: its own fields and its frame,
    // since the engine objects the lever removed were built once per cull and reused every frame.
    engineObjects.Frustum = 0;
    engineObjects.Ray = 0;
    engineObjects.Sphere = 0;
    const cull = new RenderCameraCull();
    cull.prepareAnimation(scene, view, 720);
    cull.apply(scene, view, 720);

    // The frame reached every path, so the zero below is not vacuous: the on-ray rig took the near
    // band, the lateral one the band test (4, not the unseen 8), and the caster the frustum test.
    expect([onRayState.rate, offRayState.rate]).toEqual([1, 4]);
    expect(cull.report.exemptShadowCasters).toBe(1);
    expect(cull.report.culled).toBe(1);
    expect({
      Frustum: engineObjects.Frustum,
      Ray: engineObjects.Ray,
      Sphere: engineObjects.Sphere,
    }).toEqual({ Frustum: 0, Ray: 0, Sphere: 0 });
  });

  it("answers as three's Frustum and Ray for cameras and spheres all around", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const planes = new Float64Array(24);
    const screen = new Matrix4();
    const frustum = new Frustum();
    const ray = new Ray();
    const sphere = new Sphere();
    let inside = 0;
    let hit = 0;
    for (let view = 0; view < 40; view += 1) {
      const camera = new PerspectiveCamera(30 + random() * 80, 0.5 + random() * 2, 0.1, 200);
      camera.position.set(random() * 40 - 20, random() * 10, random() * 40 - 20);
      camera.lookAt(random() * 40 - 20, random() * 4, random() * 40 - 20);
      camera.updateMatrixWorld();
      screen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(screen);
      setFrustumPlanes(planes, screen.elements);
      ray.origin.setFromMatrixPosition(camera.matrixWorld);
      ray.direction.set(0, 0, -1).transformDirection(camera.matrixWorld);
      const line = [...ray.origin.toArray(), ...ray.direction.toArray()];
      for (let probe = 0; probe < 200; probe += 1) {
        const center = new Vector3(random() * 120 - 60, random() * 30 - 5, random() * 120 - 60);
        const radius = random() < 0.1 ? 0 : random() * 6;
        sphere.set(center, radius);
        const expected = frustum.intersectsSphere(sphere);
        expect(inFrustum(planes, center.x, center.y, center.z, radius)).toBe(expected);
        expect(inFrustum(planes, center.x, center.y, center.z, 0)).toBe(
          frustum.containsPoint(center),
        );
        const meets = ray.intersectsSphere(sphere);
        expect(rayMeetsSphere(line, center.x, center.y, center.z, radius)).toBe(meets);
        inside += expected ? 1 : 0;
        hit += meets ? 1 : 0;
      }
    }
    // Both answers occur, so the sweep proves more than one branch.
    expect(inside).toBeGreaterThan(400);
    expect(inside).toBeLessThan(7600);
    expect(hit).toBeGreaterThan(20);
  });
});

/**
 * The projected-size gate.
 *
 * These prove the decision the shipped game had to discover by hand: an object the render camera
 * cannot resolve is not submitted, the decision is per camera rather than per player distance, and
 * nothing a multi-camera frame still needs is dropped. They are behaviour tests, not a pixel
 * ladder — the ladder needs a browser and lives in the in-game verification lane.
 */

const vector3Allocations = vi.hoisted(() => ({ count: 0 }));
/** Constructions of the three classes that are engine objects on the web engine, counted, not spied. */
const engineObjects = vi.hoisted(() => ({ Frustum: 0, Ray: 0, Sphere: 0 }));

vi.mock("three", async (importOriginal) => {
  const actual = await importOriginal<typeof import("three")>();
  return {
    ...actual,
    Vector3: class CountingVector3 extends actual.Vector3 {
      constructor(...args: ConstructorParameters<typeof actual.Vector3>) {
        super(...args);
        vector3Allocations.count += 1;
      }
    },
    Frustum: class CountingFrustum extends actual.Frustum {
      constructor(...planes: ConstructorParameters<typeof actual.Frustum>) {
        super(...planes);
        engineObjects.Frustum += 1;
      }
    },
    Ray: class CountingRay extends actual.Ray {
      constructor(...args: ConstructorParameters<typeof actual.Ray>) {
        super(...args);
        engineObjects.Ray += 1;
      }
    },
    Sphere: class CountingSphere extends actual.Sphere {
      constructor(...args: ConstructorParameters<typeof actual.Sphere>) {
        super(...args);
        engineObjects.Sphere += 1;
      }
    },
  };
});

/** A rig's rate state, as `AnimationPlayer` registers one (the cull only writes `rate` and `frame`). */
function rateState(): IAnimationRateState {
  return { rate: 1, frame: 0, source: undefined, evaluated: false, evaluation: 0 };
}

/** A perspective camera at the origin looking down -Z, matching the default Three camera. */
function camera(fov = 60): PerspectiveCamera {
  const result = new PerspectiveCamera(fov, 1, 0.1, 1_000_000);
  result.updateMatrixWorld();
  return result;
}

function sphere(radius: number): SphereGeometry {
  const geometry = new SphereGeometry(radius, 8, 6);
  geometry.computeBoundingSphere();
  return geometry;
}

/** A mesh whose bounding sphere is exactly `radius`, placed at `z`. */
function ball(radius: number, z: number): Mesh {
  const mesh = new Mesh(sphere(radius), new MeshBasicMaterial());
  mesh.position.set(0, 0, z);
  mesh.updateMatrixWorld();
  return mesh;
}

function sceneWith(...objects: Object3D[]): Scene {
  const scene = new Scene();
  for (const object of objects) scene.add(object);
  scene.updateMatrixWorld();
  return scene;
}

/** A mesh with a writable position buffer and an explicitly computed sphere, placed at `z`. */
function dynamicMesh(
  points: number[],
  z: number,
): { mesh: Mesh; position: Float32Array; attribute: BufferAttribute } {
  const geometry = new BufferGeometry();
  const position = new Float32Array(points);
  const attribute = new BufferAttribute(position, 3);
  geometry.setAttribute("position", attribute);
  geometry.computeBoundingSphere();
  const mesh = new Mesh(geometry, new MeshBasicMaterial());
  mesh.position.set(0, 0, z);
  mesh.updateMatrixWorld();
  return { mesh, position, attribute };
}

describe("render camera cull", () => {
  it("keeps translated batch instances without an instance-aware sphere", () => {
    const shape = sphere(0.1);
    const batch = new BatchedMesh(1, 128, 512, new MeshBasicMaterial());
    const id = batch.addInstance(batch.addGeometry(shape));
    batch.setMatrixAt(id, new Matrix4().makeTranslation(0, 0, 999));
    batch.position.z = -1000;
    const scene = sceneWith(batch);
    const cull = new RenderCameraCull();
    cull.apply(scene, camera(), 720);
    expect(batch.visible).toBe(true);
    batch.setMatrixAt(id, new Matrix4());
    batch.computeBoundingSphere();
    cull.apply(scene, camera(), 720);
    expect(batch.visible).toBe(false);
  });

  it("does not submit an object below the threshold and submits one above it", () => {
    const tiny = ball(0.1, -1_000);
    const large = ball(1, -100);
    const scene = sceneWith(tiny, large);
    const cull = new RenderCameraCull();

    cull.apply(scene, camera(), 720);

    expect(tiny.visible).toBe(false);
    expect(large.visible).toBe(true);
    expect(cull.report.considered).toBe(2);
    expect(cull.report.culled).toBe(1);
  });

  it("does not walk a hidden subtree, and culls the visible one as before", () => {
    // The game's own hidden subtree — an unused LOD level, a merged stand-in, a hidden hull body —
    // is already not submitted. The walk must not descend into it at all: visiting it wastes the
    // walk and can hide/restore a node the game deliberately left out.
    const hidden = new Group();
    hidden.visible = false;
    const unreachable = ball(0.1, -1_000);
    hidden.add(unreachable);
    const tiny = ball(0.1, -1_000);
    const scene = sceneWith(hidden, tiny);
    const cull = new RenderCameraCull();

    cull.apply(scene, camera(), 720);

    // Only the visible tiny mesh is considered and culled; the hidden child is never visited.
    expect(cull.report.considered).toBe(1);
    expect(cull.report.culled).toBe(1);
    expect(tiny.visible).toBe(false);
    expect(unreachable.visible).toBe(true);
    cull.restore();
    expect(unreachable.visible).toBe(true);
  });

  it("decides per render camera, not from a player-relative range", () => {
    const far = ball(1, -1_000);
    const scene = sceneWith(far);
    const cull = new RenderCameraCull({ minimumPixels: 5 });

    const distant = camera();
    cull.apply(scene, distant, 720);
    expect(far.visible).toBe(false);
    const afterDistant = cull.report.culled;

    // The same object, same player, but a camera that has moved 900 units closer resolves it.
    const near = camera();
    near.position.set(0, 0, -900);
    near.updateMatrixWorld();
    cull.apply(scene, near, 720);

    expect(far.visible).toBe(true);
    expect(afterDistant).toBe(1);
    expect(cull.report.culled).toBe(0);
  });

  it("keeps a shadow caster that is off the main camera", () => {
    const caster = ball(0.01, -1_000);
    caster.position.set(100_000, 0, -1_000);
    caster.updateMatrixWorld();
    caster.castShadow = true;
    const scene = sceneWith(caster);
    const cull = new RenderCameraCull();

    cull.apply(scene, camera(), 720);

    expect(caster.visible).toBe(true);
    expect(cull.report.culled).toBe(0);
    expect(cull.report.exemptShadowCasters).toBe(1);
  });

  it("culls a shadow caster the main camera can see but cannot resolve", () => {
    const caster = ball(0.01, -1_000);
    caster.castShadow = true;
    const scene = sceneWith(caster);
    const cull = new RenderCameraCull();

    cull.apply(scene, camera(), 720);

    expect(caster.visible).toBe(false);
    expect(cull.report.culled).toBe(1);
    expect(cull.report.exemptShadowCasters).toBe(0);
  });

  it("keeps an object marked with the named override, and reports it", () => {
    const marked = ball(0.01, -1_000);
    alwaysRender(marked);
    const scene = sceneWith(marked);
    const cull = new RenderCameraCull();

    cull.apply(scene, camera(), 720);

    expect(marked.visible).toBe(true);
    expect(cull.report.culled).toBe(0);
    expect(cull.report.exemptMarked).toBe(1);

    alwaysRender(marked, false);
    cull.apply(scene, camera(), 720);
    expect(marked.visible).toBe(false);
  });

  it("keeps an object that already opted out of frustum culling", () => {
    // A pooled batch whose geometry bound projects to a fraction of a pixel but which sets
    // `frustumCulled = false`: the game has told three its bounds cannot be trusted, so a second,
    // stricter cull does not get to override that standing instruction.
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0]), 3),
    );
    geometry.computeBoundingSphere();
    const batch = new Mesh(geometry, new MeshBasicMaterial());
    batch.frustumCulled = false;
    batch.position.set(0, 0, -1_000);
    batch.updateMatrixWorld();
    const scene = sceneWith(batch);
    const cull = new RenderCameraCull();

    cull.apply(scene, camera(), 720);

    expect(batch.visible).toBe(true);
    expect(cull.report.culled).toBe(0);
    expect(cull.report.exemptFrustumCulled).toBe(1);
  });

  it("treats a zero-radius bound as unknown rather than as nothing to draw", () => {
    // A pooled tracer buffer before its first write: computeBoundingSphere sees every vertex at the
    // origin and caches radius 0, which projects to 0 px forever. A degenerate radius carries no
    // size information, so it reads as "no usable bounds", not as "infinitely small".
    const empty = dynamicMesh([0, 0, 0, 0, 0, 0, 0, 0, 0], -1_000);
    const scene = sceneWith(empty.mesh);
    const cull = new RenderCameraCull();

    cull.apply(scene, camera(), 720);

    expect(empty.mesh.geometry.boundingSphere?.radius).toBe(0);
    expect(empty.mesh.visible).toBe(true);
    expect(cull.report.culled).toBe(0);
    expect(cull.report.exemptWithoutBounds).toBe(1);
  });

  it("recomputes a stale bound after the position buffer changes", () => {
    const dynamic = dynamicMesh([0, 0, 0, 0.001, 0, 0, 0, 0.001, 0], -1_000);
    const scene = sceneWith(dynamic.mesh);
    const cull = new RenderCameraCull();

    cull.apply(scene, camera(), 720);
    // Tiny and static: the gate is right to skip it.
    expect(dynamic.mesh.visible).toBe(false);
    expect(cull.report.culled).toBe(1);

    // The buffer is rewritten as a game's per-frame pool does, without recomputing the sphere.
    dynamic.position[3] = 100;
    dynamic.position[7] = 100;
    dynamic.attribute.needsUpdate = true;
    cull.apply(scene, camera(), 720);

    // The cached 0.001-radius sphere must not be trusted once the buffer moved.
    expect(dynamic.mesh.geometry.boundingSphere?.radius).toBeGreaterThan(1);
    expect(dynamic.mesh.visible).toBe(true);
    expect(cull.report.culled).toBe(0);
  });

  it.each([false, true])(
    "does not rescan a buffer rewritten every frame (prepare=%s)",
    (prepare) => {
      // A per-frame rewrite used to scan every vertex every frame. The gate cannot know the new
      // extents without that scan, so once it sees two changes in a row it treats the bound like
      // `frustumCulled = false` and keeps drawing, rather than paying the scan forever.
      const dynamic = dynamicMesh([0, 0, 0, 0.001, 0, 0, 0, 0.001, 0], -1_000);
      const scene = sceneWith(dynamic.mesh);
      const cull = new RenderCameraCull();
      const compute = vi.spyOn(dynamic.mesh.geometry, "computeBoundingSphere");

      for (let frame = 0; frame < 40; frame += 1) {
        dynamic.position[3] = frame + 1;
        dynamic.attribute.needsUpdate = true;
        if (prepare) cull.prepareAnimation(scene, camera(), 720);
        cull.apply(scene, camera(), 720);
      }

      // One recompute for the first change, then the per-frame rewrite is recognised.
      expect(compute.mock.calls.length).toBe(1);
      expect(dynamic.mesh.visible).toBe(true);
      expect(cull.report.culled).toBe(0);
      expect(cull.report.exemptDynamicBounds).toBe(1);
      compute.mockRestore();
    },
  );

  // On the Wasm engine each `attribute.version` read crosses the bridge. Adventure's rig parts share
  // geometry, and every part read the version again in the same frame: 102 of 136 reads a frame were
  // repeats, and the flicker scenario failed on TN_BRIDGE_WARNING.
  it("reads a shared geometry's buffer version once per frame", () => {
    const dynamic = dynamicMesh([0, 0, 0, 1, 0, 0, 0, 1, 0], -10);
    const twins = [1, 2].map(() => {
      const twin = new Mesh(dynamic.mesh.geometry, new MeshBasicMaterial());
      twin.position.set(0, 0, -10);
      return twin;
    });
    const scene = sceneWith(dynamic.mesh, ...twins);
    const cull = new RenderCameraCull();
    cull.apply(scene, camera(), 720);
    let reads = 0;
    let version = dynamic.attribute.version;
    Object.defineProperty(dynamic.attribute, "version", {
      configurable: true,
      get: () => {
        reads += 1;
        return version;
      },
      set: (value: number) => {
        version = value;
      },
    });
    cull.prepareAnimation(scene, camera(), 720);
    cull.apply(scene, camera(), 720);
    expect(reads).toBe(1);
  });

  it("culls a rewritten buffer again once it stops changing", () => {
    // The dynamic exemption is for a buffer that *is* rewritten every frame. One that settles has a
    // knowable bound again, and a startup burst of rewrites must not exempt it forever.
    const dynamic = dynamicMesh([0, 0, 0, 0.001, 0, 0, 0, 0.001, 0], -1_000);
    const scene = sceneWith(dynamic.mesh);
    const cull = new RenderCameraCull();

    for (let frame = 0; frame < 5; frame += 1) {
      dynamic.position[3] = 100 + frame;
      dynamic.attribute.needsUpdate = true;
      cull.apply(scene, camera(), 720);
    }
    expect(cull.report.exemptDynamicBounds).toBe(1);

    // The last rewrite shrinks it back to a speck, then the buffer stops changing.
    dynamic.position[3] = 0.001;
    dynamic.attribute.needsUpdate = true;
    cull.apply(scene, camera(), 720);
    cull.apply(scene, camera(), 720);

    expect(cull.report.exemptDynamicBounds).toBe(0);
    expect(dynamic.mesh.geometry.boundingSphere?.radius).toBeLessThan(1);
    expect(dynamic.mesh.visible).toBe(false);
    expect(cull.report.culled).toBe(1);
  });

  it("keeps an object attached to the render camera", () => {
    const cockpit = ball(0.01, -1_000);
    const view = camera();
    view.add(cockpit);
    const scene = sceneWith(view);
    const cull = new RenderCameraCull();

    cull.apply(scene, view, 720);

    expect(cockpit.visible).toBe(true);
    expect(cull.report.exemptCameraAttached).toBe(1);
  });

  it("leaves what hangs from the camera to the engine's matrix pass, and walks it in three's", () => {
    const view = camera();
    const weapon = new Object3D();
    view.add(weapon);
    const scene = sceneWith(view, ball(1, -10));
    const walks = vi.spyOn(weapon, "updateMatrixWorld");
    const cull = new RenderCameraCull();

    view.position.x = 4;
    const root = {
      traverseVisible: vi.fn(),
      __cullProjected: () => new Array(8).fill(0),
      __restoreCull: vi.fn(),
    };
    cull.apply(root, view, 720);
    expect(walks).not.toHaveBeenCalled();
    expect(view.matrixWorldInverse.elements[12]).toBe(-4);

    // A controller that the walk reaches after the camera moved it: the weapon must not lag a frame.
    view.position.x = 7;
    cull.apply(scene, view, 720);
    expect(view.matrixWorldInverse.elements[12]).toBe(-7);
    expect(weapon.matrixWorld.elements[12]).toBe(7);
    cull.restore();
  });

  it("honours a game-supplied threshold over the default", () => {
    const mesh = ball(1, -100);
    const scene = sceneWith(mesh);

    const byDefault = new RenderCameraCull();
    byDefault.apply(scene, camera(), 720);
    expect(mesh.visible).toBe(true);

    const widened = new RenderCameraCull({ minimumPixels: 40 });
    widened.apply(scene, camera(), 720);
    expect(mesh.visible).toBe(false);
  });

  it("with nothing configured uses the stated default and still measures when disabled", () => {
    const mesh = ball(1, -100);
    const scene = sceneWith(mesh);

    const byDefault = new RenderCameraCull();
    expect(byDefault.report.thresholdPixels).toBe(DEFAULT_MINIMUM_PROJECTED_PIXELS);
    expect(DEFAULT_MINIMUM_PROJECTED_PIXELS).toBe(0.5);

    const disabled = new RenderCameraCull({ minimumPixels: false });
    disabled.apply(scene, camera(), 720);
    expect(mesh.visible).toBe(true);
    expect(disabled.report.enabled).toBe(false);
    expect(disabled.report.considered).toBe(1);
    expect(disabled.report.culled).toBe(0);
  });

  it("restores what it hid so the authored scene is left as the game made it", () => {
    const tiny = ball(0.1, -1_000);
    const scene = sceneWith(tiny);
    const cull = new RenderCameraCull();

    cull.apply(scene, camera(), 720);
    expect(tiny.visible).toBe(false);
    cull.restore();
    expect(tiny.visible).toBe(true);
  });

  it("leaves an orthographic camera uncullied rather than guessing a distance term", () => {
    const tiny = ball(0.001, -100);
    const scene = sceneWith(tiny);
    const cull = new RenderCameraCull();
    const orthographic = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    orthographic.updateMatrixWorld();

    cull.apply(scene, orthographic, 720);

    expect(tiny.visible).toBe(true);
    expect(cull.report.cameraResolved).toBe(false);
  });

  it("reports how many objects it skipped on the existing projection window", () => {
    const tiny = ball(0.1, -1_000);
    const large = ball(1, -100);
    const scene = sceneWith(tiny, large);
    const cull = new RenderCameraCull();
    cull.apply(scene, camera(), 720);

    const line = formatProjectionWindow(
      {
        schemaVersion: 1,
        projecting: false,
        reasonCode: "belowMeshFloor",
        sourceRenderables: 2,
        projectedObjects: 0,
        batches: 0,
        instancedBatches: 0,
        materialBatches: 0,
        skinnedBatches: 0,
        exactObjects: 0,
        exact: {},
        drawsPlanned: 2,
        materialChecks: "spread",
        materialChecksPerFrame: 512,
        materialCheckStaleFrames: 0,
        materialChecksOverridden: false,
        path: "js",
        pathOverridden: false,
        timings: { compileMs: 0, reconcileMs: 0, lastReconcileMs: 0, maxReconcileMs: 0 },
      },
      7,
      2,
      cull.report,
    );

    const payload = JSON.parse(line.slice("TN_PROJECTION:".length)) as {
      cull: { culled: number; considered: number; thresholdPixels: number; enabled: boolean };
    };
    expect(payload.cull).toMatchObject({
      culled: 1,
      considered: 2,
      enabled: true,
      thresholdPixels: 0.5,
    });
  });

  it("asks no per-part visibility call on a rig whose parts it keeps", () => {
    // On the Wasm engine every kept rig part answered visibility with one engine call
    // (`__tnVisibleInWorld`), 240 crossings a frame on the stress lab's crowd: `visible` is an engine
    // field and `parent` a kept answer, so the walk that call made is free here.
    const calls = vi.fn();
    // The engine's own rule (bindings_scene.cpp), counted: every node up to the root visible.
    const answerInEngine = (object: Object3D): void => {
      Object.defineProperty(object, "__tnVisibleInWorld", {
        configurable: true,
        value: () => {
          calls();
          for (let node: Object3D | null = object; node !== null; node = node.parent)
            if (!node.visible) return false;
          return true;
        },
      });
    };
    const run = (shown: boolean) => {
      const rig = new Group();
      const holder = new Group();
      holder.visible = shown;
      rig.add(holder);
      const part = ball(1, -60);
      // Off the camera's forward ray: that is where the rig's band rate is measured (test above).
      part.position.x = 8;
      part.updateMatrixWorld();
      holder.add(part);
      const state = rateState();
      trackAnimationRate(rig, state);
      const scene = sceneWith(rig);
      for (const object of [scene, rig, holder, part]) answerInEngine(object);
      const cull = new RenderCameraCull();
      cull.prepareAnimation(scene, camera(), 720);
      return state;
    };
    const shown = run(true);
    const hidden = run(false);

    expect(calls).not.toHaveBeenCalled();
    // The frame reached the rig, so zero calls is not zero work: the shown part took the rig's band
    // rate and the one under the hidden group was left alone, as a scene walk leaves it.
    expect([shown.rate, hidden.rate]).toEqual([4, 1]);
  });

  // PRD-878: the engine keeps the tracked rigs and runs the whole band pass, the rig check, the hold and the
  // band loop; JS makes one call a frame and writes the [id, rate] pairs it answers into the states.
  it("takes the rate bands from the engine in one call per frame, with no JS rig loop", () => {
    const rigs = [new Group(), new Group(), new Group()];
    const ids: number[] = [];
    const track = vi.fn((id: number) => ids.push(id));
    for (const rig of rigs) Object.assign(rig, { __trackAnimationRate: track });
    const states = [rateState(), rateState(), rateState()];
    rigs.forEach((rig, index) => trackAnimationRate(rig, states[index] as IAnimationRateState));
    expect(track).toHaveBeenCalledTimes(3);
    const [first, second, third] = ids as [number, number, number];
    expect(new Set(ids).size).toBe(3);
    const scene = sceneWith(...rigs);
    const bandAnimation = vi.fn((..._args: unknown[]): number[] | undefined => [
      first,
      2,
      second,
      8,
    ]);
    Object.assign(scene, { __bandAnimation: bandAnimation, __bandRigs: vi.fn() });
    const visits = rigs.map((rig) => vi.spyOn(rig, "traverseVisible"));
    const view = camera();
    const cull = new RenderCameraCull();
    cull.prepareAnimation(scene, view, 720);

    expect(bandAnimation).toHaveBeenCalledTimes(1);
    const [cameraArg, resolved, scale, frame] = bandAnimation.mock.calls[0] as unknown[];
    expect([cameraArg, resolved, frame]).toEqual([view, true, cull.animationFrame]);
    expect(scale).toBeCloseTo(720 / (2 * Math.tan(Math.PI / 6)), 9);
    for (const visit of visits) expect(visit).not.toHaveBeenCalled();
    expect((scene as unknown as { __bandRigs: () => void }).__bandRigs).not.toHaveBeenCalled();
    expect(states.map((state) => state.rate)).toEqual([2, 8, 1]);
    // A rig the engine did not answer keeps its state, as the JS walk leaves it.
    expect(states.map((state) => state.frame)).toEqual([
      cull.animationFrame,
      cull.animationFrame,
      0,
    ]);
    expect(states[0]?.source).toBe(cull);

    // A respawned player on the same rig keeps its handle; an untracked one tells the engine to forget it.
    const respawned = rateState();
    trackAnimationRate(rigs[0] as Group, respawned);
    expect(ids.at(-1)).toBe(first);
    untrackAnimationRate(rigs[2] as Group, states[2] as IAnimationRateState);
    expect(ids.at(-1)).toBe(-1);
    // [id, -1] is a rig the engine freed: its state is dropped and later pairs under the id are ignored.
    bandAnimation.mockImplementation(() => [second, -1, first, 4, second, 2]);
    cull.prepareAnimation(scene, view, 720);
    expect([respawned.rate, states[1]?.rate]).toEqual([4, 8]);
    expect(third).toBeGreaterThanOrEqual(0);
  });

  // PRD-1032 S-8: open-world drops a pedestrian without disposing its player. The engine's table then held every
  // pedestrian ever spawned, bones included.
  it("lets a dropped character go while its player was never disposed", async () => {
    setFlagsFromString("--expose_gc");
    const collect = runInNewContext("gc") as () => void;
    const spawn = (): WeakRef<Group> => {
      // A plain function: a vi.fn() remembers its `this`, the rig.
      const rig = Object.assign(new Group(), { __trackAnimationRate: () => {} });
      trackAnimationRate(rig, { ...rateState(), syncBones: () => rig.updateMatrixWorld() });
      return new WeakRef(rig);
    };
    const dropped = spawn();
    await new Promise((resolve) => setTimeout(resolve, 0));
    collect();
    expect(dropped.deref() === undefined).toBe(true);
  });

  // The kit contract bounds cullRigRebuilds in every TN_FRAME_BUDGET window and fails a window that
  // lacks it. With the engine banding, the JS rig cache rebuilds nothing: that is a measured 0, and
  // six kits' nightly engine-cost rows failed while it was missing (main, 2026-11-12 and 11-13).
  it("measures zero cull rig rebuilds while the engine runs the band pass", () => {
    const host = globalThis as { __tnEngineCost?: Record<string, number> };
    const saved = host.__tnEngineCost;
    host.__tnEngineCost = {};
    try {
      const scene = sceneWith(new Group());
      Object.assign(scene, { __bandAnimation: vi.fn(() => []) });
      new RenderCameraCull().prepareAnimation(scene, camera(), 720);
      expect(host.__tnEngineCost).toEqual({ cullRigRebuilds: 0 });
    } finally {
      host.__tnEngineCost = saved;
    }
  });

  it("makes no band call while the engine tracks no rig", async () => {
    vi.resetModules();
    const fresh = await import("../src/render-camera-cull.js");
    const rig = Object.assign(new Group(), { __trackAnimationRate: vi.fn() });
    const scene = sceneWith(rig);
    const bandAnimation = vi.fn(() => []);
    Object.assign(scene, { __bandAnimation: bandAnimation });
    const cull = new fresh.RenderCameraCull();
    cull.prepareAnimation(scene, camera(), 720);
    expect(bandAnimation).not.toHaveBeenCalled();
    const state = rateState();
    fresh.trackAnimationRate(rig, state);
    cull.prepareAnimation(scene, camera(), 720);
    expect(bandAnimation).toHaveBeenCalledTimes(1);
    fresh.untrackAnimationRate(rig, state);
    cull.prepareAnimation(scene, camera(), 720);
    expect(bandAnimation).toHaveBeenCalledTimes(1);
  });

  // The scene of `projected_cull_bands` (runtime-native abi_test.cpp), through the JS walk: the engine's
  // answers there are these, so the port and the rule it ports cannot drift apart silently.
  it("answers the engine band case's rates through the JS walk", () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0]), 3),
    );
    const parts: Mesh[] = [];
    const rigAt = (x: number, z: number) => {
      const rig = new Group();
      const part = new Mesh(geometry, new MeshBasicMaterial());
      rig.position.set(x, 0, z);
      rig.add(part);
      parts.push(part);
      return rig;
    };
    const rigs = [
      rigAt(0, -500),
      rigAt(5, -40),
      rigAt(20, -400),
      rigAt(-200, -10),
      rigAt(5, -40),
      rigAt(20, -400),
      rigAt(5, -40),
    ];
    (parts[4] as Mesh).visible = false;
    alwaysRender(parts[5] as Mesh);
    const pairFar = new Mesh(geometry, new MeshBasicMaterial());
    pairFar.position.z = -360;
    (rigs[6] as Group).add(pairFar);
    const states = rigs.map(() => ({ ...rateState(), rate: 0 }));
    rigs.forEach((rig, index) => trackAnimationRate(rig, states[index] as IAnimationRateState));
    const scene = sceneWith(...rigs);
    new RenderCameraCull().prepareAnimation(scene, camera(50), 720);

    // 0 stands for "left alone", as the engine reports it.
    expect(states.map((state) => state.rate)).toEqual([1, 2, 8, 8, 0, 1, 1]);
  });

  it("keeps the JS walk for a rig inside a rig", () => {
    const outer = new Group();
    const inner = new Group();
    const part = ball(1, -60);
    part.position.x = 8;
    inner.add(part);
    outer.add(inner);
    const outerState = rateState();
    const innerState = rateState();
    trackAnimationRate(outer, outerState);
    trackAnimationRate(inner, innerState);
    const scene = sceneWith(outer);
    // The engine answers no pairs for nested rigs: the outer walk, here, sets both rates.
    const bandAnimation = vi.fn(() => undefined);
    Object.assign(scene, { __bandAnimation: bandAnimation });
    new RenderCameraCull().prepareAnimation(scene, camera(), 720);

    expect(bandAnimation).toHaveBeenCalledTimes(1);
    expect([outerState.rate, innerState.rate]).toEqual([4, 4]);
  });

  it("rejects a threshold that is not false or a positive finite number", () => {
    expect(() => new RenderCameraCull({ minimumPixels: 0 })).toThrow(/minimumProjectedPixels/);
    expect(() => new RenderCameraCull({ minimumPixels: -1 })).toThrow(/minimumProjectedPixels/);
    expect(() => new RenderCameraCull({ minimumPixels: Number.NaN })).toThrow(
      /minimumProjectedPixels/,
    );
  });

  it("lets an engine root cull with its own frustum and reports its counters", () => {
    const counts = [9, 4, 1, 0, 2, 1, 0, 1];
    const root = {
      traverseVisible: vi.fn(),
      __cullProjected: vi.fn(() => counts),
      __restoreCull: vi.fn(),
    };
    const view = camera();
    const matrix = view.projectionMatrix;
    const projection = vi.fn(() => matrix);
    Object.defineProperty(view, "projectionMatrix", { get: projection });
    const traverse = vi.spyOn(view, "traverse");
    const cull = new RenderCameraCull();
    cull.apply(root, view, 720);
    // The engine knows what hangs from the camera: collecting it here is a crossing per child, per frame.
    expect(traverse).not.toHaveBeenCalled();
    // The JS frustum and camera position serve only the JS walk (asserted before the argument
    // match below, whose deep compare reads every camera property).
    expect(projection).not.toHaveBeenCalled();
    expect(root.traverseVisible).not.toHaveBeenCalled();
    expect(root.__cullProjected).toHaveBeenCalledWith(
      view,
      true,
      expect.any(Number),
      DEFAULT_MINIMUM_PROJECTED_PIXELS,
      true,
    );
    const report = cull.report;
    expect([
      report.considered,
      report.culled,
      report.exemptCameraAttached,
      report.exemptMarked,
      report.exemptShadowCasters,
      report.exemptWithoutBounds,
      report.exemptDynamicBounds,
      report.exemptFrustumCulled,
    ]).toEqual(counts);
    cull.restore();
    expect(root.__restoreCull).toHaveBeenCalledOnce();
  });

  it("does not allocate per object per frame", () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    for (let index = 0; index < 300; index += 1) group.add(ball(1, -100 - index));

    const cull = new RenderCameraCull();
    const view = camera();
    cull.apply(scene, view, 720);
    cull.restore();
    const afterWarmup = vector3Allocations.count;

    for (let frame = 0; frame < 100; frame += 1) {
      cull.apply(scene, view, 720);
      cull.restore();
    }

    expect(vector3Allocations.count).toBe(afterWarmup);
  });

  it("reads animated mesh world matrices via __tnCopyMatrixWorld without accessing matrixWorld", () => {
    const rig = new Group();
    const part = ball(1, -60);
    rig.add(part);
    const state = rateState();
    trackAnimationRate(rig, state);
    try {
      const scene = sceneWith(rig);
      const view = camera();
      const world = part.matrixWorld.clone();
      let matrixWorldReads = 0;
      Object.defineProperty(part, "matrixWorld", {
        configurable: true,
        get: () => {
          matrixWorldReads += 1;
          return world;
        },
      });
      const copyHook = vi.fn((target: Matrix4) => target.copy(world));
      (part as Mesh & Record<string, unknown>)[COPY_MATRIX_WORLD_HOOK] = copyHook;

      const cull = new RenderCameraCull();
      cull.prepareAnimation(scene, view, 720);
      cull.apply(scene, view, 720);
      cull.restore();

      expect(copyHook).toHaveBeenCalledTimes(3);
      expect(matrixWorldReads).toBe(0);
      expect(state.rate).toBe(1);
    } finally {
      untrackAnimationRate(rig, state);
    }
  });
});
