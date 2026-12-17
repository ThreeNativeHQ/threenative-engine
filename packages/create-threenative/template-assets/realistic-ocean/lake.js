import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
// Preview only. CC0 lighting and surfaces from Poly Haven, see README.
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import * as T from "three/webgpu";
import { createSierraWater, createUltraWater } from "./src/realisticOcean.js";

export async function preview(ctx) {
  const {
    scene,
    camera,
    renderer: { raw },
  } = ctx;
  const args = new URLSearchParams(location.search);
  const dusk = args.has("dusk");
  const cdn = "https://dl.polyhaven.org/file/ph-assets/";
  const loader = new T.TextureLoader();
  const map = (name, slot) =>
    loader.loadAsync(`${cdn}Textures/jpg/1k/${name}/${name}_${slot}_1k.jpg`);
  const [sky, gravel, normal, rock] = await Promise.all([
    new HDRLoader().loadAsync(
      cdn + (dusk ? "HDRIs/hdr/2k/lakes_2k.hdr" : "HDRIs/hdr/4k/lago_disola_4k.hdr"),
    ),
    map("dry_river_pebbles", "diff"),
    map("dry_river_pebbles", "nor_gl"),
    map("rock_boulder_dry", "diff"),
  ]);
  sky.mapping = T.EquirectangularReflectionMapping;
  scene.environment = sky;
  scene.background = sky;
  scene.backgroundIntensity = dusk ? 0.56 : 0.78;
  scene.environmentIntensity = dusk ? 0.52 : 0.7;
  raw.toneMapping = T.ACESFilmicToneMapping;
  raw.toneMappingExposure = 1.04;
  const sun = new T.DirectionalLight(dusk ? 0xffb366 : 0xffebc8, dusk ? 1.8 : 3.8);
  sun.position.set(0.61, dusk ? 0.16 : 0.86, 0.45);
  scene.add(sun);
  gravel.colorSpace = rock.colorSpace = T.SRGBColorSpace;
  for (const t of [gravel, normal, rock]) {
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.anisotropy = 4;
    t.repeat.setScalar(t === rock ? 1 : 72);
  }
  const bed = (x, z) =>
    Math.max(
      -15,
      -0.55 -
        0.185 * x -
        0.09 * z +
        0.22 * Math.cos(0.7 * z + 0.4 * x) +
        0.14 * Math.sin(x - 0.4 * z),
    );
  const ground = new T.PlaneGeometry(160, 160, 240, 240);
  ground.rotateX(-Math.PI / 2);
  const p = ground.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, bed(p.getX(i), p.getZ(i)));
  ground.computeVertexNormals();
  scene.add(
    new T.Mesh(
      ground,
      new T.MeshStandardNodeMaterial({ map: gravel, normalMap: normal, roughness: 0.88 }),
    ),
  );
  const boulder = mergeVertices(new T.IcosahedronGeometry(1, 4));
  const point = new T.Vector3();
  const vertices = boulder.attributes.position;
  for (let i = 0; i < vertices.count; i++) {
    point.fromBufferAttribute(vertices, i);
    const { x, y, z } = point;
    const rough =
      0.97 +
      0.09 * Math.sin(4 * x + 3 * y) * Math.cos(6 * z + 2 * x) +
      0.05 * Math.sin(13 * z + 3 * y);
    point.multiplyScalar(rough / Math.hypot(x * x, y * y, z * z) ** 0.36);
    vertices.setXYZ(i, point.x, point.y, point.z);
  }
  boulder.computeVertexNormals();
  const stones = new T.InstancedMesh(
    boulder,
    new T.MeshStandardNodeMaterial({ map: rock, roughness: 0.8 }),
    320,
  );
  const dummy = new T.Object3D();
  const random = () => T.MathUtils.seededRandom();
  T.MathUtils.seededRandom(927);
  for (let i = 0; i < stones.count; i++) {
    const x = random() * 18 - 5;
    const z = random() * 24 - 12;
    const r = 0.04 + random() ** 6 * 0.83;
    dummy.position.set(x, bed(x, z), z);
    dummy.rotation.set(random(), random() * 6, random());
    dummy.scale.set(r * 1.3, r * 0.54, r);
    dummy.updateMatrix();
    stones.setMatrixAt(i, dummy.matrix);
  }
  scene.add(stones);
  const options = {
    sun: sun.position.toArray(),
    reflection: false,
    caustics: 0.85,
    whitecapCoverage: 0,
    choppiness: 0.68,
  };
  const water = args.has("baseline")
    ? createUltraWater(ctx, {
        ...options,
        state: {
          wind: { speed: 4, direction: 1.09, fetch: 500, peakEnhancement: 3.3 },
          gravity: 9.81,
          surfaceTension: 7.4e-5,
          shortWaveCut: 0.0012,
          waveHeight: 0.141,
        },
      })
    : createSierraWater(ctx, {
        ...options,
        wind: 0.94,
        polarizer: 0.2,
        current: args.has("current") ? [0.38, 0.15] : undefined,
        physics: { enabled: args.has("current") },
      });
  const shots = [
    [0, 1.15, 0, 10, -0.5, 14],
    [1, 2.3, 1, 3, -0.8, 3],
    [3, 1.1, 0, 14, 0.1, 6],
  ];
  function shot(i) {
    const [x, y, z, a, b, c] = shots[i];
    camera.position.set(x, y, z);
    camera.lookAt(a, b, c);
    water.follow(x, z);
  }
  shot(0);
  window.addEventListener("keydown", ({ key }) => {
    if (shots[+key - 1]) shot(+key - 1);
    if (key === "p") water.setConditions?.({ polarizer: 1 });
    if (key === "o") water.setConditions?.({ polarizer: 0 });
  });
  let pulse = 0;
  return {
    water,
    beforeFrame(dt) {
      if (!water.physics) return;
      pulse -= dt;
      if (pulse <= 0) {
        water.physics.ripples.impulse(1.2, 1.7, 0.9, 0.18);
        pulse += 1.8;
      }
    },
  };
}
