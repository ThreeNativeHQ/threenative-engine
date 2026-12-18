import { sha256Hex } from "../../sha256.js";
import type { IPhotoCamera } from "./projection.js";
import { SILHOUETTE_HEIGHT, maskWidth } from "./silhouette.js";
import type { IPhotoLandmark, IPhotoView } from "./solve.js";

const sdkRoot = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35";
const models = {
  face: {
    url: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    bytes: 3758596,
    sha256: "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
  },
  pose: {
    url: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task",
    bytes: 9398198,
    sha256: "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1",
  },
};

interface ITaskPin {
  readonly url: string;
  readonly bytes: number;
  readonly sha256: string;
}

interface IVisionPoint {
  readonly x: number;
  readonly y: number;
  readonly visibility?: number;
  readonly presence?: number;
}

interface IVisionMask {
  readonly width: number;
  readonly height: number;
  getAsFloat32Array(): Float32Array;
}

interface IVisionResult {
  readonly faceLandmarks?: readonly (readonly IVisionPoint[])[];
  readonly landmarks?: readonly (readonly IVisionPoint[])[];
  readonly segmentationMasks?: readonly IVisionMask[];
  close?(): void;
}

interface IVisionTask {
  detect(image: TexImageSource): IVisionResult;
  close(): void;
}

interface IVisionFileset {
  readonly wasmLoaderPath: string;
  readonly wasmBinaryPath: string;
}

interface IVisionTaskOptions {
  readonly baseOptions: { modelAssetBuffer: Uint8Array; delegate: "CPU" };
  readonly runningMode: "IMAGE";
  readonly numFaces?: number;
  readonly numPoses?: number;
  readonly minFaceDetectionConfidence?: number;
  readonly minFacePresenceConfidence?: number;
  readonly minPoseDetectionConfidence?: number;
  readonly minPosePresenceConfidence?: number;
  readonly outputSegmentationMasks?: boolean;
}

interface IVisionModule {
  readonly FilesetResolver: { forVisionTasks(path: string): Promise<IVisionFileset> };
  readonly FaceLandmarker: {
    createFromOptions(fileset: IVisionFileset, options: IVisionTaskOptions): Promise<IVisionTask>;
  };
  readonly PoseLandmarker: {
    createFromOptions(fileset: IVisionFileset, options: IVisionTaskOptions): Promise<IVisionTask>;
  };
}

export interface IMediaPipePhotoOptions {
  readonly loadVision?: () => Promise<IVisionModule>;
  readonly wasmRoot?: string;
  readonly fetch?: typeof fetch;
}

export interface IPhotoObservationBinding {
  readonly landmark: number;
  /** MediaPipe index on a mirrored retry. Supply the original index for a midline landmark. */
  readonly mirroredLandmark?: number;
  readonly vertex?: number;
  readonly feature?: number;
  readonly arm?: boolean;
  readonly normal?: readonly [number, number];
}

type PhotoCanvas = OffscreenCanvas | HTMLCanvasElement;
type PhotoInput = PhotoCanvas | ImageBitmap | HTMLImageElement;
type TaskName = keyof typeof models;

export async function loadPhotoTask(pin: ITaskPin, fetcher: typeof fetch) {
  for (const cache of ["force-cache", "reload"] as const) {
    const response = await fetcher(pin.url, { cache });
    if (!response.ok) throw new Error(`Photo model download failed (${response.status})`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length === pin.bytes && (await sha256Hex(bytes)) === pin.sha256) return bytes;
  }
  throw new Error("Photo model failed size or SHA-256 verification");
}

function maskPixels(source: IVisionMask, aspect: number, mirrored: boolean) {
  const values = source.getAsFloat32Array();
  const width = maskWidth(aspect);
  const height = SILHOUETTE_HEIGHT;
  if (source.width < 1 || source.height < 1 || values.length !== source.width * source.height) {
    throw new Error("Invalid MediaPipe segmentation mask");
  }
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const sy = Math.floor(((y + 0.5) * source.height) / height);
    for (let x = 0; x < width; x++) {
      const u = 0.5 + (x + 0.5 - width / 2) / (height * aspect);
      if (u < 0 || u >= 1) continue;
      const sx = Math.min(source.width - 1, Math.floor((mirrored ? 1 - u : u) * source.width));
      mask[y * width + x] = Number((values[sy * source.width + sx] as number) > 0.5);
    }
  }
  return mask;
}

export function readDetection(
  people: readonly (readonly IVisionPoint[])[],
  source: IVisionMask | undefined,
  aspect: number,
  mirrored: boolean,
  face = false,
) {
  const [person] = people;
  if (people.length !== 1 || !person?.length)
    throw new Error("Photo must contain one person with visible landmarks");
  const points = person.map(({ x, y, visibility = 1, presence = 1 }) => {
    if (![x, y, visibility, presence].every(Number.isFinite))
      throw new Error("Invalid MediaPipe landmark");
    return {
      x: (x - 0.5) * aspect * (mirrored ? -1 : 1),
      y: 0.5 - y,
      confidence:
        x <= 0.005 || x >= 0.995 || y <= 0.005 || y >= 0.995
          ? 0
          : face
            ? 1
            : Math.max(0, Math.min(1, visibility, presence)),
    };
  });
  return {
    points,
    aspect,
    mirrored,
    silhouette: source ? maskPixels(source, aspect, mirrored) : undefined,
  };
}

function canvasOf(width: number, height: number): PhotoCanvas {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(width, height);
  if (typeof document === "undefined") throw new Error("Photo inference requires a canvas host");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function drawPhoto(
  image: PhotoInput,
  crop: readonly [number, number, number, number],
  retry: boolean,
) {
  const [left, top, width, height] = crop;
  const scale = Math.min(1, 1280 / Math.max(width, height));
  const canvas = canvasOf(
    4 * Math.ceil((width * scale) / 4),
    Math.max(1, Math.round(height * scale)),
  );
  const context = canvas.getContext("2d") as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!context) throw new Error("Photo canvas context is unavailable");
  if (retry) context.setTransform(-1, 0, 0, 1, canvas.width, 0);
  context.drawImage(image, left, top, width, height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function importVision(): Promise<IVisionModule> {
  const url = `${sdkRoot}/vision_bundle.mjs`;
  return import(/* @vite-ignore */ url);
}

/**
 * Lazily decode pose or face observations with MediaPipe and verify each model before creating its task.
 * @requires npm i @threenative/metahuman
 * @situation turn a photo into a silhouette and indexed observations for autoAlignPhotos
 * @example const detector = createMediaPipePhotoDetector(); const view = await detector.view(photo, "pose", camera, bindings);
 */
export function createMediaPipePhotoDetector(options: IMediaPipePhotoOptions = {}) {
  const tasks = new Map<TaskName, Promise<IVisionTask>>();
  let vision: Promise<{ module: IVisionModule; fileset: IVisionFileset }> | undefined;
  let closed = false;
  function task(kind: TaskName) {
    if (closed) throw new Error("Photo detector is closed");
    const cached = tasks.get(kind);
    if (cached) return cached;
    vision ??= (options.loadVision ?? importVision)()
      .then(async (module) => ({
        module,
        fileset: await module.FilesetResolver.forVisionTasks(options.wasmRoot ?? `${sdkRoot}/wasm`),
      }))
      .catch((error) => {
        vision = undefined;
        throw error;
      });
    const pending = Promise.all([vision, loadPhotoTask(models[kind], options.fetch ?? fetch)])
      .then(([{ module, fileset }, modelAssetBuffer]) => {
        const baseOptions = { modelAssetBuffer, delegate: "CPU" } as const;
        return kind === "face"
          ? module.FaceLandmarker.createFromOptions(fileset, {
              baseOptions,
              runningMode: "IMAGE",
              numFaces: 2,
              minFaceDetectionConfidence: 0.35,
              minFacePresenceConfidence: 0.4,
            })
          : module.PoseLandmarker.createFromOptions(fileset, {
              baseOptions,
              runningMode: "IMAGE",
              numPoses: 2,
              minPoseDetectionConfidence: 0.42,
              minPosePresenceConfidence: 0.45,
              outputSegmentationMasks: true,
            });
      })
      .catch((error) => {
        tasks.delete(kind);
        throw error;
      });
    tasks.set(kind, pending);
    return pending;
  }

  async function detect(image: PhotoInput, kind: TaskName | "head") {
    if ("decode" in image) await image.decode();
    const width = "naturalWidth" in image ? image.naturalWidth : image.width;
    const height = "naturalHeight" in image ? image.naturalHeight : image.height;
    const aspect = width / height;
    if (!(width > 0 && height > 0 && aspect > 0 && aspect <= 5))
      throw new Error("Invalid photo dimensions");
    const infer = async (model: TaskName, crop: readonly [number, number, number, number]) => {
      const detector = await task(model);
      if (closed) throw new Error("Photo detector is closed");
      for (const mirrored of [false, true]) {
        const result = detector.detect(drawPhoto(image, crop, mirrored));
        try {
          const people = (model === "face" ? result.faceLandmarks : result.landmarks) ?? [];
          if (model === "face" && !people.length && !mirrored) continue;
          return readDetection(
            people,
            result.segmentationMasks?.[0],
            crop[2] / crop[3],
            mirrored,
            model === "face",
          );
        } finally {
          result.close?.();
        }
      }
      throw new Error("Photo landmark inference failed");
    };
    const full = [0, 0, width, height] as const;
    if (kind !== "head") return infer(kind, full);
    const pose = await infer("pose", full);
    const [nose] = pose.points;
    const shoulderA = pose.points[11];
    const shoulderB = pose.points[12];
    if (!nose || nose.confidence < 0.5 || !shoulderA || !shoulderB)
      throw new Error("Head crop landmarks are obscured");
    const side = Math.min(
      1,
      Math.max(0.14, Math.abs(nose.y - (shoulderA.y + shoulderB.y) / 2) * 2.6),
    );
    const crop = [
      (aspect / 2 + nose.x - side / 2) * height,
      (0.5 - nose.y - side / 2) * height,
      side * height,
      side * height,
    ] as const;
    const face = await infer("face", crop);
    const points = face.points.map((point) => {
      const x = nose.x + point.x * side;
      const y = nose.y + point.y * side;
      return {
        x,
        y,
        confidence: Math.abs(x) >= aspect / 2 || Math.abs(y) >= 0.5 ? 0 : point.confidence,
      };
    });
    return { points, aspect, mirrored: face.mirrored, silhouette: undefined };
  }

  return {
    detect,
    async view(
      image: PhotoInput,
      kind: TaskName | "head",
      camera: IPhotoCamera,
      bindings: readonly IPhotoObservationBinding[],
    ): Promise<IPhotoView> {
      const result = await detect(image, kind);
      const landmarks = bindings.map(
        ({ landmark, mirroredLandmark, ...target }): IPhotoLandmark => {
          const index = result.mirrored ? mirroredLandmark : landmark;
          if (index === undefined)
            throw new Error(
              `Supply the mirrored landmark index for MediaPipe landmark ${landmark}`,
            );
          const point = result.points[index];
          if (!point) throw new Error(`Missing MediaPipe landmark ${index}`);
          return { ...target, ...point };
        },
      );
      return { aspect: result.aspect, silhouette: result.silhouette, camera, landmarks };
    },
    async close() {
      closed = true;
      const pending = [...tasks.values()];
      tasks.clear();
      for (const result of await Promise.allSettled(pending))
        if (result.status === "fulfilled") result.value.close();
    },
  };
}
