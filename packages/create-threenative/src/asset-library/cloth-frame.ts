// The Cloth Lab frame (Dev Dashboard): any rigged GLB, one of its SkinnedMeshes run as engine cloth
// (`SoftBody3D`), drawn with the game's own `three/webgpu` and `@threenative/core` like the story
// frame. The shell posts the model and the settings; this page owns the renderer, the animation, the
// moving body and the orbit camera, and rebuilds the cloth when the settings change.
import type * as Core from "@threenative/core";
import {
  AmbientLight,
  type AnimationAction,
  AnimationMixer,
  Box3,
  Color,
  DirectionalLight,
  GridHelper,
  Group,
  HemisphereLight,
  type Object3D,
  PerspectiveCamera,
  Scene,
  type SkinnedMesh,
  Vector3,
} from "three";
import type { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { WebGPURenderer } from "three/webgpu";
import type { ClothOptions } from "./cloth-lab.js";

/** What the shell posts to configure the lab. */
export interface IClothConfig {
  readonly mesh: string;
  readonly clothBones: readonly string[];
  readonly clip: string;
  readonly playing: boolean;
  readonly speed: number;
  readonly moveSpeed: number;
  readonly hideSiblings: boolean;
  readonly options: Readonly<ClothOptions>;
}

const STEP = 1 / 60;
const post = (message: object) => window.parent.postMessage(message, "*");

/** Skinned meshes of a model, with each one's skeleton bone names. */
function skinnedMeshes(root: Object3D): SkinnedMesh[] {
  const found: SkinnedMesh[] = [];
  root.traverse((node) => {
    if ((node as SkinnedMesh).isSkinnedMesh === true) found.push(node as SkinnedMesh);
  });
  return found;
}

/** Skinned meshes other than `mesh` with weight on any of `bones` (an outline shell on the cape's bones). */
function siblingsOnBones(
  root: Object3D,
  mesh: SkinnedMesh,
  bones: ReadonlySet<string>,
): SkinnedMesh[] {
  return skinnedMeshes(root).filter((other) => {
    if (other === mesh) return false;
    const index = other.geometry.getAttribute("skinIndex");
    const weight = other.geometry.getAttribute("skinWeight");
    for (let v = 0; v < index.count; v++)
      for (let k = 0; k < 4; k++)
        if (
          weight.getComponent(v, k) > 1e-3 &&
          bones.has(other.skeleton.bones[index.getComponent(v, k)]?.name ?? "")
        )
          return true;
    return false;
  });
}

/**
 * What the plugin's entry module hands over: `@threenative/core` and the glTF loader as the game
 * resolves them (its aliases, its engine), so this prebuilt file imports neither.
 */
export interface IClothFrameDeps {
  readonly core: typeof Core;
  // quality-allow: the dependency key is the three.js class name the host page passes in.
  // biome-ignore lint/style/useNamingConvention: the class keeps its three.js name.
  readonly GLTFLoader: typeof GLTFLoader;
}

export async function mountCloth({ core, GLTFLoader: Loader }: IClothFrameDeps): Promise<void> {
  const { SoftBody3D, clothMaskFromBones } = core;
  type SoftBody = InstanceType<typeof SoftBody3D>;
  const loadGltf = (url: string) => new Loader().loadAsync(url);

  const canvas = document.createElement("canvas");
  Object.assign(canvas.style, { position: "fixed", inset: "0", width: "100%", height: "100%" });
  document.body.append(canvas);
  const renderer = new WebGPURenderer({ canvas, antialias: true });
  await renderer.init();
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new Scene();
  scene.background = new Color(0x40464f);
  const sun = new DirectionalLight(0xffffff, 2.5);
  scene.add(sun, new HemisphereLight(0xdfe9ff, 0x4a4438, 1), new AmbientLight(0xffffff, 0.4));
  const grid = new GridHelper(400, 400, 0x7b8088, 0x5d626b);
  scene.add(grid);
  const camera = new PerspectiveCamera(40, 1, 0.05, 2000);
  // `SoftBody3D` asks its renderer for `kind` and `compute`; a game gets both from core's renderer
  // wrapper, and this page has the raw one. No readback is requested, so nothing else is needed.
  const driver = {
    kind: "webgpu",
    compute: (node: unknown) => renderer.compute(node as never),
  } as unknown as Parameters<SoftBody["attachRenderer"]>[0]; // quality-allow: the host page passes its raw WebGPURenderer, which carries the kind and compute fields SoftBody3D reads.

  // A plain orbit around the body (side view by default): drag to turn, wheel to zoom.
  const orbit = { radius: 6, phi: 1.45, theta: 0 };
  let height = 1.8;
  const focus = new Vector3();
  const place = () => {
    const ring = orbit.radius * Math.sin(orbit.phi);
    camera.position.set(
      focus.x + ring * Math.sin(orbit.theta),
      focus.y + orbit.radius * Math.cos(orbit.phi),
      focus.z + ring * Math.cos(orbit.theta),
    );
    camera.lookAt(focus);
  };
  let drag: { x: number; y: number } | undefined;
  canvas.addEventListener("pointerdown", (e) => {
    drag = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    orbit.theta -= (e.clientX - drag.x) * 0.008;
    orbit.phi = Math.min(3.0, Math.max(0.15, orbit.phi - (e.clientY - drag.y) * 0.008));
    drag = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener("pointerup", () => {
    drag = undefined;
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      orbit.radius = Math.min(
        height * 20,
        Math.max(height * 0.6, orbit.radius * 1.001 ** e.deltaY),
      );
    },
    { passive: false },
  );

  // The model stands in a group that faces +X and walks along it, so a side camera sees the cape trail.
  const body = new Group();
  body.rotation.y = Math.PI / 2;
  const walker = new Group();
  scene.add(walker);
  walker.add(body);

  let model: Object3D | undefined;
  let mixer: AnimationMixer | undefined;
  let clips: import("three").AnimationClip[] = [];
  let action: AnimationAction | undefined;
  let cloth: SoftBody | undefined;
  let clothMesh: SkinnedMesh | undefined;
  let hidden: SkinnedMesh[] = [];
  let config: IClothConfig | undefined;
  let built = "";
  let running = 0;

  const teardown = () => {
    if (cloth) {
      scene.remove(cloth);
      cloth.detach();
      cloth = undefined;
    }
    if (clothMesh) clothMesh.visible = true;
    for (const sibling of hidden) sibling.visible = true;
    hidden = [];
  };

  const frameModel = () => {
    if (!model) return;
    walker.position.set(0, 0, 0);
    walker.updateMatrixWorld(true);
    const box = new Box3().setFromObject(model);
    height = Math.max(0.3, box.max.y - box.min.y);
    orbit.radius = height * 3.2;
    focus.set(0, box.min.y + height * 0.55, 0);
    sun.position.set(4, 8, 3);
  };

  /** Rebuild the cloth; only a change to the mesh, the cloth bones, the options or the sibling toggle gets here. */
  const rebuild = (next: IClothConfig) => {
    teardown();
    if (!model) return;
    const mesh = skinnedMeshes(model).find((m) => m.name === next.mesh);
    if (!mesh) {
      post({ type: "tn-cloth:error", error: `no skinned mesh named ${next.mesh}` });
      return;
    }
    if (next.clothBones.length === 0) {
      post({ type: "tn-cloth:error", error: "Tick at least one cloth bone." });
      return;
    }
    try {
      walker.position.set(0, 0, 0);
      model.updateMatrixWorld(true);
      const bones = new Set(next.clothBones);
      if (next.hideSiblings) {
        hidden = siblingsOnBones(model, mesh, bones);
        // measureBodyCapsules reads the hidden meshes too, and skips the cloth's own bones.
      }
      cloth = new SoftBody3D(mesh, {
        ...next.options,
        cloth: clothMaskFromBones(mesh, bones),
      } as ConstructorParameters<typeof SoftBody3D>[1]);
      for (const sibling of hidden) sibling.visible = false;
      clothMesh = mesh;
      scene.add(cloth);
      cloth.attachRenderer(driver);
      post({ type: "tn-cloth:built", particles: cloth.uniqueVertexCount, ...cloth.debug() });
    } catch (error) {
      cloth = undefined;
      clothMesh = undefined;
      post({ type: "tn-cloth:error", error: (error as Error).message });
    }
  };

  const playClip = (name: string) => {
    if (!mixer) return;
    action?.stop();
    const clip = clips.find((c) => c.name === name);
    action = clip ? mixer.clipAction(clip) : undefined;
    action?.reset().play();
  };

  const apply = (next: IClothConfig) => {
    const prev = config;
    config = next;
    if (next.clip !== prev?.clip) playClip(next.clip);
    if (action) {
      action.paused = !next.playing;
      action.timeScale = next.speed;
    }
    const key = JSON.stringify([next.mesh, next.clothBones, next.options, next.hideSiblings]);
    if (key !== built) {
      built = key;
      rebuild(next);
    }
  };

  const load = async (url: string, name: string) => {
    teardown();
    if (model) body.remove(model);
    built = "";
    config = undefined;
    try {
      const gltf = await loadGltf(url);
      model = gltf.scene;
      clips = gltf.animations;
      body.add(model);
      mixer = new AnimationMixer(model);
      action = undefined;
      model.updateMatrixWorld(true);
      frameModel();
      post({
        type: "tn-cloth:meta",
        model: name,
        clips: clips.map((c) => c.name),
        meshes: skinnedMeshes(model).map((m) => ({
          name: m.name,
          vertices: m.geometry.getAttribute("position").count,
          bones: m.skeleton.bones.map((b) => b.name),
        })),
      });
    } catch (error) {
      post({
        type: "tn-cloth:error",
        error: `could not load ${name}: ${(error as Error).message}`,
      });
    }
  };

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const data = event.data as {
      type?: string;
      url?: string;
      name?: string;
      config?: IClothConfig;
    };
    if (data.type === "tn-cloth:load" && data.url) void load(data.url, data.name ?? data.url);
    else if (data.type === "tn-cloth:config" && data.config) apply(data.config);
    else if (data.type === "tn-cloth:reset") {
      built = "";
      if (config) apply(config);
    } else if (data.type === "tn-cloth:frame") frameModel();
  });

  let last = performance.now();
  let accumulator = 0;
  let statsAt = 0;
  let frames = 0;
  // A plain rAF loop: the Wasm engine's renderer has no `setAnimationLoop`.
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    if (document.visibilityState === "hidden") return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.floor(w * renderer.getPixelRatio())) {
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    }
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    accumulator += dt;
    frames++;
    // A fixed 60 Hz step, as in a game: move the body, then pose it, then run the cloth on that pose.
    for (let i = 0; i < 4 && accumulator >= STEP; i++, accumulator -= STEP) {
      if (config) walker.position.x += config.moveSpeed * STEP;
      mixer?.update(config?.playing === false ? 0 : STEP);
      walker.updateMatrixWorld(true);
      cloth?.process(driver);
      running++;
    }
    focus.x = walker.position.x;
    grid.position.x = Math.round(walker.position.x);
    sun.position.set(focus.x + 4, 8, 3);
    sun.target.position.copy(focus);
    place();
    renderer.info.reset();
    renderer.render(scene, camera);
    if (now - statsAt > 500) {
      post({
        type: "tn-cloth:stats",
        fps: Math.round((frames * 1000) / Math.max(1, now - statsAt)),
        steps: cloth?.steps ?? 0,
        running,
      });
      statsAt = now;
      frames = 0;
    }
  };
  requestAnimationFrame(loop);
  post({ type: "tn-cloth:ready" });
}
