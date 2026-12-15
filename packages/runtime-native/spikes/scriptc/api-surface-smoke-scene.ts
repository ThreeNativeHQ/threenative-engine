import { BlendSpace1D, type ICtx, Scene, type SceneFrame } from "@threenative/core";
import { acceptHotUpdate } from "@threenative/core/hot";
import type { IPhysicsContext } from "@threenative/physics";
import {
  AmbientLight,
  AnimationClip,
  AnimationUtils,
  Audio,
  AudioContext,
  AudioListener,
  Bone,
  Box2,
  Box3,
  BoxGeometry,
  DefaultLoadingManager,
  DirectionalLight,
  EventDispatcher,
  Fog,
  Group,
  LineBasicMaterial,
  LoadingManager,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshBasicNodeMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  MeshPhysicalMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
  NodeMaterial,
  PerspectiveCamera,
  PointsMaterial,
  PositionalAudio,
  Skeleton,
  SkinnedMesh,
  SpriteMaterial,
  SpriteNodeMaterial,
  Vector2,
  Vector3,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { LUTCubeLoader } from "three/addons/loaders/LUTCubeLoader.js";
import { DenoiseNode, denoise } from "three/addons/tsl/display/DenoiseNode.js";
import { ao, GTAONode } from "three/addons/tsl/display/GTAONode.js";
import {
  cbrt,
  color,
  compute,
  degrees,
  film,
  Fn,
  float,
  HALF_PI,
  instanceIndex,
  instancedArray,
  pass,
  PI,
  pow2,
  radians,
  reflector,
  rotateUV,
  TWO_PI,
  uv,
  vec2,
  viewportCoordinate,
} from "three/tsl";

export interface ISmokeState {
  tick: number;
}

export class SmokeScene extends Scene<ISmokeState, IPhysicsContext> {
  static override readonly initialState: ISmokeState = { tick: 0 };

  #cube: Mesh | undefined;

  override enter(
    ctx: ICtx<ISmokeState, IPhysicsContext>,
  ): SceneFrame<ISmokeState, IPhysicsContext> {
    acceptHotUpdate(this);

    const listener = new AudioListener();
    const cam = new PerspectiveCamera(60, 1280 / 720, 0.1, 100);
    cam.position.set(0, 2, 5);
    cam.lookAt(0, 0, 0);
    cam.add(listener);
    ctx.camera = cam;
    ctx.add(cam);

    const audio = new Audio(listener);
    const posAudio = new PositionalAudio(listener);
    const dispatcher = new EventDispatcher();
    const baseMat = new Material();
    if (!audio || !posAudio || !dispatcher || !baseMat) {
      throw new Error("SMOKE_OBJECT_CTOR_FAILED");
    }

    const manager = new LoadingManager();
    if (!DefaultLoadingManager || !manager) throw new Error("SMOKE_LOADING_MANAGER_FAILED");
    const _ctxAudio = AudioContext.getContext();
    const converted = AnimationUtils.convertArray([1, 2, 3]);
    if (converted.length !== 3) throw new Error("SMOKE_ANIM_UTILS_FAILED");

    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const c2d = canvas.getContext("2d");
    if (c2d !== null) {
      c2d.fillStyle = "#22aa88";
      c2d.fillRect(0, 0, 64, 64);
      c2d.shadowColor = "rgba(0,0,0,0.4)";
      c2d.shadowBlur = 4;
      c2d.shadowOffsetX = 1;
      c2d.shadowOffsetY = 2;
      c2d.beginPath();
      c2d.roundRect(4, 4, 24, 24, 4);
      c2d.fill();
      const metrics = c2d.measureText("OK");
      if (metrics.width < 0) throw new Error("SMOKE_MEASURE_TEXT_FAILED");
      c2d.setLineDash([4, 2]);
      const dash = c2d.getLineDash();
      if (!Array.isArray(dash)) throw new Error("SMOKE_LINE_DASH_FAILED");
      const imgData = c2d.createImageData(4, 4);
      if (imgData.width !== 4) throw new Error("SMOKE_IMAGE_DATA_FAILED");
      c2d.beginPath();
      c2d.arcTo(10, 10, 20, 10, 4);
      c2d.ellipse(32, 32, 8, 4, 0, 0, Math.PI * 2);
      c2d.stroke();
      c2d.setTransform(1, 0, 0, 1, 0, 0);
      c2d.drawImage(canvas, 0, 0);
      c2d.drawImage(canvas, 0, 0, 16, 16);
      c2d.drawImage(canvas, 0, 0, 16, 16, 8, 8, 16, 16);
    }

    const _byId = document.getElementById("nonexistent");
    const _qs = document.querySelector("#app");
    const _qsa = document.querySelectorAll("canvas");
    const _body = document.body;
    const _div = document.createElement("div");
    const _w = window.innerWidth;
    const _mm = window.matchMedia("(max-width: 800px)");
    const _ua = navigator.userAgent;
    const _search = location.search;
    const _now = performance.now();
    const _origin = performance.timeOrigin;
    if (
      _w <= 0 ||
      typeof _ua !== "string" ||
      typeof _search !== "string" ||
      typeof _now !== "number" ||
      typeof _origin !== "number"
    ) {
      throw new Error("SMOKE_DOM_GLOBALS_FAILED");
    }
    if (_mm.matches && _byId && _qs && _qsa && _body && _div) {
      // reachable type exercise only
    }

    const boxGeo = new BoxGeometry(1.5, 1.5, 1.5);
    if (boxGeo.parameters.width !== 1.5) throw new Error("SMOKE_BOX_PARAMS_FAILED");
    const posAttr = boxGeo.getAttribute("position");
    if (!boxGeo.hasAttribute("position") || boxGeo.hasAttribute("nonexistent") || !posAttr) {
      throw new Error("SMOKE_ATTR_CHECK_FAILED");
    }

    const b3 = new Box3(new Vector3(-1, -1, -1), new Vector3(1, 1, 1)).clone();
    const b2 = new Box2(new Vector2(0, 0), new Vector2(2, 2));
    if (b3.min.x !== -1 || b2.max.x !== 2) throw new Error("SMOKE_BOX_FAILED");

    const fog = new Fog(0x102030, 5, 50);
    if (!fog.isFog) throw new Error("SMOKE_FOG_FAILED");
    ctx.scene.fog = fog;

    const basicMat = new MeshBasicMaterial({ color: 0x336699 });
    // Safe map access/mutation on non-PBR material + JS-backed fields
    const probeMat: Material = basicMat;
    probeMat.normalMap = null;
    probeMat.roughnessMap = null;
    const _readNm = probeMat.normalMap;

    const stdMat = new MeshStandardMaterial({ color: 0xee6633, roughness: 0.4, metalness: 0.2 });
    const physMat = new MeshPhysicalMaterial({ color: 0xffffff });
    const ptsMat = new PointsMaterial({ size: 0.1 });
    const sprMat = new SpriteMaterial({ color: 0xffffff });
    const lineMat = new LineBasicMaterial({ color: 0xffffff });
    const lambertMat = new MeshLambertMaterial({ color: 0xffffff });
    const phongMat = new MeshPhongMaterial({ color: 0xffffff });
    const basicNodeMat = new MeshBasicNodeMaterial();
    const stdNodeMat = new MeshStandardNodeMaterial();
    const physNodeMat = new MeshPhysicalNodeMaterial();
    const spriteNodeMat = new SpriteNodeMaterial();
    const nodeMat = new NodeMaterial();
    if (
      !stdMat ||
      !physMat ||
      !ptsMat ||
      !sprMat ||
      !lineMat ||
      !lambertMat ||
      !phongMat ||
      !basicNodeMat ||
      !stdNodeMat ||
      !physNodeMat ||
      !spriteNodeMat ||
      !nodeMat ||
      _readNm
    ) {
      throw new Error("SMOKE_MATERIALS_FAILED");
    }

    const group = new Group();
    const cube = new Mesh(boxGeo, stdMat);
    cube.name = "smoke-cube";
    group.add(cube);
    ctx.add(group);
    this.#cube = cube;

    // adoptMaterial roundtrip via Mesh.material
    const adopted = cube.material;
    if (!(adopted instanceof MeshStandardMaterial)) {
      throw new Error("SMOKE_ADOPT_MATERIAL_FAILED");
    }

    const byProp = ctx.scene.getObjectsByProperty("name", "smoke-cube");
    if (byProp.length === 0) throw new Error("SMOKE_GET_OBJECTS_BY_PROP_FAILED");

    const ambient = new AmbientLight(0xffffff, 0.7);
    const sun = new DirectionalLight(0xfff4e0, 2.0);
    sun.position.set(3, 6, 4);
    sun.castShadow = true;
    sun.shadow.autoUpdate = true;
    sun.shadow.needsUpdate = true;
    ctx.add(ambient);
    ctx.add(sun);

    const rootBone = new Bone();
    rootBone.name = "root";
    const skeleton = new Skeleton([rootBone]);
    const skinned = new SkinnedMesh(boxGeo, stdMat);
    if (!skeleton.getBoneByName("root") || skeleton.boneInverses.length !== 1 || !skinned) {
      throw new Error("SMOKE_SKELETON_FAILED");
    }

    const clip = new AnimationClip("idle", 1, []);
    const foundClip = AnimationClip.findByName([clip], "idle");
    if (!foundClip) throw new Error("SMOKE_CLIP_FIND_FAILED");

    const controls = new OrbitControls(cam, ctx.renderer.raw.domElement);
    controls.update();

    const lutLoader = new LUTCubeLoader();
    const lutResult = lutLoader.parse(
      "LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n",
    );
    if (!lutResult) throw new Error("SMOKE_LUT_FAILED");

    const blend = new BlendSpace1D([0, 1]);
    if (blend.sample(0.5).length === 0) throw new Error("SMOKE_BLEND_FAILED");

    // Exercise TSL nodes and addon factories
    const mathCheck = pow2(cbrt(radians(degrees(PI.add(TWO_PI).add(HALF_PI)))));
    const rot = rotateUV(uv(), float(0.25), vec2(0.5, 0.5));
    const vp = viewportCoordinate;
    const scenePass = pass(ctx.scene, cam);
    const depthNode = scenePass.getTextureNode("depth");
    const filmNode = film(color(0x4488cc), float(0.1), rot);
    const refl = reflector({ resolutionScale: 0.5 });
    const aoNode = ao(depthNode, null, cam);
    const denoiseNode = denoise(aoNode, depthNode, null, cam);
    const compBuf = instancedArray(4, "float");
    const compFn = Fn(() => {
      compBuf.element(instanceIndex).assign(float(1));
    });
    const compNode = compute(compFn(), 4, 1);
    if (
      !mathCheck ||
      !vp ||
      !filmNode ||
      !refl ||
      !denoiseNode ||
      !compNode ||
      !DenoiseNode ||
      !GTAONode
    ) {
      throw new Error("SMOKE_TSL_FAILED");
    }

    return (_frameCtx, dt) => {
      if (this.#cube) {
        this.#cube.rotation.y += dt;
      }
    };
  }
}
