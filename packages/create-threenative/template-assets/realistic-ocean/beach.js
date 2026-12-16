import { SkyMesh } from "three/addons/objects/SkyMesh.js";
import { color, float, mix, mx_noise_float, positionWorld, smoothstep } from "three/tsl";
import * as T from "three/webgpu";
import { createUltraWater } from "./src/realisticOcean.js";
import { SEA_STATE } from "./src/render/realisticSea.js";
const r = new T.WebGPURenderer({ antialias: true });
await r.init();
r.readback = (a) => r.getArrayBufferAsync(a);
r.setSize(1280, 720);
document.body.append(r.domElement);
const s = new T.Scene();
const c = new T.PerspectiveCamera(48, 16 / 9, 0.1, 3000);
s.background = new T.Color(0xb6d8f2);
const fog = new T.FogExp2(0xa2becb, 0.0016);
s.fog = fog;
s.add(new T.HemisphereLight(0xe4f2ff, 0x99bcda, 1.05));
const sun = new T.DirectionalLight(0xffebc7, 2.9);
sun.position.set(-5, 4, 3);
s.add(sun);
const bed = (x, z) => {
  const q =
    x -
    19 +
    Math.sin(z * 0.135) * 1.28 +
    Math.sin(z * 0.37) * 0.36 +
    Math.sin(z * 0.046 + 1.8) * 3.3;
  const h =
    q * (q < 0 ? 0.066 : 0.09) +
    0.29 * Math.sin(x * 0.39 + z * 0.24) * Math.cos(z * 0.171) +
    0.17 * Math.sin(z * 0.29 - x * 0.19) +
    Math.max(-4, Math.min(0, q + 31) * 0.18);
  return (
    h +
    Math.max(0, q - 13) *
      0.175 *
      (1 + 0.35 * Math.sin(z * 0.055) + 0.09 * Math.sin(z * 0.092 + x * 0.14))
  );
};
const geo = new T.PlaneGeometry(360, 360, 600, 600);
geo.rotateX(-Math.PI / 2);
const pos = geo.attributes.position;
for (let i = 0; i < pos.count; i++) pos.setY(i, bed(pos.getX(i), pos.getZ(i)));
geo.computeVertexNormals();
const sand = new T.MeshStandardNodeMaterial();
const grain = mx_noise_float(positionWorld.xz.mul(115))
  .mul(0.095)
  .add(mx_noise_float(positionWorld.xz.mul(3)).mul(0.08));
const dry = smoothstep(float(0.14), float(0.65), positionWorld.y.add(grain.mul(0.4)));
const grass = smoothstep(float(1.58), float(2.5), positionWorld.y.add(grain.mul(3)));
sand.colorNode = mix(mix(color(0xb5a387), color(0xe1cfb2), dry), color(0x566334), grass).mul(
  grain.add(0.92),
);
sand.roughnessNode = dry.mul(0.66).add(0.2);
s.add(new T.Mesh(geo, sand));
for (const [x, z, k] of [
  [19, -26, 3],
  [20, -30, 2.2],
  [18, -24, 1.75],
  [20, -52, 1.1],
  [22, -76, 1.4],
]) {
  const g = new T.IcosahedronGeometry(k, 3);
  const a = g.attributes.position;
  for (let i = 0; i < a.count; i++) {
    const v = new T.Vector3().fromBufferAttribute(a, i);
    v.multiplyScalar(0.96 + 0.09 * Math.sin(2 * v.x + v.y) * Math.cos(v.z * 1.5));
    a.setXYZ(i, v.x, v.y, v.z);
  }
  const m = new T.MeshStandardNodeMaterial({ roughness: 0.89 });
  m.colorNode = color(0x81776b).mul(grain.add(0.85));
  const rock = new T.Mesh(g, m);
  rock.position.set(x, 0.05, z);
  rock.scale.set(1.2, 0.92, 1.37);
  s.add(rock);
}
const sky = new SkyMesh();
sky.scale.setScalar(1700);
sky.material.fog = false;
sky.material.colorNode = sky.material.colorNode?.mul(0.13) ?? null;
sky.turbidity.value = 2;
sky.rayleigh.value = 1.6;
sky.sunPosition.value.set(-5, 4, 3).multiplyScalar(32000);
sky.cloudSpeed.value = 0;
sky.cloudCoverage.value = 0.36;
sky.cloudDensity.value = 0.64;
s.add(sky);

r.toneMapping = T.ACESFilmicToneMapping;
r.toneMappingExposure = 0.64;
let tick;
let pre;
const physicsEnabled = new URLSearchParams(location.search).get("physics") === "1";
const w = createUltraWater(
  {
    renderer: { kind: "webgpu", raw: r },
    scene: s,
    camera: c,
    beforeRender: (f) => {
      pre = f;
      return () => {};
    },
    add: (o) => {
      s.add(o);
      return o;
    },
    every: (f) => {
      tick = f;
      return { cancel() {} };
    },
  },
  {
    physics: { enabled: physicsEnabled, simulationRadius: 18 },
    reflection: false,
    sun: [-5, 4, 3],
    underwater: true,
    spray: 9000,
    spraySize: 0.022,
    caustics: 1.28,
    state: { ...SEA_STATE, waveHeight: 1.55 },
    shore: {
      extent: 260,
      resolution: 512,
      amplitude: 0.5,
      wavelength: 21,
      heightAt: bed,
      obstacle: (x, z) => 2.5 - 0.22 * ((x - 19) ** 2 + (z + 26) ** 2),
    },
    preset: "tropical",
  },
);
sand.colorNode = sand.colorNode.mul(w.receiverLight(positionWorld));
const openWater = () => {
  c.position.set(-85, 2.15, 12);
  c.lookAt(-130, 1, 39);
  w.follow(-85, 12);
};
const sunset = () => {
  sky.sunPosition.value.set(-9, 0.75, 5.4).multiplyScalar(32000);
  backdrop.sunPosition.value.copy(sky.sunPosition.value);
  s.environment = sunsetMap.texture;
  sun.position.set(-9, 0.75, 5.4);
  w.setSun([-9, 0.75, 5.4], [4.2, 2.1, 0.8]);
  sun.color.set(0xffaa69);
  fog.color.set(0xffbb83);
};
const env = new T.PMREMGenerator(r);
const skyScene = new T.Scene();
const backdrop = new SkyMesh();
backdrop.scale.setScalar(600);
backdrop.sunPosition.value.copy(sky.sunPosition.value);
backdrop.cloudSpeed.value = 0;
backdrop.material.colorNode = backdrop.material.colorNode.mul(0.13);
skyScene.add(backdrop);
const dayMap = env.fromScene(skyScene, 0, 0.1, 1800, { size: 128 });
backdrop.sunPosition.value.set(-9, 0.75, 5.4).multiplyScalar(32000);
const sunsetMap = env.fromScene(skyScene, 0, 0.1, 1800, { size: 128 });
s.environment = dayMap.texture;
const beach = () => {
  c.position.set(-6, 2.6, 10);
  c.lookAt(-0.2, 2.25, -15);
  w.follow(-6, 10);
};
const dive = () => {
  c.position.set(-16, -1.42, 10);
  c.lookAt(-2, 2.8, -4);
  w.follow(-16, 10);
};
const aerial = () => {
  c.position.set(26, 13, 18);
  c.lookAt(-9, 0, 6);
  w.follow(26, 18);
};

// The fixture drives the two compute nodes explicitly. A ThreeNative scene schedules these itself.
const shots = [
  beach,
  dive,
  aerial,
  openWater,
  () => {
    openWater();
    sunset();
  },
];
function shot(index) {
  if (index !== 4) {
    fog.color.set(0xa2becb);
    sky.sunPosition.value.set(-5, 4, 3).multiplyScalar(32000);
    s.environment = dayMap.texture;
    sun.position.set(-5, 4, 3);
    sun.color.set(0xffebc7);
    w.setSun([-5, 4, 3]);
  }
  shots[index]();
}
shot(0);
let stepBody;
if (w.physics) {
  const { rapier, CollisionShape3D, RigidBody3D, FluidForce3D } = await import(
    "@threenative/physics"
  );
  const ctx = {};
  const plugin = rapier();
  await plugin.setup(ctx);
  const buoy = new T.Mesh(
    new T.SphereGeometry(0.6, 48, 32),
    new T.MeshStandardMaterial({ color: 0xff4908, roughness: 0.35 }),
  );
  const band = new T.Mesh(
    new T.CylinderGeometry(0.603, 0.603, 0.135, 48),
    new T.MeshStandardMaterial({ color: 0xfff2c9 }),
  );
  buoy.add(band);
  buoy.position.set(-9, 2.5, 1);
  s.add(buoy);
  c.position.set(-4, 3.5, 8);
  c.lookAt(-5, 0, 1);
  const body = new RigidBody3D({
    mass: 380,
    object: buoy,
    physics: ctx.physics,
    shape: CollisionShape3D.sphere(0.6),
  });
  body.linearVelocity = { x: 6, y: -1, z: 0 };
  new FluidForce3D({
    body,
    fluid: w.physics,
    hullPoints: [{ position: [0, 0, 0], spacing: 1.2 }],
    drag: 1.5,
  });
  stepBody = (dt) => {
    if (w.physics.sample(buoy.position.x, buoy.position.z)) plugin.update(ctx, dt);
  };
}

window.addEventListener("keydown", ({ key }) => {
  const index = Number(key) - 1;
  if (shots[index]) shot(index);
  if (key === "r") w.setPreset("rust orange");
  if (key === "t") w.setPreset("tropical");
});
let last = performance.now();
tick(1.7);
r.setAnimationLoop((now) => {
  const dt = Math.min(0.05, (now - last) / 1000);
  stepBody?.(dt);
  tick(dt);
  last = now;
  sky.visible = !w.submerged;
  w.ocean.process(r);
  w.maps.process(r);
  pre();
  r.render(s, c);
});
