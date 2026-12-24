import { readFileSync } from "node:fs";
import {
  BoxGeometry,
  Color,
  DataTexture,
  DoubleSide,
  Group,
  type Intersection,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  SphereGeometry,
  Texture,
  Vector3,
} from "three";
import { vec3 } from "three/tsl";
import { describe, expect, it } from "vitest";
import {
  cacheFallback,
  giCache,
  gridOver,
  inLumenScene,
  installGi,
  markTwoSidedFoliage,
  meanField,
  skyRadiance,
  sphereShare,
} from "../unreal-look/scaffold/render/giCache.js";

/** The bake's ray query over a group, as the game's `ctx.raycast` answers it. */
const rayContext = (root: Group) => {
  const caster = new Raycaster();
  return {
    raycast: ({ origin, direction, far }: { origin: Vector3; direction: Vector3; far: number }) => {
      caster.set(origin, direction);
      caster.far = far;
      return caster.intersectObject(root, true)[0] as Intersection | undefined;
    },
  };
};

const noSun = { color: new Color(0, 0, 0), intensity: 0, direction: new Vector3(0, 1, 0) };

/** The six faces of every fine texel at a world point: [+x, -x, +y, -y, +z, -z] x RGB, and the six environment shares. */
function texelAt(point: Vector3): { faces: number[][]; share: number[] } {
  const field = giCache.field;
  if (field === undefined) throw new Error("no field baked");
  const { grid } = field;
  const [x, y, z] = [
    Math.floor((point.x - grid.origin.x) / grid.cell),
    Math.floor((point.y - grid.origin.y) / grid.cell),
    Math.floor((point.z - grid.origin.z) / grid.cell),
  ];
  const index = x + grid.nx * (y + grid.ny * z);
  const faces = Array.from({ length: 6 }, (_, f) =>
    [0, 1, 2].map((c) => field.values[(index * 6 + f) * 3 + c] ?? 0),
  );
  return { faces, share: Array.from({ length: 6 }, (_, f) => field.sky[index * 6 + f] ?? 0) };
}

/** The sunlit-room calibration scene (tools/unreal-reference/gi/sunlit-room): boxes with their base colours. */
function sunlitRoom(): Group {
  const data = JSON.parse(
    readFileSync("tools/unreal-reference/gi/sunlit-room/scene.json", "utf8"),
  ) as {
    meshes: {
      size: [number, number, number];
      position: [number, number, number];
      material: { baseColor: [number, number, number] };
    }[];
  };
  const room = new Group();
  for (const m of data.meshes) {
    const mesh = new Mesh(
      new BoxGeometry(...m.size),
      new MeshStandardMaterial({ color: new Color(...m.material.baseColor) }),
    );
    mesh.position.set(...m.position);
    room.add(mesh);
  }
  room.updateMatrixWorld(true);
  return room;
}

/** E / pi at a point (luminance) by path tracing: the sun, a uniform sky of radiance `sky`, Lambert bounces up to `depth`. */
function pathTrace(
  room: Group,
  sun: Vector3,
  sky: number,
  point: Vector3,
  normal: Vector3,
  depth: number,
  paths: number,
): number {
  const caster = new Raycaster();
  const hit = (o: Vector3, d: Vector3) => {
    caster.set(o, d);
    return caster.intersectObject(room, true)[0];
  };
  let seed = 7;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const gather = (p: Vector3, n: Vector3, level: number): number => {
    const o = p.clone().addScaledVector(n, 1e-3);
    const cos = n.dot(sun);
    const direct = cos > 0 && hit(o, sun) === undefined ? cos : 0;
    if (level > depth) return direct;
    // A cosine-weighted direction about n.
    const [r1, r2] = [random(), random()];
    const tangent = new Vector3(Math.abs(n.x) < 0.9 ? 1 : 0, Math.abs(n.x) < 0.9 ? 0 : 1, 0)
      .cross(n)
      .normalize();
    const bitangent = n.clone().cross(tangent);
    const d = tangent
      .multiplyScalar(Math.cos(2 * Math.PI * r1) * Math.sqrt(r2))
      .addScaledVector(bitangent, Math.sin(2 * Math.PI * r1) * Math.sqrt(r2))
      .addScaledVector(n, Math.sqrt(1 - r2));
    const h = hit(o, d);
    if (h === undefined) return direct + sky;
    const hn = (h.face?.normal ?? new Vector3()).clone().transformDirection(h.object.matrixWorld);
    if (hn.dot(d) > 0) hn.negate();
    const c = ((h.object as Mesh).material as MeshStandardMaterial).color;
    return direct + (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) * gather(h.point, hn, level + 1);
  };
  let sum = 0;
  for (let i = 0; i < paths; i += 1) sum += gather(point, normal, 1);
  return sum / paths;
}

/** The cache's luminance E / pi at a surface point, read as the material does: half a texel off, trilinear. */
function cacheAt(point: Vector3, normal: Vector3, skipSolid = false): number {
  const field = giCache.field;
  if (field === undefined) throw new Error("no field baked");
  const { grid, values, solid } = field;
  const at = point
    .clone()
    .addScaledVector(normal, grid.cell * 0.5)
    .sub(grid.origin)
    .divideScalar(grid.cell)
    .subScalar(0.5);
  const lower = [Math.floor(at.x), Math.floor(at.y), Math.floor(at.z)];
  const fraction = [at.x - (lower[0] ?? 0), at.y - (lower[1] ?? 0), at.z - (lower[2] ?? 0)];
  const faces = [normal.x < 0 ? 1 : 0, normal.y < 0 ? 3 : 2, normal.z < 0 ? 5 : 4];
  const squares = [normal.x ** 2, normal.y ** 2, normal.z ** 2];
  let sum = 0;
  let total = 0;
  for (let corner = 0; corner < 8; corner += 1) {
    let weight = 1;
    const t = [0, 1, 2].map((a) => {
      const bit = (corner >> a) & 1;
      weight *= bit ? (fraction[a] ?? 0) : 1 - (fraction[a] ?? 0);
      return (lower[a] ?? 0) + bit;
    });
    const texel = (t[0] ?? 0) + grid.nx * ((t[1] ?? 0) + grid.ny * (t[2] ?? 0));
    // The material's read gives a texel inside a solid no weight (`weightOf` in `irradianceAt`).
    if (skipSolid) weight *= 1 - 0.999 * (solid[texel] ?? 0);
    total += weight;
    for (let a = 0; a < 3; a += 1) {
      const o = (texel * 6 + (faces[a] ?? 0)) * 3;
      sum +=
        weight *
        (squares[a] ?? 0) *
        (0.2126 * (values[o] ?? 0) + 0.7152 * (values[o + 1] ?? 0) + 0.0722 * (values[o + 2] ?? 0));
    }
  }
  return skipSolid ? sum / total : sum;
}

describe("the world-space GI cache against closed forms (PRD-631 L7)", () => {
  it("a closed furnace of albedo rho and emission e reads e (1 - rho^n) / (1 - rho) after n passes", () => {
    // Every point of a closed cavity sees the same radiance, so the gathered light is the geometric series of the
    // wall's bounces: pass 1 sees the emission, each later pass adds rho times the previous.
    const rho = 0.6;
    const emission = 2;
    const material = new MeshStandardMaterial({
      color: new Color(rho, rho, rho),
      emissive: new Color(emission, emission, emission),
      side: DoubleSide,
    });
    // Point reflection of a box turns its outward face normals into inward ones: the room's walls face in.
    const geometry = new BoxGeometry(6, 6, 6).scale(-1, -1, -1);
    const room = new Group().add(new Mesh(geometry, material));
    skyRadiance.current = { data: new Float32Array(6), width: 2, height: 1, scale: [1, 1, 1] };
    const centre = new Vector3(0.3, 0.2, -0.4);
    for (const passes of [1, 2, 3, 5]) {
      installGi(rayContext(room), room, { bounces: passes, sun: noSun });
      const expected = (emission * (1 - rho ** passes)) / (1 - rho);
      for (const face of texelAt(centre).faces)
        for (const channel of face) expect(channel / expected).toBeCloseTo(1, 1);
    }
  });

  it("a ray that lands on a mapped wall returns the map's texel, not the colour factor (PRD-639 Surface Cache)", () => {
    // The same closed furnace, with a white colour factor under a 0.302 grey map, as a loaded asset has it. Flat, the
    // wall bounces white and the series runs on rho = 1; with the Surface Cache it follows the texel, rho = 77 / 255.
    const texel = 77 / 255;
    const furnace = (surfaceCache: boolean) => {
      const material = new MeshStandardMaterial({
        color: new Color(1, 1, 1),
        map: new DataTexture(new Uint8Array([77, 77, 77, 255]), 1, 1),
        emissive: new Color(2, 2, 2),
        side: DoubleSide,
      });
      const room = new Group().add(new Mesh(new BoxGeometry(6, 6, 6).scale(-1, -1, -1), material));
      skyRadiance.current = { data: new Float32Array(6), width: 2, height: 1, scale: [1, 1, 1] };
      installGi(rayContext(room), room, { bounces: 3, sun: noSun, surfaceCache });
      return texelAt(new Vector3(0.3, 0.2, -0.4)).faces[0]?.[0] ?? 0;
    };
    const expected = (2 * (1 - texel ** 3)) / (1 - texel);
    expect(furnace(true) / expected).toBeCloseTo(1, 1);
    // Flat: rho = 1, so three passes read 2 x 3 = 6, three times the textured light.
    expect(furnace(false) / (2 * 3)).toBeCloseTo(1, 1);
  });

  it("a scene with no maps bakes the same field with and without the Surface Cache (PRD-640)", () => {
    // The reference scene now always bakes through the Surface Cache; its materials have no maps, so its cache must
    // not move: a ray returns the colour factor times (1 - metalness) and the emission either way.
    const room = sunlitRoom();
    skyRadiance.current = {
      data: new Float32Array(6).fill(0.1),
      width: 2,
      height: 1,
      scale: [1, 1, 1],
    };
    const sun = {
      color: new Color(1, 1, 1),
      intensity: Math.PI,
      direction: new Vector3(0.2, 0.9, 0.4).normalize(),
    };
    const bake = (surfaceCache: boolean) => {
      installGi(rayContext(room), room, { bounces: 2, sun, surfaceCache });
      return Array.from(giCache.field?.values ?? []);
    };
    const flat = bake(false);
    expect(flat.length).toBeGreaterThan(0);
    expect(bake(true)).toEqual(flat);
  }, 120_000);

  it("the material the cache installs keeps its maps, so a textured wall is drawn with its texture (PRD-639)", () => {
    const map = new DataTexture(new Uint8Array([77, 77, 77, 255]), 1, 1);
    const material = new MeshStandardMaterial({
      map,
      emissive: new Color(1, 1, 1),
      side: DoubleSide,
    });
    const room = new Group().add(new Mesh(new BoxGeometry(6, 6, 6).scale(-1, -1, -1), material));
    skyRadiance.current = { data: new Float32Array(6), width: 2, height: 1, scale: [1, 1, 1] };
    installGi(rayContext(room), room, { bounces: 1, sun: noSun });
    expect(((room.children[0] as Mesh).material as MeshStandardMaterial).map).toBe(map);
  });

  it("the share of the environment a face sees is 1 in the open and falls under a roof", () => {
    // A 40 m floor, and a 12 m roof 3 m up. Open: every ray leaves for the sky or lands on open ground.
    const floor = new Mesh(
      new PlaneGeometry(40, 40).rotateX(-Math.PI / 2),
      new MeshStandardMaterial({ color: new Color(0.2, 0.2, 0.2), side: DoubleSide }),
    );
    const roof = new Mesh(
      new BoxGeometry(12, 0.2, 12).translate(0, 3.1, 0),
      new MeshStandardMaterial({ color: new Color(0.5, 0.5, 0.5), side: DoubleSide }),
    );
    const scene = new Group().add(floor, roof);
    skyRadiance.current = { data: new Float32Array(6), width: 2, height: 1, scale: [1, 1, 1] };
    installGi(rayContext(scene), scene, { bounces: 1, sun: noSun });
    const open = texelAt(new Vector3(15, 1.25, 0));
    const covered = texelAt(new Vector3(0, 1.25, 0));
    // +x is face 0, +y face 2. An open probe's lower rays reach the open ground, its upper rays the sky.
    expect(open.share[2]).toBeGreaterThan(0.95);
    expect(open.share[0]).toBeGreaterThan(0.9);
    // Under the roof the upward face sees the roof but for the rays that slip out under its edge (about 7%), and the
    // ground inside is not open.
    expect(covered.share[2]).toBeLessThan(0.1);
    expect(covered.share[3]).toBeLessThan(0.5);
    expect(covered.share[0]).toBeLessThan(open.share[0] ?? 1);
  });

  it("the material the cache installs keeps the caster faces the scene chose (shadowSide)", () => {
    // The seam-leak arm shadowSide=front rendered byte-identical to the base: the swap dropped the field.
    const floor = new Mesh(
      new PlaneGeometry(40, 40).rotateX(-Math.PI / 2),
      new MeshStandardMaterial({ color: new Color(0.2, 0.2, 0.2), side: DoubleSide }),
    );
    const roof = new Mesh(
      new BoxGeometry(12, 0.2, 12).translate(0, 3.1, 0),
      new MeshStandardMaterial({ color: new Color(0.5, 0.5, 0.5) }),
    );
    (roof.material as MeshStandardMaterial).shadowSide = DoubleSide;
    const scene = new Group().add(floor, roof);
    skyRadiance.current = { data: new Float32Array(6), width: 2, height: 1, scale: [1, 1, 1] };
    installGi(rayContext(scene), scene, { bounces: 1, sun: noSun });
    expect((roof.material as MeshStandardMaterial).shadowSide).toBe(DoubleSide);
    expect((floor.material as MeshStandardMaterial).shadowSide ?? null).toBeNull();
  });
  it("the material the cache installs is the source's node twin: class, maps, cut-out, sides and blending carry over", () => {
    // A leaf card is a textured, alpha-tested, two-sided standard material; a glass pane is a physical one. A field-by-field
    // swap dropped the cut-out, so a leaf drew as a whole quad. Three's own fromMaterial copies every key into the matching class.
    const map = new Texture();
    const alphaMap = new Texture();
    const normalMap = new Texture();
    const roughnessMap = new Texture();
    const leaf = new Mesh(
      new PlaneGeometry(1, 1),
      new MeshStandardMaterial({
        map,
        alphaMap,
        normalMap,
        roughnessMap,
        alphaTest: 0.5,
        side: DoubleSide,
        transparent: true,
        opacity: 0.8,
        vertexColors: true,
        roughness: 0.6,
        metalness: 0.2,
      }),
    );
    const glass = new Mesh(
      new PlaneGeometry(1, 1).translate(3, 0, 0),
      new MeshPhysicalMaterial({
        map,
        clearcoat: 0.7,
        transmission: 0.4,
        ior: 1.3,
        roughness: 0.1,
      }),
    );
    const floor = new Mesh(
      new PlaneGeometry(40, 40).rotateX(-Math.PI / 2),
      new MeshStandardMaterial({ side: DoubleSide }),
    );
    const scene = new Group().add(leaf, glass, floor);
    skyRadiance.current = { data: new Float32Array(6), width: 2, height: 1, scale: [1, 1, 1] };
    installGi(rayContext(scene), scene, { bounces: 1, sun: noSun });
    const kept = leaf.material as MeshStandardMaterial;
    expect(kept.constructor.name).toBe("MeshStandardNodeMaterial");
    expect([kept.map, kept.alphaMap, kept.normalMap, kept.roughnessMap]).toEqual([
      map,
      alphaMap,
      normalMap,
      roughnessMap,
    ]);
    expect([kept.alphaTest, kept.side, kept.transparent, kept.opacity, kept.vertexColors]).toEqual([
      0.5,
      DoubleSide,
      true,
      0.8,
      true,
    ]);
    expect([kept.roughness, kept.metalness]).toEqual([0.6, 0.2]);
    const pane = glass.material as MeshPhysicalMaterial;
    expect(pane.constructor.name).toBe("MeshPhysicalNodeMaterial");
    expect([pane.map, pane.clearcoat, pane.transmission]).toEqual([map, 0.7, 0.4]);
    // r188 carries `ior` through the `reflectivity` setter when it copies the values: one ulp off.
    expect(pane.ior).toBeCloseTo(1.3, 12);
    expect((kept as unknown as { irradianceNode: unknown }).irradianceNode).toBeDefined();
    expect((pane as unknown as { aoNode: unknown }).aoNode).toBeDefined();
  });

  it("the twoSidedFoliage marker survives the swap, and an unmarked material stays unmarked (PRD-651)", () => {
    // three declares no such field, so the twin has no key to copy it into: the swap carries it by name.
    const marked = new MeshStandardMaterial({ side: DoubleSide, alphaTest: 0.5 });
    marked.twoSidedFoliage = true;
    const plain = new MeshStandardMaterial({ side: DoubleSide, alphaTest: 0.5 });
    const leaf = new Mesh(new PlaneGeometry(1, 1), marked);
    const card = new Mesh(new PlaneGeometry(1, 1).translate(3, 0, 0), plain);
    const floor = new Mesh(
      new PlaneGeometry(40, 40).rotateX(-Math.PI / 2),
      new MeshStandardMaterial(),
    );
    const scene = new Group().add(leaf, card, floor);
    skyRadiance.current = { data: new Float32Array(6), width: 2, height: 1, scale: [1, 1, 1] };
    installGi(rayContext(scene), scene, { bounces: 1, sun: noSun });
    expect((leaf.material as MeshStandardMaterial).twoSidedFoliage).toBe(true);
    expect((card.material as MeshStandardMaterial).twoSidedFoliage ?? false).toBe(false);
  });

  it("marks the materials a foliage table names by their glTF name, and no other (PRD-643)", () => {
    const leaf = new MeshStandardMaterial({ name: "MI_leaf", side: DoubleSide });
    const bark = new MeshStandardMaterial({ name: "MI_bark" });
    const scene = new Group().add(
      new Mesh(new PlaneGeometry(1, 1), leaf),
      new Mesh(new PlaneGeometry(1, 1), bark),
    );
    markTwoSidedFoliage(scene, { MI_leaf: [0.1, 0.12, 0.05] });
    expect([leaf.twoSidedFoliage, leaf.subsurfaceColor?.g]).toEqual([true, 0.12]);
    expect([bark.twoSidedFoliage, bark.subsurfaceColor]).toEqual([undefined, undefined]);
    const lone = new MeshStandardMaterial({ name: "MI_leaf" });
    markTwoSidedFoliage(new Group().add(new Mesh(new PlaneGeometry(1, 1), lone)), undefined);
    expect(lone.twoSidedFoliage).toBeUndefined();
  });

  it("the roughDiffuse flag survives the swap, and an unflagged material stays unflagged (PRD-653)", () => {
    // three declares no such field either: the swap carries it by name, so the lit twin shades its direct light with EON.
    const flagged = new MeshStandardMaterial();
    flagged.roughDiffuse = true;
    const wall = new Mesh(new PlaneGeometry(1, 1), flagged);
    const floor = new Mesh(
      new PlaneGeometry(40, 40).rotateX(-Math.PI / 2),
      new MeshStandardMaterial(),
    );
    const scene = new Group().add(wall, floor);
    skyRadiance.current = { data: new Float32Array(6), width: 2, height: 1, scale: [1, 1, 1] };
    installGi(rayContext(scene), scene, { bounces: 1, sun: noSun });
    expect((wall.material as MeshStandardMaterial).constructor.name).toBe(
      "MeshStandardNodeMaterial",
    );
    expect((wall.material as MeshStandardMaterial).roughDiffuse).toBe(true);
    expect((floor.material as MeshStandardMaterial).roughDiffuse ?? false).toBe(false);
  });

  it("a marked leaf with a subsurfaceColor takes the cache's back-face light, and a leaf without one takes none (PRD-643)", () => {
    const tinted = new MeshStandardMaterial({ side: DoubleSide });
    tinted.twoSidedFoliage = true;
    tinted.subsurfaceColor = new Color(0.2, 0.5, 0.1);
    const bare = new MeshStandardMaterial({ side: DoubleSide });
    bare.twoSidedFoliage = true;
    const lone = new MeshStandardMaterial({ side: DoubleSide });
    lone.subsurfaceColor = new Color(0.2, 0.5, 0.1);
    const meshes = [tinted, bare, lone].map(
      (m, i) => new Mesh(new PlaneGeometry(1, 1).translate(3 * i, 0, 0), m),
    );
    const floor = new Mesh(
      new PlaneGeometry(40, 40).rotateX(-Math.PI / 2),
      new MeshStandardMaterial(),
    );
    const scene = new Group().add(...meshes, floor);
    skyRadiance.current = { data: new Float32Array(6), width: 2, height: 1, scale: [1, 1, 1] };
    installGi(rayContext(scene), scene, { bounces: 1, sun: noSun });
    const [a, b, c] = meshes.map((m) => m.material as MeshStandardMaterial);
    expect((a as MeshStandardMaterial).emissiveNode).toBeTruthy();
    expect((a as MeshStandardMaterial).subsurfaceColor?.g).toBeCloseTo(0.5);
    expect((b as MeshStandardMaterial).emissiveNode ?? null).toBeNull();
    expect((c as MeshStandardMaterial).emissiveNode ?? null).toBeNull();
  });

  it("a material whose fields are accessors on its class, as the native engine's are, swaps with them intact", () => {
    // The native engine binds a material's fields as accessors on the class prototype, which a `for in` never lists:
    // a copy by enumeration took nothing, and every leaf and wall came back white.
    const map = new Texture();
    const fields = (): Map<string, unknown> =>
      new Map<string, unknown>(
        Object.entries({
          color: new Color(1, 0, 0),
          emissive: new Color(0, 0, 0),
          emissiveIntensity: 1,
          roughness: 0.6,
          metalness: 0,
          map,
          alphaTest: 0.5,
          transparent: true,
          opacity: 0.8,
          side: DoubleSide,
          shadowSide: null,
        }),
      );
    class HeldMaterial {
      readonly isMaterial = false;
      constructor(public held = fields()) {}
      get type() {
        return "MeshStandardMaterial";
      }
    }
    for (const key of fields().keys()) {
      Object.defineProperty(HeldMaterial.prototype, key, {
        get(this: HeldMaterial) {
          return this.held.get(key);
        },
        set(this: HeldMaterial, value: unknown) {
          this.held.set(key, value);
        },
      });
    }
    const leaf = new Mesh(
      new PlaneGeometry(1, 1),
      new HeldMaterial() as unknown as MeshStandardMaterial,
    );
    const floor = new Mesh(
      new PlaneGeometry(40, 40).rotateX(-Math.PI / 2),
      new MeshStandardMaterial({ side: DoubleSide }),
    );
    const scene = new Group().add(leaf, floor);
    skyRadiance.current = { data: new Float32Array(6), width: 2, height: 1, scale: [1, 1, 1] };
    installGi(rayContext(scene), scene, { bounces: 1, sun: noSun });
    const kept = leaf.material as MeshStandardMaterial;
    expect(kept.constructor.name).toBe("MeshStandardNodeMaterial");
    expect(kept.map).toBe(map);
    expect([kept.alphaTest, kept.side, kept.transparent, kept.opacity]).toEqual([
      0.5,
      DoubleSide,
      true,
      0.8,
    ]);
    expect([kept.color.r, kept.color.g, kept.color.b, kept.roughness]).toEqual([1, 0, 0, 0.6]);
  });

  it("a small emissive sphere's direct light leaves the cache, which keeps only what it bounces", () => {
    // 8 m away the sphere subtends 0.012 sr and one of a probe's 96 rays stands for 0.13 sr: the rays alone over- or
    // under-read by an order of magnitude, the same way for every neighbour, which lit a wall 4 to 7 times too bright.
    const radiance = 10;
    const radius = 0.5;
    const lamp = new Mesh(
      new SphereGeometry(radius, 32, 16),
      new MeshStandardMaterial({
        color: new Color(0.1, 0.1, 0.1),
        emissive: new Color(1, 1, 1),
        emissiveIntensity: radiance,
      }),
    );
    // A box far away gives the grid something to span and the bake walls to ignore.
    const wall = new Mesh(
      new BoxGeometry(0.2, 4, 4).translate(14, 0, 0),
      new MeshStandardMaterial({ color: new Color(0.5, 0.5, 0.5), side: DoubleSide }),
    );
    const scene = new Group().add(lamp, wall);
    skyRadiance.current = { data: new Float32Array(6), width: 2, height: 1, scale: [1, 1, 1] };
    installGi(rayContext(scene), scene, { bounces: 1, sun: noSun });
    for (const [x, y] of [
      [8.5, 0.5],
      [8.5, 1.5],
      [11.5, -0.5],
    ] as const) {
      const at = new Vector3(x, y, 0.5);
      const toward = new Vector3(0, 0, 0).sub(at);
      const distance = toward.length();
      toward.normalize();
      // The -x face looks at the lamp: its direct light, L (r / d)^2 cos, is read per pixel by `emitterLight` and
      // must not also sit in the 0.5 m field (it would count twice, and a cell cannot hold a glow within 0.3 m).
      const face = texelAt(at).faces[1] as number[];
      const direct = radiance * (radius / distance) ** 2 * Math.abs(toward.x);
      expect(Math.abs(face[0] as number)).toBeLessThan(direct * 0.05);
    }
  });

  it("an emissive sphere lights its neighbours only while the cache bounces light (Unreal: no GI below L7, PRD-634)", () => {
    // Unreal's emissive surface spills onto the floor through Lumen alone: at L1-L6 it is a bright surface and nothing
    // else. A cache with no bounces is the sky alone, so the per-pixel emitter share must not be added on top of it.
    const lamp = new Mesh(
      new SphereGeometry(0.5, 32, 16),
      new MeshStandardMaterial({
        color: new Color(0.1, 0.1, 0.1),
        emissive: new Color(1, 1, 1),
        emissiveIntensity: 10,
      }),
    );
    const wall = new Mesh(
      new BoxGeometry(0.2, 4, 4).translate(14, 0, 0),
      new MeshStandardMaterial({ color: new Color(0.5, 0.5, 0.5), side: DoubleSide }),
    );
    const scene = new Group().add(lamp, wall);
    skyRadiance.current = { data: new Float32Array(6), width: 2, height: 1, scale: [1, 1, 1] };
    installGi(rayContext(scene), scene, { bounces: 0, sun: noSun });
    expect(giCache.emitters).toBe(0);
    // The diagnosis override (URL knob spill=1) keeps the earlier look measurable.
    installGi(rayContext(scene), scene, { bounces: 0, sun: noSun, emitterSpill: true });
    expect(giCache.emitters).toBe(1);
    installGi(rayContext(scene), scene, { bounces: 1, sun: noSun });
    expect(giCache.emitters).toBe(1);
  });

  it("a sphere above the horizon lights a surface by (r / d)^2 cos; one cut by the horizon fades to zero smoothly", () => {
    const sin2 = 0.25;
    // Wholly above the horizon: the closed form.
    expect(sphereShare(sin2, 1)).toBeCloseTo(0.25, 6);
    expect(sphereShare(sin2, 0.9)).toBeCloseTo(0.225, 6);
    // Wholly below: nothing.
    expect(sphereShare(sin2, -0.6)).toBe(0);
    // Continuous where the horizon starts to cut it (cos = sin of the angular radius).
    const edge = Math.sqrt(sin2);
    expect(sphereShare(sin2, edge - 1e-4)).toBeCloseTo(sphereShare(sin2, edge + 1e-4), 3);
    expect(sphereShare(sin2, -edge + 1e-4)).toBeCloseTo(0, 3);
    // Monotonic as the sphere sinks, and above zero while any of it shows.
    let last = Number.POSITIVE_INFINITY;
    for (let cos = 0.99; cos > -edge + 0.02; cos -= 0.01) {
      const share = sphereShare(sin2, cos);
      expect(share).toBeLessThanOrEqual(last + 1e-9);
      expect(share).toBeGreaterThan(0);
      last = share;
    }
    // A sphere resting on a floor touches every floor point's horizon (cos = r / d = sin), so the floor reads
    // (r / d)^3: half a radius from the contact point, d^2 = 1.25 r^2.
    const d = Math.sqrt(1.25);
    expect(sphereShare(1 / 1.25, 1 / d)).toBeCloseTo((1 / d) ** 3, 4);
    // Partly cut by the horizon, the part still above it gives more than (r / d)^2 cos (which reaches zero while
    // half the sphere still shows) and less than the whole sphere overhead.
    expect(sphereShare(0.8, 0.447)).toBeGreaterThan(0.8 * 0.447);
    expect(sphereShare(0.8, 0.447)).toBeLessThan(0.8);
    expect(sphereShare(0.25, 0)).toBeGreaterThan(0);
  });

  describe("a scene with no sky and no sun, lit by one point light", () => {
    const lamp = {
      position: new Vector3(0, 3, 0),
      color: new Color(1, 1, 1),
      intensity: 100,
      distance: 0,
    };
    const sceneOf = (plate: boolean): Group => {
      const floor = new Mesh(
        new PlaneGeometry(10, 10).rotateX(-Math.PI / 2),
        new MeshStandardMaterial({ color: new Color(0.8, 0.8, 0.8), side: DoubleSide }),
      );
      const scene = new Group().add(floor);
      if (plate)
        scene.add(
          new Mesh(
            new BoxGeometry(3, 0.1, 3).translate(0, 1.5, 0),
            new MeshStandardMaterial({ color: new Color(0.5, 0.5, 0.5), side: DoubleSide }),
          ),
        );
      return scene;
    };
    /** The light that reaches a probe 0.5 m over the floor, under the lamp: the sum of its six faces. */
    const bake = (plate: boolean) => {
      skyRadiance.current = undefined;
      const scene = sceneOf(plate);
      const report = installGi(rayContext(scene), scene, { bounces: 1, lights: [lamp] });
      const total = texelAt(new Vector3(0.5, 0.5, 0.5))
        .faces.flat()
        .reduce((a, b) => a + b, 0);
      return { report, total };
    };

    it("bakes, and the probe under the light receives light", () => {
      const { report, total } = bake(false);
      expect(report).toBeDefined();
      expect(report?.shadowRays).toBeGreaterThan(0);
      expect(total).toBeGreaterThan(0);
    });

    it("an occluder between the light and the floor lowers the light on the floor below it", () => {
      expect(bake(true).total).toBeLessThan(bake(false).total);
    });

    it("a translucent pane is out of the bake: it neither shades the floor nor bounces light, and its layer comes back (PRD-643)", () => {
      skyRadiance.current = undefined;
      const scene = sceneOf(true);
      const plate = scene.children[1] as Mesh;
      Object.assign(plate.material, { transparent: true, opacity: 0.5 });
      installGi(rayContext(scene), scene, { bounces: 1, lights: [lamp] });
      const total = texelAt(new Vector3(0.5, 0.5, 0.5))
        .faces.flat()
        .reduce((a, b) => a + b, 0);
      // Unreal's Lumen scene holds no translucent material: the floor reads what it reads with no plate (the grid is
      // taller with the plate in the scene, so the probes differ a little), and far more than under an opaque one.
      const clear = bake(false).total;
      expect(Math.abs(total - clear) / clear).toBeLessThan(0.15);
      expect(total).toBeGreaterThan(10 * bake(true).total);
      expect(plate.layers.isEnabled(0)).toBe(true);
      // The pane takes the cache's mean, not a side of it.
      expect(giCache.meanRadiance).toBeDefined();
    });

    describe("a light that changes after the bake (PRD-641 AC-2)", () => {
      /** The probe's total after the live light is set to `intensity` and the cache refreshes. */
      const setIntensity = (
        live: { intensity: number; color: Color },
        intensity: number,
      ): number => {
        live.intensity = intensity;
        expect(giCache.refresh?.()).toBe(true);
        return texelAt(new Vector3(0.5, 0.5, 0.5))
          .faces.flat()
          .reduce((a, b) => a + b, 0);
      };
      const live = () => {
        skyRadiance.current = undefined;
        const scene = sceneOf(true);
        const source = { intensity: 100, color: new Color(1, 1, 1) };
        installGi(rayContext(scene), scene, { bounces: 1, lights: [{ ...lamp, source }] });
        const baked = texelAt(new Vector3(0.5, 0.5, 0.5)).faces.flat();
        return { source, baked: baked.reduce((a, b) => a + b, 0) };
      };

      it("a light switched off leaves no light in the field", () => {
        const { source, baked } = live();
        expect(baked).toBeGreaterThan(0);
        expect(setIntensity(source, 0)).toBeLessThan(baked * 1e-3);
      });

      it("the field follows the intensity linearly and returns to the bake", () => {
        const { source, baked } = live();
        expect(setIntensity(source, 200) / baked).toBeCloseTo(2, 2);
        expect(setIntensity(source, 100) / baked).toBeCloseTo(1, 3);
      });

      it("the mean field a translucent surface and the fog read follows the light too (PRD-643)", () => {
        const { source } = live();
        const texels = () => giCache.meanTexture?.image.data as Uint16Array;
        const baked = Uint16Array.from(texels());
        expect(baked.some((value) => value > 0)).toBe(true);
        setIntensity(source, 0);
        expect(texels().some((value) => value > 0)).toBe(false);
        setIntensity(source, 100);
        expect([...texels()]).toEqual([...baked]);
      });

      it("refresh reports nothing to do while no light changed", () => {
        live();
        expect(giCache.refresh?.()).toBe(false);
      });
    });
  });

  it("the mean field is the six faces' mean, and a texel in a solid takes the open texels beside it (PRD-643)", () => {
    const grid = { origin: new Vector3(), cell: 1, nx: 3, ny: 1, nz: 1 };
    // Per texel, six faces of RGB: texel 0 holds 6 on +x only, texel 1 is inside a solid (garbage), texel 2 holds 3 everywhere.
    const values = new Float32Array(3 * 6 * 3);
    values.set([6, 0, 0], 0);
    values.fill(99, 18, 36);
    values.fill(3, 36, 54);
    const mean = meanField(values, grid, Uint8Array.from([0, 1, 0]));
    expect([...mean.slice(0, 3)]).toEqual([1, 0, 0]);
    expect([...mean.slice(6, 9)]).toEqual([3, 3, 3]);
    // The solid texel between them takes their mean, not its own garbage.
    expect([...mean.slice(3, 6)]).toEqual([2, 1.5, 1.5]);
    // A field with no solid is only averaged.
    expect([...meanField(values, grid, new Uint8Array(3)).slice(3, 6)]).toEqual([99, 99, 99]);
  });

  it("a texel just under a 0.2 m roof reads the room, not the sky above the roof (sunlit-room)", () => {
    const room = sunlitRoom();
    skyRadiance.current = {
      data: new Float32Array(6).fill(1),
      width: 2,
      height: 1,
      scale: [1, 1, 1],
    };
    installGi(rayContext(room), room, { bounces: 1, sun: noSun });
    // The roof's underside is at y 3.0. The fine texel centred 0.15 m below it saw the sky through it (-x share 0.46);
    // the texel a row lower sees almost none (0.01).
    const underRoof = texelAt(new Vector3(1.75, 2.85, -3));
    const below = texelAt(new Vector3(1.75, 2.35, -3));
    expect(underRoof.share[1]).toBeLessThan(0.1);
    expect(underRoof.share[1]).toBeLessThan((below.share[1] ?? 0) + 0.05);
  }, 120_000);

  it("a cut link keeps where its wall starts, so a read point can tell the side it is on (sunlit-room)", () => {
    const room = sunlitRoom();
    skyRadiance.current = {
      data: new Float32Array(6).fill(1),
      width: 2,
      height: 1,
      scale: [1, 1, 1],
    };
    installGi(rayContext(room), room, { bounces: 1, sun: noSun });
    const field = giCache.field;
    if (field === undefined) throw new Error("no field baked");
    const { grid, walls } = field;
    const at = (point: Vector3): number =>
      Math.floor((point.x - grid.origin.x) / grid.cell) +
      grid.nx *
        (Math.floor((point.y - grid.origin.y) / grid.cell) +
          grid.ny * Math.floor((point.z - grid.origin.z) / grid.cell));
    // The roof's underside is at y 3.0: the link up from the texel just under it meets the wall (3.0 - its centre) / cell of the way.
    const under = at(new Vector3(1.75, 2.85, -3));
    const centre =
      grid.origin.y + (Math.floor((2.85 - grid.origin.y) / grid.cell) + 0.5) * grid.cell;
    const share = (walls[under * 3 + 1] ?? 0) / 255;
    expect(Math.abs(share - (3.0 - centre) / grid.cell)).toBeLessThan(0.02);
    // The link up from a texel a row lower is open: no wall, no position.
    expect(walls[at(new Vector3(1.75, 2.35, -3)) * 3 + 1]).toBe(0);
  }, 120_000);

  it("the sunlit room's walls and ceiling read the path-traced light, not 1.5 times it, and smooth (sunlit-room)", () => {
    // A 40 m ground stretched the probe grid to 1 m, 0.9 m under the ceiling, and every bounce over-read: the walls
    // came out 1.46 to 1.78 times the path trace. Five bounces against a path of six surfaces, both with the same sun.
    const room = sunlitRoom();
    const [el, az] = [(60 * Math.PI) / 180, (25 * Math.PI) / 180];
    const sun = new Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    // About the atmosphere's share: its sky lights the interior a quarter as much as the sun's bounce does.
    const sky = 0.1;
    skyRadiance.current = {
      data: new Float32Array(6).fill(sky),
      width: 2,
      height: 1,
      scale: [1, 1, 1],
    };
    installGi(rayContext(room), room, {
      bounces: 5,
      sun: { color: new Color(1, 1, 1), intensity: Math.PI, direction: sun },
    });
    const surfaces: [(u: number, v: number) => Vector3, Vector3][] = [
      [(u, v) => new Vector3(-3, 0.4 + 2.2 * v, -5.6 + 5.2 * u), new Vector3(1, 0, 0)],
      [(u, v) => new Vector3(-0.9 + 3.6 * u, 0.4 + 2.2 * v, -6), new Vector3(0, 0, 1)],
      [(u, v) => new Vector3(-2.6 + 5.2 * u, 3, -5.6 + 5.2 * v), new Vector3(0, -1, 0)],
    ];
    for (const [at, normal] of surfaces) {
      let [traced, cached] = [0, 0];
      for (let a = 0; a < 4; a += 1)
        for (let b = 0; b < 3; b += 1) {
          const point = at((a + 0.5) / 4, (b + 0.5) / 3);
          traced += pathTrace(room, sun, sky, point, normal, 6, 300);
          cached += cacheAt(point, normal);
        }
      expect(cached / traced).toBeGreaterThan(0.7);
      expect(cached / traced).toBeLessThan(1.2);
    }
    // And a flat wall reads smooth: at 0.5 m probes the rays' noise showed as half-metre blotches (judge round 10).
    // Roughness is the mean |read - its 1 m box mean| / mean over the left wall: 0.060 unfiltered, 0.011 at 1 m probes.
    const [w, h] = [48, 20];
    const reads: number[] = [];
    for (let b = 0; b < h; b += 1)
      for (let a = 0; a < w; a += 1)
        reads.push(
          cacheAt(
            new Vector3(-3, 0.4 + (2.2 * (b + 0.5)) / h, -5.6 + (5.2 * (a + 0.5)) / w),
            new Vector3(1, 0, 0),
          ),
        );
    let [deviation, level] = [0, 0];
    for (let b = 2; b < h - 2; b += 1)
      for (let a = 4; a < w - 4; a += 1) {
        let box = 0;
        for (let db = -2; db <= 2; db += 1)
          for (let da = -4; da <= 4; da += 1) box += reads[(b + db) * w + a + da] ?? 0;
        deviation += Math.abs((reads[b * w + a] ?? 0) - box / 45);
        level += reads[b * w + a] ?? 0;
      }
    expect(deviation / level).toBeLessThan(0.015);
  }, 120_000);

  it("the window's light stays off the sill below it (sunlit-room, sun 15)", () => {
    // The probes in the window opening see the low sun's patch deep in the room; a plain filter averaged them into the
    // sill's probes and lit a halo round the window (judge round 10b): sill 2.45 times the path trace. Blending a
    // probe the texel cannot see (5 cm over the sun-lit sill top, round the sill) kept it at 1.58 (judge round 10c).
    const room = sunlitRoom();
    const [el, az] = [(15 * Math.PI) / 180, (25 * Math.PI) / 180];
    const sun = new Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    const sky = 0.1;
    skyRadiance.current = {
      data: new Float32Array(6).fill(sky),
      width: 2,
      height: 1,
      scale: [1, 1, 1],
    };
    installGi(rayContext(room), room, {
      bounces: 5,
      sun: { color: new Color(1, 1, 1), intensity: Math.PI, direction: sun },
    });
    const normal = new Vector3(0, 0, -1);
    let [traced, cached] = [0, 0];
    for (let a = 0; a < 4; a += 1)
      for (let b = 0; b < 3; b += 1) {
        const point = new Vector3(-0.95 + (1.9 * (a + 0.5)) / 4, 0.1 + (0.65 * (b + 0.5)) / 3, 0);
        traced += pathTrace(room, sun, sky, point, normal, 6, 300);
        cached += cacheAt(point, normal);
      }
    expect(cached / traced).toBeLessThan(1.3);
  }, 120_000);

  it("a surface against a single-sided 0.2 m wall reads like the surface 0.2 m from it, not the lit outside (sunlit-room, sky only)", () => {
    // Wall_Right is a slab from x 3.0 to 3.2, and a probe centre (x 3.05) lies inside it. The trace casts against
    // front faces only, so that probe saw no back face, stayed valid, and carried the bright outside. Every texel
    // read within 5 cm of the wall blended it in: 9 times the floor's light, a lit strip along the whole seam.
    const room = sunlitRoom();
    skyRadiance.current = {
      data: new Float32Array(6).fill(1),
      width: 2,
      height: 1,
      scale: [1, 1, 1],
    };
    installGi(rayContext(room), room, { bounces: 0, skyShadowDistance: 10, sun: noSun });
    const seams: [string, (d: number) => Vector3, Vector3][] = [
      ["floor", (d) => new Vector3(3 - d, 0, -3), new Vector3(0, 1, 0)],
      ["back wall", (d) => new Vector3(3 - d, 1.5, -6), new Vector3(0, 0, 1)],
    ];
    for (const [name, at, normal] of seams) {
      const away = cacheAt(at(0.2), normal, true);
      for (const d of [0.005, 0.02, 0.05])
        expect(cacheAt(at(d), normal, true) / away, `${name} ${d} m from the wall`).toBeLessThan(
          1.1,
        );
    }
  }, 120_000);

  it("returns undefined with no sky, no sun and no lights", () => {
    skyRadiance.current = undefined;
    const scene = new Group().add(new Mesh(new PlaneGeometry(2, 2), new MeshStandardMaterial()));
    expect(installGi(rayContext(scene), scene, { bounces: 1 })).toBeUndefined();
  });

  it("the reference scene keeps the probe count it had at 1 m; the sunlit room keeps its 0.5 m cell", () => {
    // tools/unreal-reference/scene.glb: the 40 m floor and the bounds of its eleven other meshes. The floor is under 20x
    // their area, so the grid spans the whole scene. A budget on the volume alone baked 33327 probes there (L9 startup
    // 344 s against 112 s); at 1 m the grid held 42 x 5 x 42 = 8820.
    const box = (min: Vector3, max: Vector3) => {
      const mesh = new Mesh(
        new BoxGeometry(max.x - min.x, max.y - min.y, max.z - min.z),
        new MeshStandardMaterial(),
      );
      mesh.position.copy(min).add(max).multiplyScalar(0.5);
      return mesh;
    };
    const reference = new Group().add(
      box(new Vector3(-20, 0, -20), new Vector3(20, 0, 20)),
      box(new Vector3(-13.1, 0, -11.1), new Vector3(13, 3.2, 8.15)),
    );
    reference.updateMatrixWorld(true);
    const grid = gridOver(reference);
    expect(grid.nx * grid.ny * grid.nz).toBeLessThanOrEqual(8820);
    expect(grid.cell).toBeLessThan(1.02);
    const room = sunlitRoom();
    room.updateMatrixWorld(true);
    expect(gridOver(room).cell).toBe(0.5);
  });

  it("the gather's per-ray fallback reads the bake from the receiver's side: normal for the offset, ray for the face (PRD-831)", () => {
    // The sunlit room's black corner lines: the ray stood in for the normal, so a corner read half a cell inside the other
    // wall and the gather's hit - cache fell far below zero (near-black pixels 27,087 -> 0 on sun15-window).
    const saved = { irradiance: giCache.irradiance, radiance: giCache.radiance };
    const calls: unknown[][] = [];
    try {
      giCache.radiance = undefined;
      giCache.irradiance = (...args) => {
        calls.push(args);
        return vec3(0, 0, 0);
      };
      const camera = new PerspectiveCamera();
      const [position, direction, normal] = [vec3(0, 0, -1), vec3(1, 0, 0), vec3(0, 0, 1)];
      cacheFallback(camera, "ray")?.(position, direction, normal);
      expect(calls[0]).toHaveLength(3);
      expect(calls[0]?.every((arg) => arg !== undefined)).toBe(true);
      // The irradiance read of a surface (normal mode) still takes the direction as its normal.
      cacheFallback(camera)?.(position, direction, normal);
      expect(calls[1]?.[2]).toBeUndefined();
    } finally {
      giCache.irradiance = saved.irradiance;
      giCache.radiance = saved.radiance;
    }
  });

  it("a primitive too small for Lumen's scene stays out of the bake and lights nothing through it (MeshCardsMinSize, PRD-831)", () => {
    const box = (x: number, y: number, z: number, emissive = 0) =>
      new Mesh(
        new BoxGeometry(x, y, z),
        new MeshStandardMaterial({ emissive: new Color(1, 0.7, 0.3), emissiveIntensity: emissive }),
      );
    // Unreal tracks a primitive when the largest face of its bounds is over 10 cm squared, at its world scale.
    expect(inLumenScene(box(0.05, 0.05, 0.05))).toBe(false); // the neon corridor's emitter cube
    expect(inLumenScene(box(0.12, 0.06, 7))).toBe(true); // a neon strip
    const scaled = box(0.05, 0.05, 0.05);
    scaled.scale.setScalar(4);
    scaled.updateMatrixWorld(true);
    expect(inLumenScene(scaled)).toBe(true);
    // The 5 cm cube at 30000 nits: no analytic emitter, so no light from it but what the screen traces see.
    const wall = new Mesh(
      new BoxGeometry(0.2, 4, 4).translate(3, 0, 0),
      new MeshStandardMaterial({ color: new Color(0.5, 0.5, 0.5), side: DoubleSide }),
    );
    const scene = new Group().add(box(0.05, 0.05, 0.05, 30000), wall);
    skyRadiance.current = { data: new Float32Array(6), width: 2, height: 1, scale: [1, 1, 1] };
    installGi(rayContext(scene), scene, { bounces: 1, sun: noSun });
    expect(giCache.emitters).toBe(0);
    // Control: a 0.5 m source is in Lumen's scene and stays an analytic emitter.
    const lit = new Group().add(box(0.5, 0.5, 0.5, 10), wall.clone());
    installGi(rayContext(lit), lit, { bounces: 1, sun: noSun });
    expect(giCache.emitters).toBe(1);
  });
});
