import { WaterSurface3D } from "@threenative/core";
import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  type Mesh,
  type Object3D,
  PerspectiveCamera,
  PointLight,
  Scene,
  Vector3,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { EquirectangularReflectionMapping, WebGPURenderer } from "three/webgpu";
import {
  SEA_STATE,
  createRealisticMaps,
  createRealisticSea,
  createRealisticWaterMesh,
} from "../../create-threenative/template-assets/realistic-ocean/src/render/realisticSea.js";

type Point = [number, number, number];
interface IView {
  label: string;
  eye: Point;
  look: Point;
}
const oblique: IView = { label: "Oblique", eye: [77, 56, 95], look: [0, 8, 7] };

const views: Record<string, IView> = {
  oblique,
  overhead: { label: "Overhead", eye: [0.35, 126, 0], look: [0, 5, 0] },
  foredeck: { label: "Foredeck", eye: [7.6, 11.4, 56.5], look: [-0.6, 9.7, 50] },
  deck: { label: "Container aisle", eye: [5.32, 8.76, 31.6], look: [5.35, 8.75, 6] },
  catwalk: { label: "Catwalk", eye: [-14.65, 11.5, -11], look: [-12.7, 11.1, 18] },
  hold: { label: "Cargo hold", eye: [16.9, 4.45, -8.6], look: [8.1, 4.18, -5.0] },
  corridor: { label: "Engine corridor", eye: [14.15, 4.45, -14.2], look: [14.75, 4.27, -31] },
  aft: { label: "Aft decks", eye: [35, 32, -22], look: [0, 15.5, -50] },
  stern: { label: "Stern", eye: [31, 26, -83], look: [0, 15.1, -51] },
  entry: { label: "Weather deck entry", eye: [0.8, 8.72, -33.6], look: [-0.5, 8.9, -47.2] },
  service: { label: "Service workshop", eye: [5.6, 8.6, -44], look: [8.3, 8.2, -54.3] },
  operations: { label: "Operations room", eye: [4.7, 12.74, -43.1], look: [7.3, 12.12, -55.5] },
  crew: { label: "Crew quarters", eye: [-4.5, 15.78, -44.3], look: [-7.1, 15.1, -54.3] },
  bridge: { label: "Bridge", eye: [3.2, 18.94, -49.5], look: [-2.8, 18.25, -42.9] },
};

function requireElement<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
  const element = document.querySelector(tag);
  if (!element) throw new Error(`Missing ${tag} in the cargo ship preview`);
  return element;
}
const canvas = requireElement("canvas");
const status = requireElement("output");
const params = new URLSearchParams(location.search);

async function loadShip(): Promise<Object3D> {
  const reply = await fetch("/api/procedural/bake?kind=cargo-ship&id=cargo-ship-scene");
  if (!reply.ok) throw new Error(`Ship bake returned HTTP ${reply.status}`);
  const { url } = (await reply.json()) as { url: string };
  return (await new GLTFLoader().loadAsync(url)).scene;
}

function practicalLight(center: Vector3, bridgeInterior: boolean): PointLight {
  const interior = bridgeInterior || center.y < 6.9 || (center.y > 19 && center.z < -40);
  const light = new PointLight(
    interior ? 0xffdabb : 0xffb873,
    bridgeInterior ? 22 : interior ? 24 : 65,
    interior ? 7 : 10.2,
    2,
  );
  light.position.copy(center).y -= interior ? 0.54 : 0.24;
  return light;
}

async function main(): Promise<void> {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error("This preview needs a WebGPU adapter.");
  const { vendor, architecture, device, description } = adapter.info;
  console.info(
    "Cargo ship WebGPU adapter",
    JSON.stringify({ vendor, architecture, device, description }),
  );

  const renderer = new WebGPURenderer({ canvas, antialias: true });
  await renderer.init();
  const scene = new Scene();
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  scene.background = new Color(0x263543);
  scene.fog = new FogExp2(0x263543, 0.0014);
  const camera = new PerspectiveCamera(44, 1, 0.08, 1800);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  const sun = new DirectionalLight(0xb6cef6, 1.28);
  sun.position.set(55, 28, 72);
  scene.add(sun, new HemisphereLight(0xb9d8ff, 0x535060, 0.5));

  const [ship, sky] = await Promise.all([
    loadShip(),
    new HDRLoader().loadAsync(`${import.meta.env.BASE_URL}kloofendal_overcast_puresky.hdr`),
  ]);
  sky.mapping = EquirectangularReflectionMapping;
  scene.environment = sky;
  scene.environmentIntensity = 0.25;
  scene.background = sky;
  scene.backgroundIntensity = 0.095;
  scene.backgroundBlurriness = 0.035;
  scene.add(ship);
  ship.updateMatrixWorld(true);

  const mirrorLayer = 1;
  ship.traverse((part) => part.layers.enable(mirrorLayer));
  sun.layers.enable(mirrorLayer);
  const center = new Vector3();
  const point = new Vector3();
  ship.traverse((part) => {
    const mesh = part as Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const interior = mesh.material.name === "interior-lamp";
    if (!interior && mesh.material.name !== "lamp") return;
    const vertices = mesh.geometry.getAttribute("position");
    // Each fixture lens is an unrounded box of twelve triangles in the shared mesh.
    for (let n = 0; n < vertices.count; n += 36) {
      center.set(0, 0, 0);
      for (let i = n; i < n + 36; i++) center.add(point.fromBufferAttribute(vertices, i));
      mesh.localToWorld(center.multiplyScalar(1 / 36));
      const light = practicalLight(center, interior);
      scene.add(light);
    }
  });

  const state = {
    ...SEA_STATE,
    waveHeight: 3.75,
    wind: { ...SEA_STATE.wind, speed: 13.2, direction: 2.35 },
    swell: { ...SEA_STATE.swell, height: 3.0, direction: 1.15 },
  };
  const ocean = createRealisticSea(state);
  const maps = createRealisticMaps(ocean);
  const mirror = new WaterSurface3D({
    level: 0,
    maxThickness: 24,
    reflection: { layers: 1 << mirrorLayer, resolutionScale: 0.42, refreshInterval: 2 },
  });
  const sea = createRealisticWaterMesh(ocean, maps, mirror, {
    state,
    colors: { deep: 0x0e1b24, shallow: 0x243a49, foam: 0x9bafb9 },
    whitecapCoverage: 0.81,
    hullWash: { halfBeam: 16.6, halfLength: 61, outlinePower: 2.85 },
  });
  sea.setSun([-0.49, 0.43, 0.72], [0.72, 0.87, 1.25]);
  sea.wake(0, -2, 0, 1, 0.6);
  const host = {
    compute: renderer.compute.bind(renderer),
    readback: renderer.getArrayBufferAsync.bind(renderer),
  };
  ocean.attachRenderer(host as Parameters<typeof ocean.attachRenderer>[0]);
  maps.attachRenderer(host as Parameters<typeof maps.attachRenderer>[0]);
  scene.add(sea.mesh);

  const nav = requireElement("nav");
  const setView = (key: string) => {
    const view = views[key] ?? oblique;
    camera.position.set(...view.eye);
    controls.target.set(...view.look);
    controls.update();
    for (const button of nav.querySelectorAll("button"))
      button.setAttribute("aria-pressed", String(button.dataset.view === key));
  };
  for (const [key, { label }] of Object.entries(views)) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.dataset.view = key;
    button.addEventListener("click", () => setView(key));
    nav.append(button);
  }
  setView(params.get("view") ?? "oblique");
  if (params.has("capture")) nav.hidden = true;
  const resize = () => {
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  };
  resize();
  window.addEventListener("resize", resize);
  const start = performance.now();
  let frames = 0;
  const draw = (now: number) => {
    const seconds = (now - start) / 1000;
    controls.update();
    ocean.advance(seconds);
    sea.advance(seconds);
    ocean.process();
    maps.process();
    renderer.render(scene, camera);
    canvas.dataset.frames = String(++frames);
    status.hidden = true;
  };
  await renderer.setAnimationLoop(draw);
  window.addEventListener(
    "pagehide",
    () => {
      void renderer.setAnimationLoop(null);
      controls.dispose();
      ocean.detach();
      maps.detach();
      sea.dispose();
      sky.dispose();
      renderer.dispose();
    },
    { once: true },
  );
}

void main().catch((error: unknown) => {
  status.textContent = error instanceof Error ? error.message : String(error);
  console.error(error);
});
