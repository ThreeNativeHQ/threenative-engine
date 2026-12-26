// PRD-960: the parity sweep's case generator. The sweep itself runs as the
// `native_engine_wasm_api_sweep` ctest over the Wasm ABI module; this spec pins how it expands types.
import { readFileSync } from "node:fs";
import {
  AmbientLight,
  AnimationClip,
  BatchedMesh,
  Bone,
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Camera,
  Color,
  CurvePath,
  Cylindrical,
  Data3DTexture,
  DataArrayTexture,
  DataTexture,
  DepthTexture,
  DirectionalLight,
  Euler,
  Float32BufferAttribute,
  Fog,
  FogExp2,
  FramebufferTexture,
  Frustum,
  Group,
  HemisphereLight,
  InstancedBufferAttribute,
  InstancedMesh,
  LOD,
  Layers,
  LightProbe,
  LightShadow,
  Line,
  Line3,
  LineBasicMaterial,
  LineCurve,
  LineLoop,
  LineSegments,
  Matrix3,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  OrthographicCamera,
  Path,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  PointLight,
  Points,
  PointsMaterial,
  Quaternion,
  Raycaster,
  RectAreaLight,
  RenderTarget,
  Scene,
  Shape,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  Spherical,
  SphericalHarmonics3,
  SpotLight,
  Sprite,
  SpriteMaterial,
  Texture,
  Vector2,
  Vector3,
  Vector4,
} from "three";
import {
  BundleGroup,
  ClippingGroup,
  CubeRenderTarget,
  IESSpotLight,
  IndirectStorageBufferAttribute,
  LineBasicNodeMaterial,
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  MeshPhongNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  NodeMaterial,
  ProjectorLight,
  QuadMesh,
  RenderTarget3D,
  SpriteNodeMaterial,
  Storage3DTexture,
  StorageBufferAttribute,
  StorageInstancedBufferAttribute,
  StorageTexture,
  Uint16BufferAttribute,
  Uint32BufferAttribute,
  ArcCurve as WebArcCurve,
  CatmullRomCurve3 as WebCatmullRomCurve3,
  Curve as WebCurve,
  CurvePath as WebCurvePath,
  LineCurve as WebLineCurve,
  MeshBasicMaterial as WebMeshBasicMaterial,
  Raycaster as WebRaycaster,
  Shape as WebShape,
} from "three/webgpu";
import { describe, expect, it, vi } from "vitest";

import {
  argumentLists,
  buildCases,
  compareBaseline,
  groupKey,
  methodEvidence,
  pairedImplementations,
  runCases,
  validateSweep,
} from "../tests/compatibility/sweep.js";

const labels = (parameters: Parameters<typeof argumentLists>[0]) =>
  argumentLists(parameters)?.map((list) => list.label) ?? null;

describe("argumentLists", () => {
  it("tries every ColorRepresentation shape, one at a time", () => {
    expect(labels([{ name: "color", type: "ColorRepresentation", optional: false }])).toEqual([
      "Color",
      "hex",
      "'#ff8000'",
      "'skyblue'",
      "'rgb()'",
    ]);
  });

  it("varies one parameter while the others keep their base shape", () => {
    expect(
      labels([
        { name: "index", type: "number", optional: false },
        { name: "color", type: "Color", optional: false },
      ]),
    ).toEqual(["1, Color", "0, Color", "2, Color"]);
  });

  it("skips a method whose required parameter has no modelled shape, not guesses it", () => {
    expect(labels([{ name: "thing", type: "SomethingElse", optional: false }])).toBeNull();
  });

  it("stops at the first optional parameter it cannot build", () => {
    expect(
      labels([
        { name: "recursive", type: "boolean", optional: false },
        { name: "thing", type: "SomethingElse", optional: true },
      ]),
    ).toEqual(["true", "false"]);
  });
});

describe("groupKey", () => {
  it("folds the numbers out of one root cause", () => {
    expect(groupKey("Error: TN_ABI_6: index 3 outside 0..2")).toBe(
      groupKey("TN_ABI_6: index 7 outside 0..9"),
    );
  });
});

describe("compareBaseline", () => {
  it("counts a listed gap as fixed only when its case ran", () => {
    const result = compareBaseline(
      ["A.ran()", "B.vanished()", "C.still()"],
      [
        { id: "C.still()", detail: "x" },
        { id: "D.new()", detail: "y" },
      ],
      { "A.ran()": "pass", "C.still()": "throws", "D.new()": "missing" },
      { "A.ran()": "pass" },
    );
    expect(result.fixed).toEqual(["A.ran()"]);
    expect(result.unrun).toEqual(["B.vanished()"]);
    expect(result.fresh.map((gap) => gap.id)).toEqual(["D.new()"]);
  });
});

it("keeps skipped, opaque and removed cases open even when a constructor probe passes", () => {
  class A {}
  class B {}
  const upstream = { A, B };
  const cases = [
    { id: "A.ok()", owner: "A", run: () => 4 },
    { id: "B.blocked()", owner: "B", run: () => 4 },
    {
      id: "A.refused()",
      owner: "A",
      run: () => {
        throw Error("invalid input");
      },
    },
    { id: "A.opaque()", owner: "A", run: () => ({}) },
  ];
  const { gaps, outcomes, probes } = runCases(cases, upstream, () => ({ A }));
  expect(probes).toEqual({ A: "pass", B: "class" });
  expect(outcomes).toEqual({
    "A.ok()": "pass",
    "B.blocked()": "class-blocked",
    "A.refused()": "upstream-refused",
    "A.opaque()": "unsupported",
  });
  const known = [...cases.map((c) => c.id), "A.removed()", "new B()"];
  expect(compareBaseline(known, gaps, outcomes, outcomes)).toEqual({
    fixed: ["A.ok()"],
    fresh: [],
    unrun: ["B.blocked()", "A.refused()", "A.opaque()", "A.removed()"],
  });
});

it("does not clear removed constructors, unobserved effects or numeric mismatches", () => {
  class A {}
  const upstream = { A };
  const { outcomes } = runCases(
    [
      { id: "A.dispose()", owner: "A", run: () => undefined },
      { id: "A.far", run: (ns) => (ns === upstream ? Number.POSITIVE_INFINITY : 5) },
      { id: "A.x", run: (ns) => (ns === upstream ? -0 : 0) },
    ],
    upstream,
    () => ({ A }),
  );
  expect(outcomes).toEqual({
    "A.dispose()": "unsupported",
    "A.far": "mismatch",
    "A.x": "mismatch",
  });
  expect(compareBaseline(["new A()"], [], outcomes).unrun).toEqual(["new A()"]);
});

it("requires the same rotation after a void lookAt call", () => {
  class A {
    quaternion = { x: 0, y: 0, z: 0, w: 1 };
    rotation = { x: 0, y: 0, z: 0 };
    lookAt() {
      this.quaternion.y = 1;
    }
  }
  class NoOp extends A {
    override lookAt() {}
  }
  const { cases } = buildCases({ A }, new Map());
  expect(runCases(cases, { A }, () => ({ A: NoOp })).outcomes["A.lookAt()"]).toBe("mismatch");
  expect(runCases(cases, { A }, () => ({ A })).outcomes["A.lookAt()"]).toBe("pass");
});

it("isolates method dispatch from receiver construction and JS-only fallbacks", () => {
  let names: string[] = [];
  class A {
    constructor() {
      names.push("A");
    }
    fallback() {
      return 1;
    }
    invoke() {
      names.push(
        "invoke",
        "@site engine/abi/bindings_scene.cpp:502",
        "@body engine/scene/object3d.cpp:114 A::invoke",
      );
      return 1;
    }
  }
  const { cases } = buildCases({ A }, new Map());
  const { crossings, outcomes, sites, bodies } = runCases(
    cases,
    { A },
    () => ({ A }),
    (start) => {
      if (start) names = [];
      return names.join("\n");
    },
  );
  expect(outcomes["A.fallback()"]).toBe("pass");
  expect(crossings["A.fallback()"]).toEqual([]);
  expect(crossings["A.invoke()"]).toEqual(["invoke"]);
  expect(sites["A.invoke()"]).toEqual(["engine/abi/bindings_scene.cpp:502"]);
  expect(sites["A.fallback()"]).toEqual([]);
  expect(bodies["A.fallback()"]).toEqual([]);
  expect(bodies["A.invoke()"]).toEqual(["engine/scene/object3d.cpp:114 A::invoke"]);
});

it("requires both targets to enter the inherited implementation before helpers", () => {
  class A {
    invoke() {
      return 1;
    }
  }
  class B extends A {}
  const id = "B.invoke()";
  const site = "engine/abi/bindings_scene.cpp:502";
  const body = "engine/scene/object3d.cpp:114 A::invoke";
  const report = runCases(
    [{ id, run: (_, measure) => measure(() => new B().invoke(), { id: 1 }) }],
    { B },
    () => ({ B }),
    () => ["invoke", `@site ${site}`, `@self ${body}`].join("\n"),
  );
  const match = (peer: Partial<typeof report>) =>
    pairedImplementations({ B }, report, { ...report, ...peer });
  expect(match({ sameReceiver: { [id]: false } })).toEqual({});
  expect(match({})).toEqual({ [id]: { site, body } });
  expect(match({ outcomes: { [id]: "unsupported" } })).toEqual({});
  expect(match({ crossings: { [id]: ["getter"] } })).toEqual({});
  expect(match({ sites: { [id]: [site, site] } })).toEqual({});
  for (const lines of [
    [],
    [body.replace("A::", "B::")],
    [body.replace("114", "115")],
    [body.replace("invoke", "helper"), body],
  ]) {
    expect(match({ bodies: { [id]: lines } })).toEqual({});
  }
  expect(() => validateSweep({ ...report, bodies: { [id]: ["bad"] } }, report.outcomes)).toThrow(
    /Invalid body/,
  );
});

it("requires an ordered call, binding and receiver body when other bindings also run", () => {
  class Box {
    resize() {
      return 1;
    }
  }
  const id = "Box.resize()";
  const site = "engine/abi/bindings_geometry.cpp:897";
  const body = "engine/scene/geometry.cpp:963 Box::resize";
  const call = ["@call resize", `@site ${site}`, `@self ${body}`];
  const trace = (steps: string[]) =>
    runCases(
      [{ id, run: (_, measure) => measure(() => 1, { id: 1 }) }],
      { Box },
      () => ({ Box }),
      () =>
        [
          "@call read",
          "@site engine/abi/bindings_geometry.cpp:803",
          ...steps,
          "resize",
          "read",
        ].join("\n"),
    );
  const web = trace(call);
  const ordered = (steps: string[]) => pairedImplementations({ Box }, web, trace(steps), "ordered");
  expect(pairedImplementations({ Box }, web, web)).toEqual({});
  expect(ordered(call)).toEqual({ [id]: { site, body } });
  expect(ordered(["@call resize", ...call])).toEqual({});
  expect(ordered(["@call resize", "@call helper", ...call.slice(1)])).toEqual({});
  expect(ordered([...call.slice(0, 2), `@body ${body}`])).toEqual({});
  expect(ordered([...call, `@site ${site}`])).toEqual({});
});

it("anchors a primitive query to its own member before measuring the method", () => {
  const upstream = { Line3 };
  const id = "Line3.distance()";
  const cases = buildCases(upstream, new Map()).cases.filter((c) => c.id === id);
  const site = "engine/abi/bindings_math.cpp:258";
  const body = "engine/foundation/math/Primitives.cpp:862 Line3::distance";
  const report = (forward = false, duplicate = false) => {
    let receiver: object | undefined;
    let lines: string[] = [];
    class BoundLine {
      get start() {
        receiver = this;
        lines.push("start");
        return new Vector3();
      }
      distance() {
        const actual = forward ? new BoundLine() : this;
        if (duplicate) lines.push("@call distance");
        lines.push(
          "@call distance",
          `@site ${site}`,
          `${actual === receiver ? "@self" : "@body"} ${body}`,
          "distance",
        );
        return 0;
      }
    }
    return runCases(
      cases,
      upstream,
      () => ({ Line3: BoundLine }),
      (start) => {
        if (start) lines = [];
        return lines.join("\n");
      },
    );
  };
  const web = report();
  expect(web.crossings[id]).toEqual(["distance"]);
  const ordered = (native: typeof web) => pairedImplementations(upstream, web, native, "ordered");
  expect(ordered(report())).toEqual({ [id]: { site, body } });
  const forwarded = report(true);
  expect(forwarded.outcomes[id]).toBe("pass");
  expect(ordered(forwarded)).toEqual({});
  expect(ordered(report(false, true))).toEqual({});
  expect(ordered({ ...web, bodies: { [id]: [body.replace("Line3::", "Vector3::")] } })).toEqual({});
});

it("rejects a second measurement hiding a fallback", () => {
  const id = "A.invoke()";
  const report = runCases(
    [
      {
        id,
        run: (_, measure) => {
          measure(() => 1);
          return measure(() => 1);
        },
      },
    ],
    {},
    () => ({}),
    () => "invoke",
  );
  expect(report.outcomes[id]).toBe("throws");
});

it("detects a world update delegated to a different object", () => {
  class Wrong extends Object3D {
    override updateWorldMatrix() {
      return new Object3D().updateWorldMatrix(true, true);
    }
  }
  const upstream = { Object3D };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "Object3D",
        {
          name: "Object3D",
          kind: "class",
          constructor: [],
          methods: [
            {
              name: "updateWorldMatrix",
              overloads: [
                {
                  parameters: ["updateParents", "updateChildren"].map((name) => ({
                    name,
                    type: "boolean",
                    optional: false,
                  })),
                },
              ],
            },
          ],
        },
      ],
    ]),
  );
  const id = "Object3D.updateWorldMatrix(true, true)";
  const world = cases.filter((c) => c.id === id);
  expect(runCases(world, upstream, () => upstream).outcomes[id]).toBe("pass");
  expect(runCases(world, upstream, () => ({ Object3D: Wrong })).outcomes[id]).toBe("mismatch");
});

it("detects the first ignored texture update even when later writes work", () => {
  class Late extends Texture {
    private first = true;
    override set needsUpdate(value: boolean) {
      if (!this.first) super.needsUpdate = value;
      this.first = false;
    }
  }
  const id = "Texture.needsUpdate = true";
  const cases = buildCases({ Texture }, new Map()).cases.filter((one) => one.id === id);
  expect(runCases(cases, { Texture }, () => ({ Texture: Late })).outcomes[id]).toBe("mismatch");
});

it("checks Skeleton disposal order, live event targets, cleanup and palette reuse", () => {
  const upstream = { Skeleton, Bone, DataTexture };
  const cases = buildCases(upstream, new Map()).cases.filter((one) =>
    one.id.startsWith("Skeleton.dispose()"),
  );
  expect(cases).toHaveLength(2);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual([
    "pass",
    "pass",
  ]);
  class Silent extends Skeleton {
    override dispose() {
      this.boneTexture = null;
      this.previousBoneTexture = null;
    }
  }
  class Early extends Skeleton {
    override dispose() {
      const current = this.boneTexture;
      this.boneTexture = null;
      current?.dispose();
      super.dispose();
    }
  }
  class Rebuilt extends Skeleton {
    override dispose() {
      super.dispose();
      this.init();
    }
  }
  for (const wrong of [Silent, Early, Rebuilt]) {
    const report = runCases(cases, upstream, () => ({ ...upstream, Skeleton: wrong }));
    expect(report.outcomes["Skeleton.dispose() [current and previous textures]"]).toBe("mismatch");
  }
});

it("distinguishes PMREM regeneration from uploading a texture or ignoring the setter", () => {
  const upstream = { Texture };
  class Upload extends Texture {
    override set needsPMREMUpdate(value: boolean) {
      this.needsUpdate = value;
    }
  }
  class Ignored extends Texture {
    override set needsPMREMUpdate(_value: boolean) {}
  }
  class Always extends Texture {
    override set needsPMREMUpdate(_value: boolean) {
      Reflect.set(this, "pmremVersion", Number(Reflect.get(this, "pmremVersion")) + 1);
    }
  }
  const cases = buildCases(upstream, new Map()).cases.filter((one) =>
    one.id.includes(".needsPMREMUpdate = "),
  );
  expect(cases).toHaveLength(3);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual([
    "pass",
    "pass",
    "pass",
  ]);
  for (const [candidate, flag] of [
    [Upload, true],
    [Ignored, true],
    [Always, false],
    [Always, 1],
  ] as const)
    expect(
      runCases(cases, upstream, () => ({ Texture: candidate })).outcomes[
        `Texture.needsPMREMUpdate = ${flag}`
      ],
    ).toBe("mismatch");
});

it("checks every box, plane and sphere constructor and independent parameter records", () => {
  const upstream = { BoxGeometry, PlaneGeometry, SphereGeometry };
  const signatures = {
    BoxGeometry: ["width", "height", "depth", "widthSegments", "heightSegments", "depthSegments"],
    PlaneGeometry: ["width", "height", "widthSegments", "heightSegments"],
    SphereGeometry: [
      "radius",
      "widthSegments",
      "heightSegments",
      "phiStart",
      "phiLength",
      "thetaStart",
      "thetaLength",
    ],
  };
  const { cases } = buildCases(
    upstream,
    new Map(
      Object.entries(signatures).map(([name, keys]) => [
        name,
        {
          name,
          kind: "class",
          constructor: keys.map((key) => ({ name: key, type: "number", optional: true })),
        },
      ]),
    ),
  );
  const selected = cases.filter(
    (c) => c.id.startsWith("new ") || c.id.endsWith(".parameters (read)"),
  );
  expect(selected).toHaveLength(138 + 3);
  expect(Object.values(runCases(selected, upstream, () => upstream).outcomes)).toEqual(
    selected.map(() => "pass"),
  );
  class WrongVertex extends SphereGeometry {
    constructor(...args: ConstructorParameters<typeof SphereGeometry>) {
      super(...args);
      this.getAttribute("position")?.setX(2, 42);
    }
  }
  class WrongIndex extends BoxGeometry {
    constructor() {
      super();
      this.index?.setX(0, 3);
    }
  }
  class WrongNaN extends PlaneGeometry {
    constructor(...args: ConstructorParameters<typeof PlaneGeometry>) {
      super(...args);
      this.getAttribute("uv")?.setX(0, 0);
    }
  }
  class WrongWidth extends BoxGeometry {
    constructor(...args: ConstructorParameters<typeof BoxGeometry>) {
      super(...args);
      Object.assign(this.parameters, { width: 42 });
    }
  }
  const position = new BoxGeometry().getAttribute("position");
  class SharedVertex extends BoxGeometry {
    constructor() {
      super();
      if (position) this.setAttribute("position", position);
    }
  }
  const shared = new BoxGeometry().parameters;
  class Shared extends BoxGeometry {
    constructor() {
      super();
      Object.assign(this, { parameters: shared });
    }
  }
  class Fresh extends BoxGeometry {
    constructor() {
      super();
      let params = this.parameters;
      Object.defineProperty(this, "parameters", {
        get: () => ({ ...params }),
        set: (value) => {
          params = value;
        },
      });
    }
  }
  for (const [id, wrong] of [
    ["new SphereGeometry()", { SphereGeometry: WrongVertex }],
    ["new PlaneGeometry(1, 1, 0)", { PlaneGeometry: WrongNaN }],
    ["new BoxGeometry(2)", { BoxGeometry: WrongWidth }],
    ["new BoxGeometry()", { BoxGeometry: WrongIndex }],
    ["new BoxGeometry()", { BoxGeometry: SharedVertex }],
    ["BoxGeometry.parameters (read)", { BoxGeometry: Shared }],
    ["BoxGeometry.parameters (read)", { BoxGeometry: Fresh }],
  ] as const)
    expect(
      runCases(
        selected.filter((c) => c.id === id),
        upstream,
        () => ({ ...upstream, ...wrong }),
      ).outcomes[id],
    ).toBe("mismatch");
});

it("checks projector identity, aspect resets, shadow disposal and inherited spot copies", () => {
  const upstream = {
    AnimationClip,
    Object3D,
    ProjectorLight,
    RenderTarget,
    SpotLight,
    Texture,
    Vector3,
  };
  const classes = new Map(
    ["ProjectorLight", "SpotLight"].map(
      (name) =>
        [
          name,
          {
            name,
            kind: "class",
            constructor: ["color", "intensity", "distance", "angle", "penumbra", "decay"].map(
              (name) => ({
                name,
                type: name === "color" ? "ColorRepresentation" : "number",
                optional: true,
              }),
            ),
            methods: [
              {
                name: "clone",
                overloads: [
                  { parameters: [{ name: "recursive", type: "boolean", optional: true }] },
                ],
              },
            ],
          },
        ] as const,
    ),
  );
  const { cases } = buildCases(upstream, classes);
  class Lost extends ProjectorLight {
    override copy(source: ProjectorLight, recursive?: boolean) {
      super.copy(source, recursive);
      this.aspect = null;
      return this;
    }
  }
  class WrongType extends ProjectorLight {
    readonly isProjectorLight = true;
  }
  class SkipsShadow extends ProjectorLight {
    override dispose() {
      Object3D.prototype.dispose.call(this);
    }
  }
  class NoReset extends ProjectorLight {
    constructor() {
      super();
      let value: number | null = null;
      Object.defineProperty(this, "aspect", {
        get: () => value,
        set: (next: number | null) => {
          if (next !== null) value = next;
        },
      });
    }
  }
  for (const [id, wrong] of [
    ["new ProjectorLight(undefined, 2, undefined, 0.4, undefined, 0)", WrongType],
    ["ProjectorLight.aspect = null", NoReset],
    ["ProjectorLight.copy(ProjectorLight, false)", Lost],
    ["ProjectorLight.copy(SpotLight)", Lost],
    ["ProjectorLight.clone(false)", Lost],
    ["ProjectorLight.dispose()", SkipsShadow],
  ] as const) {
    const probe = cases.filter((one) => one.id === id);
    expect(runCases(probe, upstream, () => upstream).outcomes[id], id).toBe("pass");
    expect(
      runCases(probe, upstream, () => ({ ...upstream, ProjectorLight: wrong })).outcomes[id],
      id,
    ).toBe("mismatch");
  }
});

it("detects lost missing lanes and premature rejection of short harmonic coefficient lists", () => {
  const upstream = { SphericalHarmonics3, Vector3 };
  const cases = buildCases(upstream, new Map()).cases.filter(
    ({ id }) => id.startsWith("SphericalHarmonics3.set(") && id.endsWith(" coefficients]"),
  );
  expect(cases).toHaveLength(6);
  class Broken extends SphericalHarmonics3 {
    override set(vectors: Vector3[]) {
      if (vectors.length < 9) throw new TypeError("short list");
      if (vectors[1]?.y !== undefined) return this;
      super.set(vectors);
      for (const v of this.coefficients) if (v.y === undefined) v.y = Number.NaN;
      return this;
    }
  }
  const wrong = runCases(cases, upstream, () => ({ ...upstream, SphericalHarmonics3: Broken }));
  for (const { id } of cases)
    expect(wrong.outcomes[id], id).toBe(id.includes("Vector3[0]") ? "pass" : "mismatch");
});

it("observes harmonic math, output identity and retained light-probe coefficients", () => {
  const upstream = { LightProbe, Object3D, SphericalHarmonics3, Vector3 };
  const { cases } = buildCases(upstream, new Map());
  const probes = cases.filter(({ id }) =>
    /^(new (LightProbe|SphericalHarmonics3)\(|SphericalHarmonics3\.|LightProbe\.sh = )|\[harmonics\]$/u.test(
      id,
    ),
  );
  expect(probes.length).toBeGreaterThanOrEqual(32);
  const result = runCases(probes, upstream, () => upstream);
  for (const { id } of probes) expect(result.outcomes[id], id).toBe("pass");
  class BrokenSH extends SphericalHarmonics3 {
    override scale() {
      return this;
    }
    override copy(other: SphericalHarmonics3) {
      Object.defineProperty(this, "coefficients", {
        value: other.coefficients.map((v) => v.clone()),
      });
      return this;
    }
    override getAt(normal: Vector3, target: Vector3) {
      return super.getAt(normal, target).clone();
    }
    override getIrradianceAt(normal: Vector3, target: Vector3) {
      return super.getAt(normal, target);
    }
    static override getBasisAt(normal: Vector3, basis: number[]) {
      SphericalHarmonics3.getBasisAt(normal, basis);
      basis[8] = 0;
    }
  }
  class BrokenProbe extends LightProbe {
    constructor(sh?: SphericalHarmonics3, intensity?: number) {
      super(sh?.clone(), intensity);
    }
    override copy(source: LightProbe, recursive?: boolean) {
      super.copy(source, recursive);
      this.sh = source.sh;
      return this;
    }
  }
  const wrong = runCases(probes, upstream, () => ({
    ...upstream,
    LightProbe: BrokenProbe,
    SphericalHarmonics3: BrokenSH,
  }));
  for (const id of [
    "SphericalHarmonics3.scale(-0.25)",
    "SphericalHarmonics3.copy(SphericalHarmonics3)",
    "SphericalHarmonics3.getAt(Vector3, Vector3)",
    "SphericalHarmonics3.getIrradianceAt(Vector3, Vector3)",
    "SphericalHarmonics3.getBasisAt(Vector3, number[])",
    "new LightProbe(SphericalHarmonics3)",
    "LightProbe.copy(LightProbe, false) [harmonics]",
    "LightProbe.clone() [harmonics]",
  ])
    expect(wrong.outcomes[id], id).toBe("mismatch");
});

it("checks IES and inherited spot-light defaults, maps, graph copies and shadow isolation", () => {
  const upstream = {
    AnimationClip,
    Color,
    IESSpotLight,
    MeshBasicMaterial,
    MeshStandardMaterial,
    Object3D,
    SpotLight,
    Texture,
    Vector3,
  };
  const parameters = ["color", "intensity", "distance", "angle", "penumbra", "decay"].map(
    (name) => ({
      name,
      type: name === "color" ? "ColorRepresentation" : "number",
      optional: true,
    }),
  );
  const classes = new Map(
    ["SpotLight", "IESSpotLight"].map(
      (name) =>
        [
          name,
          {
            name,
            kind: "class" as const,
            constructor: parameters,
            methods: [
              {
                name: "clone",
                overloads: [
                  { parameters: [{ name: "recursive", type: "boolean", optional: true }] },
                ],
              },
              {
                name: "copy",
                overloads: [
                  { parameters: [{ name: "source", type: "Object3D", optional: false }] },
                ],
              },
            ],
          },
        ] as const,
    ),
  );
  const { cases } = buildCases(upstream, classes);
  const selected = cases.filter(({ id }) =>
    /^(new (IES)?SpotLight\(|(IES)?SpotLight\.(power = |copy\((IES)?SpotLight|clone\(|(iesMap|map) \(read\)))/u.test(
      id,
    ),
  );
  const good = runCases(selected, upstream, () => upstream);
  expect(Object.values(good.outcomes)).toEqual(selected.map(() => "pass"));
  class WrongDefaults extends IESSpotLight {
    constructor() {
      super();
      this.decay = 2;
    }
  }
  class Shared extends IESSpotLight {
    override copy(source: IESSpotLight, recursive?: boolean) {
      super.copy(source, recursive);
      this.shadow = source.shadow;
      return this;
    }
  }
  class LostTarget extends IESSpotLight {
    override copy(source: IESSpotLight, recursive?: boolean) {
      super.copy(source, recursive);
      this.target.userData = {};
      return this;
    }
  }
  class ShallowCamera extends IESSpotLight {
    override copy(source: IESSpotLight, recursive?: boolean) {
      super.copy(source, recursive);
      this.shadow.camera.clear();
      return this;
    }
  }
  class CopiedMaps extends IESSpotLight {
    override copy(source: IESSpotLight, recursive?: boolean) {
      super.copy(source, recursive);
      this.map = source.map?.clone() ?? null;
      this.iesMap = source.iesMap?.clone() ?? null;
      return this;
    }
  }
  class Aliased extends IESSpotLight {
    constructor() {
      super();
      Object.defineProperty(this, "iesMap", {
        get: () => this.map,
        set: (map) => {
          this.map = map;
        },
      });
    }
  }
  class Reset extends IESSpotLight {
    override copy(source: IESSpotLight, recursive?: boolean) {
      super.copy(source, recursive);
      this.iesMap ??= null;
      return this;
    }
  }
  for (const [id, wrong] of [
    ["new IESSpotLight(undefined, 2, undefined, 0.4, undefined, 0)", WrongDefaults],
    ["IESSpotLight.iesMap (read)", Aliased],
    ["IESSpotLight.map (read)", Aliased],
    ["IESSpotLight.clone(false)", CopiedMaps],
    ["IESSpotLight.clone(false)", LostTarget],
    ["IESSpotLight.copy(IESSpotLight, false)", ShallowCamera],
    ["IESSpotLight.copy(IESSpotLight, true)", Shared],
    ["IESSpotLight.copy(SpotLight)", Reset],
  ] as const) {
    const probe = selected.filter((one) => one.id === id);
    expect(good.outcomes[id]).toBe("pass");
    expect(
      runCases(probe, upstream, () => ({ ...upstream, IESSpotLight: wrong })).outcomes[id],
    ).toBe("mismatch");
  }
});

it("detects lost spot-light self-copy data and wrongly ordered circular copy failures", () => {
  const upstream = { AnimationClip, IESSpotLight, Object3D, SpotLight, Texture };
  const cases = buildCases(upstream, new Map()).cases.filter(({ id }) =>
    /^(IES)?SpotLight\.copy\(.+, false\) \[(metadata|circular (target|shadow camera) data)\]$/u.test(
      id,
    ),
  );
  expect(cases).toHaveLength(6);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual(
    cases.map(() => "pass"),
  );
  class Early extends SpotLight {
    declare animations: AnimationClip[];
    override copy(source: SpotLight, recursive?: boolean): this {
      if (source !== this) throw new TypeError("circular metadata");
      const original = this.animations;
      super.copy(source, recursive);
      this.animations = original;
      return this;
    }
  }
  class Late extends IESSpotLight {
    override copy(source: IESSpotLight, recursive?: boolean): this {
      try {
        super.copy(source, recursive);
      } catch (error) {
        this.iesMap = source.iesMap;
        throw error;
      }
      this.shadow.camera.userData = {};
      return this;
    }
  }
  const wrong = runCases(cases, upstream, () => ({
    ...upstream,
    SpotLight: Early,
    IESSpotLight: Late,
  }));
  expect(Object.values(wrong.outcomes)).toEqual(cases.map(() => "mismatch"));
});

it("observes RectAreaLight constructor, luminous power, graph and independent copies", () => {
  const upstream = {
    AnimationClip,
    Color,
    MeshBasicMaterial,
    MeshStandardMaterial,
    Object3D,
    RectAreaLight,
    Vector3,
  };
  const ctor = ["color", "intensity", "width", "height"].map((name) => ({
    name,
    type: name === "color" ? "ColorRepresentation" : "number",
    optional: true,
  }));
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "RectAreaLight",
        {
          name: "RectAreaLight",
          kind: "class",
          constructor: ctor,
          methods: [
            {
              name: "clone",
              overloads: [{ parameters: [{ name: "recursive", type: "boolean", optional: true }] }],
            },
            {
              name: "copy",
              overloads: [{ parameters: [{ name: "source", type: "Object3D", optional: false }] }],
            },
          ],
        },
      ],
    ]),
  );
  const selected = cases.filter(({ id }) =>
    /^(new RectAreaLight\(|RectAreaLight\.(power = |copy\(RectAreaLight|clone\())/u.test(id),
  );
  expect(selected).toHaveLength(33 + 3 + 3 + 3 + 3 + 2);
  expect(Object.values(runCases(selected, upstream, () => upstream).outcomes)).toEqual(
    selected.map(() => "pass"),
  );
  class Wrong extends RectAreaLight {
    override width = 1;
  }
  class Black extends RectAreaLight {
    override color = new Color(0);
  }
  class Dim extends RectAreaLight {
    override intensity = 0;
  }
  class Flat extends RectAreaLight {
    override height = 0;
  }
  class Point extends RectAreaLight {}
  Object.defineProperty(Point.prototype, "power", {
    get(this: RectAreaLight) {
      return this.intensity * Math.PI;
    },
    set(this: RectAreaLight, value: number) {
      this.intensity = value / Math.PI;
    },
  });
  class Alias extends RectAreaLight {
    override copy(source: RectAreaLight, recursive?: boolean) {
      super.copy(source, recursive);
      this.color = source.color;
      return this;
    }
  }
  class Reset extends RectAreaLight {
    override copy(source: RectAreaLight, recursive?: boolean) {
      super.copy(source, recursive);
      this.height = 10;
      return this;
    }
  }
  for (const [id, Candidate] of [
    ["new RectAreaLight()", Wrong],
    ["new RectAreaLight(undefined, 2, 3, undefined)", Black],
    ["new RectAreaLight(undefined, 2, 3, undefined)", Flat],
    ["new RectAreaLight(0xff0000, undefined, undefined, 5)", Dim],
    ["new RectAreaLight(0xff0000, undefined, undefined, 5)", Wrong],
    ["new RectAreaLight(undefined, undefined, undefined, undefined)", Wrong],
    ["RectAreaLight.power = 11.5", Point],
    ["RectAreaLight.clone(false)", Alias],
    ["RectAreaLight.copy(RectAreaLight, true)", Reset],
  ] as const) {
    expect(
      runCases(
        selected.filter((c) => c.id === id),
        upstream,
        () => ({ ...upstream, RectAreaLight: Candidate }),
      ).outcomes[id],
    ).toBe("mismatch");
  }
});

it("checks spot and point power against intensity in both directions", () => {
  const upstream = { PointLight, SpotLight };
  const cases = buildCases(upstream, new Map()).cases.filter((one) => one.id.includes(".power = "));
  expect(cases).toHaveLength(6);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual(
    cases.map(() => "pass"),
  );
  class WrongScale extends PointLight {}
  Object.defineProperty(WrongScale.prototype, "power", {
    get(this: PointLight) {
      return this.intensity * Math.PI;
    },
    set(this: PointLight, value: number) {
      this.intensity = value / Math.PI;
    },
  });
  class Stale extends SpotLight {}
  Object.defineProperty(Stale.prototype, "power", { value: 0, writable: true });
  expect(
    Object.values(
      runCases(cases, upstream, () => ({ PointLight: WrongScale, SpotLight: Stale })).outcomes,
    ),
  ).toEqual(cases.map(() => "mismatch"));
});

it("checks camera constructor defaults, matrix identity and singular projections", () => {
  const upstream = { OrthographicCamera, PerspectiveCamera };
  const signatures = {
    OrthographicCamera: ["left", "right", "top", "bottom", "near", "far"],
    PerspectiveCamera: ["fov", "aspect", "near", "far"],
  };
  const { cases } = buildCases(
    upstream,
    new Map(
      Object.entries(signatures).map(([name, keys]) => [
        name,
        {
          name,
          kind: "class",
          constructor: keys.map((key) => ({ name: key, type: "number", optional: true })),
        },
      ]),
    ),
  );
  const selected = cases.filter((c) => c.id.startsWith("new "));
  expect(selected).toHaveLength(49 + 25);
  expect(Object.values(runCases(selected, upstream, () => upstream).outcomes)).toEqual(
    selected.map(() => "pass"),
  );
  class WrongFocus extends PerspectiveCamera {
    override focus = 11;
  }
  class WrongPlane extends OrthographicCamera {
    override bottom = 2;
  }
  class WrongInverse extends PerspectiveCamera {
    constructor() {
      super();
      this.projectionMatrixInverse.elements[14] = 99;
    }
  }
  class ReverseInfinity extends OrthographicCamera {
    constructor(left: number) {
      super(left);
      this.projectionMatrix.elements[0] = Number.NEGATIVE_INFINITY;
    }
  }
  class ReplaceNaN extends PerspectiveCamera {
    constructor(fov: number) {
      super(fov);
      this.projectionMatrix.elements[8] = 0;
    }
  }
  const shared = new OrthographicCamera().projectionMatrix;
  class SharedProjection extends OrthographicCamera {
    override projectionMatrix = shared;
  }
  for (const [id, wrong] of [
    ["new PerspectiveCamera()", { PerspectiveCamera: WrongFocus }],
    ["new OrthographicCamera()", { OrthographicCamera: WrongPlane }],
    ["new PerspectiveCamera()", { PerspectiveCamera: WrongInverse }],
    ["new OrthographicCamera(1)", { OrthographicCamera: ReverseInfinity }],
    ["new PerspectiveCamera(0)", { PerspectiveCamera: ReplaceNaN }],
    ["new OrthographicCamera()", { OrthographicCamera: SharedProjection }],
  ] as const)
    expect(
      runCases(
        selected.filter((c) => c.id === id),
        upstream,
        () => ({ ...upstream, ...wrong }),
      ).outcomes[id],
    ).toBe("mismatch");
});

it("preserves populated instance divisors and distinguishes an absent source divisor", () => {
  const upstream = { BufferAttribute, InstancedBufferAttribute, StorageInstancedBufferAttribute };
  const { cases } = buildCases(upstream, new Map());
  const ctor = "new InstancedBufferAttribute(Float32Array[6], 2, undefined, 3)";
  const selected = cases.filter(
    ({ id }) =>
      id === ctor ||
      id.endsWith("[populated divisor 3]") ||
      id.endsWith("[populated plain source]"),
  );
  expect(selected).toHaveLength(9);
  expect(Object.values(runCases(selected, upstream, () => upstream).outcomes)).toEqual(
    selected.map(() => "pass"),
  );
  class WrongNormalization extends InstancedBufferAttribute {
    constructor(...args: ConstructorParameters<typeof InstancedBufferAttribute>) {
      super(...args);
      this.normalized = true;
    }
  }
  class Defaulted extends InstancedBufferAttribute {
    override copy(source: BufferAttribute) {
      super.copy(source);
      this.meshPerAttribute ??= 1;
      return this;
    }
  }
  class Stale extends StorageInstancedBufferAttribute {
    override copy(source: Parameters<StorageInstancedBufferAttribute["copy"]>[0]) {
      const before = this.meshPerAttribute;
      super.copy(source);
      this.meshPerAttribute = before;
      return this;
    }
  }
  class Lost extends StorageInstancedBufferAttribute {
    override clone() {
      const copy = super.clone();
      Object.assign(copy, { meshPerAttribute: 1 });
      return copy;
    }
  }
  for (const [id, wrong] of [
    [ctor, { InstancedBufferAttribute: WrongNormalization }],
    [
      "InstancedBufferAttribute.copy(BufferAttribute) [populated plain source]",
      { InstancedBufferAttribute: Defaulted },
    ],
    [
      "StorageInstancedBufferAttribute.copy(StorageInstancedBufferAttribute) [populated divisor 3]",
      { StorageInstancedBufferAttribute: Stale },
    ],
    [
      "StorageInstancedBufferAttribute.clone() [populated divisor 3]",
      { StorageInstancedBufferAttribute: Lost },
    ],
    [
      "StorageInstancedBufferAttribute.clone() [populated plain source]",
      { StorageInstancedBufferAttribute: Lost },
    ],
  ] as const)
    expect(
      runCases(
        selected.filter((c) => c.id === id),
        upstream,
        () => ({ ...upstream, ...wrong }),
      ).outcomes[id],
    ).toBe("mismatch");
});

it("observes valid storage receivers independently of the unchanged empty receiver probe", () => {
  const upstream = {
    StorageBufferAttribute,
    StorageInstancedBufferAttribute,
    IndirectStorageBufferAttribute,
  };
  const { cases } = buildCases(upstream, new Map());
  const valid = cases.filter(
    ({ id }) => (id.startsWith("new ") && id.includes(", 4")) || id.includes(" [new "),
  );
  expect(valid).toHaveLength(20);
  expect(Object.values(runCases(valid, upstream, () => upstream).outcomes)).toEqual(
    valid.map(() => "pass"),
  );
  const transforms = cases.filter(({ id }) => id.includes(" [retained Storage"));
  expect(transforms).toHaveLength(2);
  const reference = { ...upstream, BufferGeometry };
  expect(Object.values(runCases(transforms, reference, () => reference).outcomes)).toEqual([
    "pass",
    "pass",
  ]);
  class Detached extends BufferGeometry {
    override translate(x: number, y: number, z: number) {
      const attr = this.getAttribute("position");
      if (!attr) throw Error("missing position");
      this.setAttribute("position", attr.clone());
      return super.translate(x, y, z);
    }
  }
  expect(
    Object.values(
      runCases(transforms, reference, () => ({ ...reference, BufferGeometry: Detached })).outcomes,
    ),
  ).toEqual(["mismatch", "mismatch"]);
  const computed = cases.filter(
    ({ id }) => id.startsWith("BufferGeometry.compute") && id.includes(" [edited Storage"),
  );
  expect(computed).toHaveLength(12);
  expect(Object.values(runCases(computed, reference, () => reference).outcomes)).toEqual(
    computed.map(() => "pass"),
  );
  const edited = cases.filter(
    ({ id }) => id.startsWith("BufferGeometry.translate") && id.includes(" [edited Storage"),
  );
  expect(edited).toHaveLength(2);
  class Stale extends BufferGeometry {
    override translate(x: number, y: number, z: number) {
      const attr = this.getAttribute("position");
      if (!attr) throw Error("missing position");
      attr.array[0] = 1;
      return super.translate(x, y, z);
    }
  }
  expect(Object.values(runCases(edited, reference, () => reference).outcomes)).toEqual([
    "pass",
    "pass",
  ]);
  expect(
    Object.values(
      runCases(edited, reference, () => ({ ...reference, BufferGeometry: Stale })).outcomes,
    ),
  ).toEqual(["mismatch", "mismatch"]);
  class RefuseEmpty extends StorageBufferAttribute {
    constructor(...args: ConstructorParameters<typeof StorageBufferAttribute>) {
      if (args[1] === undefined) throw Error("missing itemSize");
      super(...args);
    }
  }
  for (const Ctor of Object.values(upstream)) {
    const empty = Reflect.construct(Ctor, []) as BufferAttribute;
    expect(empty.itemSize).toBeUndefined();
    expect(empty.count).toBeNaN();
    expect(empty.array.length).toBe(0);
  }
  const old = cases.filter(({ id }) => id === "StorageBufferAttribute.count (read)");
  const report = runCases([...old, ...valid], upstream, () => ({
    ...upstream,
    StorageBufferAttribute: RefuseEmpty,
  }));
  expect(report.probes.StorageBufferAttribute).toBe("class");
  expect(report.outcomes["StorageBufferAttribute.count (read)"]).toBe("class-blocked");
  expect(report.outcomes["new StorageBufferAttribute(2, 4)"]).toBe("pass");
  class Premature extends StorageBufferAttribute {
    constructor(...args: ConstructorParameters<typeof StorageBufferAttribute>) {
      super(...args);
      this.needsUpdate = true;
    }
  }
  class Copied extends StorageBufferAttribute {
    constructor(...args: ConstructorParameters<typeof StorageBufferAttribute>) {
      super(...args);
      this.array = this.array.slice();
    }
  }
  class WrongLane extends StorageBufferAttribute {
    override setXYZW(index: number, x: number, y: number, z: number, w: number) {
      return super.setXYZW(index, x, y, z, w + 1);
    }
  }
  for (const [id, ctor] of [
    ["new StorageBufferAttribute(2, 4)", Premature],
    ["new StorageBufferAttribute(Float32Array[8], 4)", Copied],
    [
      "StorageBufferAttribute.setXYZW(1, 23, 29, 31, 37) [new StorageBufferAttribute(2, 4)]",
      WrongLane,
    ],
  ] as const)
    expect(
      runCases(
        valid.filter((c) => c.id === id),
        upstream,
        () => ({ ...upstream, StorageBufferAttribute: ctor }),
      ).outcomes[id],
    ).toBe("mismatch");
});

it("distinguishes an omitted storage width from a default stride and an empty count", () => {
  const upstream = {
    StorageBufferAttribute,
    StorageInstancedBufferAttribute,
    IndirectStorageBufferAttribute,
  };
  const { cases } = buildCases(upstream, new Map());
  const selected = cases.filter(({ id }) => id.startsWith("new ") && !id.includes(", 4"));
  expect(selected).toHaveLength(24);
  expect(Object.values(runCases(selected, upstream, () => upstream).outcomes)).toEqual(
    selected.map(() => "pass"),
  );
  class DefaultWidth extends StorageBufferAttribute {
    constructor(...args: ConstructorParameters<typeof StorageBufferAttribute>) {
      super(...args);
      this.itemSize = 1;
    }
  }
  class ZeroCount extends StorageBufferAttribute {
    constructor(...args: ConstructorParameters<typeof StorageBufferAttribute>) {
      super(...args);
      Object.defineProperty(this, "count", { value: 0 });
    }
  }
  class WriteThrough extends StorageBufferAttribute {
    override setY(index: number, value: number): this {
      this.array[index + 1] = value;
      return this;
    }
  }
  class WrongFlag extends StorageBufferAttribute {
    constructor(...args: ConstructorParameters<typeof StorageBufferAttribute>) {
      super(...args);
      Object.defineProperty(this, "isStorageBufferAttribute", { value: false });
    }
  }
  for (const [label, ctor] of [
    ["", DefaultWidth],
    ["2, undefined", ZeroCount],
    ["Float32Array[4] offset 1", WriteThrough],
    ["Float32Array[4] offset 1, undefined", WrongFlag],
  ] as const) {
    const id = `new StorageBufferAttribute(${label})`;
    const report = runCases(
      selected.filter((c) => c.id === id),
      upstream,
      () => ({ ...upstream, StorageBufferAttribute: ctor }),
    );
    expect(report.outcomes[id]).toBe("mismatch");
  }
});

it("observes framebuffer dimensions, upload history and independent copied images", () => {
  const upstream = { FramebufferTexture };
  const parameters = ["width", "height"].map((name) => ({ name, type: "number", optional: true }));
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "FramebufferTexture",
        { name: "FramebufferTexture", kind: "class", constructor: parameters },
      ],
    ]),
  );
  const copy = "FramebufferTexture.copy(FramebufferTexture) [sized]";
  const clone = "FramebufferTexture.clone() [sized]";
  const omitted = "new FramebufferTexture(undefined, 5)";
  const initial = "new FramebufferTexture(1, 1)";
  const ids = [copy, clone, omitted, initial];
  const selected = cases.filter((c) => ids.includes(c.id));
  const run = (candidate: typeof FramebufferTexture) =>
    runCases(selected, upstream, () => ({ FramebufferTexture: candidate })).outcomes;
  const pass = run(FramebufferTexture);
  for (const id of ids) expect(pass[id]).toBe("pass");
  class Shared extends FramebufferTexture {
    override copy(source: FramebufferTexture) {
      super.copy(source);
      Object.assign(this, { source: source.source });
      return this;
    }
  }
  class Zero extends FramebufferTexture {
    constructor(width = 0, height = 0) {
      super(width, height);
    }
  }
  class DoubleUpdate extends FramebufferTexture {
    constructor(width?: number, height?: number) {
      super(width, height);
      this.needsUpdate = true;
    }
  }
  const shared = run(Shared);
  expect(shared[copy]).toBe("mismatch");
  expect(shared[clone]).toBe("mismatch");
  expect(run(Zero)[omitted]).toBe("mismatch");
  expect(run(DoubleUpdate)[initial]).toBe("mismatch");
});

it("detects framebuffer copies carrying callbacks, sharing lists or losing format", () => {
  class Wrong extends FramebufferTexture {
    override copy(source: FramebufferTexture) {
      super.copy(source);
      Object.assign(this, {
        onUpdate: source.onUpdate,
        mipmaps: source.mipmaps,
        format: 1023,
        type: 1009,
      });
      return this;
    }
  }
  const upstream = { FramebufferTexture };
  const fields = ["type", "format"].map((name) => ({ name, type: "number" }));
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "FramebufferTexture",
        { name: "FramebufferTexture", kind: "class", constructor: [], fields },
      ],
    ]),
  );
  const ids = ["onUpdate (read)", "mipmaps (read)", "type = number", "format = number"].map(
    (field) => `FramebufferTexture.${field}`,
  );
  const selected = cases.filter((c) => ids.includes(c.id));
  const first = runCases(selected, upstream, () => upstream);
  const wrong = runCases(selected, upstream, () => ({ FramebufferTexture: Wrong }));
  for (const id of ids) {
    expect(first.outcomes[id]).toBe("pass");
    expect(wrong.outcomes[id]).toBe("mismatch");
  }
});

it("checks depth construction before GPU use, including omitted extents and exact types", () => {
  const upstream = { DepthTexture };
  const parameters = ["width", "height", "type"].map((name) => ({
    name,
    type: "number",
    optional: true,
  }));
  const { cases } = buildCases(
    upstream,
    new Map([["DepthTexture", { name: "DepthTexture", kind: "class", constructor: parameters }]]),
  );
  const selected = cases.filter((c) => c.id.startsWith("new DepthTexture("));
  expect(selected).toHaveLength(18);
  const report = runCases(selected, upstream, () => upstream);
  expect(Object.values(report.outcomes)).toEqual(selected.map(() => "pass"));
  expect(report.outcomes["new DepthTexture(7, 5, UnsignedIntType)"]).toBe("pass");
  class ZeroForMissing extends DepthTexture {
    constructor(width = 0, height = 0) {
      super(width, height);
    }
  }
  class Clamped extends DepthTexture {
    constructor(width: number, height: number) {
      super(width || 1, height || 1);
    }
  }
  class Truncated extends DepthTexture {
    constructor(width: number, height: number, type: number) {
      super(width, height, Math.trunc(type));
    }
  }
  class LostType extends DepthTexture {
    constructor(width: number, height: number) {
      super(width, height, 1014);
    }
  }
  class Detached extends DepthTexture {
    constructor(width: number, height: number) {
      super(width, height);
      Object.defineProperty(this, "image", {
        value: { ...(this as unknown as { image: object }).image },
      });
    }
  }
  class Dirty extends DepthTexture {
    constructor(width: number, height: number) {
      super(width, height);
      this.needsUpdate = true;
    }
  }
  for (const [args, candidate] of [
    ["", ZeroForMissing],
    ["1", ZeroForMissing],
    ["0, 1", Clamped],
    ["1, 1, 2.5", Truncated],
    ["7, 5, FloatType", LostType],
    ["1, 1", Detached],
    ["1, 1", Dirty],
  ] as const) {
    const id = `new DepthTexture(${args})`;
    const probe = selected.filter((c) => c.id === id);
    expect(runCases(probe, upstream, () => ({ DepthTexture: candidate })).outcomes[id]).toBe(
      "mismatch",
    );
  }
});

it("detects stale layered settings, detached texture lists and shared clone state", () => {
  const upstream = { CubeRenderTarget, RenderTarget3D };
  const { cases } = buildCases(
    upstream,
    new Map(
      Object.keys(upstream).map((name) => [
        name,
        {
          name,
          kind: "class",
          constructor: [],
          methods: [{ name: "clone", overloads: [{ parameters: [] }] }],
        },
      ]),
    ),
  );
  class Stale extends CubeRenderTarget {
    constructor() {
      super();
      Object.defineProperty(this, "samples", { get: () => 0, set() {} });
    }
  }
  class Detached extends RenderTarget3D {
    constructor() {
      super();
      const attachments = this.textures;
      Object.defineProperty(this, "textures", { get: () => attachments.slice() });
    }
  }
  class Shared extends CubeRenderTarget {
    override clone(): this {
      const result = super.clone();
      result.viewport = this.viewport;
      return result;
    }
  }
  class Lost extends RenderTarget3D {
    override clone(): this {
      const result = super.clone();
      result.samples = 0;
      return result;
    }
  }
  class LostExtra extends RenderTarget3D {
    override clone(): this {
      const result = super.clone();
      result.textures.pop();
      return result;
    }
  }
  class WrongOwner extends CubeRenderTarget {
    override clone(): this {
      const result = super.clone();
      const extra = result.textures[1];
      if (extra) Reflect.set(extra, "renderTarget", this);
      return result;
    }
  }
  for (const [id, broken] of [
    ["CubeRenderTarget.samples (read)", { CubeRenderTarget: Stale }],
    ["CubeRenderTarget.clone() [two attachments]", { CubeRenderTarget: WrongOwner }],
    ["RenderTarget3D.clone() [two attachments]", { RenderTarget3D: LostExtra }],
    ["RenderTarget3D.textures (read)", { RenderTarget3D: Detached }],
    ["CubeRenderTarget.clone()", { CubeRenderTarget: Shared }],
    ["RenderTarget3D.clone()", { RenderTarget3D: Lost }],
  ] as const) {
    const probe = cases.filter((c) => c.id === id);
    expect(probe).toHaveLength(1);
    expect(runCases(probe, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(runCases(probe, upstream, () => broken).outcomes[id]).toBe("mismatch");
  }
});

it("observes layered resize dimensions, attached images, rectangles and disposal order", () => {
  const upstream = { CubeRenderTarget, RenderTarget3D };
  const parameters = ["width", "height", "depth"].map((name) => ({
    name,
    type: "number",
    optional: name === "depth",
  }));
  const { cases } = buildCases(
    upstream,
    new Map(
      Object.keys(upstream).map((name) => [
        name,
        {
          name,
          kind: "class",
          constructor: [],
          methods: [{ name: "setSize", overloads: [{ parameters }] }],
        },
      ]),
    ),
  );
  const selected = cases.filter((c) => c.id.includes(".setSize("));
  expect(selected).toHaveLength(24);
  expect(Object.values(runCases(selected, upstream, () => upstream).outcomes)).toEqual(
    selected.map(() => "pass"),
  );
  class KeepDepth extends RenderTarget3D {
    override setSize(width: number, height: number, depth = this.depth) {
      super.setSize(width, height, depth);
    }
  }
  class DisposeTexture extends CubeRenderTarget {
    override dispose() {
      this.texture.dispose();
      super.dispose();
    }
  }
  class Early extends RenderTarget3D {
    override dispose() {
      this.viewport.set(0, 0, this.width, this.height);
      super.dispose();
    }
  }
  class NoReset extends CubeRenderTarget {
    override setSize(width: number, height: number, depth = 1) {
      if (width !== this.width || height !== this.height || depth !== this.depth)
        super.setSize(width, height, depth);
    }
  }
  for (const [id, candidate] of [
    ["RenderTarget3D.setSize(1, 1)", { RenderTarget3D: KeepDepth }],
    ["CubeRenderTarget.setSize(0, 1)", { CubeRenderTarget: DisposeTexture }],
    ["RenderTarget3D.setSize(1, 1, 2)", { RenderTarget3D: Early }],
    ["CubeRenderTarget.setSize(1, 1, 1)", { CubeRenderTarget: NoReset }],
  ] as const) {
    const probe = selected.filter((c) => c.id === id);
    expect(runCases(probe, upstream, () => candidate).outcomes[id]).toBe("mismatch");
  }
});

it("checks retained color and normal-scale defaults, writes, sibling isolation and clones", () => {
  const upstream = {
    AmbientLight,
    Color,
    DirectionalLight,
    Fog,
    FogExp2,
    HemisphereLight,
    IESSpotLight,
    LineBasicMaterial,
    MeshBasicMaterial,
    MeshBasicNodeMaterial,
    MeshLambertMaterial,
    MeshPhongMaterial,
    MeshPhysicalMaterial,
    MeshPhysicalNodeMaterial,
    MeshStandardMaterial,
    MeshStandardNodeMaterial,
    PointLight,
    PointsMaterial,
    ProjectorLight,
    RectAreaLight,
    SpotLight,
    SpriteMaterial,
    SpriteNodeMaterial,
    Vector2,
  };
  const cases = buildCases(upstream, new Map()).cases.filter(({ id }) =>
    /\.(color|emissive|groundColor|specular|specularColor|normalScale|clearcoatNormalScale) \(read\)$/u.test(
      id,
    ),
  );
  expect(cases).toHaveLength(40);
  const { outcomes } = runCases(cases, upstream, () => upstream);
  for (const { id } of cases) expect(outcomes[id], id).toBe("pass");
  class Fresh extends MeshBasicMaterial {
    constructor() {
      super();
      Object.defineProperty(this, "color", { get: () => new Color() });
    }
  }
  class WrongDefault extends MeshPhongMaterial {
    constructor() {
      super();
      this.specular.setRGB(0.75, 0, 0.25);
    }
  }
  class Merged extends MeshPhysicalMaterial {
    constructor() {
      super();
      this.clearcoatNormalScale = this.normalScale;
    }
  }
  class SharedClone extends MeshStandardMaterial {
    override clone() {
      const copy = super.clone();
      copy.normalScale = this.normalScale;
      return copy;
    }
  }
  const shared = new Color(0);
  class SharedEmissive extends MeshStandardMaterial {
    constructor() {
      super();
      this.emissive = shared;
    }
  }
  for (const [id, override] of [
    ["MeshBasicMaterial.color (read)", { MeshBasicMaterial: Fresh }],
    ["MeshPhongMaterial.specular (read)", { MeshPhongMaterial: WrongDefault }],
    ["MeshPhysicalMaterial.clearcoatNormalScale (read)", { MeshPhysicalMaterial: Merged }],
    ["MeshStandardMaterial.normalScale (read)", { MeshStandardMaterial: SharedClone }],
    ["MeshStandardMaterial.emissive (read)", { MeshStandardMaterial: SharedEmissive }],
  ] as const) {
    const probe = cases.filter((c) => c.id === id);
    const result = runCases(probe, upstream, () => ({ ...upstream, ...override }));
    expect(result.outcomes[id], id).toBe("mismatch");
  }
});

it("observes live children, wrapper identity, sibling order and parent links across reparenting", () => {
  const upstream = {
    AmbientLight,
    BatchedMesh,
    Bone,
    BoxGeometry,
    BundleGroup,
    Camera,
    ClippingGroup,
    DirectionalLight,
    Group,
    HemisphereLight,
    IESSpotLight,
    InstancedMesh,
    LOD,
    LightProbe,
    Line,
    LineBasicMaterial,
    LineLoop,
    LineSegments,
    Mesh,
    MeshStandardMaterial,
    Object3D,
    OrthographicCamera,
    PerspectiveCamera,
    PointLight,
    Points,
    PointsMaterial,
    ProjectorLight,
    QuadMesh,
    RectAreaLight,
    Scene,
    SkinnedMesh,
    SpotLight,
    Sprite,
    SpriteMaterial,
  };
  const cases = buildCases(upstream, new Map()).cases.filter(({ id }) =>
    id.endsWith(".children (read)"),
  );
  expect(cases).toHaveLength(29);
  const { outcomes } = runCases(cases, upstream, () => upstream);
  for (const { id } of cases) expect(outcomes[id], id).toBe("pass");

  class Detached extends Group {
    override add(...objects: Object3D[]) {
      this.children = this.children.slice();
      return super.add(...objects);
    }
  }
  class Reordered extends Group {
    override remove(...objects: Object3D[]) {
      super.remove(...objects);
      this.children.reverse();
      return this;
    }
  }
  class Orphaned extends Group {
    override add(...objects: Object3D[]) {
      super.add(...objects);
      for (const object of objects) object.parent = null;
      return this;
    }
  }
  class Substituted extends Group {
    override add(...objects: Object3D[]) {
      super.add(...objects);
      this.children[this.children.length - 1] = new Object3D();
      return this;
    }
  }
  class IgnoredSplice extends Group {
    constructor() {
      super();
      this.children.splice = () => [];
    }
  }
  const shared: Object3D[] = [];
  class Shared extends Group {
    override children = shared;
  }
  const id = "Group.children (read)";
  const probe = cases.filter((c) => c.id === id);
  for (const wrong of [Detached, Reordered, Orphaned, Substituted, Shared, IgnoredSplice]) {
    const result = runCases(probe, upstream, () => ({ ...upstream, Group: wrong }));
    expect(result.outcomes[id], wrong.name).toBe("mismatch");
  }
});

it("checks missing and assigned shadow materials, independent slots and preserved destination references", () => {
  const upstream = { Object3D, Mesh, BoxGeometry, MeshBasicMaterial, MeshStandardMaterial };
  const cases = buildCases(upstream, new Map()).cases.filter(({ id }) =>
    /^(Object3D|Mesh)\.(custom(Depth|Distance)Material|.*\[custom shadow materials\]$)/u.test(id),
  );
  expect(cases).toHaveLength(24);
  const { outcomes } = runCases(cases, upstream, () => upstream);
  for (const { id } of cases) expect(outcomes[id], id).toBe("pass");
  class Missing extends Object3D {
    constructor() {
      super();
      Reflect.deleteProperty(this, "customDepthMaterial");
    }
  }
  class Collapsed extends Object3D {
    constructor() {
      super();
      let slot: unknown;
      Object.defineProperty(this, "customDistanceMaterial", {
        get: () => slot,
        set: (v: unknown) => {
          slot = v ?? null;
        },
      });
    }
  }
  class Detached extends Object3D {
    constructor() {
      super();
      let value: MeshBasicMaterial | undefined;
      Object.defineProperty(this, "customDepthMaterial", {
        get: () => value?.clone(),
        set: (v: MeshBasicMaterial) => {
          value = v;
        },
      });
    }
  }
  class Propagated extends Object3D {
    override copy(source: Object3D, recursive?: boolean) {
      super.copy(source, recursive);
      this.customDepthMaterial = source.customDepthMaterial;
      this.customDistanceMaterial = source.customDistanceMaterial;
      return this;
    }
  }
  for (const [id, wrong] of [
    ["Object3D.customDepthMaterial (read)", Missing],
    ["Object3D.customDepthMaterial (read) [assigned]", Detached],
    ["Object3D.customDepthMaterial = MeshBasicMaterial", Detached],
    ["Object3D.customDistanceMaterial = undefined", Collapsed],
    ["Object3D.copy(Object3D) [custom shadow materials]", Propagated],
    ["Object3D.clone() [custom shadow materials]", Propagated],
  ] as const) {
    const probe = cases.filter((one) => one.id === id);
    expect(
      runCases(probe, upstream, () => ({ ...upstream, Object3D: wrong })).outcomes[id],
      id,
    ).toBe("mismatch");
  }
});

it("checks material option writes, resets and independent copied state", () => {
  const upstream = { MeshBasicMaterial };
  const cases = buildCases(upstream, new Map()).cases.filter(({ id }) =>
    /\.(clipIntersection|clipShadows|dithering|precision|allowOverride|depthFunc) \(read\)$/u.test(
      id,
    ),
  );
  expect(cases).toHaveLength(6);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual(
    cases.map(() => "pass"),
  );
  class DefaultOnly extends MeshBasicMaterial {
    constructor(_ignored?: unknown) {
      super();
    }
  }
  class DropsFields extends MeshBasicMaterial {
    override copy(source: MeshBasicMaterial) {
      super.copy(source);
      this.depthFunc = 3;
      this.allowOverride = true;
      this.clipIntersection = false;
      this.clipShadows = false;
      this.dithering = false;
      this.precision = null;
      return this;
    }
  }
  for (const wrong of [DefaultOnly, DropsFields])
    expect(
      Object.values(runCases(cases, upstream, () => ({ MeshBasicMaterial: wrong })).outcomes),
    ).toEqual(cases.map(() => "mismatch"));
});

it("distinguishes copying blendColor channels from replacing its reference", () => {
  const upstream = { Color, MeshBasicMaterial };
  const cases = buildCases(upstream, new Map()).cases;
  const outcome = (id: string, candidate: typeof MeshBasicMaterial) =>
    runCases(
      cases.filter((one) => one.id === id),
      upstream,
      () => ({ Color, MeshBasicMaterial: candidate }),
    ).outcomes[id];
  class ReplaceOnCopy extends MeshBasicMaterial {
    override copy(source: MeshBasicMaterial) {
      super.copy(source);
      this.blendColor = source.blendColor.clone();
      return this;
    }
  }
  class AliasOnCopy extends MeshBasicMaterial {
    override copy(source: MeshBasicMaterial) {
      super.copy(source);
      this.blendColor = source.blendColor;
      return this;
    }
  }
  class CopyOnAssign extends MeshBasicMaterial {
    constructor() {
      super();
      const held = this.blendColor;
      Object.defineProperty(this, "blendColor", {
        get: () => held,
        set: (value: Color) => held.copy(value),
      });
    }
  }
  const read = "MeshBasicMaterial.blendColor (read)";
  const assign = "MeshBasicMaterial.blendColor = Color";
  expect(outcome(read, MeshBasicMaterial)).toBe("pass");
  expect(outcome(read, ReplaceOnCopy)).toBe("mismatch");
  expect(outcome(read, AliasOnCopy)).toBe("mismatch");
  expect(outcome(assign, MeshBasicMaterial)).toBe("pass");
  expect(outcome(assign, CopyOnAssign)).toBe("mismatch");
});

it("checks line style overrides, edits and independent copies", () => {
  const upstream = { MeshBasicMaterial, LineBasicMaterial };
  const cases = buildCases(upstream, new Map()).cases.filter((one) =>
    /\.(wireframeLine(width|cap|join)|linecap|linejoin) \(read\)$/u.test(one.id),
  );
  expect(cases).toHaveLength(5);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual(
    cases.map(() => "pass"),
  );
  class IgnoreOverrides extends MeshBasicMaterial {
    constructor(_ignored?: unknown) {
      super();
    }
  }
  class LoseStyle extends LineBasicMaterial {
    override copy(source: LineBasicMaterial) {
      super.copy(source);
      this.linecap = "round";
      this.linejoin = "round";
      return this;
    }
  }
  const broken = { MeshBasicMaterial: IgnoreOverrides, LineBasicMaterial: LoseStyle };
  expect(Object.values(runCases(cases, upstream, () => broken).outcomes)).toEqual(
    cases.map(() => "mismatch"),
  );
});

it("checks blendAlpha defaults, constructor values and independent unclamped copies", () => {
  const upstream = { MeshBasicMaterial };
  const id = "MeshBasicMaterial.blendAlpha (read)";
  const cases = buildCases(upstream, new Map()).cases.filter((one) => one.id === id);
  const outcome = (candidate: typeof MeshBasicMaterial) =>
    runCases(cases, upstream, () => ({ MeshBasicMaterial: candidate })).outcomes[id];
  class DropParameters extends MeshBasicMaterial {
    constructor(_ignored?: unknown) {
      super();
    }
  }
  class ClampCopy extends MeshBasicMaterial {
    override copy(source: MeshBasicMaterial) {
      super.copy(source);
      this.blendAlpha = Math.max(0, this.blendAlpha);
      return this;
    }
  }
  expect(outcome(MeshBasicMaterial)).toBe("pass");
  expect(outcome(DropParameters)).toBe("mismatch");
  expect(outcome(ClampCopy)).toBe("mismatch");
});

it("compares storage dimensions, live image identity and resize disposal on both texture kinds", () => {
  const upstream = { StorageTexture, Storage3DTexture };
  const { cases } = buildCases(
    upstream,
    new Map(
      Object.keys(upstream).map((name) => {
        const dimensions =
          name === "StorageTexture" ? ["width", "height"] : ["width", "height", "depth"];
        const parameters = dimensions.map((key) => ({
          name: key,
          type: "number",
          optional: false,
        }));
        return [
          name,
          {
            name,
            kind: "class",
            constructor: parameters.map((p) => ({ ...p, optional: true })),
            methods: [{ name: "setSize", overloads: [{ parameters }] }],
          },
        ] as const;
      }),
    ),
  );
  const selected = cases.filter((c) => c.id.startsWith("new ") || c.id.includes(".setSize("));
  expect(selected).toHaveLength(37);
  expect(Object.values(runCases(selected, upstream, () => upstream).outcomes)).toEqual(
    selected.map(() => "pass"),
  );
  class Clamped extends StorageTexture {
    constructor(width = 1, height = 1) {
      super(width || 1, height || 1);
    }
  }
  class IgnoredDepth extends Storage3DTexture {
    constructor(width = 1, height = 1) {
      super(width, height);
    }
  }
  class Replaced extends Storage3DTexture {
    override setSize(width: number, height: number, depth: number) {
      super.setSize(width, height, depth);
      this.image = { width, height, depth };
    }
  }
  class Early extends Storage3DTexture {
    override setSize(width: number, height: number, depth: number) {
      if (this.width === width && this.height === height && this.depth === depth) return;
      this.dispose();
      Object.assign(this.image as object, { width, height, depth });
    }
  }
  class Silent extends StorageTexture {
    override dispose() {}
  }
  class Dirty extends StorageTexture {
    override dispose() {
      this.needsUpdate = true;
      super.dispose();
    }
  }
  class Unconditional extends Storage3DTexture {
    override setSize(width: number, height: number, depth: number) {
      Object.assign(this.image as object, { width, height, depth });
      this.dispose();
    }
  }
  class WrongReturn extends Storage3DTexture {
    override setSize(width: number, height: number, depth: number) {
      super.setSize(width, height, depth);
      return null;
    }
  }
  for (const [id, candidate] of [
    ["new StorageTexture(0, 1)", { StorageTexture: Clamped }],
    ["new Storage3DTexture(1, 1, 2)", { Storage3DTexture: IgnoredDepth }],
    ["Storage3DTexture.setSize(1, 1, 0)", { Storage3DTexture: Replaced }],
    ["Storage3DTexture.setSize(1, 1, 2)", { Storage3DTexture: Early }],
    ["StorageTexture.setSize(0, 1)", { StorageTexture: Silent }],
    ["StorageTexture.setSize(1, 2)", { StorageTexture: Dirty }],
    ["Storage3DTexture.setSize(1, 1, 1)", { Storage3DTexture: Unconditional }],
    ["Storage3DTexture.setSize(1, 1, 1)", { Storage3DTexture: WrongReturn }],
  ] as const) {
    const probe = selected.filter((c) => c.id === id);
    expect(runCases(probe, upstream, () => candidate).outcomes[id]).toBe("mismatch");
  }
});

it("requires texture disposal to preserve upload state during dispatch and afterwards", () => {
  class Silent extends Texture {
    override dispose() {}
  }
  class Dirty extends Texture {
    override dispose() {
      this.needsUpdate = true;
      super.dispose();
    }
  }
  class DirtySource extends Texture {
    override dispose() {
      this.source.needsUpdate = true;
      super.dispose();
    }
  }
  class Replaced extends Texture {
    override dispose() {
      Object.defineProperty(this, "source", { value: new Texture().source });
      super.dispose();
    }
  }
  const upstream = { Texture };
  const { cases } = buildCases(upstream, new Map());
  const id = "Texture.dispose()";
  const dispose = cases.filter((c) => c.id === id);
  for (const candidate of [Silent, Dirty, DirtySource, Replaced])
    expect(runCases(dispose, upstream, () => ({ Texture: candidate })).outcomes[id]).toBe(
      "mismatch",
    );
  expect(runCases(dispose, upstream, () => upstream).outcomes[id]).toBe("pass");
});

it("compares disposal listener order, resource lifetime and exception propagation", () => {
  const upstream = { BufferAttribute, BufferGeometry, Object3D, PointLight, RenderTarget };
  const { cases } = buildCases(upstream, new Map());
  class Silent extends Object3D {
    override dispose() {}
  }
  class Twice extends Object3D {
    override dispose() {
      Object3D.prototype.dispose.call(this);
      Object3D.prototype.dispose.call(this);
    }
  }
  class LostStorage extends BufferAttribute {
    override dispose() {
      super.dispose();
      this.array = this.array.slice();
    }
  }
  class DisposesAttribute extends BufferGeometry {
    override dispose() {
      super.dispose();
      (this.getAttribute("retained") as BufferAttribute).dispose();
    }
  }
  class SkipsShadow extends PointLight {
    override dispose() {
      Object3D.prototype.dispose.call(this);
    }
  }
  class ReplacedError extends BufferGeometry {
    override dispose() {
      try {
        super.dispose();
      } catch (error) {
        throw new Error((error as Error).message);
      }
    }
  }
  class Swallowed extends Object3D {
    override dispose() {
      try {
        Object3D.prototype.dispose.call(this);
      } catch {
        return;
      }
    }
  }
  for (const [id, change] of [
    ["Object3D.dispose()", { Object3D: Silent }],
    ["Object3D.dispose()", { Object3D: Twice }],
    ["BufferGeometry.dispose()", { BufferGeometry: DisposesAttribute }],
    ["BufferAttribute.dispose()", { BufferAttribute: LostStorage }],
    ["PointLight.dispose()", { PointLight: SkipsShadow }],
    ["BufferGeometry.dispose() [listener exception]", { BufferGeometry: ReplacedError }],
    ["Object3D.dispose() [listener exception]", { Object3D: Swallowed }],
  ] as const) {
    const selected = cases.filter((one) => one.id === id);
    expect(runCases(selected, upstream, () => upstream).outcomes[id], id).toBe("pass");
    expect(runCases(selected, upstream, () => ({ ...upstream, ...change })).outcomes[id], id).toBe(
      "mismatch",
    );
  }
});

it("checks disposal dispatch even when the return is undefined", () => {
  class Silent extends MeshBasicMaterial {
    override dispose() {}
  }
  class Twice extends MeshBasicMaterial {
    override dispose() {
      super.dispose();
      super.dispose();
    }
  }
  class Once extends MeshBasicMaterial {
    private fired = false;
    override dispose() {
      if (!this.fired) super.dispose();
      this.fired = true;
    }
  }
  const upstream = { MeshBasicMaterial };
  const { cases } = buildCases(upstream, new Map());
  const id = "MeshBasicMaterial.dispose()";
  const dispose = cases.filter((c) => c.id === id);
  for (const candidate of [Silent, Twice, Once])
    expect(runCases(dispose, upstream, () => ({ MeshBasicMaterial: candidate })).outcomes[id]).toBe(
      "mismatch",
    );
  expect(runCases(dispose, upstream, () => upstream).outcomes[id]).toBe("pass");
});

it("checks source sharing, retained UV transforms, listeners and self-copy versions", () => {
  const upstream = { Texture, DataTexture, DataArrayTexture };
  const ids = Object.keys(upstream).flatMap((name) => [
    `${name}.copy(${name})`,
    `${name}.copy(self)`,
  ]);
  const cases = buildCases(upstream, new Map()).cases.filter(({ id }) => ids.includes(id));
  expect(cases).toHaveLength(6);
  const baseline = runCases(cases, upstream, () => upstream);
  for (const id of ids) expect(baseline.outcomes[id], id).toBe("pass");

  class Aliased extends Texture {
    override copy(source: Texture) {
      super.copy(source);
      Reflect.set(this, "offset", source.offset);
      return this;
    }
  }
  class Detached extends DataTexture {
    override copy(source: DataTexture) {
      const held = this.source;
      super.copy(source);
      Reflect.set(this, "source", held);
      return this;
    }
  }
  class NoSelf extends DataArrayTexture {
    override copy(source: DataArrayTexture): this {
      return source === this ? this : super.copy(source);
    }
  }
  class LostListeners extends Texture {
    override copy(source: Texture) {
      super.copy(source);
      Reflect.deleteProperty(this, "_listeners");
      return this;
    }
  }
  for (const [id, replacement] of [
    ["Texture.copy(Texture)", { Texture: Aliased }],
    ["Texture.copy(Texture)", { Texture: LostListeners }],
    ["DataTexture.copy(DataTexture)", { DataTexture: Detached }],
    ["DataArrayTexture.copy(self)", { DataArrayTexture: NoSelf }],
  ] as const) {
    const result = runCases(cases, upstream, () => ({ ...upstream, ...replacement }));
    expect(result.outcomes[id], id).toBe("mismatch");
  }
});

it("observes retained layer sets, ordering, external mutations and copy isolation", () => {
  const upstream = { DataArrayTexture };
  const cases = buildCases(upstream, new Map()).cases.filter(({ id }) =>
    /DataArrayTexture\.(layerUpdates|addLayerUpdate|clearLayerUpdates|copy\(DataArrayTexture\)|clone)/u.test(
      id,
    ),
  );
  expect(cases).toHaveLength(10);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual(
    cases.map(() => "pass"),
  );
  class Snapshot extends DataArrayTexture {
    constructor() {
      super();
      Object.defineProperty(this, "layerUpdates", { get: () => new Set() });
    }
  }
  class Aliased extends DataArrayTexture {
    override copy(source: DataArrayTexture) {
      super.copy(source);
      this.layerUpdates = source.layerUpdates;
      return this;
    }
  }
  class Broken extends DataArrayTexture {
    override addLayerUpdate(index: number) {
      this.layerUpdates.delete(index);
      this.layerUpdates.add(index);
    }
    override clearLayerUpdates() {
      this.layerUpdates = new Set();
    }
  }
  class Fluent extends DataArrayTexture {
    override addLayerUpdate(index: number) {
      super.addLayerUpdate(index);
      return this;
    }
    override clearLayerUpdates() {
      super.clearLayerUpdates();
      return this;
    }
  }
  for (const [method, impl] of [
    ["layerUpdates (read)", Snapshot],
    ["layerUpdates = Set", Broken],
    ["addLayerUpdate(2)", Broken],
    ["addLayerUpdate(-1)", Fluent],
    ["clearLayerUpdates()", Broken],
    ["clearLayerUpdates()", Fluent],
    ["copy(DataArrayTexture)", Aliased],
    ["clone()", Aliased],
  ] as const) {
    const id = `DataArrayTexture.${method}`;
    const result = runCases(cases, upstream, () => ({ DataArrayTexture: impl }));
    expect(result.outcomes[id], id).toBe("mismatch");
  }
});

it("checks texture owners independently of the color attachment flag across disposal, copy and clone", () => {
  const upstream = {
    Texture,
    DataTexture,
    Data3DTexture,
    DataArrayTexture,
    DepthTexture,
    StorageTexture,
    Storage3DTexture,
    RenderTarget,
  };
  const cases = buildCases(upstream, new Map()).cases.filter(({ id }) =>
    /Texture\.(renderTarget|isRenderTargetTexture) \(read\)$/u.test(id),
  );
  expect(cases).toHaveLength(14);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual(
    cases.map(() => "pass"),
  );
  class Lost extends Texture {
    override clone() {
      const copy = super.clone();
      Object.assign(copy, { renderTarget: null });
      return copy;
    }
  }
  class Cleared extends Storage3DTexture {
    override dispose() {
      super.dispose();
      Object.assign(this, { isRenderTargetTexture: false });
    }
  }
  class Eager extends RenderTarget {
    override setSize(width: number, height: number, depth = 1) {
      super.setSize(width, height, depth);
      if (this.depthTexture) this.depthTexture.needsUpdate = true;
    }
  }
  const broken = runCases(cases, upstream, () => ({
    ...upstream,
    RenderTarget: Eager,
    Texture: Lost,
    Storage3DTexture: Cleared,
  }));
  expect(broken.outcomes["Texture.renderTarget (read)"]).toBe("mismatch");
  expect(broken.outcomes["DepthTexture.renderTarget (read)"]).toBe("mismatch");
  expect(broken.outcomes["Storage3DTexture.isRenderTargetTexture (read)"]).toBe("mismatch");
});

it("checks texture array and PMREM flags across constructors, mutations and clones", () => {
  const upstream = {
    Texture,
    DataTexture,
    Data3DTexture,
    DataArrayTexture,
    DepthTexture,
    StorageTexture,
    Storage3DTexture,
  };
  const cases = buildCases(upstream, new Map()).cases.filter(({ id }) =>
    /\.(isArrayTexture|isPMREMTexture) \(read\)$|\[array flag\]$/u.test(id),
  );
  expect(cases).toHaveLength(18);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual(
    cases.map(() => "pass"),
  );
  class Lost extends Texture {
    override clone() {
      const copy = super.clone();
      Object.assign(copy, { isArrayTexture: false, isPMREMTexture: false });
      return copy;
    }
  }
  const result = runCases(cases, upstream, () => ({ ...upstream, Texture: Lost }));
  for (const field of ["isArrayTexture", "isPMREMTexture"])
    expect(result.outcomes[`Texture.${field} (read)`]).toBe("mismatch");
  class Ignored extends Texture {
    constructor(image?: unknown) {
      super(image);
      Object.assign(this, { isArrayTexture: false });
    }
  }
  const ignored = runCases(cases, upstream, () => ({ ...upstream, Texture: Ignored }));
  expect(ignored.outcomes["new Texture({ width: 1, height: 1, depth: 3 }) [array flag]"]).toBe(
    "mismatch",
  );
});

it("observes texture metadata, live UV vectors and source identity across clones", () => {
  const upstream = {
    Texture,
    DataTexture,
    Data3DTexture,
    DataArrayTexture,
    DepthTexture,
    StorageTexture,
    Storage3DTexture,
  };
  const selected = buildCases(upstream, new Map()).cases.filter(({ id }) =>
    /\.(channel|internalFormat|matrixAutoUpdate|normalized|mipmapsAutoUpdate|premultiplyAlpha|source|offset|repeat|center) \(read\)$/u.test(
      id,
    ),
  );
  expect(selected).toHaveLength(70);
  expect(Object.values(runCases(selected, upstream, () => upstream).outcomes)).toEqual(
    selected.map(() => "pass"),
  );
  class Broken extends Texture {
    override clone() {
      const copy = super.clone();
      copy.channel = 0;
      copy.internalFormat = null;
      copy.matrixAutoUpdate = true;
      copy.normalized = false;
      copy.premultiplyAlpha = false;
      copy.mipmapsAutoUpdate = true;
      Object.assign(copy, {
        source: new Texture().source,
        offset: this.offset,
        repeat: this.repeat,
        center: this.center,
      });
      return copy;
    }
  }
  const texture = selected.filter(({ id }) => id.startsWith("Texture."));
  expect(texture).toHaveLength(10);
  expect(
    Object.values(runCases(texture, upstream, () => ({ ...upstream, Texture: Broken })).outcomes),
  ).toEqual(texture.map(() => "mismatch"));
  class Dirty extends Texture {
    constructor() {
      super();
      let channel = this.channel;
      Object.defineProperty(this, "channel", {
        get: () => channel,
        set: (value: number) => {
          channel = value;
          this.needsUpdate = true;
        },
      });
    }
  }
  const id = "Texture.channel (read)";
  expect(
    runCases(
      texture.filter((c) => c.id === id),
      upstream,
      () => ({ ...upstream, Texture: Dirty }),
    ).outcomes[id],
  ).toBe("mismatch");
});

it("checks texture unpack alignment defaults, writes, versions and clone isolation", () => {
  const upstream = {
    Texture,
    DataTexture,
    Data3DTexture,
    DataArrayTexture,
    DepthTexture,
    StorageTexture,
    Storage3DTexture,
  };
  const selected = buildCases(upstream, new Map()).cases.filter(({ id }) =>
    id.endsWith(".unpackAlignment (read)"),
  );
  expect(selected).toHaveLength(7);
  expect(Object.values(runCases(selected, upstream, () => upstream).outcomes)).toEqual(
    selected.map(() => "pass"),
  );
  class WrongDefault extends DataTexture {
    override unpackAlignment = 4;
  }
  class Dropped extends DepthTexture {
    override clone() {
      const copy = super.clone();
      copy.unpackAlignment = 4;
      return copy;
    }
  }
  class Dirty extends Texture {
    constructor() {
      super();
      let alignment = this.unpackAlignment;
      Object.defineProperty(this, "unpackAlignment", {
        get: () => alignment,
        set: (value: number) => {
          alignment = value;
          this.needsUpdate = true;
        },
      });
    }
  }
  const wrong = runCases(selected, upstream, () => ({
    ...upstream,
    DataTexture: WrongDefault,
    DepthTexture: Dropped,
    Texture: Dirty,
  }));
  for (const name of ["DataTexture", "DepthTexture", "Texture"])
    expect(wrong.outcomes[`${name}.unpackAlignment (read)`]).toBe("mismatch");
});

it("detects a shared depth source and a reset array wrap mode", () => {
  class SharedDepth extends DepthTexture {
    override clone() {
      const copy = super.clone();
      Object.defineProperty(copy, "source", { value: this.source });
      return copy;
    }
  }
  class LostComparison extends DepthTexture {
    override clone() {
      const copy = super.clone();
      Object.defineProperty(copy, "compareFunction", { value: null });
      return copy;
    }
  }
  class ResetWrap extends DataArrayTexture {
    override clone() {
      const copy = super.clone();
      copy.wrapR = 1001;
      return copy;
    }
  }
  const upstream = { DepthTexture, DataArrayTexture };
  const { cases } = buildCases(upstream, new Map());
  const ids = ["DepthTexture.clone()", "DataArrayTexture.clone()"];
  const clones = cases.filter((c) => ids.includes(c.id));
  expect(
    runCases(clones, upstream, () => ({ ...upstream, DepthTexture: LostComparison })).outcomes[
      "DepthTexture.clone()"
    ],
  ).toBe("mismatch");
  const wrong = runCases(clones, upstream, () => ({
    DepthTexture: SharedDepth,
    DataArrayTexture: ResetWrap,
  }));
  const correct = runCases(clones, upstream, () => upstream);
  for (const id of ids) {
    expect(wrong.outcomes[id]).toBe("mismatch");
    expect(correct.outcomes[id]).toBe("pass");
  }
});

it("checks all eight independent stencil options, copies and version stability", () => {
  const upstream = { MeshBasicMaterial };
  const cases = buildCases(upstream, new Map()).cases.filter(
    ({ id }) => id.startsWith("MeshBasicMaterial.stencil") && id.endsWith("(read)"),
  );
  expect(cases).toHaveLength(8);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual(
    cases.map(() => "pass"),
  );
  class IgnoreOverrides extends MeshBasicMaterial {
    constructor(_ignored?: unknown) {
      super();
    }
  }
  class DropOperations extends MeshBasicMaterial {
    override copy(source: MeshBasicMaterial) {
      super.copy(source);
      this.stencilZFail = source.stencilFail;
      return this;
    }
  }
  class NarrowMask extends MeshBasicMaterial {
    override copy(source: MeshBasicMaterial) {
      super.copy(source);
      this.stencilWriteMask &= 0xff;
      return this;
    }
  }
  class Dirty extends MeshBasicMaterial {
    override copy(source: MeshBasicMaterial) {
      super.copy(source);
      this.needsUpdate = true;
      return this;
    }
  }
  for (const wrong of [IgnoreOverrides, DropOperations, NarrowMask, Dirty])
    expect(
      Object.values(runCases(cases, upstream, () => ({ MeshBasicMaterial: wrong })).outcomes),
    ).toEqual(cases.map(() => "mismatch"));
});

it("checks material identity, version, color ownership and shared texture slots on copy and clone", () => {
  const upstream = { MeshBasicMaterial, Texture };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "MeshBasicMaterial",
        {
          name: "MeshBasicMaterial",
          kind: "class",
          constructor: [],
          methods: [
            { name: "clone", overloads: [{ parameters: [] }] },
            {
              name: "copy",
              overloads: [{ parameters: [{ name: "source", type: "Material", optional: false }] }],
            },
          ],
        },
      ],
    ]),
  );
  for (const id of ["MeshBasicMaterial.copy(MeshBasicMaterial)", "MeshBasicMaterial.clone()"]) {
    const selected = cases.filter((one) => one.id === id);
    expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
    for (const change of [
      (to: MeshBasicMaterial) => {
        to.needsUpdate = true;
      },
      (to: MeshBasicMaterial, from: MeshBasicMaterial) => {
        Object.assign(to, { uuid: from.uuid });
      },
      (to: MeshBasicMaterial) => {
        to.name = "";
      },
      (to: MeshBasicMaterial) => {
        to.opacity = 1;
      },
      (to: MeshBasicMaterial) => {
        to.transparent = false;
      },
      (to: MeshBasicMaterial, from: MeshBasicMaterial) => {
        to.color = from.color;
      },
      (to: MeshBasicMaterial) => {
        to.map = to.map?.clone() ?? null;
      },
    ]) {
      class Wrong extends MeshBasicMaterial {
        override copy(source: MeshBasicMaterial) {
          super.copy(source);
          change(this, source);
          return this;
        }
      }
      expect(
        runCases(selected, upstream, () => ({ ...upstream, MeshBasicMaterial: Wrong })).outcomes[
          id
        ],
      ).toBe("mismatch");
    }
  }
});

it("checks texture clone identity, source sharing, upload history and offset ownership", () => {
  class Aliased extends Texture {
    override clone() {
      return this;
    }
  }
  class Detached extends Texture {
    override clone() {
      const copy = super.clone();
      Object.defineProperty(copy, "source", { value: new Texture().source });
      return copy;
    }
  }
  class SharedOffset extends Texture {
    override clone() {
      const copy = super.clone();
      Object.defineProperty(copy, "offset", { value: this.offset });
      return copy;
    }
  }
  class InheritedVersion extends Texture {
    override clone() {
      const copy = super.clone();
      Object.defineProperty(copy, "version", { value: this.version });
      return copy;
    }
  }
  const upstream = { Texture };
  const { cases } = buildCases(upstream, new Map());
  const id = "Texture.clone()";
  const clones = cases.filter((c) => c.id === id);
  for (const candidate of [Aliased, Detached, SharedOffset, InheritedVersion])
    expect(runCases(clones, upstream, () => ({ Texture: candidate })).outcomes[id]).toBe(
      "mismatch",
    );
  expect(runCases(clones, upstream, () => upstream).outcomes[id]).toBe("pass");
});

it("distinguishes a live texture transform from a no-op or a replaced matrix", () => {
  class Silent extends Texture {
    override updateMatrix() {}
  }
  class Replaced extends Texture {
    override updateMatrix() {
      Object.defineProperty(this, "matrix", { value: this.matrix.clone() });
      super.updateMatrix();
    }
  }
  class Lazy extends Texture {
    override updateMatrix() {
      const original = this.matrix;
      Object.defineProperty(this, "matrix", {
        get: () => {
          Object.defineProperty(this, "matrix", { value: original });
          super.updateMatrix();
          return original;
        },
      });
    }
  }
  const upstream = { Texture };
  const { cases } = buildCases(upstream, new Map());
  const id = "Texture.updateMatrix()";
  const transforms = cases.filter((c) => c.id === id);
  for (const candidate of [Silent, Replaced, Lazy])
    expect(runCases(transforms, upstream, () => ({ Texture: candidate })).outcomes[id]).toBe(
      "mismatch",
    );
  expect(runCases(transforms, upstream, () => upstream).outcomes[id]).toBe("pass");
});

it("detects shared or transient scene metadata and animation lists", () => {
  class Shared extends Object3D {
    constructor() {
      super();
      Object.defineProperty(this, "userData", { value: shared, writable: true });
      Object.defineProperty(this, "animations", { value: clips });
    }
  }
  class Transient extends Object3D {
    constructor() {
      super();
      Object.defineProperty(this, "userData", { get: () => ({}), set() {} });
      Object.defineProperty(this, "animations", { get: () => [] });
    }
  }
  const shared = {};
  const clips: AnimationClip[] = [];
  const upstream = { Object3D, AnimationClip };
  const { cases } = buildCases(upstream, new Map());
  for (const key of ["animations", "userData"]) {
    const id = `Object3D.${key} (read)`;
    const selected = cases.filter((c) => c.id === id);
    expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
    for (const candidate of [Shared, Transient])
      expect(
        runCases(selected, upstream, () => ({ ...upstream, Object3D: candidate })).outcomes[id],
      ).toBe("mismatch");
  }
});

it("detects lost pending batch IDs and a no-op optimization after geometry deletion", () => {
  const upstream = { BatchedMesh, BoxGeometry, Matrix4 };
  const parameters = [{ name: "geometryId", type: "number", optional: false }];
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "BatchedMesh",
        {
          name: "BatchedMesh",
          kind: "class",
          constructor: [],
          methods: [{ name: "addInstance", overloads: [{ parameters }] }],
        },
      ],
    ]),
  );
  class WrongId extends BatchedMesh {
    override addInstance(geometryId: number) {
      return super.addInstance(geometryId + 1);
    }
  }
  class NoCompaction extends BatchedMesh {
    override optimize() {
      return this;
    }
  }
  for (const [id, candidate] of [
    ["BatchedMesh.addInstance(1)", WrongId],
    ["BatchedMesh.optimize() [deleted reservations]", NoCompaction],
    ["BatchedMesh.optimize() [retained packed arrays]", NoCompaction],
  ] as const) {
    const selected = cases.filter((one) => one.id === id);
    expect(selected).toHaveLength(1);
    expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(
      runCases(selected, upstream, () => ({ ...upstream, BatchedMesh: candidate })).outcomes[id],
    ).toBe("mismatch");
  }
});

it("checks mesh type lookup and stable, independent default geometry and materials", () => {
  const upstream = { BatchedMesh, InstancedMesh, QuadMesh, BoxGeometry, MeshStandardMaterial };
  const { cases } = buildCases(upstream, new Map());
  const check = (id: string, replacement: Record<string, unknown>) => {
    const group = cases.filter((one) => one.id === id);
    expect(runCases(group, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(runCases(group, upstream, () => ({ ...upstream, ...replacement })).outcomes[id]).toBe(
      "mismatch",
    );
  };
  class WrongType extends InstancedMesh {
    constructor() {
      super();
      Object.assign(this, { type: "InstancedMesh" });
    }
  }
  class MissingLookup extends BatchedMesh {
    override getObjectsByProperty() {
      return [];
    }
  }
  const geometry = new BufferGeometry();
  const material = new MeshBasicMaterial();
  class Shared extends BatchedMesh {
    constructor() {
      super();
      this.material = material;
      this.geometry = geometry;
    }
  }
  class Unstable extends QuadMesh {
    constructor(...args: ConstructorParameters<typeof QuadMesh>) {
      super(...args);
      Object.defineProperty(this, "material", { get: () => new MeshBasicMaterial() });
    }
  }
  check("InstancedMesh.type (read)", { InstancedMesh: WrongType });
  check("BatchedMesh.type (read)", { BatchedMesh: MissingLookup });
  check("BatchedMesh.geometry (read)", { BatchedMesh: Shared });
  check("BatchedMesh.material (read)", { BatchedMesh: Shared });
  check("QuadMesh.material (read)", { QuadMesh: Unstable });
});

it("distinguishes shared render resources, copied morph state and Sprite geometry", () => {
  const upstream = {
    Object3D,
    Vector3,
    Mesh,
    BoxGeometry,
    MeshStandardMaterial,
    MeshBasicMaterial,
    Sprite,
    SpriteMaterial,
  };
  const parameters = [
    { name: "source", type: "Object3D", optional: false },
    { name: "recursive", type: "boolean", optional: true },
  ];
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "Object3D",
        {
          name: "Object3D",
          kind: "class",
          constructor: [],
          methods: [{ name: "copy", overloads: [{ parameters }] }],
        },
      ],
    ]),
  );
  const check = (id: string, replacement: Record<string, unknown>) => {
    const selected = cases.filter((one) => one.id === id);
    expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(runCases(selected, upstream, () => ({ ...upstream, ...replacement })).outcomes[id]).toBe(
      "mismatch",
    );
  };
  for (const change of [
    (to: Mesh, from: Mesh) => {
      to.material = from.material;
    },
    (to: Mesh, from: Mesh) => {
      to.morphTargetInfluences = from.morphTargetInfluences;
    },
    (to: Mesh, from: Mesh) => {
      to.morphTargetDictionary = from.morphTargetDictionary;
    },
    (to: Mesh) => {
      to.count = 1;
    },
  ]) {
    class Wrong extends Mesh {
      override copy(source: Mesh, recursive?: boolean) {
        super.copy(source, recursive);
        change(this, source);
        return this;
      }
    }
    check("Mesh.copy(Mesh, true)", { Mesh: Wrong });
  }
  class Stale extends Mesh {
    override copy(source: Mesh, recursive?: boolean) {
      const held = this.geometry;
      super.copy(source, recursive);
      this.geometry = held;
      return this;
    }
  }
  check("Mesh.copy(Mesh)", { Mesh: Stale });
  check("Mesh.copy(Object3D, false)", { Mesh: Stale });
  class Replaced extends Sprite {
    override copy(source: Sprite, recursive?: boolean) {
      super.copy(source, recursive);
      this.geometry = source.geometry;
      return this;
    }
  }
  check("Sprite.copy(Sprite)", { Sprite: Replaced });
});

it("observes Object3D copy state, recursion, independent descendants and metadata", () => {
  class Shallow extends Object3D {
    override copy(source: Object3D) {
      return super.copy(source, false);
    }
  }
  class Deep extends Object3D {
    override copy(source: Object3D) {
      return super.copy(source, true);
    }
  }
  class Reset extends Object3D {
    override copy(source: Object3D, recursive?: boolean) {
      super.copy(source, recursive);
      this.matrixWorld.identity();
      return this;
    }
  }
  class Alias extends Object3D {
    override copy(source: Object3D, recursive?: boolean) {
      super.copy(source, recursive);
      this.pivot = source.pivot;
      return this;
    }
  }
  class WrongReturn extends Object3D {
    override copy(source: Object3D, recursive?: boolean) {
      super.copy(source, recursive);
      return source as this;
    }
  }
  class Metadata extends Object3D {
    override copy(source: Object3D, recursive?: boolean) {
      super.copy(source, recursive);
      this.userData = { ...source.userData };
      return this;
    }
  }
  const upstream = { Object3D, Vector3, AnimationClip };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "Object3D",
        {
          name: "Object3D",
          kind: "class",
          constructor: [],
          methods: [
            {
              name: "copy",
              overloads: [
                {
                  parameters: [
                    { name: "source", type: "Object3D", optional: false },
                    { name: "recursive", type: "boolean", optional: true },
                  ],
                },
              ],
            },
          ],
        },
      ],
    ]),
  );
  for (const [suffix, Candidate] of [
    [")", Shallow],
    [", false)", Deep],
    [", true)", Reset],
    [", true)", Alias],
    [", true)", WrongReturn],
    [", true) [metadata]", Metadata],
  ] as const) {
    const id = `Object3D.copy(Object3D${suffix}`;
    const group = cases.filter((one) => one.id === id);
    expect(runCases(group, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(
      runCases(group, upstream, () => ({ ...upstream, Object3D: Candidate })).outcomes[id],
    ).toBe("mismatch");
  }
});

it("checks retained local and world matrices before rereading their arrays", () => {
  const upstream = { Object3D, Matrix4 };
  const { cases } = buildCases(upstream, new Map());
  for (const field of ["matrix", "matrixWorld"] as const) {
    const id = `Object3D.${field} (read)`;
    const selected = cases.filter((one) => one.id === id);
    const outcome = (candidate: typeof Object3D) =>
      runCases(selected, upstream, () => ({ ...upstream, Object3D: candidate })).outcomes[id];
    class Detached extends Object3D {
      constructor() {
        super();
        const original = this[field];
        Object.defineProperty(this, field, { get: () => original.clone() });
      }
    }
    class Replaced extends Object3D {
      override updateMatrixWorld(force?: boolean) {
        super.updateMatrixWorld(force);
        const matrix = this[field];
        matrix.elements = matrix.elements.slice() as typeof matrix.elements;
      }
    }
    class RepairedOnRead extends Object3D {
      override updateMatrixWorld(force?: boolean) {
        super.updateMatrixWorld(force);
        const matrix = this[field];
        const lanes = matrix.elements;
        const x = lanes[12];
        lanes[12] = 41;
        Object.defineProperty(matrix, "elements", {
          configurable: true,
          get() {
            lanes[12] = x;
            Object.defineProperty(matrix, "elements", {
              value: lanes,
              configurable: true,
              writable: true,
            });
            return lanes;
          },
        });
      }
    }
    class WrongLane extends Object3D {
      override updateMatrixWorld(force?: boolean) {
        super.updateMatrixWorld(force);
        this[field].elements[14] = 43;
      }
    }
    class IgnoreManual extends Object3D {
      override updateMatrixWorld(force?: boolean) {
        this.matrixAutoUpdate = true;
        this.matrixWorldAutoUpdate = true;
        super.updateMatrixWorld(force);
      }
    }
    expect(outcome(Object3D)).toBe("pass");
    for (const wrong of [Detached, Replaced, RepairedOnRead, WrongLane, IgnoreManual])
      expect(outcome(wrong)).toBe("mismatch");
  }
});

it("checks live Object3D vectors, clone isolation and local and world matrix effects", () => {
  const upstream = { Object3D, Vector3 };
  const { cases } = buildCases(upstream, new Map());
  for (const field of ["position", "scale", "up"] as const) {
    const id = `Object3D.${field} (read)`;
    const selected = cases.filter((one) => one.id === id);
    const outcome = (candidate: typeof Object3D) =>
      runCases(selected, upstream, () => ({ Object3D: candidate, Vector3 })).outcomes[id];
    class Snapshot extends Object3D {
      constructor() {
        super();
        const original = this[field];
        Object.defineProperty(this, field, { get: () => original.clone() });
      }
    }
    class Aliased extends Object3D {
      override clone(recursive = true): this {
        const clone = super.clone(recursive);
        Object.defineProperty(clone, field, { value: this[field] });
        return clone;
      }
    }
    const shared = new Object3D()[field];
    class Shared extends Object3D {
      constructor() {
        super();
        Object.defineProperty(this, field, { value: shared });
      }
    }
    class StaleWorld extends Object3D {
      override updateMatrixWorld(force?: boolean) {
        super.updateMatrixWorld(force);
        this.matrixWorld.elements[12] = 42;
      }
    }
    class StaleLocal extends Object3D {
      override updateMatrix() {
        super.updateMatrix();
        this.matrix.elements[5] = 42;
      }
    }
    expect(outcome(Object3D)).toBe("pass");
    for (const wrong of [Snapshot, Aliased, Shared, StaleWorld, StaleLocal])
      expect(outcome(wrong)).toBe("mismatch");
  }
});

it("checks world output identity and lanes, depth-first names and independent graph clones", () => {
  const upstream = { Object3D, Vector3, Quaternion, AnimationClip };
  const methods = (
    [
      ["getWorldPosition", "Vector3"],
      ["getWorldDirection", "Vector3"],
      ["getWorldScale", "Vector3"],
      ["getWorldQuaternion", "Quaternion"],
      ["getObjectByName", "string"],
      ["clone", "boolean"],
    ] as const
  ).map(([name, type]) => ({
    name,
    overloads: [{ parameters: [{ name: "target", type, optional: name === "clone" }] }],
  }));
  const { cases } = buildCases(
    upstream,
    new Map([["Object3D", { name: "Object3D", kind: "class", constructor: [], methods }]]),
  );
  class Wrong extends Object3D {
    override getWorldPosition(output: Vector3) {
      return super.getWorldPosition(output).clone();
    }
    override getWorldScale(output: Vector3) {
      return output.copy(this.scale);
    }
    override getWorldDirection(output: Vector3) {
      return super.getWorldDirection(output).negate();
    }
    override getWorldQuaternion(output: Quaternion) {
      super.getWorldQuaternion(output);
      output.w = 1;
      return output;
    }
    override getObjectByName(name: string) {
      return this.children.find((item) => item.name === name) ?? super.getObjectByName(name);
    }
    override clone(recursive = true): this {
      return super.clone(!recursive);
    }
  }
  class Alias extends Object3D {
    override clone(recursive = true): this {
      const copy = super.clone(recursive);
      copy.userData = { ...this.userData };
      return copy;
    }
  }
  for (const suffix of [
    "getWorldPosition(Vector3)",
    "getWorldDirection(Vector3)",
    "getWorldScale(Vector3)",
    "getWorldQuaternion(Quaternion)",
    "getObjectByName('a')",
    "clone()",
    "clone(false)",
    "clone(true)",
  ]) {
    const id = `Object3D.${suffix}`;
    const selected = cases.filter((c) => c.id === id);
    const outcome = (ctor: typeof Object3D) =>
      runCases(selected, upstream, () => ({ ...upstream, Object3D: ctor })).outcomes[id];
    expect(outcome(Object3D)).toBe("pass");
    expect(outcome(Wrong)).toBe("mismatch");
    if (suffix.startsWith("clone(")) expect(outcome(Alias)).toBe("mismatch");
  }
});

it("checks mesh material input identity and late slot replacement from both sides", () => {
  const upstream = {
    Bone,
    BufferAttribute,
    BufferGeometry,
    BoxGeometry,
    Mesh,
    MeshBasicMaterial,
    MeshStandardMaterial,
    InstancedMesh,
    Raycaster,
    Skeleton,
    SkinnedMesh,
    Vector3,
  };
  class Stale {
    private hits?: import("three").Intersection[];
    private ray: Raycaster;
    constructor(origin: Vector3, direction: Vector3) {
      this.ray = new Raycaster(origin, direction);
    }
    intersectObject(
      object: Object3D,
      recursive?: boolean,
      target?: import("three").Intersection[],
    ) {
      this.hits ??= this.ray.intersectObject(object, recursive, target);
      return this.hits;
    }
  }
  const { cases } = buildCases(upstream, new Map());
  for (const name of ["Mesh", "InstancedMesh", "SkinnedMesh"] as const) {
    const id = `new ${name}(BufferGeometry, Material[]${name === "InstancedMesh" ? ", 1" : ""}) [retained groups]`;
    const selected = cases.filter((test) => test.id === id);
    expect(selected).toHaveLength(1);
    expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
    const stale = runCases(selected, upstream, () => ({ ...upstream, Raycaster: Stale }));
    expect(stale.outcomes[id], id).toBe("mismatch");
    for (const mode of ["drop", "reverse", "snapshot"]) {
      const Candidate = new Proxy(upstream[name], {
        construct(target, args) {
          const slots = args[1];
          if (Array.isArray(slots)) {
            if (mode === "drop") args[1] = slots[0];
            else args[1] = mode === "reverse" ? slots.slice().reverse() : slots.slice();
          }
          return Reflect.construct(target, args);
        },
      });
      const report = runCases(selected, upstream, () => ({ ...upstream, [name]: Candidate }));
      expect(report.outcomes[id], id).toBe("mismatch");
    }
  }
});

it("observes retained morph and group edits on construction, vertex reads and raycasts", () => {
  const upstream = {
    BufferGeometry,
    BufferAttribute,
    BoxGeometry,
    Mesh,
    MeshBasicMaterial,
    MeshStandardMaterial,
    Vector3,
    Raycaster,
  };
  const cases = buildCases(upstream, new Map()).cases.filter(({ id }) =>
    /^(Mesh\.getVertexPosition|Raycaster\.intersectObject).*\[retained /u.test(id),
  );
  expect(cases).toHaveLength(5);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual(
    cases.map(() => "pass"),
  );
  class FirstOnly extends Mesh {
    override updateMorphTargets() {
      super.updateMorphTargets();
      this.morphTargetInfluences?.splice(1);
    }
  }
  class Snapshot extends Mesh {
    override updateMorphTargets() {
      super.updateMorphTargets();
      const morphs = this.geometry.morphAttributes.position;
      if (morphs) this.geometry.morphAttributes.position = morphs.slice();
    }
  }
  class WrongFace extends Raycaster {
    override intersectObject(
      object: Object3D,
      recursive?: boolean,
      target?: import("three").Intersection[],
    ) {
      const hits = super.intersectObject(object, recursive, target);
      for (const hit of hits) if (hit.face) hit.face.materialIndex = 0;
      return hits;
    }
  }
  for (const [id, replacement] of [
    [
      "Mesh.getVertexPosition(0, Vector3) [retained morph push before construction]",
      { Mesh: FirstOnly },
    ],
    ["Mesh.getVertexPosition(0, Vector3) [retained morph replacement]", { Mesh: Snapshot }],
    ["Raycaster.intersectObject(Mesh, false) [retained morph replacement]", { Mesh: Snapshot }],
    ["Raycaster.intersectObject(Mesh, false) [retained indexed groups]", { Raycaster: WrongFace }],
    [
      "Raycaster.intersectObject(Mesh, false) [retained nonindexed groups]",
      { Raycaster: WrongFace },
    ],
  ] as const) {
    const report = runCases(cases, upstream, () => ({ ...upstream, ...replacement }));
    expect(report.outcomes[id], id).toBe("mismatch");
  }
});

it("rejects missing, reordered, rewrapped or geometrically wrong ray hits and ignored recursion", () => {
  const upstream = { Raycaster, Object3D, Vector2, Vector3, Mesh, BoxGeometry, MeshBasicMaterial };
  const methods = ["intersectObject", "intersectObjects"].map((name) => ({
    name,
    overloads: [
      {
        parameters: [
          { name: "object", type: name.endsWith("s") ? "Object3D[]" : "Object3D", optional: false },
          { name: "recursive", type: "boolean", optional: true },
          { name: "target", type: "Intersection[]", optional: true },
        ],
      },
    ],
  }));
  const { cases } = buildCases(
    upstream,
    new Map([["Raycaster", { name: "Raycaster", kind: "class", constructor: [], methods }]]),
  );
  const check = (
    id: string,
    corrupt: (hits: import("three").Intersection[]) => void,
    forceRecursive = false,
  ) => {
    class Wrong {
      private ray = new Raycaster();
      set = this.ray.set.bind(this.ray);
      intersectObject(object: Object3D, recursive = true) {
        const hits = this.ray.intersectObject(object, recursive || forceRecursive);
        corrupt(hits);
        return hits;
      }
      intersectObjects(objects: Object3D[], recursive = true) {
        const hits = this.ray.intersectObjects(objects, recursive || forceRecursive);
        corrupt(hits);
        return hits;
      }
    }
    const selected = cases.filter((one) => one.id === id);
    expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(
      runCases(selected, upstream, () => ({ ...upstream, Raycaster: Wrong })).outcomes[id],
    ).toBe("mismatch");
  };
  check("Raycaster.intersectObject(Object3D)", (hits) => hits.splice(0));
  check("Raycaster.intersectObjects([Object3D], true)", (hits) => hits.reverse());
  check("Raycaster.intersectObject(Object3D, true)", (hits) => {
    for (const hit of hits) hit.object = hit.object.clone();
  });
  check("Raycaster.intersectObjects([Object3D])", (hits) => {
    for (const hit of hits) hit.point.z += 1;
  });
  check("Raycaster.intersectObject(Object3D, false)", () => undefined, true);
  class Replaced extends Raycaster {
    override intersectObject(
      object: Object3D,
      recursive?: boolean,
      target?: import("three").Intersection[],
    ) {
      return super.intersectObject(object, recursive, target).slice();
    }
  }
  class Rewrapped extends Raycaster {
    override intersectObject(
      object: Object3D,
      recursive?: boolean,
      target?: import("three").Intersection[],
    ) {
      if (target?.[0]) target[0] = { ...target[0] };
      return super.intersectObject(object, recursive, target);
    }
  }
  class FirstOnly extends Raycaster {
    override intersectObjects(
      objects: Object3D[],
      recursive?: boolean,
      target?: import("three").Intersection[],
    ) {
      return super.intersectObjects(objects.slice(0, 1), recursive, target);
    }
  }
  class Unsorted extends Raycaster {
    override intersectObjects(
      objects: Object3D[],
      recursive?: boolean,
      target: import("three").Intersection[] = [],
    ) {
      target.push(...super.intersectObjects(objects, recursive));
      return target;
    }
  }
  for (const [id, Candidate] of [
    ["Raycaster.intersectObject(Object3D, true, [])", Replaced],
    ["Raycaster.intersectObject(Object3D, true, seeded target)", Rewrapped],
    ["Raycaster.intersectObjects([Object3D], true, seeded target)", Unsorted],
    ["Raycaster.intersectObjects(root.children, true)", FirstOnly],
    ["Raycaster.intersectObjects([Object3D, Mesh], true, seeded target)", FirstOnly],
    ["Raycaster.intersectObjects([Object3D, Mesh], false, seeded target)", FirstOnly],
  ] as const) {
    const selected = cases.filter((one) => one.id === id);
    expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(
      runCases(selected, upstream, () => ({ ...upstream, Raycaster: Candidate })).outcomes[id],
    ).toBe("mismatch");
  }
});

it("requires exact lookup identity below an invisible parent and invalidation after removal", () => {
  class Miss extends Object3D {
    override getObjectById() {
      return undefined;
    }
  }
  class Stale extends Object3D {
    private saved?: Object3D;
    override getObjectById(id: number) {
      this.saved ??= super.getObjectById(id);
      return this.saved;
    }
  }
  class Different extends Object3D {
    override getObjectById(id: number) {
      return super.getObjectById(id)?.clone();
    }
  }
  const upstream = { Object3D };
  const { cases } = buildCases(upstream, new Map());
  for (const [label, Candidate] of [
    ["self.id", Different],
    ["hiddenLeaf.id", Miss],
    ["detached.id", Stale],
  ] as const) {
    const id = `Object3D.getObjectById(${label})`;
    const group = cases.filter((one) => one.id === id);
    expect(runCases(group, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(runCases(group, upstream, () => ({ Object3D: Candidate })).outcomes[id]).toBe(
      "mismatch",
    );
  }
});

it("rejects constant transition progress and a visible level selected before its threshold", () => {
  const upstream = { LOD, Object3D, PerspectiveCamera };
  const id = "LOD.getTransitionProgress()";
  const cases = buildCases(upstream, new Map()).cases.filter((c) => c.id === id);
  const outcome = (ctor: typeof LOD) =>
    runCases(cases, upstream, () => ({ ...upstream, LOD: ctor })).outcomes[id];
  class Zero extends LOD {
    override getTransitionProgress() {
      return 0;
    }
  }
  class Early extends LOD {
    override getObjectForDistance(distance: number) {
      return this.levels[1]?.object ?? super.getObjectForDistance(distance);
    }
  }
  expect(outcome(LOD)).toBe("pass");
  expect(outcome(Zero)).toBe("mismatch");
  expect(outcome(Early)).toBe("mismatch");
});

it("compares zero-argument group constructors independently of availability probes", () => {
  const upstream = { BundleGroup, ClippingGroup, Group };
  const { cases } = buildCases(upstream, new Map());
  class Disabled extends ClippingGroup {
    override enabled = false;
  }
  class Dynamic extends BundleGroup {
    override static = false;
  }
  for (const [name, wrong] of [
    ["ClippingGroup", Disabled],
    ["BundleGroup", Dynamic],
  ] as const) {
    const id = `new ${name}()`;
    const selected = cases.filter((test) => test.id === id);
    expect(selected).toHaveLength(1);
    expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
    const mismatch = runCases(selected, upstream, () => ({ ...upstream, [name]: wrong }));
    expect(mismatch.probes[name]).toBe("pass");
    expect(mismatch.outcomes[id]).toBe("mismatch");
    const blocked = runCases(selected, upstream, () => ({ Group }));
    expect(blocked.probes[name]).toBe("class");
    expect(blocked.outcomes[id]).toBe("class-blocked");
    expect(blocked.gaps.map((gap) => gap.id)).toEqual([id]);
  }
});

it("observes nullable material clipping arrays and independently copied plane normals", () => {
  const upstream = { MeshBasicMaterial, Plane };
  const ids = [
    "MeshBasicMaterial.clippingPlanes = Plane[]",
    "MeshBasicMaterial.clippingPlanes = null",
    "MeshBasicMaterial.clone() [retained clipping planes]",
    "MeshBasicMaterial.copy(MeshBasicMaterial) [retained clipping planes]",
  ];
  const cases = buildCases(upstream, new Map()).cases.filter(({ id }) => ids.includes(id));
  expect(cases).toHaveLength(ids.length);
  class WrongAssignment extends MeshBasicMaterial {
    constructor() {
      super();
      let stored: Plane[] | null = null;
      Object.defineProperty(this, "clippingPlanes", {
        enumerable: true,
        get: () => stored,
        set: (input: Plane[] | null) => {
          stored = input?.slice() ?? [];
        },
      });
    }
  }
  class Shallow extends MeshBasicMaterial {
    override copy(source: MeshBasicMaterial) {
      super.copy(source);
      this.clippingPlanes = source.clippingPlanes?.slice() ?? null;
      return this;
    }
  }
  const good = runCases(cases, upstream, () => upstream);
  for (const id of ids) {
    const candidate = id.includes(" = ") ? WrongAssignment : Shallow;
    const bad = runCases(
      cases.filter((row) => row.id === id),
      upstream,
      () => ({ ...upstream, MeshBasicMaterial: candidate }),
    );
    expect(good.outcomes[id], id).toBe("pass");
    expect(bad.outcomes[id], id).toBe("mismatch");
  }
});

it("distinguishes sparse clipping assignment from copies and in-place hole filling", () => {
  const upstream = { ClippingGroup, Plane };
  const id = "ClippingGroup.clippingPlanes = Array<Plane> [sparse]";
  const cases = buildCases(upstream, new Map()).cases.filter((one) => one.id === id);
  expect(cases).toHaveLength(1);
  expect(runCases(cases, upstream, () => upstream).outcomes[id]).toBe("pass");
  for (const copy of [false, true]) {
    class Wrong extends ClippingGroup {
      constructor() {
        super();
        let planes: Plane[] = [];
        Object.defineProperty(this, "clippingPlanes", {
          get: () => planes,
          set(value: Plane[]) {
            planes = copy ? value.slice() : value;
            if (!copy)
              for (let i = 0; i < planes.length; ++i) if (!(i in planes)) planes[i] = new Plane();
          },
        });
      }
    }
    expect(
      runCases(cases, upstream, () => ({ ...upstream, ClippingGroup: Wrong })).outcomes[id],
    ).toBe("mismatch");
  }
});

it("keeps ClippingGroup settings on copy and resets them on new graph clones", () => {
  const upstream = { ClippingGroup, Frustum, Group, Plane };
  const { cases } = buildCases(upstream, new Map());
  class Wrong extends ClippingGroup {
    override copy(source: ClippingGroup, recursive?: boolean) {
      super.copy(source, recursive);
      this.enabled = source.enabled;
      this.clippingPlanes = source.clippingPlanes;
      return this;
    }
  }
  class CopiesIntersection extends ClippingGroup {
    override copy(source: ClippingGroup, recursive?: boolean) {
      super.copy(source, recursive);
      this.clipIntersection = source.clipIntersection;
      return this;
    }
  }
  class SwapsPlanes extends ClippingGroup {
    override copy(source: ClippingGroup, recursive?: boolean) {
      super.copy(source, recursive);
      this.clippingPlanes.reverse();
      return this;
    }
  }
  class CopiesPlanes extends ClippingGroup {
    constructor() {
      super();
      let planes: Plane[] = [];
      Object.defineProperty(this, "clippingPlanes", {
        get: () => planes.slice(),
        set: (value: Plane[]) => {
          planes = value;
        },
      });
    }
  }
  for (const [id, wrong] of [
    ["ClippingGroup.copy(ClippingGroup) [planes]", Wrong],
    ["ClippingGroup.copy(ClippingGroup) [planes]", CopiesIntersection],
    ["ClippingGroup.copy(ClippingGroup) [planes]", SwapsPlanes],
    ["ClippingGroup.clone() [planes]", Wrong],
    ["ClippingGroup.clippingPlanes (read)", CopiesPlanes],
  ] as const) {
    const group = cases.filter((one) => one.id === id);
    expect(runCases(group, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(
      runCases(group, upstream, () => ({ ...upstream, ClippingGroup: wrong })).outcomes[id],
    ).toBe("mismatch");
  }
});

it("checks LOD ties, duplicate objects, omitted distance and retained level records", () => {
  class Deduplicate extends LOD {
    override addLevel(object: Object3D, distance?: number, hysteresis?: number) {
      if (this.levels.some((level) => level.object === object)) return this;
      return super.addLevel(object, distance, hysteresis);
    }
  }
  class WrongDefault extends LOD {
    override addLevel(object: Object3D, distance = 7, hysteresis?: number) {
      return super.addLevel(object, distance, hysteresis);
    }
  }
  class Unstable extends LOD {
    override addLevel(object: Object3D, distance?: number, hysteresis?: number) {
      super.addLevel(object, distance, hysteresis);
      if (this.levels.length === 3) this.levels.reverse();
      return this;
    }
  }
  class ReplaceRecord extends LOD {
    override addLevel(object: Object3D, distance?: number, hysteresis?: number) {
      super.addLevel(object, distance, hysteresis);
      this.levels.splice(0, this.levels.length, ...this.levels.map((level) => ({ ...level })));
      return this;
    }
  }
  const upstream = { Object3D, LOD };
  const { cases } = buildCases(upstream, new Map());
  for (const [suffix, Candidate] of [
    ["1, 0.25) [repeated object]", Deduplicate],
    ["-1, 0.25)", Unstable],
    ["undefined, 0.25)", WrongDefault],
    ["0, 0.25) [retained levels]", ReplaceRecord],
  ] as const) {
    const id = `LOD.addLevel(Object3D, ${suffix}`;
    const group = cases.filter((one) => one.id === id);
    expect(runCases(group, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(runCases(group, upstream, () => ({ ...upstream, LOD: Candidate })).outcomes[id]).toBe(
      "mismatch",
    );
  }
});

it("detects stale LOD selection after edits and removal callbacks before level erasure", () => {
  class Stale extends LOD {
    override getObjectForDistance() {
      return this.levels[1]?.object ?? null;
    }
  }
  class Late extends LOD {
    override removeLevel(distance: number) {
      const index = this.levels.findIndex((level) => level.distance === distance);
      const level = this.levels[index];
      if (!level) return false;
      this.remove(level.object);
      this.levels.splice(index, 1);
      return true;
    }
  }
  const upstream = { Object3D, LOD };
  const { cases } = buildCases(upstream, new Map());
  for (const [id, Candidate] of [
    ["LOD.getObjectForDistance(6) [edited level]", Stale],
    ["LOD.removeLevel(4) [listener]", Late],
  ] as const) {
    const group = cases.filter((one) => one.id === id);
    expect(runCases(group, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(runCases(group, upstream, () => ({ ...upstream, LOD: Candidate })).outcomes[id]).toBe(
      "mismatch",
    );
  }
});

it("requires Sprite.raycast to update a retained model-view matrix on hits and misses", () => {
  const upstream = { Raycaster, Sprite, SpriteMaterial, PerspectiveCamera, Vector3 };
  const { cases } = buildCases(upstream, new Map());
  for (const kind of ["hit", "miss"]) {
    const id = `Sprite.raycast(Raycaster, hits) [modelView ${kind}]`;
    const probe = cases.filter((test) => test.id === id);
    class Stale extends Sprite {
      raycast(ray: Raycaster, hits: import("three").Intersection[]) {
        const prior = this.modelViewMatrix.clone();
        (Sprite.prototype as Stale).raycast.call(this, ray, hits);
        this.modelViewMatrix.copy(prior);
      }
    }
    expect(runCases(probe, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(runCases(probe, upstream, () => ({ ...upstream, Sprite: Stale })).outcomes[id]).toBe(
      "mismatch",
    );
  }
});

it("requires reparenting, return identity and preserved world transforms", () => {
  class NoOp extends Object3D {
    override add() {
      return this;
    }
  }
  class WrongReturn extends Object3D {
    override add(...children: Object3D[]) {
      super.add(...children);
      return new WrongReturn() as this;
    }
  }
  class StaleAttach extends Object3D {
    override attach(child: Object3D) {
      const stale = child.matrixWorld.clone();
      super.attach(child);
      child.matrixWorld.copy(stale);
      return this;
    }
  }
  class WrongAttach extends Object3D {
    override attach(child: Object3D) {
      return this.add(child);
    }
  }
  const upstream = { Object3D };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "Object3D",
        {
          name: "Object3D",
          kind: "class",
          constructor: [],
          methods: ["add", "attach"].map((name) => ({
            name,
            overloads: [{ parameters: [{ name: "child", type: "Object3D", optional: false }] }],
          })),
        },
      ],
    ]),
  );
  for (const [method, cls] of [
    ["add", NoOp],
    ["add", WrongReturn],
    ["attach", WrongAttach],
    ["attach", StaleAttach],
  ] as const) {
    const id = `Object3D.${method}(Object3D)`;
    const group = cases.filter((one) => one.id === id);
    expect(runCases(group, upstream, () => ({ Object3D: cls })).outcomes[id]).toBe("mismatch");
    expect(runCases(group, upstream, () => upstream).outcomes[id]).toBe("pass");
  }
});

it("observes polar and vector components, argument writes, clone identity and pole clamping", () => {
  const upstream = { Cylindrical, Spherical, Vector2, Vector3, Vector4, Matrix4 };
  const parameter = (type: string, i: number) => ({ name: `v${i}`, type, optional: false });
  const method = (name: string, ...types: string[]) => ({
    name,
    overloads: [{ parameters: types.map(parameter) }],
  });
  const entry = (name: string, count: number, ...methods: ReturnType<typeof method>[]) => ({
    name,
    kind: "class",
    constructor: Array<string>(count).fill("number").map(parameter),
    methods,
  });
  const catalog = [
    entry("Cylindrical", 3, method("copy", "Cylindrical"), method("setFromVector3", "Vector3")),
    entry(
      "Spherical",
      3,
      method("clone"),
      method("makeSafe"),
      method("setFromCartesianCoords", "number", "number", "number"),
    ),
    entry(
      "Vector2",
      2,
      method("rotateAround", "Vector2Like", "number"),
      method("setComponent", "integer", "number"),
    ),
    entry(
      "Vector3",
      0,
      method("setFromSpherical", "Spherical"),
      method("setFromCylindrical", "Cylindrical"),
    ),
    entry(
      "Vector4",
      0,
      method("divideScalar", "number"),
      method("setAxisAngleFromRotationMatrix", "Matrix4"),
    ),
  ];
  const { cases } = buildCases(upstream, new Map(catalog.map((row) => [row.name, row])));
  class WrongCylinder extends Cylindrical {
    constructor(radius = 1, theta = 0, y = 0) {
      super(radius, theta, Math.trunc(y));
    }
    override copy(other: Cylindrical) {
      super.copy(other);
      other.theta += 1;
      return this;
    }
    override setFromVector3(v: Vector3) {
      super.setFromVector3(v);
      v.z = 17;
      return this;
    }
  }
  class WrongSphere extends Spherical {
    constructor(radius = 1, phi = 0, theta = 0) {
      super(radius, phi, Math.min(theta, 1));
    }
    override clone() {
      return this;
    }
    override makeSafe() {
      return this;
    }
    override setFromCartesianCoords() {
      return this;
    }
  }
  class Wrong2 extends Vector2 {
    constructor(x = 0, y = 0) {
      super(x, Math.trunc(y));
    }
    override setComponent() {
      return this;
    }
    override rotateAround() {
      return this;
    }
  }
  class Wrong3 extends Vector3 {
    override setFromSpherical() {
      return this;
    }
    override setFromCylindrical() {
      return this;
    }
  }
  class Wrong4 extends Vector4 {
    override divideScalar() {
      return this;
    }
    override setAxisAngleFromRotationMatrix() {
      return this;
    }
  }
  const ids = [
    "new Cylindrical(1, 1, 2.5)",
    "new Spherical(1, 1, 2.5)",
    "new Vector2(1, 2.5)",
    "Cylindrical.copy(Cylindrical)",
    "Cylindrical.setFromVector3(Vector3)",
    "Spherical.clone() [populated]",
    "Spherical.makeSafe()",
    "Spherical.makeSafe() [populated]",
    "Spherical.setFromCartesianCoords(1, 1, 1)",
    "Vector2.rotateAround({x,y}, 1) [populated]",
    "Vector2.setComponent(2, 1) [populated]",
    "Vector3.setFromCylindrical(Cylindrical)",
    "Vector3.setFromSpherical(Spherical)",
    "Vector4.divideScalar(0) [populated]",
    "Vector4.setAxisAngleFromRotationMatrix(Matrix4) [populated]",
  ];
  const selected = cases.filter(({ id }) => ids.includes(id));
  expect(selected).toHaveLength(ids.length);
  const good = runCases(selected, upstream, () => upstream);
  const bad = runCases(selected, upstream, () => ({
    ...upstream,
    Cylindrical: WrongCylinder,
    Spherical: WrongSphere,
    Vector2: Wrong2,
    Vector3: Wrong3,
    Vector4: Wrong4,
  }));
  for (const id of ids) {
    expect(good.outcomes[id], id).toBe("pass");
    expect(bad.outcomes[id], id).toBe("mismatch");
  }
});

it("checks matrix results, retained elements, output arguments and nonfinite entries", () => {
  const method = (name: string, ...types: string[]) => ({
    name,
    overloads: [
      {
        parameters: types.map((type, index) => ({ name: `v${index}`, type, optional: false })),
      },
    ],
  });
  const upstream = { Matrix3, Matrix4, Vector3 };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "Matrix3",
        {
          name: "Matrix3",
          kind: "class",
          constructor: [],
          methods: [method("transposeIntoArray", "number[]")],
        },
      ],
      [
        "Matrix4",
        {
          name: "Matrix4",
          kind: "class",
          constructor: [],
          methods: [
            method("multiply", "Matrix4"),
            method("extractBasis", "Vector3", "Vector3", "Vector3"),
            method("makePerspective", ...Array<string>(6).fill("number")),
            method("fromArray", "number[]", "number"),
          ],
        },
      ],
      [
        "Vector3",
        {
          name: "Vector3",
          kind: "class",
          constructor: [{ name: "x", type: "number", optional: true }],
          methods: [method("applyMatrix4", "Matrix4"), method("divideScalar", "number")],
        },
      ],
    ]),
  );
  class WrongMatrix extends Matrix4 {
    override multiply(m: Matrix4) {
      return this.premultiply(m);
    }
    override extractBasis() {
      return this;
    }
    override makePerspective(...args: Parameters<Matrix4["makePerspective"]>) {
      super.makePerspective(...args);
      this.elements[0] = Number.NaN;
      return this;
    }
    override fromArray(...args: Parameters<Matrix4["fromArray"]>) {
      super.fromArray(...args);
      this.elements[15] = Number.NaN;
      return this;
    }
    override identity() {
      this.elements = new Matrix4().elements;
      return this;
    }
  }
  class WrongOutput extends Matrix3 {
    override transposeIntoArray(output: number[]) {
      super.transposeIntoArray(output);
      output[15] = -7;
      return this;
    }
  }
  class WrongVector extends Vector3 {
    constructor() {
      super(0, 0, 0);
    }
    override applyMatrix4(matrix: Matrix4) {
      super.applyMatrix4(matrix);
      matrix.elements[15] = -1;
      return this;
    }
    override divideScalar() {
      return this;
    }
  }
  const ids = [
    "Matrix3.transposeIntoArray(number[16]) [populated]",
    "Matrix4.identity() [populated]",
    "Matrix4.elements (read)",
    "Matrix4.multiply(Matrix4) [populated]",
    "Matrix4.extractBasis(Vector3, Vector3, Vector3) [populated]",
    "Matrix4.makePerspective(1, 1, 1, 1, 1, 1)",
    "Matrix4.makePerspective(-3, 4, 2, -5, 0.25, 100)",
    "Matrix4.fromArray(number[16], 1)",
    "Vector3.applyMatrix4(Matrix4) [populated]",
    "Vector3.divideScalar(0) [populated]",
    "new Vector3(2.5)",
  ];
  const selected = cases.filter(({ id }) => ids.includes(id));
  expect(selected).toHaveLength(ids.length);
  expect(Object.values(runCases(selected, upstream, () => upstream).outcomes)).toEqual(
    ids.map(() => "pass"),
  );
  const wrong = runCases(selected, upstream, () => ({
    Matrix3: WrongOutput,
    Matrix4: WrongMatrix,
    Vector3: WrongVector,
  }));
  for (const id of ids) expect(wrong.outcomes[id]).toBe("mismatch");
});

it("requires both camera transforms in populated Vector3 projections", () => {
  const upstream = { Vector3, PerspectiveCamera, OrthographicCamera };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "Vector3",
        {
          name: "Vector3",
          kind: "class",
          constructor: [],
          methods: ["project", "unproject"].map((name) => ({
            name,
            overloads: [{ parameters: [{ name: "camera", type: "Camera", optional: false }] }],
          })),
        },
      ],
    ]),
  );
  class ProjectionOnly extends Vector3 {
    override project(camera: import("three").Camera) {
      return this.applyMatrix4(camera.projectionMatrix);
    }
    override unproject(camera: import("three").Camera) {
      return this.applyMatrix4(camera.projectionMatrixInverse);
    }
  }
  const selected = cases.filter(({ id }) =>
    /^Vector3\.(un)?project\((Perspective|Orthographic)Camera\)( \[populated\])?$/u.test(id),
  );
  expect(selected).toHaveLength(8);
  const correct = runCases(selected, upstream, () => upstream);
  const wrong = runCases(selected, upstream, () => ({ ...upstream, Vector3: ProjectionOnly }));
  for (const { id } of selected) {
    expect(correct.outcomes[id]).toBe("pass");
    expect(wrong.outcomes[id]).toBe(id.endsWith("[populated]") ? "mismatch" : "pass");
  }
});

it("reads distinct buffer rows and rejects recycled vector results", () => {
  const upstream = { Vector3, BufferAttribute };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "Vector3",
        {
          name: "Vector3",
          kind: "class",
          constructor: [],
          methods: [
            {
              name: "fromBufferAttribute",
              overloads: [
                {
                  parameters: [
                    { name: "attribute", type: "BufferAttribute", optional: false },
                    { name: "index", type: "number", optional: false },
                  ],
                },
              ],
            },
            { name: "toArray", overloads: [{ parameters: [] }] },
            { name: "clone", overloads: [{ parameters: [] }] },
          ],
        },
      ],
    ]),
  );
  const rows = cases.filter(({ id }) => id.startsWith("Vector3.fromBufferAttribute("));
  expect(rows).toHaveLength(6);
  expect(Object.values(runCases(rows, upstream, () => upstream).outcomes)).toEqual(
    rows.map(() => "pass"),
  );
  type Attribute = Parameters<Vector3["fromBufferAttribute"]>[0];
  class NoOp extends Vector3 {
    override fromBufferAttribute() {
      return this;
    }
  }
  class WrongRow extends Vector3 {
    override fromBufferAttribute(a: Attribute, i: number) {
      return super.fromBufferAttribute(a, i + 1);
    }
  }
  class WrongReturn extends Vector3 {
    override fromBufferAttribute(a: Attribute, i: number) {
      super.fromBufferAttribute(a, i);
      return undefined as unknown as this;
    }
  }
  class Dirty extends Vector3 {
    override fromBufferAttribute(a: Attribute, i: number) {
      super.fromBufferAttribute(a, i);
      a.needsUpdate = true;
      return this;
    }
  }
  class Replaced extends Vector3 {
    override fromBufferAttribute(a: Attribute, i: number) {
      super.fromBufferAttribute(a, i);
      Object.defineProperty(a, "array", { value: a.array.slice() });
      return this;
    }
  }
  const populated = rows.filter(({ id }) => id.endsWith(" [populated]"));
  expect(populated).toHaveLength(3);
  for (const candidate of [NoOp, WrongRow, WrongReturn, Dirty, Replaced]) {
    const wrong = runCases(populated, upstream, () => ({ ...upstream, Vector3: candidate }));
    for (const { id } of populated) expect(wrong.outcomes[id]).toBe("mismatch");
  }
  class Cached extends Vector3 {
    private previous?: this;
    constructor() {
      super();
      const scratch: number[] = [];
      Object.defineProperty(this, "toArray", { value: () => super.toArray(scratch) });
    }
    override clone(): this {
      this.previous ??= new Cached() as this;
      return this.previous.copy(this);
    }
  }
  for (const method of ["toArray", "clone"]) {
    const id = `Vector3.${method}() [populated]`;
    const probe = cases.filter((c) => c.id === id);
    expect(runCases(probe, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(runCases(probe, upstream, () => ({ ...upstream, Vector3: Cached })).outcomes[id]).toBe(
      "mismatch",
    );
  }
});

it("checks vector arithmetic, receiver identity and untouched operands", () => {
  class NoOp extends Vector3 {
    override add() {
      return this;
    }
  }
  class Copy extends Vector3 {
    override add(v: Vector3) {
      return super.add(v).clone() as this;
    }
  }
  class Corrupt extends Vector3 {
    override add(v: Vector3) {
      super.add(v);
      v.x = -77;
      return this;
    }
  }
  class Replace extends Vector3 {
    override add(v: Vector3) {
      return this.copy(v);
    }
  }
  const upstream = { Vector3 };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "Vector3",
        {
          name: "Vector3",
          kind: "class",
          constructor: [],
          methods: [
            {
              name: "add",
              overloads: [{ parameters: [{ name: "v", type: "Vector3Like", optional: false }] }],
            },
          ],
        },
      ],
    ]),
  );
  const selected = cases.filter((one) => one.id.startsWith("Vector3.add("));
  for (const shape of ["Vector3", "{x,y,z}"]) {
    const id = `Vector3.add(${shape})`;
    for (const impl of [NoOp, Copy, Corrupt, Replace]) {
      const result = runCases(selected, upstream, () => ({ Vector3: impl }));
      expect(result.outcomes[`${id} [populated]`]).toBe("mismatch");
      if (impl !== Replace) expect(result.outcomes[id]).toBe("mismatch");
    }
    const { outcomes } = runCases(selected, upstream, () => upstream);
    expect(outcomes[id]).toBe("pass");
    expect(outcomes[`${id} [populated]`]).toBe("pass");
  }
});

it("distinguishes degenerate vector arithmetic from general inputs", () => {
  class Broken extends Vector3 {
    override subVectors() {
      return this.setScalar(0);
    }
    override crossVectors() {
      return this.setScalar(0);
    }
    override lerpVectors(a: Vector3, b: Vector3, t: number) {
      return this.copy(t === 1 ? b : a);
    }
    override clamp(a: Vector3) {
      return this.copy(a);
    }
    override reflect(n: Vector3) {
      return n.length() === 1 ? this : super.reflect(n);
    }
  }
  const upstream = { Vector3 };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "Vector3",
        {
          name: "Vector3",
          kind: "class",
          constructor: [],
          methods: ["subVectors", "crossVectors", "clamp", "lerpVectors", "reflect"].map(
            (name) => ({
              name,
              overloads: [
                {
                  parameters: (name === "reflect"
                    ? ["Vector3"]
                    : name === "lerpVectors"
                      ? ["Vector3", "Vector3", "number"]
                      : ["Vector3", "Vector3"]
                  ).map((type, i) => ({ name: String(i), type, optional: false })),
                },
              ],
            }),
          ),
        },
      ],
    ]),
  );
  const ids = [
    "subVectors(Vector3, Vector3)",
    "crossVectors(Vector3, Vector3)",
    "clamp(Vector3, Vector3)",
    "lerpVectors(Vector3, Vector3, 0.25)",
    "reflect(Vector3)",
  ].map((s) => `Vector3.${s} [populated]`);
  const selected = cases.filter((one) => ids.includes(one.id));
  const bad = runCases(selected, upstream, () => ({ Vector3: Broken })).outcomes;
  const good = runCases(selected, upstream, () => upstream).outcomes;
  for (const id of ids) {
    expect(bad[id], id).toBe("mismatch");
    expect(good[id], id).toBe("pass");
  }
});

it("requires local-axis displacement and in-place coordinate conversion", () => {
  class WorldAxis extends Object3D {
    override translateX(distance: number) {
      this.position.x += distance;
      return this;
    }
  }
  class WrongPoint extends Object3D {
    override localToWorld(v: Vector3) {
      return super.localToWorld(v.copy(this.position));
    }
  }
  class StaleParent extends Object3D {
    override localToWorld(v: Vector3) {
      super.localToWorld(v);
      this.parent?.matrixWorld.identity();
      return v;
    }
  }
  class Copy extends Object3D {
    override localToWorld(v: Vector3) {
      return super.localToWorld(v.clone());
    }
  }
  const upstream = { Object3D, Vector3 };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "Object3D",
        {
          name: "Object3D",
          kind: "class",
          constructor: [],
          methods: [
            ["translateX", "number"],
            ["localToWorld", "Vector3"],
          ].map(([name, type]) => ({
            name: name ?? "",
            overloads: [{ parameters: [{ name: "value", type: type ?? "", optional: false }] }],
          })),
        },
      ],
    ]),
  );
  for (const [id, cls] of [
    ["Object3D.translateX(1)", WorldAxis],
    ["Object3D.localToWorld(Vector3)", Copy],
    ["Object3D.localToWorld(Vector3)", WrongPoint],
    ["Object3D.localToWorld(Vector3)", StaleParent],
  ] as const) {
    const group = cases.filter((one) => one.id === id);
    expect(runCases(group, upstream, () => ({ ...upstream, Object3D: cls })).outcomes[id]).toBe(
      "mismatch",
    );
    expect(runCases(group, upstream, () => upstream).outcomes[id]).toBe("pass");
  }
});

it("distinguishes retained layer masks from snapshots and shared slots", () => {
  const upstream = { Object3D, Raycaster, Layers };
  const { cases } = buildCases(upstream, new Map());
  for (const [name, Base] of [
    ["Object3D", Object3D],
    ["Raycaster", Raycaster],
  ] as const) {
    const id = `${name}.layers (read)`;
    const single = cases.filter((c) => c.id === id);
    expect(single).toHaveLength(1);
    expect(runCases(single, upstream, () => upstream).outcomes[id]).toBe("pass");
    for (const shared of [true, false]) {
      const layer = new Layers();
      const Candidate = new Proxy(Base, {
        construct(target, args) {
          const node = Reflect.construct(target, args);
          Object.defineProperty(node, "layers", { get: () => (shared ? layer : new Layers()) });
          return node;
        },
      });
      expect(
        runCases(single, upstream, () => ({ ...upstream, [name]: Candidate })).outcomes[id],
      ).toBe("mismatch");
    }
  }
});

it("checks four-lane and Euler constructors for defaults, order and fresh typed instances", () => {
  const upstream = { Quaternion, Vector4, Euler };
  const catalog = new Map(
    Object.keys(upstream).map(
      (name) =>
        [
          name,
          {
            name,
            kind: "class",
            constructor: ["x", "y", "z", name === "Euler" ? "order" : "w"].map((key) => ({
              name: key,
              type: key === "order" ? "EulerOrder" : "number",
              optional: true,
            })),
          },
        ] as const,
    ),
  );
  const cases = buildCases(upstream, catalog).cases.filter(({ id }) =>
    /^new (Quaternion|Vector4|Euler)\(/u.test(id),
  );
  expect(cases).toHaveLength(78);
  const baseline = runCases(cases, upstream, () => upstream);
  for (const { id } of cases) expect(baseline.outcomes[id], id).toBe("pass");
  const shared = new Quaternion();
  const Shared = new Proxy(Quaternion, { construct: () => shared });
  class Swapped extends Vector4 {
    constructor(x?: number, y?: number, z?: number, w?: number) {
      super(y, x, z, w);
    }
  }
  class ZeroW extends Quaternion {
    constructor(x?: number, y?: number, z?: number, w = 0) {
      super(x, y, z, w);
    }
  }
  class WrongOrder extends Euler {
    constructor(x?: number, y?: number, z?: number) {
      super(x, y, z, "XYZ");
    }
  }
  class Untyped extends Euler {
    constructor(...args: ConstructorParameters<typeof Euler>) {
      super(...args);
      Object.setPrototypeOf(this, Euler.prototype);
    }
  }
  for (const [id, replacement] of [
    ["new Quaternion()", { Quaternion: Shared }],
    ["new Quaternion(1, 1, 1)", { Quaternion: ZeroW }],
    ["new Vector4(2.5, 1, 1, 1)", { Vector4: Swapped }],
    ["new Euler(1, 1, 1, 'ZYX')", { Euler: WrongOrder }],
    ["new Euler()", { Euler: Untyped }],
  ] as const) {
    const selected = cases.filter((test) => test.id === id);
    expect(
      runCases(selected, upstream, () => ({ ...upstream, ...replacement })).outcomes[id],
      id,
    ).toBe("mismatch");
  }
});

it("checks retained orientation members, bidirectional updates and independent clone callbacks", () => {
  const upstream = { Object3D, Euler, Quaternion };
  const selected = buildCases(upstream, new Map()).cases.filter(({ id }) =>
    /^Object3D\.(rotation|quaternion) \(read\)$/u.test(id),
  );
  expect(selected).toHaveLength(2);
  const outcomes = (candidate: typeof Object3D) =>
    Object.values(
      runCases(selected, upstream, () => ({ ...upstream, Object3D: candidate })).outcomes,
    );
  expect(outcomes(Object3D)).toEqual(["pass", "pass"]);
  for (const key of ["rotation", "quaternion"] as const) {
    class Snapshot extends Object3D {
      constructor() {
        super();
        const member = this[key];
        Object.defineProperty(this, key, { get: () => member.clone() });
      }
    }
    class Disconnected extends Object3D {
      constructor() {
        super();
        Object.defineProperty(this, key, { value: this[key].clone() });
      }
    }
    class Aliased extends Object3D {
      override clone(recursive = true): this {
        const copy = super.clone(recursive);
        Object.defineProperty(copy, key, { value: this[key] });
        return copy;
      }
    }
    for (const wrong of [Snapshot, Disconnected, Aliased])
      expect(outcomes(wrong)).toEqual(["mismatch", "mismatch"]);
  }
});

it("detects postmultiplication where applyQuaternion premultiplies", () => {
  class Wrong extends Object3D {
    override applyQuaternion(q: Quaternion) {
      this.quaternion.multiply(q);
      return this;
    }
  }
  const upstream = { Object3D, Quaternion };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "Object3D",
        {
          name: "Object3D",
          kind: "class",
          constructor: [],
          methods: [
            {
              name: "applyQuaternion",
              overloads: [{ parameters: [{ name: "q", type: "Quaternion", optional: false }] }],
            },
          ],
        },
      ],
    ]),
  );
  const group = cases.filter((c) => c.id.startsWith("Object3D.applyQuaternion("));
  const { outcomes } = runCases(group, upstream, () => ({ ...upstream, Object3D: Wrong }));
  expect(outcomes["Object3D.applyQuaternion(Quaternion)"]).toBe("pass");
  expect(outcomes["Object3D.applyQuaternion(rotated Quaternion)"]).toBe("mismatch");
});

it("observes precise Box3 vertices, retained bounds and return identity", () => {
  const upstream = {
    Box3,
    Mesh,
    BoxGeometry,
    MeshStandardMaterial,
    MeshBasicMaterial,
    Line,
    LineBasicMaterial,
    BufferGeometry,
    Float32BufferAttribute,
    Object3D,
  };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "Box3",
        {
          name: "Box3",
          kind: "class",
          constructor: [],
          methods: ["expandByObject", "setFromObject"].map((name) => ({
            name,
            overloads: [
              {
                parameters: [
                  { name: "object", type: "Object3D", optional: false },
                  { name: "precise", type: "boolean", optional: true },
                ],
              },
            ],
          })),
        },
      ],
    ]),
  );
  class Conservative extends Box3 {
    override setFromObject(object: Object3D) {
      return super.setFromObject(object, false);
    }
  }
  class Reset extends Box3 {
    override expandByObject(object: Object3D, precise?: boolean) {
      this.makeEmpty();
      return super.expandByObject(object, precise);
    }
  }
  class Detached extends Box3 {
    override setFromObject(object: Object3D, precise?: boolean): this {
      super.setFromObject(object, precise);
      return new Box3().copy(this) as this;
    }
  }
  class MorphedLine extends Box3 {
    override setFromObject(object: Object3D, precise?: boolean) {
      if (object instanceof Line) {
        const mesh = new Mesh(object.geometry, new MeshBasicMaterial());
        mesh.morphTargetInfluences = object.morphTargetInfluences;
        Object.assign(object, {
          isMesh: true,
          getVertexPosition: mesh.getVertexPosition.bind(mesh),
        });
      }
      return super.setFromObject(object, precise);
    }
  }
  for (const [id, wrong] of [
    ["Box3.setFromObject(Mesh, true)", Conservative],
    ["Box3.expandByObject(Object3D, false)", Reset],
    ["Box3.setFromObject(Object3D)", Detached],
    ["Box3.setFromObject(Line, true)", MorphedLine],
  ] as const) {
    const group = cases.filter((one) => one.id === id);
    expect(runCases(group, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(runCases(group, upstream, () => ({ ...upstream, Box3: wrong })).outcomes[id]).toBe(
      "mismatch",
    );
  }
});

it("checks retained geometry attributes, populated lookups, replacement and removal", () => {
  const upstream = { BufferGeometry, BufferAttribute };
  const methods = ["getAttribute", "setAttribute", "deleteAttribute"].map((name) => ({
    name,
    overloads: [
      {
        parameters: [
          { name: "name", type: "string", optional: false },
          ...(name === "setAttribute"
            ? [{ name: "attribute", type: "BufferAttribute", optional: false }]
            : []),
        ],
      },
    ],
  }));
  const { cases } = buildCases(
    upstream,
    new Map([
      ["BufferGeometry", { name: "BufferGeometry", kind: "class", constructor: [], methods }],
    ]),
  );
  class MissingNull extends BufferGeometry {
    constructor() {
      super();
      Object.defineProperty(this, "getAttribute", {
        value: (name: string) => this.attributes[name] ?? null,
      });
    }
  }
  class WrongReturn extends BufferGeometry {
    constructor() {
      super();
      Object.defineProperty(this, "setAttribute", {
        value: (name: string, value: BufferAttribute) => {
          this.attributes[name] = value;
          return value;
        },
      });
    }
  }
  class IgnoreDeletes extends BufferGeometry {
    override deleteAttribute() {
      return this;
    }
  }
  class Snapshot extends BufferGeometry {
    constructor() {
      super();
      const slots = this.attributes;
      Object.defineProperty(this, "attributes", { get: () => ({ ...slots }) });
    }
  }
  class CopyOnRead extends BufferGeometry {
    constructor() {
      super();
      Object.defineProperty(this, "getAttribute", {
        value: (name: string) => this.attributes[name]?.clone(),
      });
    }
  }
  for (const [suffix, wrong] of [
    ["getAttribute('a')", MissingNull],
    ["getAttribute('a')", CopyOnRead],
    ["setAttribute('a', BufferAttribute)", WrongReturn],
    ["deleteAttribute('a')", IgnoreDeletes],
    ["attributes (read)", Snapshot],
  ] as const) {
    const id = `BufferGeometry.${suffix}`;
    const selected = cases.filter((one) => one.id === id);
    expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(
      runCases(selected, upstream, () => ({ ...upstream, BufferGeometry: wrong })).outcomes[id],
    ).toBe("mismatch");
  }
});

it("checks geometry group identity, generated draws and detached lists after clearing", () => {
  const upstream = { BufferGeometry, BoxGeometry };
  const cases = buildCases(upstream, new Map()).cases.filter((one) =>
    one.id.endsWith(".groups (read)"),
  );
  expect(cases).toHaveLength(2);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual(
    cases.map(() => "pass"),
  );
  class Snapshots extends BufferGeometry {
    constructor() {
      super();
      let draws = this.groups;
      Object.defineProperty(this, "groups", {
        get: () => draws.slice(),
        set: (next) => {
          draws = next;
        },
      });
    }
  }
  class ErasesHeld extends BufferGeometry {
    override clearGroups() {
      this.groups.length = 0;
      super.clearGroups();
    }
  }
  class WrongDefault extends BufferGeometry {
    override addGroup(start: number, count: number, materialIndex = 5) {
      super.addGroup(start, count, materialIndex);
    }
  }
  class ChangedBox extends BoxGeometry {
    constructor() {
      super();
      const first = this.groups[0];
      if (first) first.materialIndex = 9;
    }
  }
  for (const impl of [Snapshots, ErasesHeld, WrongDefault]) {
    const result = runCases(cases, upstream, () => ({ ...upstream, BufferGeometry: impl }));
    expect(result.outcomes["BufferGeometry.groups (read)"]).toBe("mismatch");
  }
  const result = runCases(cases, upstream, () => ({ ...upstream, BoxGeometry: ChangedBox }));
  expect(result.outcomes["BoxGeometry.groups (read)"]).toBe("mismatch");
});

it("checks live morph dictionaries, retained target lists and whole replacements", () => {
  const upstream = { BufferGeometry, BoxGeometry, BufferAttribute };
  const cases = buildCases(upstream, new Map()).cases.filter((one) =>
    one.id.endsWith(".morphAttributes (read)"),
  );
  expect(cases).toHaveLength(2);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual(
    cases.map(() => "pass"),
  );
  class Eager extends BufferGeometry {
    constructor() {
      super();
      this.morphAttributes = { position: [], normal: [] };
    }
  }
  class Detached extends BufferGeometry {
    constructor() {
      super();
      this.morphAttributes = new Proxy(this.morphAttributes, {
        set: (target, key, value) =>
          Reflect.set(target, key, key === "position" ? value.slice() : value),
      });
    }
  }
  class Reuses extends BufferGeometry {
    constructor() {
      super();
      const held = this.morphAttributes;
      Object.defineProperty(this, "morphAttributes", {
        get: () => held,
        set: (next) => {
          Reflect.deleteProperty(held, "normal");
          Reflect.deleteProperty(held, "position");
          Object.assign(held, next);
        },
      });
    }
  }
  for (const impl of [Eager, Detached, Reuses]) {
    const result = runCases(cases, upstream, () => ({ ...upstream, BufferGeometry: impl }));
    expect(result.outcomes["BufferGeometry.morphAttributes (read)"]).toBe("mismatch");
  }
});

it("requires one live draw range per geometry through both field writes and setDrawRange", () => {
  const upstream = { BufferGeometry };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "BufferGeometry",
        {
          name: "BufferGeometry",
          kind: "class",
          constructor: [],
          methods: [
            {
              name: "setDrawRange",
              overloads: [
                {
                  parameters: ["start", "count"].map((name) => ({
                    name,
                    type: "number",
                    optional: false,
                  })),
                },
              ],
            },
          ],
        },
      ],
    ]),
  );
  const read = "BufferGeometry.drawRange (read)";
  const selected = cases.filter(
    (c) => c.id === read || c.id.startsWith("BufferGeometry.setDrawRange("),
  );
  expect(selected).toHaveLength(6);
  expect(Object.values(runCases(selected, upstream, () => upstream).outcomes)).toEqual(
    selected.map(() => "pass"),
  );
  class Replaced extends BufferGeometry {
    override setDrawRange(start: number, count: number) {
      this.drawRange = { start, count };
    }
  }
  class Snapshot extends BufferGeometry {
    constructor() {
      super();
      const held = this.drawRange;
      Object.defineProperty(this, "drawRange", { get: () => ({ ...held }) });
    }
  }
  class LostWrite extends BufferGeometry {
    constructor() {
      super();
      const range = this.drawRange;
      Object.defineProperty(range, "count", {
        get: () => Number.POSITIVE_INFINITY,
        set: () => undefined,
      });
    }
  }
  for (const wrong of [Replaced, Snapshot, LostWrite]) {
    const { outcomes } = runCases(selected, upstream, () => ({ BufferGeometry: wrong }));
    expect(Object.values(outcomes)).toEqual(selected.map(() => "mismatch"));
  }
});

it("detects geometry transforms that return the receiver but leave stale positions or bounds", () => {
  class Silent extends BufferGeometry {
    override translate() {
      return this;
    }
  }
  class Stale extends BufferGeometry {
    override translate(x: number, y: number, z: number) {
      const old = this.boundingBox?.clone();
      super.translate(x, y, z);
      if (old) this.boundingBox?.copy(old);
      return this;
    }
  }
  const upstream = { BufferGeometry, Float32BufferAttribute };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "BufferGeometry",
        {
          name: "BufferGeometry",
          kind: "class",
          constructor: [],
          methods: [
            {
              name: "translate",
              overloads: [
                {
                  parameters: ["x", "y", "z"].map((name) => ({
                    name,
                    type: "number",
                    optional: false,
                  })),
                },
              ],
            },
          ],
        },
      ],
    ]),
  );
  const id = "BufferGeometry.translate(1, 1, 1)";
  const group = cases.filter((one) => one.id === id);
  for (const cls of [Silent, Stale])
    expect(
      runCases(group, upstream, () => ({ ...upstream, BufferGeometry: cls })).outcomes[id],
    ).toBe("mismatch");
  expect(runCases(group, upstream, () => upstream).outcomes[id]).toBe("pass");
});

it("requires matching passes on both targets before closing a gap", () => {
  const wasm = { "A.x": "pass" } as const;
  expect(compareBaseline(["A.x"], [], wasm).fixed).toEqual([]);
  expect(compareBaseline(["A.x"], [], wasm, { "A.x": "mismatch" }).fixed).toEqual([]);
  expect(compareBaseline(["A.x"], [], wasm, wasm).fixed).toEqual(["A.x"]);
});

it("rejects incomplete receipts and missing observations", () => {
  const report = runCases([{ id: "A.x", run: () => 1 }], {}, () => ({}));
  expect(() => validateSweep(report, report.outcomes)).toThrow(/Missing trace/);
  expect(() => validateSweep(report, { "A.y": "pass" })).toThrow(/inventory/);
  expect(() => validateSweep({ ...report, compared: 3 }, report.outcomes)).toThrow(/counts/);
});

it("detects a setter that always resets the quaternion to identity", () => {
  class Reset extends Object3D {
    override setRotationFromQuaternion() {
      this.quaternion.identity();
    }
  }
  const upstream = { Object3D, Quaternion };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "Object3D",
        {
          name: "Object3D",
          kind: "class",
          constructor: [],
          methods: [
            {
              name: "setRotationFromQuaternion",
              overloads: [{ parameters: [{ name: "q", type: "Quaternion", optional: false }] }],
            },
          ],
        },
      ],
    ]),
  );
  const setters = cases.filter(({ id }) => id.startsWith("Object3D.setRotationFromQuaternion("));
  const { outcomes } = runCases(setters, upstream, () => ({ Object3D: Reset, Quaternion }));
  expect(outcomes["Object3D.setRotationFromQuaternion(Quaternion)"]).toBe("pass");
  expect(outcomes["Object3D.setRotationFromQuaternion(rotated Quaternion)"]).toBe("mismatch");
});

it("retains ungenerated classes, skipped methods and unsupported overload shapes", () => {
  class A {
    load() {
      throw Error("network disabled");
    }
    read() {
      return 1;
    }
  }
  class DemoLoader {}
  const required = { name: "input", type: "ExternalResource", optional: false };
  const result = buildCases(
    { A, DemoLoader },
    new Map([
      [
        "A",
        {
          name: "A",
          kind: "class",
          constructor: [required],
          methods: [
            {
              name: "read",
              overloads: [
                { parameters: [required] },
                { parameters: [{ ...required, optional: true }] },
              ],
            },
          ],
        },
      ],
    ]),
  );
  expect(result.cases.map((entry) => entry.id)).toContain("A.read()");
  expect(result.ungenerated).toEqual(
    expect.arrayContaining([
      "class DemoLoader",
      "method A.load",
      "new A(ExternalResource)",
      "A.read(ExternalResource)",
      "A.read(ExternalResource?)",
    ]),
  );
});

it("retains null, explicit undefined and omitted trailing arguments as distinct calls", () => {
  const lists = argumentLists([
    { name: "value", type: "boolean | null | undefined", optional: true },
  ]);
  expect(lists?.map(({ label }) => label)).toEqual(["true", "false", "null", "undefined", ""]);
  expect(lists?.map(({ make }) => make({}))).toEqual([[true], [false], [null], [undefined], []]);
  expect(
    labels([
      { name: "first", type: "boolean", optional: true },
      { name: "second", type: "boolean", optional: true },
    ]),
  ).toEqual(expect.arrayContaining(["true, true", "true", "false", ""]));
});

it("checks indexed tangent handedness, degenerate UVs, untouched slots and retained arrays", () => {
  const upstream = { BufferGeometry, Float32BufferAttribute };
  const { cases } = buildCases(upstream, new Map());
  const check = (
    shape: string,
    corrupt: (geometry: BufferGeometry, tangent: BufferAttribute) => void,
  ) => {
    const id = `BufferGeometry.computeTangents() [${shape}]`;
    const selected = cases.filter((test) => test.id === id);
    class Wrong extends BufferGeometry {
      override computeTangents() {
        super.computeTangents();
        corrupt(this, this.getAttribute("tangent") as BufferAttribute);
      }
    }
    expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(
      runCases(selected, upstream, () => ({ ...upstream, BufferGeometry: Wrong })).outcomes[id],
    ).toBe("mismatch");
  };
  check("grouped", (_, attr) => attr.setX(0, 0));
  check("grouped", (_, attr) => attr.setX(3, 0));
  check("grouped", (_, attr) => attr.setW(6, 1));
  check("grouped", (_, attr) => attr.setXYZ(9, 0, 0, 0));
  check("grouped", (geometry, attr) => geometry.setAttribute("tangent", attr.clone()));
  check("resize", (geometry) => geometry.deleteAttribute("tangent"));
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    check("unindexed", (_, attr) => attr.setW(0, 1));
    expect(error).toHaveBeenCalledWith(expect.stringContaining("computeTangents() failed"));
  } finally {
    error.mockRestore();
  }
});

it("rejects a matching void return when normal values, identity or version differ", () => {
  class Triangle extends BufferGeometry {
    get currentNormal() {
      const normal = this.getAttribute("normal");
      if (!normal) throw Error("missing normal");
      return normal;
    }
    constructor() {
      super();
      this.setAttribute("normal", new Float32BufferAttribute(new Float32Array([1, 0, 0]), 3));
    }
  }
  class NoOp extends Triangle {
    override normalizeNormals() {}
  }
  class Replaced extends Triangle {
    override normalizeNormals() {
      super.normalizeNormals();
      this.setAttribute("normal", this.currentNormal.clone());
    }
  }
  class ExtraUpload extends Triangle {
    override normalizeNormals() {
      super.normalizeNormals();
      this.currentNormal.needsUpdate = true;
    }
  }
  const upstream = { Triangle };
  const { cases } = buildCases(upstream, new Map());
  const normals = cases.filter(({ id }) => id === "Triangle.normalizeNormals()");
  for (const candidate of [NoOp, Replaced, ExtraUpload])
    expect(runCases(normals, upstream, () => ({ Triangle: candidate })).outcomes).toEqual({
      "Triangle.normalizeNormals()": "mismatch",
    });
  expect(runCases(normals, upstream, () => upstream).outcomes).toEqual({
    "Triangle.normalizeNormals()": "pass",
  });
});

it("detects clearing a stale texture range array or triggering an upload", () => {
  class NoOp extends Texture {
    override clearUpdateRanges() {}
  }
  class Replaced extends Texture {
    override clearUpdateRanges() {
      Object.defineProperty(this, "updateRanges", { value: [] });
    }
  }
  class IgnoreAdd extends Texture {
    override addUpdateRange() {}
  }
  class Upload extends Texture {
    override clearUpdateRanges() {
      this.updateRanges.length = 0;
      this.needsUpdate = true;
    }
  }
  const upstream = { Texture };
  const { cases } = buildCases(upstream, new Map());
  const id = "Texture.clearUpdateRanges()";
  const clear = cases.filter((one) => one.id === id);
  for (const candidate of [NoOp, Replaced, Upload])
    expect(runCases(clear, upstream, () => ({ Texture: candidate })).outcomes[id]).toBe("mismatch");
  expect(runCases(clear, upstream, () => upstream).outcomes[id]).toBe("pass");
  const add = cases.filter((one) => one.id === "Texture.addUpdateRange(3, 7)");
  expect(Object.values(runCases(add, upstream, () => ({ Texture: IgnoreAdd })).outcomes)).toEqual([
    "mismatch",
  ]);
  expect(Object.values(runCases(add, upstream, () => upstream).outcomes)).toEqual(["pass"]);
});

it("distinguishes a cleared update range from a no-op or a replacement array", () => {
  class NoOp extends Float32BufferAttribute {
    override clearUpdateRanges() {}
  }
  class Replace extends Float32BufferAttribute {
    override clearUpdateRanges() {
      Object.defineProperty(this, "updateRanges", { value: [] });
    }
  }
  const upstream = { Float32BufferAttribute };
  const { cases } = buildCases(upstream, new Map());
  const id = "Float32BufferAttribute.clearUpdateRanges()";
  const clear = cases.filter((one) => one.id === id);
  for (const candidate of [NoOp, Replace])
    expect(
      runCases(clear, upstream, () => ({ Float32BufferAttribute: candidate })).outcomes,
    ).toEqual({ [id]: "mismatch" });
  expect(runCases(clear, upstream, () => upstream).outcomes).toEqual({ [id]: "pass" });
});

it("detects wrapping or truncating writes to a clamped byte attribute", () => {
  class Uint8ClampedBufferAttribute {
    isBufferAttribute = true;
    array = new Uint8ClampedArray(12);
    version = 0;
    setComponent(index: number, component: number, value: number) {
      this.array[index * 3 + component] = value;
      return this;
    }
  }
  class Truncated extends Uint8ClampedBufferAttribute {
    override setComponent(index: number, component: number, value: number) {
      return super.setComponent(index, component, Math.trunc(value) & 255);
    }
  }
  const upstream = { Uint8ClampedBufferAttribute };
  const { cases } = buildCases(upstream, new Map());
  const selected = cases.filter((one) =>
    one.id.startsWith("Uint8ClampedBufferAttribute.setComponent("),
  );
  const outcomes = runCases(selected, upstream, () => ({
    Uint8ClampedBufferAttribute: Truncated,
  })).outcomes;
  for (const value of [-1, 3.5, 258, Number.POSITIVE_INFINITY])
    expect(outcomes[`Uint8ClampedBufferAttribute.setComponent(1, 0, ${value})`]).toBe("mismatch");
  expect(outcomes["Uint8ClampedBufferAttribute.setComponent(1, 0, NaN)"]).toBe("pass");
});

it("checks path joins, relative centers, omitted defaults, current point and winding", () => {
  class Absolute extends Path {
    override ellipse(...args: Parameters<Path["ellipse"]>) {
      return this.absellipse(...args);
    }
  }
  class Replaced extends Path {
    override absellipse(...args: Parameters<Path["absellipse"]>) {
      super.absellipse(...args);
      Object.defineProperty(this, "currentPoint", { value: this.currentPoint.clone() });
      return this;
    }
  }
  class MissingJoin extends Path {
    override absellipse(...args: Parameters<Path["absellipse"]>) {
      super.absellipse(...args);
      this.curves.splice(1, 1);
      return this;
    }
  }
  class WrongWinding extends Path {
    override absarc(...args: Parameters<Path["absarc"]>) {
      args[5] = false;
      return super.absarc(...args);
    }
  }
  class ExtraJoin extends Path {
    override absarc(...args: Parameters<Path["absarc"]>) {
      this.lineTo(this.currentPoint.x, this.currentPoint.y);
      return super.absarc(...args);
    }
  }
  class MissingDefault extends Path {
    override absarc(...args: Parameters<Path["absarc"]>) {
      args[2] ??= 0;
      return super.absarc(...args);
    }
  }
  const upstream = { Path, Shape };
  const methods = ["arc", "absarc", "ellipse", "absellipse"].map((name) => {
    const count = name.endsWith("arc") ? 5 : 6;
    const parameters = Array.from({ length: count + 1 }, (_, i) => ({
      name: `arg${i}`,
      type: i === count ? "boolean" : "number",
      optional: i === count,
    }));
    return { name, overloads: [{ parameters }] };
  });
  const { cases } = buildCases(
    upstream,
    new Map([["Path", { name: "Path", kind: "class", constructor: [], methods }]]),
  );
  for (const [suffix, Candidate] of [
    ["ellipse(1, 1)", Absolute],
    ["ellipse()", Absolute],
    ["absellipse()", Replaced],
    ["absellipse()", MissingJoin],
    ["absarc(3, -2, 1, 0, 2.2, true)", WrongWinding],
    ["absarc(3, -2, 1, 0, 2.2, true)", ExtraJoin],
    ["absarc()", MissingDefault],
    ["absarc(3, -2, undefined, 0, 2.2, true)", MissingDefault],
  ] as const) {
    const group = cases.filter(
      (one) => one.id === `Path.${suffix}` || one.id === `Shape.${suffix}`,
    );
    expect(group).toHaveLength(2);
    const correct = runCases(group, upstream, () => upstream);
    expect(Object.values(correct.outcomes)).toEqual(["pass", "pass"]);
    const wrong = runCases(group, upstream, () => ({ ...upstream, Path: Candidate }));
    expect(wrong.outcomes[`Path.${suffix}`]).toBe("mismatch");
  }
});

it("observes curve targets, fresh samples, exact NaN slots and retained length caches", () => {
  const upstream = { LineCurve, Vector2, CurvePath };
  const methods = [
    "getPoint",
    "getPointAt",
    "getTangent",
    "getTangentAt",
    "getPoints",
    "getSpacedPoints",
    "getLengths",
  ].map((name) => ({
    name,
    overloads: [
      {
        parameters: name.endsWith("s")
          ? [{ name: "divisions", type: "number", optional: true }]
          : [
              { name: "t", type: "number", optional: false },
              { name: "target", type: "Vector2", optional: true },
            ],
      },
    ],
  }));
  const { cases } = buildCases(
    upstream,
    new Map([
      ["LineCurve", { kind: "class", name: "LineCurve", constructor: [], methods }],
      ["CurvePath", { kind: "class", name: "CurvePath", constructor: [], methods }],
    ]),
  );
  class Detached extends LineCurve {
    override getPoint(t: number, target?: Vector2) {
      return super.getPoint(t, target).clone();
    }
    override getLengths(divisions?: number) {
      return super.getLengths(divisions).slice();
    }
  }
  class Constant extends LineCurve {
    override getTangent(_t: number, target = new Vector2()) {
      return target.set(0, 0);
    }
  }
  class Shared extends LineCurve {
    override getSpacedPoints(divisions?: number) {
      const points = super.getSpacedPoints(divisions);
      return points.map(() => points[0] as Vector2);
    }
    override getPoints(divisions?: number) {
      const points = super.getPoints(divisions);
      if (points[0]) points[0].x = 0;
      return points;
    }
  }
  for (const [call, Candidate] of [
    ["getPoint(1, Vector2)", Detached],
    ["getPointAt(0, Vector2)", Detached],
    ["getTangent(0.375) [populated]", Constant],
    ["getTangentAt(0.375, Vector2) [populated]", Constant],
    ["getSpacedPoints(2)", Shared],
    ["getPoints(0)", Shared],
    ["getLengths(4) [populated]", Detached],
  ] as const) {
    const id = `LineCurve.${call}`;
    const selected = cases.filter((c) => c.id === id);
    expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(
      runCases(selected, upstream, () => ({ ...upstream, LineCurve: Candidate })).outcomes[id],
    ).toBe("mismatch");
  }
  const empty = cases.filter(
    (c) => c.id === "CurvePath.getPoint(1)" || c.id === "CurvePath.getLengths(1)",
  );
  expect(runCases(empty, upstream, () => upstream).outcomes).toEqual({
    "CurvePath.getPoint(1)": "pass",
    "CurvePath.getLengths(1)": "upstream-refused",
  });
});

it("rejects stale arc lengths and empty paths that return a numeric length", () => {
  class Stale extends LineCurve {
    override updateArcLengths() {}
  }
  class Reuse extends LineCurve {
    override updateArcLengths() {
      this.getLengths();
    }
  }
  class Empty extends CurvePath {
    override getLength() {
      return 0;
    }
    override updateArcLengths() {}
  }
  const upstream = { LineCurve, CurvePath };
  const { cases } = buildCases(upstream, new Map());
  const selected = cases.filter(({ id }) =>
    /^(LineCurve\.updateArcLengths|CurvePath\.(updateArcLengths|getLength))\(\)$/u.test(id),
  );
  expect(selected).toHaveLength(3);
  expect(
    runCases(selected, upstream, () => ({ ...upstream, LineCurve: Reuse })).outcomes[
      "LineCurve.updateArcLengths()"
    ],
  ).toBe("mismatch");
  expect(Object.values(runCases(selected, upstream, () => upstream).outcomes)).toEqual(
    Array(3).fill("pass"),
  );
  expect(
    Object.values(
      runCases(selected, upstream, () => ({ LineCurve: Stale, CurvePath: Empty })).outcomes,
    ),
  ).toEqual(Array(3).fill("mismatch"));
});

it("observes index clearing, caller aliases, unsigned width and the returned receiver", () => {
  type Index = BufferAttribute | number[] | null;
  class DamageOld extends BufferGeometry {
    override setIndex(input: Index) {
      if (this.index) this.index.array[0] = 99;
      return super.setIndex(input);
    }
  }
  class IgnoreClear extends BufferGeometry {
    override setIndex(input: Index) {
      return input === null ? this : super.setIndex(input);
    }
  }
  class Clone extends BufferGeometry {
    override setIndex(input: Index) {
      return super.setIndex(input && !Array.isArray(input) ? input.clone() : input);
    }
  }
  class Narrow extends BufferGeometry {
    override setIndex(input: Index) {
      super.setIndex(input);
      if (Array.isArray(input) && this.index) this.index.array = new Uint16Array(input);
      return this;
    }
  }
  class WrongClass extends BufferGeometry {
    override setIndex(input: Index) {
      if (Array.isArray(input))
        return super.setIndex(new BufferAttribute(new Uint16Array(input), 1));
      return super.setIndex(input);
    }
  }
  class Corrupt extends BufferGeometry {
    override setIndex(input: Index) {
      super.setIndex(input);
      if (Array.isArray(input)) input.reverse();
      return this;
    }
  }
  class Stale extends BufferGeometry {
    override getIndex() {
      return null;
    }
  }
  class WrongReturn extends BufferGeometry {
    override setIndex(input: Index) {
      super.setIndex(input);
      return Object.create(this) as this;
    }
  }
  const upstream = {
    BufferGeometry,
    BufferAttribute,
    Uint16BufferAttribute,
    Uint32BufferAttribute,
  };
  const parameters = [
    { name: "index", type: "BufferAttribute | number[] | null", optional: false },
  ];
  const methods = [{ name: "setIndex", overloads: [{ parameters }] }];
  const { cases } = buildCases(
    upstream,
    new Map([
      ["BufferGeometry", { name: "BufferGeometry", kind: "class", constructor: [], methods }],
    ]),
  );
  const selected = cases.filter((one) => one.id.startsWith("BufferGeometry.setIndex("));
  expect(selected).toHaveLength(8);
  expect(Object.values(runCases(selected, upstream, () => upstream).outcomes)).toEqual(
    selected.map(() => "pass"),
  );
  for (const [args, impl] of [
    ["null", IgnoreClear],
    ["null", DamageOld],
    ["BufferAttribute", Clone],
    ["BufferAttribute(Uint16Array.subarray)", Clone],
    ["BufferAttribute(Uint32Array.subarray)", Clone],
    ["[1, 65535, 2]", Narrow],
    ["[1, 65534, 2]", WrongClass],
    ["number[16]", Corrupt],
    ["[]", Stale],
    ["number[16]", WrongReturn],
  ] as const) {
    const id = `BufferGeometry.setIndex(${args})`;
    expect(
      runCases(selected, upstream, () => ({ ...upstream, BufferGeometry: impl })).outcomes[id],
    ).toBe("mismatch");
  }
});

it("observes live indirect draw offsets and the independent copy and clone defaults", () => {
  const upstream = { BufferGeometry, IndirectStorageBufferAttribute };
  const cases = buildCases(upstream, new Map()).cases.filter(
    (one) => one.owner === "BufferGeometry" && one.id.endsWith(" [indirect]"),
  );
  expect(cases).toHaveLength(8);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual(
    cases.map(() => "pass"),
  );
  class CopySlots extends BufferGeometry {
    override copy(source: BufferGeometry) {
      super.copy(source);
      this.indirect = source.indirect;
      this.indirectOffset = source.indirectOffset;
      return this;
    }
  }
  class CopyOffsets extends BufferGeometry {
    override setIndirect(input: BufferAttribute | null, offset?: number | number[]) {
      return super.setIndirect(input, Array.isArray(offset) ? offset.slice() : offset);
    }
  }
  class WrongGetter extends BufferGeometry {
    override getIndirect() {
      return null;
    }
  }
  class MissedReset extends BufferGeometry {
    override setIndirect(input: BufferAttribute | null, offset?: number | number[]) {
      return input === null ? this : super.setIndirect(input, offset);
    }
  }
  for (const [method, impl] of [
    ["copy(BufferGeometry)", CopySlots],
    ["clone()", CopySlots],
    ["getIndirect()", WrongGetter],
    ["setIndirect(IndirectStorageBufferAttribute, [20, 0, 20])", CopyOffsets],
    ["setIndirect(IndirectStorageBufferAttribute, [])", CopyOffsets],
    ["setIndirect(IndirectStorageBufferAttribute, 20)", MissedReset],
    ["setIndirect(IndirectStorageBufferAttribute)", MissedReset],
  ] as const) {
    const id = `BufferGeometry.${method} [indirect]`;
    const result = runCases(cases, upstream, () => ({ ...upstream, BufferGeometry: impl }));
    expect(result.outcomes[id], id).toBe("mismatch");
  }
});

it("checks indirect record and offset identity, replacement, reset and return value", () => {
  class NoOp extends BufferGeometry {
    override setIndirect() {
      return this;
    }
  }
  class Copy extends BufferGeometry {
    override setIndirect(input: BufferAttribute | null, offset?: number | number[]) {
      return super.setIndirect(input?.clone() ?? null, offset);
    }
  }
  class Stale extends BufferGeometry {
    override setIndirect(input: BufferAttribute | null, offset = this.indirectOffset) {
      return super.setIndirect(input, offset);
    }
  }
  class Offsets extends BufferGeometry {
    override setIndirect(input: BufferAttribute | null, offset?: number | number[]) {
      return super.setIndirect(input, Array.isArray(offset) ? offset.slice() : offset);
    }
  }
  class WrongGetter extends BufferGeometry {
    override getIndirect() {
      return null;
    }
  }
  class WrongReturn extends BufferGeometry {
    override setIndirect(input: BufferAttribute | null, offset?: number | number[]) {
      super.setIndirect(input, offset);
      return this.clone();
    }
  }
  class Corrupt extends BufferGeometry {
    override setIndirect(input: BufferAttribute | null, offset?: number | number[]) {
      if (input) input.array[0] = 0;
      return super.setIndirect(input, offset);
    }
  }
  const upstream = { BufferGeometry, BufferAttribute };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "BufferGeometry",
        {
          name: "BufferGeometry",
          kind: "class",
          constructor: [],
          methods: [
            {
              name: "setIndirect",
              overloads: [
                {
                  parameters: [
                    { name: "indirect", type: "BufferAttribute | null", optional: false },
                    { name: "indirectOffset", type: "number | number[]", optional: true },
                  ],
                },
              ],
            },
          ],
        },
      ],
    ]),
  );
  const selected = cases.filter((one) => one.id.startsWith("BufferGeometry.setIndirect("));
  expect(selected).toHaveLength(7);
  expect(Object.values(runCases(selected, upstream, () => upstream).outcomes)).toEqual(
    selected.map(() => "pass"),
  );
  for (const [args, impl] of [
    ["null", NoOp],
    ["BufferAttribute, 1", Copy],
    ["BufferAttribute", Stale],
    ["BufferAttribute, number[16]", Offsets],
    ["BufferAttribute, 1", WrongGetter],
    ["BufferAttribute, 0", WrongReturn],
    ["BufferAttribute, 2.5", Corrupt],
  ] as const) {
    const id = `BufferGeometry.setIndirect(${args})`;
    expect(
      runCases(selected, upstream, () => ({ BufferGeometry: impl, BufferAttribute })).outcomes[id],
    ).toBe("mismatch");
  }
});

it("keeps shortened attribute counts, independent full arrays and hidden tail values on copy and clone", () => {
  const upstream = { BufferGeometry, BufferAttribute, Float32BufferAttribute };
  const { cases } = buildCases(
    upstream,
    new Map(
      ["BufferGeometry", "BufferAttribute"].map((name) => [
        name,
        {
          name,
          kind: "class",
          constructor: [],
          methods: [
            { name: "clone", overloads: [{ parameters: [] }] },
            {
              name: "copy",
              overloads: [{ parameters: [{ name: "source", type: name, optional: false }] }],
            },
          ],
        },
      ]),
    ),
  );
  class Full extends BufferAttribute {
    override clone() {
      const output = super.clone();
      Object.assign(output, { count: output.array.length / output.itemSize });
      return output;
    }
  }
  class Truncated extends BufferAttribute {
    override copy(source: BufferAttribute) {
      super.copy(source);
      this.array = this.array.slice(0, this.count * this.itemSize);
      return this;
    }
  }
  class Dropped extends BufferGeometry {
    override copy(source: BufferGeometry) {
      super.copy(source);
      return this.deleteAttribute("position");
    }
  }
  class Shared extends BufferGeometry {
    override copy(source: BufferGeometry) {
      super.copy(source);
      const attribute = source.getAttribute("limited");
      if (!attribute) throw Error("missing source attribute");
      return this.setAttribute("limited", attribute);
    }
  }
  for (const [id, wrong] of [
    ["BufferAttribute.clone()", { BufferAttribute: Full }],
    ["BufferAttribute.copy(BufferAttribute)", { BufferAttribute: Truncated }],
    ["BufferGeometry.clone()", { BufferGeometry: Shared }],
    ["BufferGeometry.clone()", { BufferGeometry: Dropped }],
    ["BufferGeometry.copy(BufferGeometry)", { BufferGeometry: Shared }],
  ] as const) {
    const selected = cases.filter((one) => one.id === id);
    expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(runCases(selected, upstream, () => ({ ...upstream, ...wrong })).outcomes[id]).toBe(
      "mismatch",
    );
  }
});

it("observes typed subviews, bulk offsets, caller storage and partial copies", () => {
  class NoOpSet extends Float32BufferAttribute {
    override set() {
      return this;
    }
  }
  class Misplaced extends Float32BufferAttribute {
    override set(values: ArrayLike<number>) {
      return super.set(values, 0);
    }
  }
  class NoOp extends Float32BufferAttribute {
    override copyArray() {
      return this;
    }
  }
  class Corrupt extends Float32BufferAttribute {
    override copyArray(values: number[]) {
      super.copyArray(values);
      values[0] = 42;
      return this;
    }
  }
  const upstream = { Float32BufferAttribute };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "Float32BufferAttribute",
        {
          name: "Float32BufferAttribute",
          kind: "class",
          constructor: [],
          methods: [
            {
              name: "set",
              overloads: [
                {
                  parameters: [
                    { name: "value", type: "ArrayLike<number> | ArrayBufferView", optional: false },
                    { name: "offset", type: "number", optional: true },
                  ],
                },
              ],
            },
            {
              name: "copyArray",
              overloads: [
                { parameters: [{ name: "array", type: "ArrayLike<number>", optional: false }] },
              ],
            },
          ],
        },
      ],
    ]),
  );
  for (const [suffix, impl] of [
    ["set(Float32Array[3], 1)", Misplaced],
    ["copyArray(number[3])", NoOp],
    ["set(number[3], undefined)", NoOpSet],
    ["set(ArrayLike, 1)", Misplaced],
    ["copyArray(ArrayLike)", Corrupt],
    ["copyArray(Float32Array[3])", Corrupt],
  ] as const) {
    const id = `Float32BufferAttribute.${suffix}`;
    const selected = cases.filter((one) => one.id === id);
    expect(
      runCases(selected, upstream, () => ({ Float32BufferAttribute: impl })).outcomes[id],
    ).toBe("mismatch");
    expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
  }
});

it("checks the copied item and retains the source and destination arrays", () => {
  class WrongWidth extends Float32BufferAttribute {
    override copyAt(index: number, source: Float32BufferAttribute, from: number) {
      super.copyAt(index, source, from);
      this.array[index * this.itemSize + 3] = 0;
      return this;
    }
  }
  class Corrupt extends Float32BufferAttribute {
    override copyAt(index: number, source: Float32BufferAttribute, from: number) {
      super.copyAt(index, source, from);
      source.array[0] = 44;
      return this;
    }
  }
  class InstancedBufferAttribute extends Float32BufferAttribute {}
  const upstream = { InstancedBufferAttribute, BufferAttribute: Float32BufferAttribute };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "InstancedBufferAttribute",
        {
          name: "InstancedBufferAttribute",
          kind: "class",
          constructor: [],
          methods: [
            {
              name: "copyAt",
              overloads: [
                {
                  parameters: ["number", "BufferAttribute", "number"].map((type, i) => ({
                    name: String(i),
                    type,
                    optional: false,
                  })),
                },
              ],
            },
          ],
        },
      ],
    ]),
  );
  const id = "InstancedBufferAttribute.copyAt(1, BufferAttribute, 1)";
  const selected = cases.filter((one) => one.id === id);
  for (const impl of [WrongWidth, Corrupt])
    expect(
      runCases(selected, upstream, () => ({ ...upstream, InstancedBufferAttribute: impl }))
        .outcomes[id],
    ).toBe("mismatch");
  expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
});

it("detects a substituted array type and a getter that repairs a stale held view", () => {
  class Attribute {
    isBufferAttribute = true;
    version = 0;
    data: Float32Array | Uint8Array = new Float32Array(3);
    get array() {
      return this.data;
    }
    setX() {
      this.data[0] = 3;
      return this;
    }
  }
  class WrongType extends Attribute {
    override data = new Uint8Array(3);
  }
  class Late extends Attribute {
    pending = false;
    override get array() {
      if (this.pending) this.data[0] = 3;
      return this.data;
    }
    override setX() {
      this.pending = true;
      return this;
    }
  }
  const upstream = { Attribute };
  const { cases } = buildCases(upstream, new Map());
  const id = "Attribute.setX()";
  const selected = cases.filter((one) => one.id === id);
  expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
  for (const candidate of [WrongType, Late])
    expect(runCases(selected, upstream, () => ({ Attribute: candidate })).outcomes[id]).toBe(
      "mismatch",
    );
});

it("pins shared material copy to its actual subclass, arguments and C++ dispatch", () => {
  const upstream = { MeshBasicMaterial: WebMeshBasicMaterial, MeshPhongNodeMaterial, NodeMaterial };
  const file = "engine/abi/bindings_material.cpp";
  const cpp = "engine/scene/material.cpp";
  const lines = (name: string) =>
    readFileSync(new URL(`../../runtime-native/src/${name}`, import.meta.url), "utf8").split("\n");
  const sites = lines(file);
  const site = `${file}:${sites.findIndex((line) => line.includes("as<Material>(self)->copy("))}`;
  const setter = `${file}:${sites.findIndex((line) => line.includes('b.setters["clippingPlanes"]')) + 1}`;
  const entry = lines(cpp).findIndex((line) => line.startsWith("Material& Material::copy("));
  const body = `${cpp}:${entry + 2} Material::copy`;
  for (const [receiver, owner, api] of [
    ["MeshBasicMaterial", "MeshBasicMaterial", "three"],
    ["MeshPhongNodeMaterial", "NodeMaterial", "three/webgpu"],
  ] as const) {
    const route = `${api} methods ${owner}.copy`;
    const ids = [
      ...new Set([
        `${api} classes ${receiver}`,
        `${api} classes ${owner}`,
        "three classes MeshBasicMaterial",
        route,
      ]),
    ];
    for (const planes of [false, true]) {
      const id = planes
        ? `${receiver}.copy(${receiver}) [retained clipping planes]`
        : `${receiver}.copy(MeshBasicMaterial)`;
      const trace = (signature: string, ...steps: string[]) =>
        runCases(
          [{ id: signature, run: (_, measure) => measure(() => 1, { version: 0 }, "version") }],
          upstream,
          () => upstream,
          () => steps.join("\n"),
        );
      const sync = ["@call clippingPlanes", `@setsite ${setter}`];
      const prefix = planes ? sync : [];
      const suffix = planes ? ["clippingPlanes", "copy"] : ["copy"];
      const binding = `@site ${site}`;
      const self = `@self ${body}`;
      const call = ["@call copy", binding, self];
      const good = trace(id, ...prefix, ...call, ...suffix);
      const pair = (a: typeof good, b: typeof good) =>
        pairedImplementations(upstream, a, b, "ordered");
      const matched = pair(good, good);
      expect(matched).toEqual({ [id]: { site, body } });
      expect(pairedImplementations(upstream, good, good)).toEqual({});
      expect(methodEvidence(ids, upstream, [id], matched).sampled).toEqual({ [route]: [id] });
      for (const bad of [
        trace(id, ...prefix, "@call clone", binding, self, ...suffix),
        trace(id, ...prefix, "@call copy", `@site ${setter}`, self, ...suffix),
        trace(id, ...prefix, "@call copy", binding, self.replace("cpp:", "cpp:9"), ...suffix),
        trace(id, ...prefix, "@call copy", binding, `@body ${body}`, ...suffix),
        trace(id, ...prefix, ...call, self, ...suffix),
        trace(id, ...prefix, ...call, ...call, ...suffix),
        trace(id, ...call, ...sync, "clippingPlanes", "copy"),
        trace(id, ...(planes ? [] : sync), ...call, ...suffix),
        trace(`${id} [userData]`, ...prefix, ...call, ...suffix),
      ]) {
        expect(pair(good, bad)).toEqual({});
        expect(pair(bad, bad)).toEqual({});
      }
      for (const key of planes ? [receiver, owner] : [receiver, owner, "MeshBasicMaterial"]) {
        const fake = { ...upstream, [key]: class extends WebMeshBasicMaterial {} };
        expect(pairedImplementations(fake, good, good, "ordered")).toEqual({});
        expect(methodEvidence(ids, fake, [id], matched).unproven).toEqual([id]);
      }
      const other = api === "three" ? "three/webgpu" : "three";
      for (const inventory of [
        ids.slice(1),
        [...ids, route.replace(api, other)],
        ids.map((x) => x.replace(api, other)),
      ])
        expect(methodEvidence(inventory, upstream, [id], matched).unproven).toEqual([id]);
      expect(
        methodEvidence(ids, upstream, [id], { [id]: { site: setter, body } }).unproven,
      ).toEqual([id]);
    }
  }
});

it("proves only the exact Curve and CurvePath bindings on each concrete receiver", () => {
  const upstream = {
    ArcCurve: WebArcCurve,
    CatmullRomCurve3: WebCatmullRomCurve3,
    Curve: WebCurve,
    CurvePath: WebCurvePath,
    Shape: WebShape,
    LineCurve: WebLineCurve,
  };
  const source = (file: string) =>
    readFileSync(new URL(`../../runtime-native/src/${file}`, import.meta.url), "utf8").split("\n");
  const abi = "engine/abi/bindings_geometry.cpp";
  const scene = "engine/scene/curves.cpp";
  const bindings = source(abi);
  const entries = source(scene);
  const revision = `${abi}:${bindings.findIndex((line) => line.includes('b.getters["__arcRevision"]')) + 1}`;
  for (const [receiver, method, binding, declaration] of [
    ["ArcCurve", "getTangent", "registerCurve2", "CurveT<V>::getTangent(double t)"],
    ["CatmullRomCurve3", "getPointAt", "registerCurve3", "CurveT<V>::getPointAt(double u)"],
    ["LineCurve", "getLengths", "registerCurve2", "CurveT<V>::getLengths(double divisions)"],
    ["Shape", "getLengths", "bindCurvePath", "CurveT<V>::getLengths(double divisions)"],
    ["CurvePath", "getPoint", "bindCurvePath", "Path::getPoint(double t)"],
    [
      "Shape",
      "getPoints",
      "bindCurvePath",
      "Path::getPoints(double divisions, bool& appendedFirst)",
    ],
    [
      "Shape",
      "getSpacedPoints",
      "bindCurvePath",
      "Path::getSpacedPoints(double divisions, std::vector<bool>* missing)",
    ],
  ] as const) {
    const owner = declaration.startsWith("Path") ? "CurvePath" : "Curve";
    const id = `${receiver}.${method}(1)`;
    const start = bindings.findIndex((line) =>
      line.startsWith(`void ${binding}(ClassBinding& b) {`),
    );
    expect(start).toBeGreaterThanOrEqual(0);
    const sites = bindings.flatMap((line, i) =>
      line.includes(`b.methods["${method}"]`) ? [i] : [],
    );
    const slot = sites.find((i) => i > start);
    const site = `${abi}:${Number(slot) + 1}`;
    const other = `${abi}:${Number(sites.find((i) => i !== slot)) + 1}`;
    const line = entries.findIndex((line) => line.includes(declaration));
    expect(line).toBeGreaterThanOrEqual(0);
    const body = `${scene}:${line + 2} ${owner === "Curve" ? "CurveT" : "Path"}::${method}`;
    const trace = (...steps: string[]) =>
      runCases(
        [{ id, run: (_, measure) => measure(() => 1, { type: receiver }, "type") }],
        upstream,
        () => upstream,
        () => steps.join("\n"),
      );
    const suffix =
      method === "getLengths"
        ? ["@call __arcRevision", `@site ${revision}`, "__arcRevision", method]
        : [method];
    const steps = [`@call ${method}`, `@site ${site}`, `@self ${body}`];
    const replace = (index: number, step: string) =>
      steps.map((line, i) => (i === index ? step : line));
    const good = trace(...steps, ...suffix);
    const pair = (a: typeof good, b: typeof good) =>
      pairedImplementations(upstream, a, b, "ordered");
    const sample = { [id]: { site, body } };
    expect(pair(good, good)).toEqual(sample);
    expect(pairedImplementations(upstream, good, good)).toEqual({});
    const route = `three methods ${owner}.${method}`;
    const ids = [...new Set([`three classes ${receiver}`, `three classes ${owner}`, route])];
    expect(methodEvidence(ids, upstream, [id], sample).sampled).toEqual({ [route]: [id] });
    for (const bad of [
      trace(...replace(1, `@site ${other}`), ...suffix),
      trace(...replace(2, `@self ${body.replace("cpp:", "cpp:9")}`), ...suffix),
      trace(...replace(2, `@body ${body}`), ...suffix),
      trace(...steps, `@body ${body}`, ...suffix),
      trace(...replace(0, "@call getLength"), ...suffix),
      trace(...steps, ...suffix, method),
      trace(...steps, ...(method === "getLengths" ? [method] : ["__arcRevision", method])),
    ]) {
      expect(pair(good, bad)).toEqual({});
      expect(pair(bad, bad)).toEqual({});
    }
    const alias = { ...upstream, [receiver]: class extends WebArcCurve {} };
    expect(pairedImplementations(alias, good, good, "ordered")).toEqual({});
    for (const wrong of [
      [...ids, route.replace("three ", "three/webgpu ")],
      ids.map((x) => x.replace("three ", "three/webgpu ")),
    ])
      expect(methodEvidence(wrong, upstream, [id], sample).unproven).toEqual([id]);
    expect(methodEvidence(ids, upstream, [id], { [id]: { site: other, body } }).unproven).toEqual([
      id,
    ]);
    expect(methodEvidence(ids, alias, [id], sample).unproven).toEqual([id]);
  }
});

it("pins flat Raycaster dispatches to their public method, overload and exact same-receiver entry", () => {
  const upstream = { Raycaster: WebRaycaster };
  const source = (file: string) =>
    readFileSync(new URL(`../../runtime-native/src/${file}`, import.meta.url), "utf8").split("\n");
  const abi = "engine/abi/bindings_scene.cpp";
  const scene = "engine/scene/raycaster.cpp";
  const siteOf = (name: string) =>
    `${abi}:${source(abi).findIndex((line) => line.includes(`b.methods["${name}"]`)) + 1}`;
  for (const [method, helper, other, arg] of [
    ["intersectObject", "__tnIntersectObject", "__tnIntersectObjects", "Mesh"],
    ["intersectObjects", "__tnIntersectObjects", "__tnIntersectObject", "[Mesh]"],
  ] as const) {
    const id = `Raycaster.${method}(${arg}, true)`;
    const site = siteOf(helper);
    const lines = source(scene);
    const declaration = lines.findIndex((line) =>
      line.startsWith(`std::vector<Intersection>& Raycaster::${method}(`),
    );
    expect(declaration).toBeGreaterThanOrEqual(0);
    const line = lines.findIndex(
      (text, i) => i > declaration && text.includes("TN_TRACE_OPERATION();"),
    );
    const body = `${scene}:${line + 1} Raycaster::${method}`;
    const trace = (...steps: string[]) =>
      runCases(
        [{ id, run: (_, measure) => measure(() => 1, { near: 0 }, "near") }],
        upstream,
        () => upstream,
        () => steps.join("\n"),
      );
    const call = `@call ${helper}`;
    const binding = `@site ${site}`;
    const self = `@self ${body}`;
    const good = trace(
      call,
      binding,
      self,
      "@body engine/scene/geometry.cpp:1 BufferGeometry::getAttribute",
      helper,
    );
    const pair = (a: typeof good, b: typeof good) =>
      pairedImplementations(upstream, a, b, "ordered");
    const sample = { site, body, helper };
    expect(pair(good, good)).toEqual({ [id]: sample });
    expect(pairedImplementations(upstream, good, good)).toEqual({});
    const direct = trace(`@call ${method}`, `@site ${siteOf(method)}`, self, method);
    expect(pair(direct, direct)).toEqual({ [id]: { site: siteOf(method), body } });
    const route = `three methods Raycaster.${method}`;
    const ids = ["three classes Raycaster", route];
    const evidence = methodEvidence(ids, upstream, [id], pair(good, good));
    expect(evidence.sampled).toEqual({ [route]: [id] });
    expect(evidence.withoutSample).toEqual([ids[0]]);
    for (const bad of [
      trace(`@call ${other}`, binding, self, other),
      trace("@call __tnIntersectionPoints", binding, self, "__tnIntersectionPoints"),
      trace(call, `@site ${siteOf(other)}`, self, helper),
      trace(call, `@site ${siteOf(method)}`, self, helper),
      trace(call, binding, self.replace("raycaster.cpp:", "geometry.cpp:"), helper),
      trace(call, binding, self.replace(" Raycaster::", "0 Raycaster::"), helper),
      trace(call, binding, `@body ${body}`, helper),
      trace(
        "@body engine/scene/geometry.cpp:1 BufferGeometry::setGroupValues",
        call,
        binding,
        self,
        helper,
      ),
      trace(call, binding, "@call other", self, helper),
      trace(call, call, binding, self, helper),
      trace(call, binding, self, self, helper),
      trace(call, binding, self, method),
      trace(call, binding, self, helper, other),
    ]) {
      expect(pair(good, bad)).toEqual({});
      expect(pair(bad, bad)).toEqual({});
    }
    expect(pair(good, direct)).toEqual({});
    expect(
      pairedImplementations({ Raycaster: class extends WebRaycaster {} }, good, good, "ordered"),
    ).toEqual({});
    for (const wrong of [
      { site, body },
      { ...sample, helper: other },
      { ...sample, site: siteOf(other) },
      { ...sample, body: `${body}s` },
    ])
      expect(methodEvidence(ids, upstream, [id], { [id]: wrong }).unproven).toEqual([id]);
    expect(
      methodEvidence(
        ids.map((x) => x.replace("three ", "three/webgpu ")),
        upstream,
        [id],
        pair(good, good),
      ).unproven,
    ).toEqual([id]);
  }
});

it("requires an ordered RectAreaLight power setter and its exact C++ body on both targets", () => {
  const upstream = { RectAreaLight };
  const cases = buildCases(upstream, new Map()).cases.filter(({ id }) =>
    id.startsWith("RectAreaLight.power = "),
  );
  const ids = cases.map(({ id }) => id);
  expect(ids).toEqual([
    "RectAreaLight.power = 0",
    "RectAreaLight.power = -2",
    "RectAreaLight.power = 11.5",
  ]);
  const line = (file: string, marker: string) => {
    const source = readFileSync(
      new URL(`../../runtime-native/src/${file}`, import.meta.url),
      "utf8",
    );
    const index = source.split("\n").findIndex((text) => text.includes(marker));
    expect(index).toBeGreaterThanOrEqual(0);
    return index + 1;
  };
  const abi = "engine/abi/bindings_material.cpp";
  const scene = "engine/scene/lights.cpp";
  const site = `${abi}:${line(abi, "as<RectAreaLight>(self)->setPower")}`;
  const body = `${scene}:${line(scene, "RectAreaLight::setPower(") + 1} RectAreaLight::setPower`;
  const call = "@call power";
  const binding = `@setsite ${site}`;
  const self = `@self ${body}`;
  const trace = (...lines: string[]) =>
    runCases(
      cases,
      upstream,
      () => upstream,
      () => lines.join("\n"),
    );
  const good = trace(call, binding, self, "power");
  const paired = pairedImplementations(upstream, good, good, "ordered");
  expect(paired).toEqual(Object.fromEntries(ids.map((id) => [id, { site, body, setter: true }])));
  const route = "three accessors RectAreaLight.power";
  const inventory = ["three classes RectAreaLight", route];
  expect(methodEvidence(inventory, upstream, ids, paired).sampled).toEqual({ [route]: ids });
  expect(pairedImplementations(upstream, good, good)).toEqual({});
  for (const bad of [
    trace(call, `@site ${site}`, self, "power"),
    trace(binding, call, self, "power"),
    trace(call, binding, "power", self),
    trace(call, binding, `@body ${body}`, "power"),
    trace(call, binding, self, self, "power"),
    trace(call, binding, self, "power", "power"),
    trace(call, binding, self, "intensity"),
    trace("@call intensity", binding, self, "power"),
    trace(call, `${binding}0`, self, "power"),
    trace(call, binding.replace("bindings_material", "bindings_scene"), self, "power"),
    trace(call, binding, self.replace("lights.cpp", "material.cpp"), "power"),
    trace(call, binding, self.replace("setPower", "power"), "power"),
    trace(call, binding, self.replace("RectAreaLight", "PointLight"), "power"),
    trace(call, binding, self.replace(" RectAreaLight", "0 RectAreaLight"), "power"),
  ]) {
    expect(pairedImplementations(upstream, good, bad, "ordered")).toEqual({});
    expect(pairedImplementations(upstream, bad, bad, "ordered")).toEqual({});
  }
  for (const ctor of [PointLight, SpotLight, class extends RectAreaLight {}])
    expect(pairedImplementations({ RectAreaLight: ctor }, good, good, "ordered")).toEqual({});
  for (const id of [
    "RectAreaLight.power = 1",
    "RectAreaLight.power = 0.0",
    "PointLight.power = 0",
    "SpotLight.power = 0",
  ]) {
    const wrong = { [id]: { site, body, setter: true as const } };
    expect(methodEvidence(inventory, upstream, [id], wrong).unproven).toEqual([id]);
  }
  for (const forged of [
    { site: `${site}0`, body },
    { site, body: body.replace("setPower", "power") },
  ]) {
    const samples = Object.fromEntries(ids.map((id) => [id, { ...forged, setter: true as const }]));
    expect(methodEvidence(inventory, upstream, ids, samples).unproven).toEqual(ids);
  }
});

it("distinguishes setter dispatch from ordinary sites and nested writes", () => {
  const upstream = { Texture };
  const id = "Texture.needsPMREMUpdate = 1";
  const cases = buildCases(upstream, new Map()).cases.filter((one) => one.id === id);
  const site = "engine/abi/bindings_material.cpp:960";
  const body = "engine/scene/material.cpp:142 Texture::needsPMREMUpdate";
  const trace = (tag: string, prefix: string[] = []) =>
    runCases(
      cases,
      upstream,
      () => upstream,
      () =>
        [
          ...prefix,
          "@call needsPMREMUpdate",
          `${tag} ${site}`,
          `@self ${body}`,
          "needsPMREMUpdate",
        ].join("\n"),
    );
  const web = trace("@setsite");
  const pair = (native: typeof web) => pairedImplementations(upstream, web, native, "ordered");
  expect(pair(trace("@setsite"))).toEqual({ [id]: { site, body, setter: true } });
  expect(pair(trace("@site"))).toEqual({});
  expect(pair(trace("@setsite", ["@call helper", "@site engine/abi/helper.cpp:1"]))).toEqual({});
});

it("distinguishes omitted and null shadow cameras, detached fields and invalid viewport indices", () => {
  const upstream = { LightShadow, PerspectiveCamera, OrthographicCamera };
  const { cases } = buildCases(
    upstream,
    new Map([
      [
        "LightShadow",
        {
          name: "LightShadow",
          kind: "class",
          constructor: [{ name: "camera", type: "Camera | null", optional: true }],
          methods: [
            {
              name: "getViewport",
              overloads: [{ parameters: [{ name: "index", type: "number", optional: false }] }],
            },
          ],
        },
      ],
    ]),
  );
  class WrongCamera extends LightShadow {
    constructor(camera: import("three").Camera) {
      super(camera?.clone() ?? new PerspectiveCamera());
    }
    override copy(source: LightShadow) {
      super.copy(source);
      this.camera = source.camera;
      return this;
    }
  }
  class WrongFields extends LightShadow {
    constructor(camera: import("three").Camera) {
      super(camera);
      const size = this.mapSize;
      const matrix = this.matrix;
      Object.defineProperties(this, {
        mapSize: { get: () => size.clone() },
        matrix: { get: () => matrix.clone() },
      });
    }
    override getViewport() {
      return super.getViewport(0)?.clone();
    }
  }
  for (const [Candidate, ids] of [
    [
      WrongCamera,
      [
        "new LightShadow()",
        "new LightShadow(null)",
        "new LightShadow(PerspectiveCamera)",
        "new LightShadow(OrthographicCamera)",
        "LightShadow.camera (read)",
        "LightShadow.clone() [orthographic camera]",
      ],
    ],
    [
      WrongFields,
      [
        "LightShadow.matrix (read)",
        "LightShadow.mapSize (read)",
        "LightShadow.getViewport(0)",
        "LightShadow.getViewport(1)",
        "LightShadow.getViewport(2)",
      ],
    ],
  ] as const) {
    const selected = cases.filter((test) => ids.some((id) => id === test.id));
    expect(selected).toHaveLength(ids.length);
    const good = runCases(selected, upstream, () => upstream);
    const wrong = runCases(selected, upstream, () => ({ ...upstream, LightShadow: Candidate }));
    for (const id of ids) {
      expect(good.outcomes[id]).toBe("pass");
      expect(wrong.outcomes[id], id).toBe("mismatch");
    }
  }
  const id = "LightShadow.clone()";
  const bare = cases.filter((test) => test.id === id);
  expect(runCases(bare, upstream, () => upstream).outcomes[id]).toBe("upstream-refused");
});

it("separates target events from texture events and stops a shadow on listener failure", () => {
  const upstream = { LightShadow, RenderTarget };
  const { cases } = buildCases(upstream, new Map());
  class Cascade extends RenderTarget {
    override dispose() {
      try {
        super.dispose();
      } finally {
        this.texture.dispose();
      }
    }
  }
  class Continue extends LightShadow {
    override dispose() {
      try {
        this.map?.dispose();
      } finally {
        this.mapPass?.dispose();
      }
    }
  }
  class WrongError extends LightShadow {
    override dispose() {
      try {
        super.dispose();
      } catch {
        throw new Error("unrelated error");
      }
    }
  }
  for (const id of ["RenderTarget.dispose() [two attachments]", "LightShadow.dispose()"]) {
    const group = cases.filter((one) => one.id === id);
    expect(group).toHaveLength(1);
    expect(runCases(group, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(
      runCases(group, upstream, () => ({ ...upstream, RenderTarget: Cascade })).outcomes[id],
    ).toBe("mismatch");
    if (id === "LightShadow.dispose()")
      expect(
        runCases(group, upstream, () => ({ ...upstream, LightShadow: WrongError })).outcomes[id],
      ).toBe("mismatch");
    if (id === "LightShadow.dispose()")
      expect(
        runCases(group, upstream, () => ({ ...upstream, LightShadow: Continue })).outcomes[id],
      ).toBe("mismatch");
  }
});

it("rejects shared shadow cameras, copied maps and missing disposal callbacks", () => {
  const upstream = { LightShadow, PerspectiveCamera, RenderTarget };
  const { cases } = buildCases(upstream, new Map());
  class Wrong extends LightShadow {
    override copy(source: LightShadow) {
      super.copy(source);
      this.camera = source.camera;
      this.map = source.map;
      return this;
    }
    override dispose() {}
  }
  for (const id of [
    "LightShadow.copy(LightShadow) [camera]",
    "LightShadow.clone() [camera]",
    "LightShadow.dispose()",
  ]) {
    const group = cases.filter((one) => one.id === id);
    expect(runCases(group, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(
      runCases(group, upstream, () => ({ ...upstream, LightShadow: Wrong })).outcomes[id],
    ).toBe("mismatch");
  }
});

it("rejects shadow mutations before a camera or child metadata failure", () => {
  const upstream = { LightShadow, PerspectiveCamera };
  const { cases } = buildCases(upstream, new Map());
  class MutatesFirst extends LightShadow {
    override copy(source: LightShadow) {
      this.camera = source.camera;
      this.bias = source.bias;
      return super.copy(source);
    }
  }
  for (const part of ["camera", "child"]) {
    const id = `LightShadow.copy(LightShadow) [circular ${part} data]`;
    const selected = cases.filter((one) => one.id === id);
    expect(runCases(selected, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(
      runCases(selected, upstream, () => ({ ...upstream, LightShadow: MutatesFirst })).outcomes[id],
    ).toBe("mismatch");
  }
});

it("checks standalone shadow camera changes and the identity of mutable query results", () => {
  const upstream = { LightShadow, PerspectiveCamera, OrthographicCamera, Matrix4, Vector3 };
  const { cases } = buildCases(upstream, new Map());
  class Wrong extends LightShadow {
    override getCamera() {
      return this.camera?.clone();
    }
    override getFrameExtents() {
      return super.getFrameExtents().clone();
    }
    override getFrustum() {
      return super.getFrustum().clone();
    }
    override getViewport(index: number) {
      return super.getViewport(index)?.clone();
    }
  }
  for (const id of [
    "new LightShadow(PerspectiveCamera) [state]",
    "LightShadow.getCamera()",
    "LightShadow.getFrameExtents()",
    "LightShadow.getFrustum()",
    "LightShadow.getViewport(0) [live]",
  ]) {
    const group = cases.filter((one) => one.id === id);
    expect(runCases(group, upstream, () => upstream).outcomes[id]).toBe("pass");
    expect(
      runCases(group, upstream, () => ({ ...upstream, LightShadow: Wrong })).outcomes[id],
    ).toBe("mismatch");
  }
});

it("checks BundleGroup defaults, strict invalidation and independent recursive copies", () => {
  const upstream = { BundleGroup, Group };
  const cases = buildCases(upstream, new Map()).cases.filter(
    ({ id }) =>
      id === "new BundleGroup() [graph]" ||
      (id.startsWith("BundleGroup.") &&
        (id.endsWith("[revision]") || id.includes("needsUpdate = "))),
  );
  expect(cases).toHaveLength(6);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual(
    cases.map(() => "pass"),
  );
  class Dynamic extends BundleGroup {
    constructor() {
      super();
      this.static = false;
    }
  }
  class Truthy extends BundleGroup {
    override set needsUpdate(value: boolean) {
      if (value) super.needsUpdate = true;
    }
  }
  class CopyRevision extends BundleGroup {
    override copy(source: BundleGroup, recursive?: boolean) {
      super.copy(source, recursive);
      Object.defineProperty(this, "version", { value: source.version, writable: true });
      return this;
    }
  }
  for (const [id, wrong] of [
    ["new BundleGroup() [graph]", Dynamic],
    ["BundleGroup.needsUpdate = 1", Truthy],
    ["BundleGroup.clone() [revision]", CopyRevision],
    ["BundleGroup.copy(BundleGroup) [revision]", CopyRevision],
  ] as const)
    expect(
      runCases(
        cases.filter((one) => one.id === id),
        upstream,
        () => ({ Group, BundleGroup: wrong }),
      ).outcomes[id],
    ).toBe("mismatch");
});

it("pins BundleGroup invalidation to its scene implementation", () => {
  const id = "BundleGroup.needsUpdate = true";
  const site = "engine/abi/bindings_scene.cpp:1";
  const report = (body: string) => ({
    outcomes: { [id]: "pass" as const },
    sites: { [id]: [site] },
    bodies: { [id]: [body] },
    crossings: { [id]: ["needsUpdate"] },
    sameReceiver: { [id]: true },
    dispatches: { [id]: { method: "needsUpdate", site, setter: true as const } },
  });
  const match = (body: string) =>
    pairedImplementations({ BundleGroup }, report(body), report(body), "ordered");
  const body = "engine/scene/nodes.cpp:1 BundleGroup::needsUpdate";
  expect(match(body)).toEqual({ [id]: { site, body, setter: true } });
  expect(match(body.replace("nodes.cpp", "material.cpp"))).toEqual({});
  expect(match(body.replace("BundleGroup", "Group"))).toEqual({});
});

it("pairs only ordered writes to the same receiver and inherited setter on both targets", () => {
  class Child extends Texture {}
  const upstream = { Child, Texture };
  const id = "Child.needsUpdate = true";
  const site = "engine/abi/bindings_material.cpp:956";
  const body = "engine/scene/material.cpp:140 Texture::needsUpdate";
  const dispatch = { method: "needsUpdate", site, setter: true as const };
  const report = {
    outcomes: { [id]: "pass" as const },
    crossings: { [id]: ["needsUpdate"] },
    sites: { [id]: [site] },
    bodies: { [id]: [body] },
    sameReceiver: { [id]: true },
    dispatches: { [id]: dispatch },
  } satisfies Parameters<typeof pairedImplementations>[1];
  const match = (peer: Partial<Parameters<typeof pairedImplementations>[1]>) =>
    pairedImplementations(upstream, report, { ...report, ...peer }, "ordered");
  expect(pairedImplementations(upstream, report, report)).toEqual({});
  expect(match({})).toEqual({ [id]: { site, body, setter: true } });
  expect(match({ outcomes: { [id]: "mismatch" } })).toEqual({});
  expect(match({ sameReceiver: { [id]: false } })).toEqual({});
  expect(match({ crossings: { [id]: ["needsUpdate", "helper"] } })).toEqual({});
  expect(match({ sites: { [id]: [site, site] } })).toEqual({});
  expect(match({ bodies: { [id]: [body.replace("Texture", "Child")] } })).toEqual({});
  expect(match({ bodies: { [id]: [body.replace("140", "141")] } })).toEqual({});
  expect(match({ dispatches: { [id]: { method: "needsUpdate", site } } })).toEqual({});
  expect(match({ dispatches: { [id]: { ...dispatch, method: "other" } } })).toEqual({});
  expect(
    match({ dispatches: { [id]: { ...dispatch, site: site.replace("956", "957") } } }),
  ).toEqual({});
});

it("joins exact setter shapes only to the unique declaring accessor, retaining misses", () => {
  class Child extends Texture {}
  class Shadow extends Texture {}
  Object.defineProperty(Shadow.prototype, "needsUpdate", { get: () => true });
  const upstream = { Texture, Child, Shadow, Alias: Child };
  const route = "three accessors Texture.needsUpdate";
  const ids = [
    route,
    "three classes Texture",
    "three/webgpu classes Child",
    "three classes Shadow",
    "three classes Alias",
    "three fields Texture.needsUpdate",
    "three methods Texture.needsUpdate",
  ];
  const sample = {
    site: "engine/abi/bindings_material.cpp:956",
    body: "engine/scene/material.cpp:140 Texture::needsUpdate",
    setter: true as const,
  };
  const writes = ["Child.needsUpdate = true", "Child.needsUpdate = false", "Child.needsUpdate = 1"];
  const misses = [
    "Child.needsUpdate = 0",
    "Child.needsUpdate = 1.0",
    "Child.needsUpdate = true extra",
    "Child.needsUpdate(true)",
    "Child.needsUpdate (read)",
    "Alias.needsUpdate = true",
    "Shadow.needsUpdate = true",
  ];
  const cases = [...writes, ...misses];
  const samples = Object.fromEntries(cases.map((id) => [id, sample]));
  const evidence = methodEvidence(ids, upstream, cases, samples);
  expect(evidence.sampled).toEqual({ [route]: writes });
  expect(evidence.unproven).toEqual(misses);
  expect(evidence.withoutSample).toEqual(ids.slice(1));
  for (const inventory of [
    ids.slice(1),
    ids.filter((id) => !id.endsWith("classes Child")),
    ids.filter((id) => !id.endsWith("classes Texture")),
    [...ids, "three classes Child"],
    [...ids, "three/webgpu classes Texture"],
    [...ids, "three/webgpu accessors Texture.needsUpdate"],
    [...ids.slice(1), "three/webgpu accessors Texture.needsUpdate"],
  ]) {
    expect(methodEvidence(inventory, upstream, cases, samples).sampled).toEqual({});
  }
  const id = "Child.needsUpdate = true";
  expect(
    methodEvidence(ids, upstream, writes, { [id]: { site: sample.site, body: sample.body } })
      .sampled,
  ).toEqual({});
  expect(methodEvidence(ids, upstream, writes, { [id]: sample }).unproven).toEqual(writes.slice(1));
});

it("keeps unobserved signatures and aliases open when a shared method is sampled", () => {
  const ids = [
    "three methods Base.move",
    "three/webgpu methods Mesh.own",
    "three classes Base",
    "three/webgpu classes Mesh",
  ];
  class Base {
    move() {}
  }
  class Mesh extends Base {
    own() {}
  }
  const upstream = { Base, Mesh, Alias: Mesh };
  const samples = {
    "Mesh.move(1)": { site: "engine/abi/scene.cpp:1", body: "engine/scene/base.cpp:2 Base::move" },
    "Mesh.own()": { site: "engine/abi/scene.cpp:3", body: "engine/scene/other.cpp:1 Other::own" },
    "Alias.move(1)": { site: "engine/abi/scene.cpp:1", body: "engine/scene/base.cpp:2 Base::move" },
  };
  const cases = [...Object.keys(samples), "Mesh.move(0)", "Base.move(0)", "Mesh.position (read)"];
  const evidence = methodEvidence(ids, upstream, cases, samples);
  expect(evidence.sampled).toEqual({ "three methods Base.move": ["Mesh.move(1)"] });
  expect(evidence.withoutSample).toEqual(ids.slice(1));
  expect(evidence.unproven).toEqual([
    "Mesh.own()",
    "Alias.move(1)",
    "Mesh.move(0)",
    "Base.move(0)",
    "Mesh.position (read)",
  ]);
  expect(() => methodEvidence([], upstream, cases, samples)).toThrow();
  expect(() => methodEvidence(ids, {}, cases, samples)).toThrow();
  expect(() => methodEvidence(ids, upstream, [], samples)).toThrow();
  expect(
    methodEvidence([...ids, "three/webgpu methods Base.move"], upstream, cases, samples).sampled,
  ).toEqual({});
});

it("detects altered event identity, listener membership and empty-list cleanup", () => {
  const upstream = { Object3D };
  const id = "Object3D.dispatchEvent({ type: 'a' })";
  const cases = buildCases(upstream, new Map()).cases.filter((c) => c.id === id);
  const outcome = (ctor: unknown) =>
    runCases(cases, upstream, () => ({ Object3D: ctor })).outcomes[id];
  expect(outcome(Object3D)).toBe("pass");
  class Cloned extends Object3D {
    override dispatchEvent(event: { type: "added" }) {
      super.dispatchEvent({ ...event });
    }
  }
  class Absent extends Object3D {
    override hasEventListener() {
      return false;
    }
  }
  class Stale extends Object3D {
    override dispatchEvent(event: { type: "added"; target?: unknown }) {
      super.dispatchEvent(event);
      event.target = this;
    }
  }
  for (const mutant of [Cloned, Absent, Stale]) expect(outcome(mutant)).toBe("mismatch");
});

it("requires independent morph attributes, raw arrays and groups after deindexing", () => {
  const upstream = { BufferGeometry, BufferAttribute };
  const cases = buildCases(upstream, new Map()).cases.filter((c) =>
    c.id.startsWith("BufferGeometry.toNonIndexed("),
  );
  expect(cases).toHaveLength(3);
  const outcome = (ctor: unknown) =>
    runCases(cases, upstream, () => ({ ...upstream, BufferGeometry: ctor })).outcomes;
  expect(Object.values(outcome(BufferGeometry))).toEqual(["pass", "pass", "pass"]);
  class Lost extends BufferGeometry {
    override toNonIndexed() {
      const result = super.toNonIndexed();
      Object.setPrototypeOf(result, Lost.prototype);
      result.morphAttributes.normal = [];
      return result;
    }
  }
  class Same extends BufferGeometry {
    override toNonIndexed() {
      return this;
    }
  }
  for (const ctor of [Lost, Same])
    expect(outcome(ctor)["BufferGeometry.toNonIndexed() [relative]"]).toBe("mismatch");
});

it("observes the unlit line node hierarchy, stroke parameters and clone isolation", () => {
  const upstream = { LineBasicNodeMaterial, NodeMaterial, LineBasicMaterial, Color, Texture };
  const name = "LineBasicNodeMaterial";
  const cases = buildCases(
    upstream,
    new Map([
      [
        name,
        {
          name,
          kind: "class",
          constructor: [
            { name: "parameters", type: "Partial<LineBasicNodeMaterial>", optional: true },
          ],
          methods: [{ name: "setValues", overloads: [{ parameters: [] }] }],
        },
      ],
    ]),
  ).cases.filter(
    ({ id }) =>
      id.startsWith(`new ${name}(`) ||
      id === `${name}.setValues()` ||
      id === `${name}.linewidth (read)`,
  );
  expect(cases).toHaveLength(4);
  expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual(
    cases.map(() => "pass"),
  );
  const Broken = new Proxy(LineBasicNodeMaterial, {
    construct(target, args) {
      const material = Reflect.construct(target, args);
      material.linewidth = 9;
      return material;
    },
  });
  const wrong = runCases(cases, upstream, () => ({ ...upstream, LineBasicNodeMaterial: Broken }));
  expect(Object.values(wrong.outcomes)).toEqual(cases.map(() => "mismatch"));
});

it("observes lit node constructors, setValues and independent environment rotations", () => {
  const upstream = { MeshLambertNodeMaterial, MeshPhongNodeMaterial, NodeMaterial, Euler, Color };
  for (const Type of [MeshLambertNodeMaterial, MeshPhongNodeMaterial]) {
    const cases = buildCases(
      upstream,
      new Map([
        [
          Type.name,
          {
            name: Type.name,
            kind: "class",
            constructor: [{ name: "parameters", type: `Partial<${Type.name}>`, optional: true }],
            methods: [{ name: "setValues", overloads: [{ parameters: [] }] }],
          },
        ],
      ]),
    ).cases.filter(
      ({ id }) =>
        id.startsWith(`new ${Type.name}(`) ||
        id === `${Type.name}.setValues()` ||
        id === `${Type.name}.envMapRotation (read)`,
    );
    expect(cases.length).toBeGreaterThanOrEqual(4);
    expect(Object.values(runCases(cases, upstream, () => upstream).outcomes)).toEqual(
      cases.map(() => "pass"),
    );
    const Broken = new Proxy(Type, {
      construct(target, args) {
        const material = Reflect.construct(target, args);
        material.opacity = 0.0625;
        material.envMapRotation.x = 0.625;
        return material;
      },
    });
    const wrong = runCases(cases, upstream, () => ({ ...upstream, [Type.name]: Broken }));
    expect(Object.values(wrong.outcomes)).toEqual(cases.map(() => "mismatch"));
  }
});
