/// <reference types="vite/client" />
/**
 * Scan conform verification scene (PRD-1018 Phase 3, AC-2). One synthetic head, three solvers:
 * 1. `conformScan` fits the five-control head template to a scan of another topology (cutaway:
 *    scan on the left half, conformed template on the right, seam on the face midline).
 * 2. `autoAlignPhotos` recovers both photo cameras and the identity from synthetic front and side
 *    landmarks with the 512 px silhouette IoU guard. MediaPipe stays external: these landmarks take
 *    the place of the injected detector's output. Rings mark the front photo landmarks, drawn
 *    through the solved camera.
 * 3. `solveAppearance` recovers a known portrait look (key light, skin, lip, iris, cheeks, lash,
 *    makeup) twice: from offscreen renders on this runtime (`captureAlphaFrame`), and from a CPU
 *    raster of the same head. The source head shows the known look, the subject head the GPU fit.
 * Stages: conform, align, then photometry; the `next` action (Space) moves to the next one, so every
 * host shows the same stage at the same scenario step. One photometry render is served per
 * frame from the update, so every capture runs inside the frame loop.
 */
import { type ICtx, Scene, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import {
  type IAppearance,
  type IPhotoCamera,
  autoAlignPhotos,
  conformScan,
  projectPhoto,
  rasterizeSilhouette,
  solveAppearance,
} from "@threenative/metahuman/conform";
import { type IAlphaCaptureRenderer, captureAlphaFrame } from "@threenative/metahuman/studio";
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  type Object3D,
  PerspectiveCamera,
  RingGeometry,
  Vector3,
} from "three";
import {
  CONTROLS,
  FEATURE_NAMES,
  type IHeadMesh,
  TRUTH,
  angles,
  direction,
  evaluate,
  features,
  headMesh,
  surfacePoint,
} from "./head.js";
import {
  MARKER_FINISH,
  PATCHES,
  REGIONS,
  SCAN_FINISH,
  finishes,
  regionAlbedo,
  regionAt,
  studioLights,
} from "./render/conform.js";

const STEP = 1 / 60;
const STAGES = ["conform", "align", "photometry"] as const;
type Stage = (typeof STAGES)[number];
/** Offscreen portrait size; the solver patches sit in this frame. */
const CAPTURE = [240, 320] as const;
const SOURCE_AT = [-0.25, 0, 0] as const;

const SOURCE_LOOK: IAppearance = {
  keyAzimuth: 34,
  keyElevation: 28,
  skin: [0.56, 0.33, 0.24],
  lip: [0.42, 0.12, 0.14],
  iris: [0.09, 0.22, 0.16],
  cheeks: { flush: 0.55, contour: 0.4 },
  lash: [0.05, 0.03, 0.025],
  makeup: { color: [0.33, 0.17, 0.3], opacity: 0.6 },
};
const INITIAL_LOOK: IAppearance = {
  keyAzimuth: -18,
  keyElevation: 10,
  skin: [0.4, 0.27, 0.2],
  lip: [0.3, 0.2, 0.2],
  iris: [0.17, 0.14, 0.11],
  cheeks: { flush: 0.2, contour: 0.1 },
  lash: [0.2, 0.15, 0.12],
  makeup: { color: [0.4, 0.3, 0.25], opacity: 0.3 },
};

const round = (value: number, digits = 4) => Math.round(value * 10 ** digits) / 10 ** digits;
const lookValues = (look: IAppearance) => [
  ...look.skin,
  ...look.lip,
  ...look.iris,
  look.cheeks?.flush ?? 0,
  look.cheeks?.contour ?? 0,
  ...(look.lash ?? []),
  ...(look.makeup?.color ?? []),
  look.makeup?.opacity ?? 0,
];
const keyVector = (look: IAppearance) =>
  new Vector3(
    ...direction((look.keyAzimuth * Math.PI) / 180, (look.keyElevation * Math.PI) / 180),
  ).normalize();
const keyDegrees = (a: IAppearance, b: IAppearance) =>
  (Math.acos(Math.min(1, keyVector(a).dot(keyVector(b)))) * 180) / Math.PI;
const maxDelta = (a: IAppearance, b: IAppearance) => {
  const left = lookValues(a);
  const right = lookValues(b);
  return Math.max(...left.map((value, i) => Math.abs(value - (right[i] as number))));
};

// --- 1. Scan conform --------------------------------------------------------------------------

function conform() {
  const template = headMesh(64, 40);
  const scanMesh = headMesh(144, 88);
  const scan = { positions: evaluate(scanMesh, TRUTH), triangles: scanMesh.triangles };
  const fit = conformScan({
    mode: "head",
    template: { positions: template.template, triangles: template.triangles },
    scan,
    initial: new Float64Array(CONTROLS.length),
    evaluate: (controls) => evaluate(template, controls),
    jacobian: () => template.basis,
  });
  // Gap or overlap against the true surface at each template direction, in millimetres.
  const truth = evaluate(template, TRUTH);
  let maxGap = 0;
  for (let k = 0; k < truth.length; k += 3) {
    const d = Math.hypot(
      (fit.positions[k] as number) - (truth[k] as number),
      (fit.positions[k + 1] as number) - (truth[k + 1] as number),
      (fit.positions[k + 2] as number) - (truth[k + 2] as number),
    );
    maxGap = Math.max(maxGap, d * 1000);
  }
  const stats = {
    rmsMm: round(fit.rmsMetres * 1000),
    maxGapMm: round(maxGap),
    initialHoldoutMm: round(fit.initialHoldoutRmsMetres * 1000),
    holdoutMm: round(fit.holdoutRmsMetres * 1000),
    inversions: fit.inversions,
    controlErrorCm: round(
      Math.max(...Array.from(fit.controls, (c, i) => Math.abs(c - (TRUTH[i] as number)))),
    ),
  };
  return { template, scan, scanMesh, fit, stats };
}

/** The triangles of `mesh` on one side of the face midline (x of the centroid direction). */
function half(positions: Float32Array, mesh: IHeadMesh, keep: (x: number) => boolean) {
  const index: number[] = [];
  const { directions, triangles } = mesh;
  for (let t = 0; t < triangles.length; t += 3) {
    let x = 0;
    for (let j = 0; j < 3; j++) x += directions[3 * (triangles[t + j] as number)] as number;
    if (keep(x))
      index.push(triangles[t] as number, triangles[t + 1] as number, triangles[t + 2] as number);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

// --- 2. Photo auto-align ----------------------------------------------------------------------

const FRONT: IPhotoCamera = { pitch: 0.06, yaw: -0.08, distance: 0.95, focalMm: 85 };
const SIDE: IPhotoCamera = { pitch: 0.02, yaw: 0.75, distance: 1, focalMm: 85 };

function align() {
  const mesh = headMesh(32, 20);
  const evaluateFrame = (controls: Float64Array) => ({
    positions: evaluate(mesh, controls),
    features: features(controls),
  });
  const truth = evaluateFrame(TRUTH);
  const views = [FRONT, SIDE].map((camera) => {
    const xy = projectPhoto(truth.positions, camera, 1);
    const marks = projectPhoto(truth.features, camera, 1);
    return {
      aspect: 1,
      // The detector's output stands in here: landmarks in centred, Y-up image-height units.
      landmarks: FEATURE_NAMES.map((_, i) => ({
        feature: i,
        x: marks[2 * i] as number,
        y: marks[2 * i + 1] as number,
      })),
      silhouette: rasterizeSilhouette(xy, mesh.triangles, 1),
      camera: {
        ...camera,
        pitch: camera.pitch - 0.03,
        yaw: camera.yaw + 0.05,
        distance: camera.distance + 0.15,
      },
    };
  });
  let rejected = 0;
  const result = autoAlignPhotos({
    views,
    triangles: mesh.triangles,
    controls: CONTROLS.map((_, i) => ({ block: i < 2 ? "body" : "face", min: -2, max: 2 })),
    initial: new Float64Array(CONTROLS.length),
    evaluate: evaluateFrame,
    onSilhouetteRejection: () => rejected++,
  });
  const solved = evaluateFrame(result.controls);
  let landmarkPx = 0;
  for (const [i, view] of views.entries()) {
    const xy = projectPhoto(solved.features, result.cameras[i] as IPhotoCamera, 1);
    for (const [j, mark] of view.landmarks.entries())
      landmarkPx = Math.max(
        landmarkPx,
        512 * Math.hypot((xy[2 * j] as number) - mark.x, (xy[2 * j + 1] as number) - mark.y),
      );
  }
  const stats = {
    iou: result.iou.map((value) => round(value ?? 0)),
    initialIoU: result.initialIoU.map((value) => round(value ?? 0)),
    rejected,
    landmarkPx: round(landmarkPx, 3),
    controlErrorCm: round(
      Math.max(...Array.from(result.controls, (c, i) => Math.abs(c - (TRUTH[i] as number)))),
    ),
    distanceErrorMm: round(
      Math.max(
        ...result.cameras.map(
          (camera, i) =>
            Math.abs(camera.distance - ([FRONT, SIDE][i] as IPhotoCamera).distance) * 1000,
        ),
      ),
      2,
    ),
  };
  return { views, result, stats };
}

/** Places a three camera where the photo camera sits, looking at its pivot (the head centre). */
function photoPose(camera: PerspectiveCamera, photo: IPhotoCamera) {
  const { pitch, yaw, distance, focalMm } = photo;
  const forward = new Vector3(
    Math.sin(yaw) * Math.cos(pitch),
    Math.sin(pitch),
    Math.cos(yaw) * Math.cos(pitch),
  );
  camera.position.copy(forward).multiplyScalar(distance);
  camera.up.set(
    -Math.sin(pitch) * Math.sin(yaw),
    Math.cos(pitch),
    -Math.sin(pitch) * Math.cos(yaw),
  );
  camera.lookAt(0, 0, 0);
  camera.fov = (2 * Math.atan(0.5 / (focalMm / 24.89)) * 180) / Math.PI;
  camera.updateProjectionMatrix();
  return { forward, right: new Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), up: camera.up.clone() };
}

// --- 3. Photometry ----------------------------------------------------------------------------

interface IPortraitHead {
  readonly root: Group;
  readonly materials: ReturnType<typeof finishes>;
  /** World positions and region of each triangle, for the CPU raster. */
  readonly positions: Float32Array;
  readonly triangles: Uint32Array;
  readonly regions: Uint8Array;
}

function portraitHead(
  mesh: IHeadMesh,
  controls: Float64Array,
  at: readonly number[],
): IPortraitHead {
  const positions = evaluate(mesh, controls);
  const { directions, triangles } = mesh;
  const full = new BufferGeometry();
  full.setAttribute("position", new BufferAttribute(positions, 3));
  full.setIndex(new BufferAttribute(triangles, 1));
  full.computeVertexNormals();
  const regions = new Uint8Array(triangles.length / 3);
  const lists: number[][] = REGIONS.map(() => []);
  for (let t = 0; t < triangles.length; t += 3) {
    // Both triangles of a grid quad span its rows and columns: the midpoint of their angle bounds
    // is the quad centre, so region edges follow grid lines instead of triangle diagonals.
    const corners = [0, 1, 2].map((j) => {
      const k = 3 * (triangles[t + j] as number);
      return angles(
        directions[k] as number,
        directions[k + 1] as number,
        directions[k + 2] as number,
      );
    });
    const lons = corners.map(([lon]) => lon);
    const lats = corners.map(([, lat]) => lat);
    const lon = (Math.min(...lons) + Math.max(...lons)) / 2;
    const lat = (Math.min(...lats) + Math.max(...lats)) / 2;
    const region = REGIONS.indexOf(regionAt(lon, lat));
    regions[t / 3] = region;
    (lists[region] as number[]).push(
      triangles[t] as number,
      triangles[t + 1] as number,
      triangles[t + 2] as number,
    );
  }
  const materials = finishes();
  const root = new Group();
  // One mesh per region: the owned engine binds one material per mesh.
  for (const [i, region] of REGIONS.entries()) {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", full.getAttribute("position"));
    geometry.setAttribute("normal", full.getAttribute("normal"));
    geometry.setIndex(lists[i] as number[]);
    root.add(new Mesh(geometry, materials[region]));
  }
  root.position.set(at[0] as number, at[1] as number, at[2] as number);
  const world = positions.map((value, k) => value + (at[k % 3] as number));
  return { root, materials, positions: world, triangles, regions };
}

function paint(head: IPortraitHead, look: IAppearance) {
  for (const region of REGIONS) head.materials[region].color.setRGB(...regionAlbedo(region, look));
}

function portraitCamera() {
  const [width, height] = CAPTURE;
  const camera = new PerspectiveCamera(20, width / height, 0.05, 10);
  camera.position.set(SOURCE_AT[0], SOURCE_AT[1] + 0.005, SOURCE_AT[2] + 0.72);
  camera.lookAt(SOURCE_AT[0], SOURCE_AT[1], SOURCE_AT[2]);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  return camera;
}

function toPixel(point: Vector3, camera: PerspectiveCamera) {
  const [width, height] = CAPTURE;
  const ndc = point.clone().project(camera);
  return [((ndc.x + 1) / 2) * width, ((1 - ndc.y) / 2) * height, ndc.z] as const;
}

/**
 * The CPU path: a z-buffered raster of the same head through the same portrait camera, shaded
 * albedo x (0.3 fill + 0.66 key Lambert) and sRGB-encoded. Geometry is fixed, so region and normal
 * per pixel are rasterised once and each render only shades.
 */
function cpuPortrait(head: IPortraitHead, camera: PerspectiveCamera) {
  const [width, height] = CAPTURE;
  const depth = new Float32Array(width * height).fill(Number.POSITIVE_INFINITY);
  const region = new Int8Array(width * height).fill(-1);
  const normal = new Float32Array(width * height * 3);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const n = new Vector3();
  const { positions, triangles } = head;
  for (let t = 0; t < triangles.length; t += 3) {
    a.fromArray(positions, 3 * (triangles[t] as number));
    b.fromArray(positions, 3 * (triangles[t + 1] as number));
    c.fromArray(positions, 3 * (triangles[t + 2] as number));
    n.subVectors(b, a).cross(c.clone().sub(a)).normalize();
    const p = [toPixel(a, camera), toPixel(b, camera), toPixel(c, camera)];
    const [p0, p1, p2] = p as unknown as [readonly number[], readonly number[], readonly number[]];
    const area =
      ((p1[0] as number) - (p0[0] as number)) * ((p2[1] as number) - (p0[1] as number)) -
      ((p2[0] as number) - (p0[0] as number)) * ((p1[1] as number) - (p0[1] as number));
    if (Math.abs(area) < 1e-12) continue;
    const xs = p.map((q) => q[0] as number);
    const ys = p.map((q) => q[1] as number);
    for (
      let y = Math.max(0, Math.floor(Math.min(...ys)));
      y <= Math.min(height - 1, Math.ceil(Math.max(...ys)));
      y++
    )
      for (
        let x = Math.max(0, Math.floor(Math.min(...xs)));
        x <= Math.min(width - 1, Math.ceil(Math.max(...xs)));
        x++
      ) {
        const px = x + 0.5;
        const py = y + 0.5;
        const w0 =
          (((p1[0] as number) - px) * ((p2[1] as number) - py) -
            ((p2[0] as number) - px) * ((p1[1] as number) - py)) /
          area;
        const w1 =
          (((p2[0] as number) - px) * ((p0[1] as number) - py) -
            ((p0[0] as number) - px) * ((p2[1] as number) - py)) /
          area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * (p0[2] as number) + w1 * (p1[2] as number) + w2 * (p2[2] as number);
        const i = y * width + x;
        if (z >= (depth[i] as number)) continue;
        depth[i] = z;
        region[i] = head.regions[t / 3] as number;
        normal.set([n.x, n.y, n.z], 3 * i);
      }
  }
  return (look: IAppearance) => {
    const key = keyVector(look);
    const albedo = REGIONS.map((name) => regionAlbedo(name, look));
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const r = region[i] as number;
      if (r < 0) continue;
      const light =
        0.3 +
        0.66 *
          Math.max(
            0,
            (normal[3 * i] as number) * key.x +
              (normal[3 * i + 1] as number) * key.y +
              (normal[3 * i + 2] as number) * key.z,
          );
      for (let ch = 0; ch < 3; ch++) {
        const linear = Math.min(1, ((albedo[r] as readonly number[])[ch] as number) * light);
        data[4 * i + ch] = Math.round(
          255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055),
        );
      }
      data[4 * i + 3] = 255;
    }
    return { width, height, data };
  };
}

interface IFit {
  done: boolean;
  error: string;
  renders: number;
  keyDeg: number;
  maxError: number;
  initialError: number;
  passErrors: number[];
}
const NO_FIT: IFit = {
  done: false,
  error: "",
  renders: 0,
  keyDeg: 180,
  maxError: 1,
  initialError: 0,
  passErrors: [],
};

interface IState extends Record<string, unknown> {
  tick: number;
  stage: Stage;
  conform: ReturnType<typeof conform>["stats"];
  align: ReturnType<typeof align>["stats"];
  target: { opaque: number; maxChannel: number };
  gpu: IFit;
  cpu: IFit;
  /** GPU fit against the CPU fit: largest colour or control difference, and key angle. */
  gpuCpu: { maxDelta: number; keyDeg: number };
}

class Conform extends Scene<IState> {
  static override readonly initialState: IState = {
    tick: 0,
    stage: "conform",
    conform: {
      rmsMm: -1,
      maxGapMm: -1,
      initialHoldoutMm: -1,
      holdoutMm: -1,
      inversions: -1,
      controlErrorCm: -1,
    },
    align: {
      iou: [],
      initialIoU: [],
      rejected: -1,
      landmarkPx: -1,
      controlErrorCm: -1,
      distanceErrorMm: -1,
    },
    target: { opaque: 0, maxChannel: 0 },
    gpu: { ...NO_FIT },
    cpu: { ...NO_FIT },
    gpuCpu: { maxDelta: 1, keyDeg: 180 },
  };

  override enter(ctx: ICtx<IState>) {
    const lights = studioLights((object) => ctx.add(object));

    const scanned = conform();
    console.log(`TN_CONFORM:${JSON.stringify(scanned.stats)}`);
    const cutaway = new Group();
    const conformedFinish = finishes().skin;
    conformedFinish.color.setRGB(...SOURCE_LOOK.skin);
    cutaway.add(
      new Mesh(
        half(scanned.scan.positions, scanned.scanMesh, (x) => x < 0),
        SCAN_FINISH,
      ),
      new Mesh(
        half(scanned.fit.positions, scanned.template, (x) => x >= 0),
        conformedFinish,
      ),
    );
    ctx.add(cutaway);

    const aligned = align();
    console.log(`TN_ALIGN:${JSON.stringify(aligned.stats)}`);

    const display = headMesh(256, 160);
    const subject = portraitHead(display, scanned.fit.controls, [0, 0, 0]);
    const source = portraitHead(display, TRUTH, SOURCE_AT);
    ctx.add(subject.root);
    ctx.add(source.root);
    paint(source, SOURCE_LOOK);
    paint(subject, INITIAL_LOOK);
    lights.aimKey(SOURCE_LOOK, [0, 0, 0]);

    const markers = new Group();
    const front = aligned.views[0];
    for (let i = 0; front && i < front.landmarks.length; i++)
      markers.add(new Mesh(new RingGeometry(0.0028, 0.0042, 32), MARKER_FINISH));
    markers.renderOrder = 10;
    for (const marker of markers.children) marker.renderOrder = 10;
    ctx.add(markers);

    const portrait = portraitCamera();
    const patches = PATCHES.map(({ lon, lat, radius }) => {
      const [x, y] = toPixel(
        new Vector3(...surfacePoint(direction(lon, lat), TRUTH)).add(new Vector3(...SOURCE_AT)),
        portrait,
      );
      return { x: Math.floor(x), y: Math.floor(y), radius };
    });
    const cpuRender = cpuPortrait(source, portrait);

    interface IRequest {
      look: IAppearance;
      gpu: boolean;
      resolve(frame: { width: number; height: number; data: Uint8Array }): void;
      reject(error: unknown): void;
    }
    const queue: IRequest[] = [];
    let inFlight = false;
    const request = (look: IAppearance, gpu: boolean) =>
      new Promise<{ width: number; height: number; data: Uint8Array }>((resolve, reject) =>
        queue.push({ look, gpu, resolve, reject }),
      );
    const camera = ctx.camera as PerspectiveCamera;
    const everything: Object3D[] = [cutaway, subject.root, markers];
    const serve = (renderer: IAlphaCaptureRenderer) => {
      if (inFlight) return;
      const next = queue.shift();
      if (!next) return;
      if (!next.gpu) {
        next.resolve(cpuRender(next.look));
        return;
      }
      inFlight = true;
      const shown = everything.map((object) => object.visible);
      const pose = {
        position: camera.position.clone(),
        quaternion: camera.quaternion.clone(),
        fov: camera.fov,
        aspect: camera.aspect,
        up: camera.up.clone(),
      };
      let pending: ReturnType<typeof captureAlphaFrame>;
      try {
        // engine-override: shows only the source head for one offscreen portrait render, not a warm-up
        for (const object of everything) object.visible = false;
        source.root.visible = true;
        paint(source, next.look);
        lights.aimKey(next.look, SOURCE_AT);
        camera.position.copy(portrait.position);
        camera.quaternion.copy(portrait.quaternion);
        camera.fov = portrait.fov;
        camera.aspect = portrait.aspect;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        pending = captureAlphaFrame(renderer, ctx.scene, camera, CAPTURE[0], CAPTURE[1]);
      } finally {
        for (const [i, object] of everything.entries()) object.visible = shown[i] as boolean;
        paint(source, SOURCE_LOOK);
        lights.aimKey(SOURCE_LOOK, [0, 0, 0]);
        camera.position.copy(pose.position);
        camera.quaternion.copy(pose.quaternion);
        camera.up.copy(pose.up);
        camera.fov = pose.fov;
        camera.aspect = pose.aspect;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
      }
      pending.then(
        (frame) => {
          inFlight = false;
          next.resolve({ width: frame.width, height: frame.height, data: frame.rgba });
        },
        (error: unknown) => {
          inFlight = false;
          next.reject(error);
        },
      );
    };

    let gpu: IFit = { ...NO_FIT };
    let cpu: IFit = { ...NO_FIT };
    let target = { opaque: 0, maxChannel: 0 };
    let gpuCpu = { maxDelta: 1, keyDeg: 180 };
    const recover = async (useGpu: boolean, report: (fit: IFit) => void) => {
      let renders = 0;
      const render = (look: IAppearance) => {
        renders++;
        return request(look, useGpu);
      };
      const goal = await render(SOURCE_LOOK);
      if (useGpu) {
        let opaque = 0;
        let maxChannel = 0;
        for (let i = 0; i < goal.data.length; i += 4) {
          if ((goal.data[i + 3] as number) > 200) opaque++;
          maxChannel = Math.max(
            maxChannel,
            goal.data[i] as number,
            goal.data[i + 1] as number,
            goal.data[i + 2] as number,
          );
        }
        target = { opaque: round(opaque / (goal.width * goal.height)), maxChannel };
      }
      const result = await solveAppearance({
        target: goal,
        patches,
        initial: INITIAL_LOOK,
        render,
      });
      report({
        done: true,
        error: "",
        renders,
        keyDeg: round(keyDegrees(result.appearance, SOURCE_LOOK), 3),
        maxError: round(maxDelta(result.appearance, SOURCE_LOOK)),
        initialError: round(result.initialError),
        passErrors: result.passErrors.map((value) => round(value, 5)),
      });
      return result.appearance;
    };
    const failed = (label: string, set: (fit: IFit) => void) => (error: unknown) => {
      set({ ...NO_FIT, error: String(error) });
      console.error(
        `TN_PHOTOMETRY ${label} failed: ${error instanceof Error ? error.stack : error}`,
      );
    };
    void recover(true, (value) => {
      gpu = value;
    }).then(
      (gpuLook) => {
        paint(subject, gpuLook);
        console.log(`TN_PHOTOMETRY_GPU:${JSON.stringify({ gpu, look: gpuLook })}`);
        return recover(false, (value) => {
          cpu = value;
        }).then(
          (cpuLook) => {
            gpuCpu = {
              maxDelta: round(maxDelta(gpuLook, cpuLook)),
              keyDeg: round(keyDegrees(gpuLook, cpuLook), 3),
            };
            console.log(`TN_PHOTOMETRY_CPU:${JSON.stringify({ cpu, gpuCpu, look: cpuLook })}`);
          },
          failed("cpu", (value) => {
            cpu = value;
          }),
        );
      },
      failed("gpu", (value) => {
        gpu = value;
      }),
    );

    let tick = 0;
    let stageIndex = 0;
    return (frameCtx: ICtx<IState>) => {
      serve(frameCtx.renderer.raw as unknown as IAlphaCaptureRenderer);
      if (frameCtx.input.justPressed("next")) stageIndex = (stageIndex + 1) % STAGES.length;
      const stage = STAGES[stageIndex] as Stage;
      cutaway.visible = stage === "conform";
      subject.root.visible = stage !== "conform";
      source.root.visible = stage === "photometry";
      markers.visible = stage === "align";
      camera.up.set(0, 1, 0);
      if (stage === "conform") {
        camera.fov = 24;
        camera.position.set(Math.sin(0.3) * 0.62, 0.08, Math.cos(0.3) * 0.62);
        camera.lookAt(0, 0, 0);
      } else if (stage === "align") {
        const { forward, right, up } = photoPose(camera, aligned.result.cameras[0] as IPhotoCamera);
        const focal = 85 / 24.89;
        const depth = (aligned.result.cameras[0] as IPhotoCamera).distance - 0.14;
        for (const [i, marker] of markers.children.entries()) {
          const mark = front?.landmarks[i];
          if (!mark) continue;
          marker.position
            .copy(camera.position)
            .addScaledVector(forward, -depth)
            .addScaledVector(right, (depth * mark.x) / focal)
            .addScaledVector(up, (depth * mark.y) / focal);
          marker.quaternion.copy(camera.quaternion);
        }
      } else {
        camera.fov = 26;
        camera.position.set(SOURCE_AT[0] / 2, 0.02, 0.85);
        camera.lookAt(SOURCE_AT[0] / 2, 0, 0);
      }
      camera.updateProjectionMatrix();
      tick++;
      frameCtx.state.set({
        tick,
        stage,
        conform: scanned.stats,
        align: aligned.stats,
        target,
        gpu,
        cpu,
        gpuCpu,
      });
    };
  }
}

export default defineGame<IState>({
  camera: { projection: "perspective", fov: 24, near: 0.05, far: 20 },
  input: { next: { keys: ["Space"] } },
  plugins: [playtest()],
  renderer: { preferWebGPU: true, projection: false },
  scenes: { conform: Conform },
  start: "conform",
  step: STEP,
});
