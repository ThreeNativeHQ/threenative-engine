import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  RepeatWrapping,
  Scene,
  Skeleton,
  SkinnedMesh,
  Texture,
  Vector3,
} from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DiscreteLodPlugin,
  TN_DISCRETE_LOD,
  baseGeometryOf,
  lodBias,
  markStreamedGeometry,
  setLodBias,
  updateModelLods,
  updateRigLods,
  upgradeStreamedGeometry,
} from "../src/model-lod.js";
import { streamedTextureUpgrade } from "../src/streamed-textures.js";

// PRD-377 §6 — the runtime side: the loader's reader builds index-only levels that share the base
// attributes, and the engine's per-frame selection swaps the mesh's geometry by projected error.

const SCHEMA = 1;
const BASE_INDICES = [0, 1, 2, 1, 3, 2, 1, 4, 3, 4, 5, 3, 0, 2, 1, 3, 1, 2];
const LEVEL_INDICES = [
  [0, 1, 2, 1, 3, 2, 1, 4, 3, 4, 5, 3],
  [0, 1, 2, 1, 3, 2],
];

function baseGeometry(): BufferGeometry {
  const geometry = new BufferGeometry();
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1, 2, 0, 0, 2, 0, 1]);
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(Uint32Array.from(BASE_INDICES), 1));
  geometry.computeBoundingSphere();
  return geometry;
}

function mesh(): Mesh {
  return new Mesh(baseGeometry(), undefined);
}

interface IParserShape {
  readonly associations: Map<object, { meshes?: number; primitives?: number }>;
  getDependency(type: string, index: number): Promise<{ array: ArrayLike<number> }>;
  readonly json: { meshes?: { primitives?: { extensions?: Record<string, unknown> }[] }[] };
}

function parserFor(
  target: Mesh,
  def: Record<string, unknown>,
  arrays: readonly (readonly number[])[] = LEVEL_INDICES,
): IParserShape {
  return {
    associations: new Map([[target, { meshes: 0, primitives: 0 }]]),
    getDependency: async (_type, index) => ({ array: Uint32Array.from(arrays[index] ?? []) }),
    json: { meshes: [{ primitives: [{ extensions: { [TN_DISCRETE_LOD]: def } }] }] },
  };
}

function definition(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    absoluteErrors: [0.05, 5],
    counts: [4, 2],
    errors: [0.05, 5],
    indices: [0, 1],
    lod0Triangles: 6,
    schemaVersion: SCHEMA,
    sharedVertexBuffers: true,
    strategy: "discrete",
    ...overrides,
  };
}

afterEach(() => {
  setLodBias(1);
  vi.restoreAllMocks();
});

describe("DiscreteLodPlugin", () => {
  it.each([
    { name: "unit scale", scale: [1, 1, 1], bakedScale: 1, triangles: 4 },
    {
      name: "uniform world scale",
      scale: [2.42232295, 2.42232295, 2.42232295],
      bakedScale: 1,
      triangles: 6,
    },
    { name: "maximum X world axis", scale: [2.42232295, 1, 1], bakedScale: 1, triangles: 6 },
    { name: "maximum Y world axis", scale: [1, 2.42232295, 1], bakedScale: 1, triangles: 6 },
    { name: "maximum Z world axis", scale: [1, 1, 2.42232295], bakedScale: 1, triangles: 6 },
    { name: "geometry-baked scale counted once", scale: [1, 1, 1], bakedScale: 1.4, triangles: 4 },
  ])("projects local error with $name", async ({ scale, bakedScale, triangles }) => {
    const target = mesh();
    const plugin = new DiscreteLodPlugin();
    plugin.setParser(parserFor(target, definition({ absoluteErrors: [0.0604127214, 5] })) as never);
    await plugin.afterRoot({ scene: target });
    plugin.attach(target, { hysteresis: 0.15, maxPixelError: 1 });
    if (bakedScale !== 1) {
      target.geometry = target.geometry
        .clone()
        .applyMatrix4(new Matrix4().makeScale(bakedScale, bakedScale, bakedScale));
    }
    const parent = new Group();
    parent.scale.fromArray(scale);
    parent.add(target);
    const scene = new Scene();
    scene.add(parent);
    scene.updateMatrixWorld(true);
    const sphere = target.geometry.boundingSphere?.clone();
    expect(sphere).toBeDefined();
    if (sphere == null) throw new Error("Missing test bounds");
    sphere.applyMatrix4(target.matrixWorld);
    // F = 1000, physical nearest depth = 40, bias = 2.5: 0.6041 px local, 1.4634 px scaled.
    const camera = new PerspectiveCamera(90, 1, 0.1, 1000);
    camera.position.z = sphere.center.z + sphere.radius + 40;
    camera.updateMatrixWorld(true);
    setLodBias(2.5);
    expect(updateModelLods(scene, camera, 2000)).toBe(triangles);
    expect(target.geometry.index?.count).toBe(triangles * 3);
  });

  it("builds index-only levels that share the base vertex attributes", async () => {
    const target = mesh();
    const plugin = new DiscreteLodPlugin();
    const parser = parserFor(target, definition());
    plugin.setParser(parser as never);
    await plugin.afterRoot({ scene: target });
    // The shadow LOD sync re-walks only when this moved, so registration must bump it.
    const host = globalThis as Record<symbol, unknown>;
    const versionKey = Symbol.for("threenative.discreteLodChainsVersion");
    const before = host[versionKey] as number | undefined;
    expect(plugin.attach(target, { hysteresis: 0.15, maxPixelError: 1 })).toBe(1);
    expect(host[versionKey] as number).toBeGreaterThan(before ?? -1);

    const scene = new Scene();
    scene.add(target);
    const coarsest = (target as Mesh & { geometry: BufferGeometry }).geometry;
    // Far away: the 0.05-unit error projects under the pixel budget with room for hysteresis.
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.position.set(0, 0, 100);
    camera.updateMatrixWorld(true);
    const triangles = updateModelLods(scene, camera, 1080);
    expect(triangles).toBe(4);
    const selected = (target as Mesh & { geometry: BufferGeometry }).geometry;
    expect(selected).not.toBe(coarsest);
    expect(selected.getAttribute("position")).toBe(coarsest.getAttribute("position"));
    expect(selected.index?.count).toBe(12);
  });

  it("refines to LOD0 immediately when the object is close", async () => {
    const target = mesh();
    const base = target.geometry;
    const plugin = new DiscreteLodPlugin();
    plugin.setParser(parserFor(target, definition()) as never);
    await plugin.afterRoot({ scene: target });
    plugin.attach(target, { hysteresis: 0.15, maxPixelError: 1 });

    const scene = new Scene();
    scene.add(target);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.position.set(0, 0, 3);
    camera.updateMatrixWorld(true);
    updateModelLods(scene, camera, 1080);
    expect((target as Mesh & { geometry: BufferGeometry }).geometry).toBe(base);
    expect(baseGeometryOf(target)).toBe(base);
  });

  it("keeps full detail and reports when the payload schema is unknown", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const target = mesh();
    const base = target.geometry;
    const plugin = new DiscreteLodPlugin();
    plugin.setParser(parserFor(target, definition({ schemaVersion: 99 })) as never);
    await plugin.afterRoot({ scene: target });
    expect(plugin.attach(target, undefined)).toBe(0);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("TN_DISCRETE_LOD_INVALID"));
    expect(target.geometry).toBe(base);
  });

  it("keeps full detail when LOD0 no longer matches the baked chain", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const target = mesh();
    const base = target.geometry;
    const plugin = new DiscreteLodPlugin();
    plugin.setParser(parserFor(target, definition({ lod0Triangles: 999 })) as never);
    await plugin.afterRoot({ scene: target });
    expect(plugin.attach(target, undefined)).toBe(0);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("LOD0 triangles"));
    expect(target.geometry).toBe(base);
  });

  it("refuses a non-reducing level instead of installing a chain", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const target = mesh();
    const plugin = new DiscreteLodPlugin();
    // level 1 carries the same 6 triangles as LOD0, so the pair is not a reduction.
    plugin.setParser(
      parserFor(target, definition({ counts: [6, 2], errors: [0.05, 5], lod0Triangles: 6 }), [
        BASE_INDICES,
        LEVEL_INDICES[1] as number[],
      ]) as never,
    );
    await plugin.afterRoot({ scene: target });
    expect(plugin.attach(target, undefined)).toBe(0);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("TN_DISCRETE_LOD_INVALID"));
  });

  it("leaves node identity, transform, material and shadow flags intact", async () => {
    const target = mesh();
    const material = new MeshBasicMaterial();
    target.material = material;
    target.name = "hull";
    target.position.set(3, 1, -2);
    target.castShadow = true;
    target.receiveShadow = true;
    const plugin = new DiscreteLodPlugin();
    plugin.setParser(parserFor(target, definition()) as never);
    await plugin.afterRoot({ scene: target });
    plugin.attach(target, { hysteresis: 0.15, maxPixelError: 1 });

    const scene = new Scene();
    scene.add(target);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.position.set(0, 0, 100);
    camera.updateMatrixWorld(true);
    updateModelLods(scene, camera, 1080);

    expect(target.name).toBe("hull");
    expect(target.material).toBe(material);
    expect(target.position.toArray()).toEqual([3, 1, -2]);
    expect(target.castShadow).toBe(true);
    expect(target.receiveShadow).toBe(true);
  });

  it("isolates two instances that share one base geometry", async () => {
    const base = baseGeometry();
    const left = new Mesh(base, undefined);
    const right = new Mesh(base, undefined);
    for (const instance of [left, right]) {
      const plugin = new DiscreteLodPlugin();
      plugin.setParser(parserFor(instance, definition()) as never);
      await plugin.afterRoot({ scene: instance });
      plugin.attach(instance, { hysteresis: 0.15, maxPixelError: 1 });
    }

    const scene = new Scene();
    scene.add(left);
    scene.add(right);
    const far = new PerspectiveCamera(60, 1, 0.1, 1000);
    far.position.set(0, 0, 100);
    far.updateMatrixWorld(true);
    updateModelLods(scene, far, 1080);

    // Each instance built its own derived level; neither swap touched the other.
    expect(left.geometry).not.toBe(base);
    expect(right.geometry).not.toBe(base);
    expect(left.geometry).not.toBe(right.geometry);
    expect(left.geometry.getAttribute("position")).toBe(base.getAttribute("position"));
    expect(right.geometry.getAttribute("position")).toBe(base.getAttribute("position"));
    expect(base.index?.count).toBe(BASE_INDICES.length);

    // Releasing one instance must not destroy the sibling's shared attributes.
    const position = base.getAttribute("position") as BufferAttribute;
    left.geometry.dispose();
    expect(right.geometry.getAttribute("position")).toBe(position);
    expect(position.array.byteLength).toBeGreaterThan(0);
    expect(base.index?.count).toBe(BASE_INDICES.length);
    expect(baseGeometryOf(right)).toBe(base);
  });
});

describe("adaptive LOD bias on the CPU path", () => {
  it("shares adaptive LOD bias across duplicated entry modules", async () => {
    const previous = lodBias();
    vi.resetModules();
    const main = await import("../src/model-lod.js");
    vi.resetModules();
    const world = await import("../src/model-lod.js");
    try {
      expect(main.setLodBias).not.toBe(world.setLodBias);
      main.setLodBias(1);
      expect(world.biasedLodDistance(46)).toBe(46);
      world.setLodBias(2.5);
      expect(main.lodBias()).toBe(2.5);
      expect(main.biasedLodDistance(46)).toBe(115);
      main.setLodBias(1.4);
      expect(world.lodBias()).toBe(1.4);
      expect(world.biasedLodDistance(46)).toBeCloseTo(64.4);
      for (const invalid of [0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        world.setLodBias(2.5);
        main.setLodBias(invalid);
        expect(world.lodBias()).toBe(1);
        expect(world.biasedLodDistance(46)).toBe(46);
      }
    } finally {
      main.setLodBias(previous);
      world.setLodBias(previous);
      vi.resetModules();
    }
  });

  it("coarsens a fixed-distance selection and never refines it below what was authored", async () => {
    const target = mesh();
    const plugin = new DiscreteLodPlugin();
    plugin.setParser(parserFor(target, definition()) as never);
    await plugin.afterRoot({ scene: target });
    plugin.attach(target, { hysteresis: 0.15, maxPixelError: 1 });
    const scene = new Scene();
    scene.add(target);

    // 46 m out: the chain's first derived level (error 0.05) projects just over the one-pixel
    // budget, so the authored level is LOD0 and the coarsening hysteresis has nothing to accept.
    const camera = new PerspectiveCamera(60, 1, 0.1, 100_000);
    camera.position.set(0, 0, 46);
    camera.updateMatrixWorld(true);
    setLodBias(1);
    updateModelLods(scene, camera, 1080);
    expect((target as Mesh & { geometry: BufferGeometry }).geometry).toBe(baseGeometryOf(target));

    // The same distance under a bias is ~64 m of effective distance, inside the derived level's
    // budget and inside the hysteresis band, so the switch moves earlier and it takes over.
    setLodBias(1.4);
    updateModelLods(scene, camera, 1080);
    const coarse = (target as Mesh & { geometry: BufferGeometry }).geometry;
    expect(coarse).not.toBe(baseGeometryOf(target));
    expect(coarse.index?.count).toBe(12);

    // A camera already at the coarsest level is never refined by a bias.
    const far = new PerspectiveCamera(60, 1, 0.1, 100_000);
    far.position.set(0, 0, 100_000);
    far.updateMatrixWorld(true);
    updateModelLods(scene, far, 1080);
    const coarsest = (target as Mesh & { geometry: BufferGeometry }).geometry;
    expect(coarsest.index?.count).toBe(6);
    expect(coarsest).not.toBe(baseGeometryOf(target));
  });
});

describe("streamed coarse geometry", () => {
  it("draws the full model and its chain on every mesh over it, clones included, once it lands", async () => {
    // PRD-860 Phase 3: the game builds from the coarse companion; the full file lands later.
    const full = mesh();
    const plugin = new DiscreteLodPlugin();
    plugin.setParser(parserFor(full, definition()) as never);
    await plugin.afterRoot({ scene: full });
    plugin.attach(full, { hysteresis: 0.15, maxPixelError: 1 });

    const coarse = new BufferGeometry();
    coarse.setAttribute(
      "position",
      new BufferAttribute(new Float32Array([0, 0, 0, 2, 0, 0, 0, 0, 1]), 3),
    );
    coarse.setAttribute("uv", new BufferAttribute(new Float32Array(6), 2));
    coarse.setIndex([0, 1, 2]);
    markStreamedGeometry(coarse);
    const ship = new Mesh(coarse, new MeshBasicMaterial());
    const scene = new Scene();
    scene.add(ship, ship.clone());
    const camera = new PerspectiveCamera(60, 1, 0.1, 1e6);
    camera.position.set(0, 0, 3);
    scene.updateMatrixWorld(true);
    // Coarse and unchained until the full model lands: nothing selected, both meshes kept.
    expect(updateModelLods(scene, camera, 2000)).toBe(0);

    upgradeStreamedGeometry(coarse, full.geometry);
    expect(coarse.getAttribute("position")).toBe(full.geometry.getAttribute("position"));
    expect(coarse.getAttribute("uv")).toBeUndefined();
    expect(coarse.index?.count).toBe(BASE_INDICES.length);
    // Near: both draw the full base, six triangles each.
    expect(updateModelLods(scene, camera, 2000)).toBe(12);
    // Far: both walk the full chain to its coarsest level.
    camera.position.set(0, 0, 1e5);
    camera.updateMatrixWorld(true);
    expect(updateModelLods(scene, camera, 2000)).toBe(4);
    for (const child of scene.children) expect((child as Mesh).geometry.index?.count).toBe(6);
  });
});

describe("streamedTextureUpgrade (PRD-860 Phase 2)", () => {
  /** A texture stand-in: only `dispose` matters to the swap. */
  const texture = () => ({ dispose: vi.fn(), isTexture: true });

  // PRD-860 AC-6 judge, 2026-11-10: Midway sets `anisotropy` on each loaded texture; the whole
  // texture swapped in with the default 1, and the SBD's wing star smeared at a grazing angle.
  it("carries what the game set on the resident texture onto the whole one", () => {
    const resident = new Texture();
    resident.anisotropy = 8;
    resident.wrapS = RepeatWrapping;
    resident.repeat.set(2, 3);
    resident.userData.team = "blue";
    const whole = new Texture();
    const coarse = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ map: resident }));
    const full = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ map: whole }));
    expect(streamedTextureUpgrade([coarse])([full], true)).toBe(1);
    expect((coarse.material as MeshBasicMaterial).map).toBe(whole);
    expect(whole.anisotropy).toBe(8);
    expect(whole.wrapS).toBe(RepeatWrapping);
    expect(whole.repeat.toArray()).toEqual([2, 3]);
    expect(whole.userData).toEqual({ team: "blue" });
  });

  it("gives each coarse material the full model's texture in every slot both hold, and releases the old", () => {
    const [coarseMap, coarseNormal, fullMap, fullNormal] = [
      texture(),
      texture(),
      texture(),
      texture(),
    ];
    const coarse = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
    const full = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
    Object.assign(coarse.material, { map: coarseMap, normalMap: coarseNormal });
    Object.assign(full.material, { map: fullMap, normalMap: fullNormal });
    expect(streamedTextureUpgrade([coarse])([full], true)).toBe(2);
    expect((coarse.material as unknown as { map: unknown }).map).toBe(fullMap);
    expect((coarse.material as unknown as { normalMap: unknown }).normalMap).toBe(fullNormal);
    expect(coarseMap.dispose).toHaveBeenCalledTimes(1);
    expect(coarseNormal.dispose).toHaveBeenCalledTimes(1);
    expect(fullMap.dispose).not.toHaveBeenCalled();
  });

  it("keeps a slot the full model does not fill, and a texture both models share", () => {
    const [kept, shared, only] = [texture(), texture(), texture()];
    const coarse = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
    const full = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
    Object.assign(coarse.material, { map: shared, emissiveMap: kept });
    Object.assign(full.material, { map: shared, roughnessMap: only });
    expect(streamedTextureUpgrade([coarse])([full], true)).toBe(0);
    expect((coarse.material as unknown as { emissiveMap: unknown }).emissiveMap).toBe(kept);
    expect(kept.dispose).not.toHaveBeenCalled();
    expect(shared.dispose).not.toHaveBeenCalled();
  });

  it("swaps one material shared by two meshes once, and disposes its old texture once", () => {
    const [old, next] = [texture(), texture()];
    const material = new MeshBasicMaterial();
    const fullMaterial = new MeshBasicMaterial();
    Object.assign(material, { map: old });
    Object.assign(fullMaterial, { map: next });
    const meshes = [
      new Mesh(new BufferGeometry(), material),
      new Mesh(new BufferGeometry(), material),
    ];
    const fulls = [
      new Mesh(new BufferGeometry(), fullMaterial),
      new Mesh(new BufferGeometry(), fullMaterial),
    ];
    expect(streamedTextureUpgrade(meshes)(fulls, true)).toBe(1);
    expect(old.dispose).toHaveBeenCalledTimes(1);
  });

  // Review of #643: the game may set its own texture or material while the full model downloads.
  it("leaves a texture or material the game set before the full model landed, and releases the unused full copy", () => {
    const [resident, team, whole] = [texture(), texture(), texture()];
    const coarse = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
    const swapped = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
    Object.assign(coarse.material, { map: resident });
    Object.assign(swapped.material, { map: resident });
    const upgrade = streamedTextureUpgrade([coarse, swapped]);
    Object.assign(coarse.material, { map: team });
    const own = new MeshBasicMaterial();
    swapped.material = own;
    const full = [
      new Mesh(new BufferGeometry(), new MeshBasicMaterial()),
      new Mesh(new BufferGeometry(), new MeshBasicMaterial()),
    ];
    for (const mesh of full) Object.assign(mesh.material, { map: whole });
    expect(upgrade(full, true)).toBe(0);
    expect((coarse.material as unknown as { map: unknown }).map).toBe(team);
    expect(swapped.material).toBe(own);
    expect(team.dispose).not.toHaveBeenCalled();
    expect(whole.dispose).toHaveBeenCalledTimes(1);
  });

  it("gives a clone of the coarse material on the mesh the whole texture too", () => {
    const [resident, whole] = [texture(), texture()];
    const coarse = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
    Object.assign(coarse.material, { map: resident });
    const upgrade = streamedTextureUpgrade([coarse]);
    coarse.material = (coarse.material as MeshBasicMaterial).clone();
    Object.assign(coarse.material, { map: resident });
    const full = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
    Object.assign(full.material, { map: whole });
    expect(upgrade([full], true)).toBe(1);
    expect((coarse.material as unknown as { map: unknown }).map).toBe(whole);
    expect(resident.dispose).toHaveBeenCalledTimes(1);
    expect(whole.dispose).not.toHaveBeenCalled();
  });

  it("keeps the coarse textures and releases the full model's copies when no resident mips were served", () => {
    const [coarseMap, fullMap] = [texture(), texture()];
    const coarse = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
    const full = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
    Object.assign(coarse.material, { map: coarseMap });
    Object.assign(full.material, { map: fullMap });
    expect(streamedTextureUpgrade([coarse])([full], false)).toBe(0);
    expect((coarse.material as unknown as { map: unknown }).map).toBe(coarseMap);
    expect(coarseMap.dispose).not.toHaveBeenCalled();
    expect(fullMap.dispose).toHaveBeenCalledTimes(1);
  });
});

describe("ModelLod on the owned engine (PRD-898 J2)", () => {
  it("hands each chain over once and selects every mesh in one engine call a frame", async () => {
    const target = mesh();
    const plugin = new DiscreteLodPlugin();
    plugin.setParser(parserFor(target, definition()) as never);
    await plugin.afterRoot({ scene: target });
    plugin.attach(target, { hysteresis: 0.15, maxPixelError: 1 });
    const scene = new Scene();
    scene.add(target);
    const attach = vi.fn();
    (target as Mesh & Record<string, unknown>).__tnModelLodAttach = attach;
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    const select = vi.fn().mockReturnValue([]).mockReturnValueOnce([0, 1]);
    (camera as PerspectiveCamera & Record<string, unknown>).__tnModelLodSelect = select;
    const sets = vi.fn();
    (camera as PerspectiveCamera & Record<string, unknown>).__tnModelLodMeshes = sets;
    const reads = vi.spyOn(target.matrixWorld, "getMaxScaleOnAxis");

    expect(updateModelLods(scene, camera, 1080)).toBe(4);
    const chosen = (target as Mesh & { geometry: BufferGeometry }).geometry;
    expect(chosen.index?.count).toBe(12);
    expect(updateModelLods(scene, camera, 1080)).toBe(4);
    expect((target as Mesh & { geometry: BufferGeometry }).geometry).toBe(chosen);

    expect(attach).toHaveBeenCalledTimes(1);
    const [errors, local, maxPixelError, hysteresis, current] = attach.mock.calls[0] as unknown[];
    expect(errors).toEqual([0, 0.05, 5]);
    expect(local).toHaveLength(4);
    expect([maxPixelError, hysteresis, current]).toEqual([1, 0.15, 0]);
    expect(select).toHaveBeenCalledTimes(2);
    expect(select.mock.calls[0]).toEqual([1080, 1]);
    expect(sets).toHaveBeenCalledTimes(1); // the mesh set crossed once, not every frame
    expect(sets.mock.calls[0]).toEqual([[target]]);
    // Core's adaptive bias reaches the engine, which keeps no copy of it.
    setLodBias(2);
    updateModelLods(scene, camera, 1080);
    expect(select.mock.calls[2]?.[1]).toBe(2);
    expect(reads).not.toHaveBeenCalled();
  });

  it("batches joined-rung authorities on their container and handles activation, deactivation, and refusal", async () => {
    const container = new Group();
    const m0 = mesh();
    const m1 = mesh();
    container.add(m0, m1);
    const prototype = new Group();
    for (let i = 0; i < 2; i += 1) {
      const g = new BufferGeometry();
      g.setAttribute(
        "position",
        new BufferAttribute(new Float32Array([0, 0, i, 1, 0, i, 0, 1, i]), 3),
      );
      g.setIndex(new BufferAttribute(Uint32Array.from([0, 1, 2]), 1));
      g.computeBoundingSphere();
      prototype.add(new Mesh(g, undefined));
    }
    const associations = new Map<object, Record<string, number>>([
      [container, { meshes: 0, nodes: 0 }],
      [m0, { meshes: 0, nodes: 0, primitives: 0 }],
      [m1, { meshes: 0, nodes: 0, primitives: 1 }],
    ]);
    const parser = {
      associations,
      getDependency: async (type: string, index: number) =>
        type === "mesh" ? prototype : { array: Uint32Array.from(LEVEL_INDICES[index] ?? []) },
      json: {
        extensions: {
          [TN_DISCRETE_LOD]: {
            joined: [
              {
                draws: 2,
                error: 8,
                mesh: "hull__lod_join",
                primitives: 2,
                sources: ["hull#0", "hull#1"],
                triangles: 2,
              },
            ],
          },
        },
        meshes: [
          {
            name: "hull",
            primitives: [
              { extensions: { [TN_DISCRETE_LOD]: definition() } },
              { extensions: { [TN_DISCRETE_LOD]: definition() } },
            ],
          },
          { name: "hull__lod_join", primitives: [{}, {}] },
        ],
      },
    };

    const plugin = new DiscreteLodPlugin();
    plugin.setParser(parser as never);
    await plugin.afterRoot({ scene: container });
    plugin.attach(container, { hysteresis: 0.15, maxPixelError: 1 });

    const scene = new Scene();
    scene.add(container);
    const attachContainer = vi.fn();
    const attachM0 = vi.fn();
    const attachM1 = vi.fn();
    (container as Group & Record<string, unknown>).__tnModelLodAttach = attachContainer;
    (m0 as Mesh & Record<string, unknown>).__tnModelLodAttach = attachM0;
    (m1 as Mesh & Record<string, unknown>).__tnModelLodAttach = attachM1;
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    const select = vi
      .fn()
      .mockReturnValueOnce([0, 3])
      .mockReturnValueOnce([0, 1, 1, 1])
      .mockReturnValueOnce([0, 3, 1, 0]);
    (camera as PerspectiveCamera & Record<string, unknown>).__tnModelLodSelect = select;
    const sets = vi.fn();
    (camera as PerspectiveCamera & Record<string, unknown>).__tnModelLodMeshes = sets;
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});

    // Frame 1: joined rung (index 3) activates on container
    expect(updateModelLods(scene, camera, 1080)).toBe(2);
    expect(attachContainer).toHaveBeenCalledTimes(1);
    expect(attachM0).not.toHaveBeenCalled();
    expect(attachM1).toHaveBeenCalledTimes(1);
    expect(attachContainer.mock.calls[0]?.[0]).toEqual([0, 0.05, 5, 8]);
    expect(sets.mock.calls[0]).toEqual([[container, m1]]);
    expect(m0.visible).toBe(false);
    expect(m1.visible).toBe(false);

    // Frame 2: returns to discrete LOD1 (4 triangles each = 8 total)
    expect(updateModelLods(scene, camera, 1080)).toBe(8);
    expect(m0.visible).toBe(true);
    expect(m1.visible).toBe(true);
    expect(m0.geometry.index?.count).toBe(12);

    // Frame 3: moving sibling invalidates baseline -> refused -> reset to LOD0 & re-attached at 0
    m1.position.x = 5;
    m1.updateMatrix();
    expect(updateModelLods(scene, camera, 1080)).toBe(12);
    expect(m0.visible).toBe(true);
    expect(m0.geometry.index?.count).toBe(18);
    expect(attachContainer).toHaveBeenCalledTimes(2);
    expect(attachContainer.mock.calls[1]?.[4]).toBe(0);
  });
});

describe("ModelLod on a skinned mesh (PRD-486)", () => {
  /** Two bones, the vertices on the second one, which sits in the middle of them. */
  async function rig(): Promise<{ bones: Bone[]; target: SkinnedMesh }> {
    const geometry = baseGeometry();
    const { count } = geometry.getAttribute("position");
    const joints = new Uint16Array(count * 4);
    const weights = new Float32Array(count * 4);
    for (let vertex = 0; vertex < count; vertex += 1) {
      joints[vertex * 4] = 1;
      weights[vertex * 4] = 1;
    }
    geometry.setAttribute("skinIndex", new BufferAttribute(joints, 4));
    geometry.setAttribute("skinWeight", new BufferAttribute(weights, 4));
    const target = new SkinnedMesh(geometry, new MeshBasicMaterial());
    const bones = [new Bone(), new Bone()];
    (bones[0] as Bone).add(bones[1] as Bone);
    (bones[1] as Bone).position.set(1, 0, 0.5);
    target.add(bones[0] as Bone);
    target.updateMatrixWorld(true);
    target.bind(new Skeleton(bones));
    const plugin = new DiscreteLodPlugin();
    plugin.setParser(parserFor(target, definition()) as never);
    await plugin.afterRoot({ scene: target });
    expect(plugin.attach(target, { hysteresis: 0.15, maxPixelError: 1 })).toBe(1);
    return { bones, target };
  }

  it("stops a bone at the first vertex that is farther than the best bone reaches", async () => {
    const geometry = baseGeometry();
    const { count } = geometry.getAttribute("position");
    const joints = new Uint16Array(count * 4);
    const weights = new Float32Array(count * 4).fill(0.25);
    for (let vertex = 0; vertex < count; vertex += 1) joints.set([0, 1, 2, 3], vertex * 4);
    geometry.setAttribute("skinIndex", new BufferAttribute(joints, 4));
    geometry.setAttribute("skinWeight", new BufferAttribute(weights, 4));
    const target = new SkinnedMesh(geometry, new MeshBasicMaterial());
    const bones = [0, 100, 200, 300].map((x) => {
      const bone = new Bone();
      bone.position.x = x;
      target.add(bone);
      return bone;
    });
    target.updateMatrixWorld(true);
    target.bind(new Skeleton(bones));
    const plugin = new DiscreteLodPlugin();
    plugin.setParser(parserFor(target, definition()) as never);
    await plugin.afterRoot({ scene: target });
    const transforms = vi.spyOn(Vector3.prototype, "applyMatrix4");
    expect(plugin.attach(target, { hysteresis: 0.15, maxPixelError: 1 })).toBe(1);
    // The bind matrix and the first bone take every vertex; each far bone takes one.
    expect(transforms.mock.calls.length).toBe(2 * count + 3);
    transforms.mockRestore();
  });

  it("measures the distance to the bones, not to the mesh node", async () => {
    const { bones, target } = await rig();
    const vertexWalk = vi.spyOn(target, "computeBoundingSphere");
    const scene = new Scene();
    scene.add(target);
    target.position.z = -40_000;
    scene.updateMatrixWorld(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 100_000);
    expect(updateModelLods(scene, camera, 1080)).toBe(2);
    // Root motion or a ragdoll brings the body to the camera while its mesh node stays far away.
    (bones[0] as Bone).position.z = 39_995;
    scene.updateMatrixWorld(true);
    expect(updateModelLods(scene, camera, 1080)).toBe(6);
    expect(vertexWalk).not.toHaveBeenCalled();
  });

  it("hands the engine the central bone and its reach", async () => {
    const { target } = await rig();
    const attach = vi.fn();
    (target as SkinnedMesh & Record<string, unknown>).__tnModelLodAttach = attach;
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    const host = camera as PerspectiveCamera & Record<string, unknown>;
    host.__tnModelLodSelect = vi.fn().mockReturnValue([]);
    host.__tnModelLodMeshes = vi.fn();
    const scene = new Scene();
    scene.add(target);
    updateModelLods(scene, camera, 1080);
    const [, , , , , bone, reach] = attach.mock.calls[0] as number[];
    expect(bone).toBe(1);
    expect(reach).toBeCloseTo(Math.hypot(1, 0.5), 6);
  });

  it("selects authored rigs for a JavaScript mirror and leaves plain meshes to the mirror", async () => {
    const { target } = await rig();
    const plain = mesh();
    const plugin = new DiscreteLodPlugin();
    plugin.setParser(parserFor(plain, definition()) as never);
    await plugin.afterRoot({ scene: plain });
    plugin.attach(plain, { hysteresis: 0.15, maxPixelError: 1 });
    const scene = new Scene();
    scene.add(target, plain);
    target.position.z = -40_000;
    plain.position.z = -40_000;
    scene.updateMatrixWorld(true);
    const base = plain.geometry;
    updateRigLods(scene, new PerspectiveCamera(60, 1, 0.1, 100_000), 1080);
    expect(target.geometry.index?.count).toBe(6);
    expect(plain.geometry).toBe(base);
  });
});
