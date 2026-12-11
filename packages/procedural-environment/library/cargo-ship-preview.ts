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
import { PointerLockControls } from "three/addons/controls/PointerLockControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { EquirectangularReflectionMapping, WebGPURenderer } from "three/webgpu";
import { shipWalker } from "./cargo-ship-walk.js";

type Point = [number, number, number];
interface IView {
  label: string;
  eye: Point;
  look: Point;
}
const oblique: IView = { label: "Oblique", eye: [96, 68, 128], look: [0, 8, 16] };

const views: Record<string, IView> = {
  oblique,
  stowage: { label: "Cargo layout", eye: [65, 59, 13], look: [0, 7, 29] },
  overhead: { label: "Overhead", eye: [0.35, 160, 14], look: [0, 5, 14] },
  foredeck: { label: "Foredeck", eye: [7.6, 11.4, 96.5], look: [-0.6, 9.7, 90] },
  deck: { label: "Container aisle", eye: [5.32, 8.76, 31.6], look: [5.35, 8.75, 6] },
  catwalk: { label: "Catwalk", eye: [-14.65, 11.5, -11], look: [-12.7, 11.1, 18] },
  crane: { label: "Deck crane", eye: [-15, 17, 30], look: [-4, 10, -6] },
  companionway: { label: "Starboard companionway", eye: [7.5, 10.6, 85], look: [15, 8.2, 76] },
  hold: { label: "Cargo hold", eye: [16.9, 4.45, -8.6], look: [8.1, 4.18, -5.0] },
  corridor: { label: "Engine corridor", eye: [14.15, 4.45, -14.2], look: [14.75, 4.27, -31] },
  aft: { label: "Aft decks", eye: [35, 32, -22], look: [0, 15.5, -50] },
  broadside: { label: "Aft broadside", eye: [54, 27, -42], look: [0, 12.8, -40] },
  hatch: { label: "Hatch detail", eye: [18.0, 13.52, -50.3], look: [10.9, 12.36, -53.1] },
  cabinet: { label: "Fire cabinet", eye: [4.49, 12.5, -35.45], look: [3.15, 11.82, -38.22] },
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
  const query = new URLSearchParams({ kind: "cargo-ship", id: "cargo-ship-scene" });
  const hatchAngle = params.get("hatchAngle");
  if (hatchAngle !== null) query.set("hatchAngle", hatchAngle);
  const reply = await fetch(`/api/procedural/bake?${query}`);
  if (!reply.ok) throw new Error(`Ship bake returned HTTP ${reply.status}`);
  const { url } = (await reply.json()) as { url: string };
  return (await new GLTFLoader().loadAsync(url)).scene;
}

function practicalLight(center: Vector3, bridgeInterior: boolean, wall: boolean): PointLight {
  const interior = bridgeInterior || center.y < 6.9 || (center.y > 19 && center.z < -40);
  const light = new PointLight(
    interior ? 0xffdec0 : 0xffc283,
    interior ? 16 : wall ? 43 : 44,
    interior ? 6 : 8.6,
    2,
  );
  light.position.copy(center).y -= interior ? 0.36 : 0.23;
  if (wall) {
    if (Math.abs(center.x) > 8 && center.z < -42) light.position.x += Math.sign(center.x) * 0.31;
    else light.position.z += center.z < -49 ? -0.31 : 0.31;
  }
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

  const renderer = new WebGPURenderer({ canvas, antialias: true }) as WebGPURenderer & {
    whenEnvironmentReady(): Promise<boolean>;
  };
  await renderer.init();
  const scene = new Scene();
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  scene.background = new Color(0x142233);
  scene.fog = new FogExp2(0x142233, 0.0012);
  const camera = new PerspectiveCamera(44, 1, 0.08, 1800);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.24;
  const sun = new DirectionalLight(0xffd39e, 2.3);
  sun.position.set(-75, 48, 81);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, {
    left: -116,
    right: 116,
    top: 112,
    bottom: -112,
    near: 0.5,
    far: 280,
  });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = 0.025;
  renderer.shadowMap.enabled = true;
  // The ship and sun are static in the preview, including while the player walks.
  sun.shadow.autoUpdate = false;
  sun.shadow.needsUpdate = true;
  const deckFill = new DirectionalLight(0xc4d7ec, 0.42);
  deckFill.position.set(48, 27, -14);
  scene.add(sun, deckFill, new HemisphereLight(0xa5bcda, 0x565057, 0.68));

  const [ship, sky] = await Promise.all([
    loadShip(),
    // Poly Haven's CDN serves this CC0 panorama with open CORS; the repository keeps no copy.
    new HDRLoader().loadAsync(
      "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/kloofendal_overcast_puresky_1k.hdr",
    ),
  ]);
  sky.mapping = EquirectangularReflectionMapping;
  scene.environment = sky;
  scene.environmentIntensity = 0.46;
  scene.background = sky;
  scene.backgroundBlurriness = 0.08;
  scene.backgroundIntensity = 0.55;
  scene.add(ship);
  ship.updateMatrixWorld(true);

  const center = new Vector3();
  const point = new Vector3();
  ship.traverse((part) => {
    const mesh = part as Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    mesh.castShadow = mesh.receiveShadow = true;
    const interior = mesh.material.name === "interior-lamp";
    const wall = mesh.material.name === "wall-lamp";
    if (!interior && !wall && mesh.material.name !== "lamp") return;
    const vertices = mesh.geometry.getAttribute("position");
    // Each fixture lens is an unrounded box of twelve triangles in the shared mesh.
    for (let n = 0; n < vertices.count; n += 36) {
      center.set(0, 0, 0);
      for (let i = n; i < n + 36; i++) center.add(point.fromBufferAttribute(vertices, i));
      mesh.localToWorld(center.multiplyScalar(1 / 36));
      const light = practicalLight(center, interior, wall);
      scene.add(light);
    }
  });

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
  const walk = document.createElement("button");
  walk.textContent = "Walk on deck";
  nav.prepend(walk);
  const mouse = new PointerLockControls(camera, canvas);
  const keys = new Set<string>();
  const forward = new Vector3();
  const right = new Vector3();
  const motion = new Vector3();
  let move: ReturnType<typeof shipWalker> | undefined;
  let previous = 0;
  const spawn = () => {
    camera.position.set(0, 8.65, -32);
    camera.lookAt(0, 8.65, 0);
  };
  let walking = false;
  const startWalk = () => {
    walking = true;
    controls.enabled = false;
    nav.hidden = true;
    spawn();
    move ??= shipWalker(ship);
    previous = performance.now();
    status.textContent = "WASD to walk · Mouse to look · Esc for views";
    status.hidden = false;
    requestDraw();
  };
  const stopWalk = () => {
    walking = false;
    keys.clear();
    controls.enabled = true;
    nav.hidden = false;
    setView(params.get("view") ?? "oblique");
    requestDraw();
  };
  const keyboardLook = () => {
    status.textContent = "WASD to walk · Left/right arrows to look · Esc for views";
  };
  walk.onclick = () => {
    startWalk();
    if (canvas.requestPointerLock) mouse.lock();
    else keyboardLook();
  };
  canvas.addEventListener("click", () => {
    if (walking && !mouse.isLocked && canvas.requestPointerLock) mouse.lock();
  });
  mouse.addEventListener("lock", () => {
    status.textContent = "WASD to walk · Mouse to look · Esc for views";
  });
  mouse.addEventListener("unlock", stopWalk);
  document.addEventListener("pointerlockerror", keyboardLook);
  const movementKey = (event: KeyboardEvent) => {
    if (walking && event.code === "Escape" && !mouse.isLocked) stopWalk();
    if (
      !walking ||
      !["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft"].includes(
        event.code,
      )
    )
      return;
    event.preventDefault();
    if (event.type === "keydown") keys.add(event.code);
    else keys.delete(event.code);
    requestDraw();
  };
  window.addEventListener("keydown", movementKey);
  window.addEventListener("keyup", movementKey);
  window.addEventListener("blur", () => keys.clear());
  setView(params.get("view") ?? "oblique");
  if (params.has("walk")) {
    controls.target.set(0, 8.65, 0);
    spawn();
    walk.focus();
  }
  if (params.has("capture")) nav.hidden = true;
  let pendingFrame = 0;
  let frames = 0;
  const requestDraw = () => {
    if (pendingFrame) return;
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = 0;
      if (walking) {
        const now = performance.now();
        const dt = Math.min((now - previous) / 1000, 0.075);
        previous = now;
        if (!mouse.isLocked)
          camera.rotateY(
            dt * 1.8 * (Number(keys.has("ArrowLeft")) - Number(keys.has("ArrowRight"))),
          );
        camera.getWorldDirection(forward).setY(0).normalize();
        right.crossVectors(forward, camera.up);
        const pressed = (a: string, b: string) => Number(keys.has(a) || keys.has(b));
        motion
          .copy(forward)
          .multiplyScalar(pressed("KeyW", "ArrowUp") - pressed("KeyS", "ArrowDown"))
          .addScaledVector(right, Number(keys.has("KeyD")) - Number(keys.has("KeyA")))
          .normalize();
        if (motion.lengthSq()) move?.(camera.position, motion.x * dt * 4.5, motion.z * dt * 4.5);
        canvas.dataset.walkPosition = camera.position
          .toArray()
          .map((n) => n.toFixed(2))
          .join(",");
        if (keys.size) requestDraw();
      } else controls.update();
      renderer.render(scene, camera);
      canvas.dataset.frames = String(++frames);
      status.hidden = !walking;
    });
  };
  const resize = () => {
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  };
  const redrawOnResize = () => {
    resize();
    requestDraw();
  };
  resize();
  // The first render starts the patched WebGPU renderer's asynchronous sky prefilter.
  renderer.render(scene, camera);
  await renderer.whenEnvironmentReady();
  redrawOnResize();
  if (params.has("walk") && !params.has("capture")) {
    startWalk();
    keyboardLook();
    if (canvas.requestPointerLock) status.textContent += " · Click scene for mouse look";
  }
  controls.addEventListener("change", requestDraw);
  mouse.addEventListener("change", requestDraw);
  window.addEventListener("resize", redrawOnResize);
  window.addEventListener(
    "pagehide",
    () => {
      cancelAnimationFrame(pendingFrame);
      window.removeEventListener("resize", redrawOnResize);
      controls.removeEventListener("change", requestDraw);
      mouse.removeEventListener("change", requestDraw);
      mouse.dispose();
      window.removeEventListener("keydown", movementKey);
      window.removeEventListener("keyup", movementKey);
      controls.dispose();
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
