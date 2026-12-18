import { describe, expect, it, vi } from "vitest";
import { autoAlignPhotos, projectPhoto, rasterizeSilhouette } from "../src/conform/index.js";

const triangles = Uint32Array.of(0, 1, 2, 0, 2, 3);
const lens = { pitch: 0.1, yaw: -0.12, distance: 4.8, focalMm: 88 };
const side = { ...lens, yaw: 0.41, pitch: -0.08 };
const blocks = ["body", "pose", "face", "iris", "brows"] as const;
const truth = Float64Array.of(0.43, 0.08, 0.13, 0.033, -0.027);
function evaluate(controls: Float64Array) {
  const [w, lean, face, iris, brow] = Array.from(controls) as [
    number,
    number,
    number,
    number,
    number,
  ];
  return {
    positions: Float32Array.of(
      -w,
      -0.65,
      0.09,
      w,
      -0.65,
      -0.11,
      w + lean,
      0.65,
      0.13,
      -w + lean,
      0.65,
      -0.08,
    ),
    features: Float32Array.of(
      0.14,
      0.43,
      face,
      -0.12,
      0.48,
      0.21,
      0.02 + iris,
      0.36,
      0.24,
      0.06,
      0.47 + brow,
      0.2,
    ),
  };
}
function view(camera = lens) {
  const frame = evaluate(truth);
  const xy = projectPhoto(frame.positions, camera, 1);
  const features = projectPhoto(frame.features, camera, 1);
  return {
    aspect: 1,
    camera,
    silhouette: rasterizeSilhouette(xy, triangles, 1),
    landmarks: [
      ...Array.from({ length: 4 }, (_, i) => ({
        vertex: i,
        x: xy[2 * i] as number,
        y: xy[2 * i + 1] as number,
      })),
      ...Array.from({ length: 4 }, (_, i) => ({
        feature: i,
        x: features[2 * i] as number,
        y: features[2 * i + 1] as number,
      })),
    ],
  };
}

describe("photo auto-align", () => {
  it("recovers pose, measurements, face, iris, brow and both cameras from two synthetic views", () => {
    const result = autoAlignPhotos({
      views: [lens, side].map((camera) => ({
        ...view(camera),
        camera: { ...camera, pitch: camera.pitch - 0.03, yaw: camera.yaw + 0.05, distance: 5.05 },
      })),
      triangles,
      controls: blocks.map((block, i) => ({ block, min: i === 0 ? 0.25 : -0.2, max: 0.7 })),
      initial: Float64Array.of(0.39, 0.048, 0.09, 0.02, 0),
      evaluate,
    });
    for (const [i, value] of result.controls.entries())
      expect(value).toBeCloseTo(truth[i] as number, 2);
    for (const [i, camera] of result.cameras.entries()) {
      const expected = i === 0 ? lens : side;
      expect(camera.pitch).toBeCloseTo(expected.pitch, 2);
      expect(camera.yaw).toBeCloseTo(expected.yaw, 2);
      expect(camera.distance).toBeCloseTo(expected.distance, 1);
    }
    expect(result.iou.every((iou) => iou !== undefined && iou > 0.99)).toBe(true);
  });

  it("recovers a profile width from silhouette contacts without width landmarks", () => {
    const camera = { pitch: 0, yaw: 0, distance: 5, focalMm: 90, locked: true };
    const profile = ([w]: Float64Array) => {
      const x = w as number;
      return {
        positions: Float32Array.of(
          -x,
          -0.6,
          0,
          x,
          -0.6,
          0,
          x,
          0.6,
          0,
          -x,
          0.6,
          0,
          -x,
          0,
          0,
          x,
          0,
          0,
        ),
        features: Float32Array.of(0, 0, 0),
      };
    };
    const silhouette = rasterizeSilhouette(
      projectPhoto(profile(Float64Array.of(0.45)).positions, camera, 1),
      triangles,
      1,
    );
    const result = autoAlignPhotos({
      views: [
        {
          aspect: 1,
          camera,
          silhouette,
          landmarks: [{ feature: 0, x: 0, y: 0 }],
          outline: [
            { vertex: 4, side: "left" },
            { vertex: 5, side: "right" },
          ],
        },
      ],
      triangles,
      controls: [{ block: "profile", min: 0.3, max: 0.6 }],
      initial: Float64Array.of(0.37),
      evaluate: profile,
    });
    expect(result.controls[0]).toBeCloseTo(0.45, 2);
    expect(result.iou[0]).toBeGreaterThan(0.99);
  });

  it("rejects conflicting landmark steps that lose more than 0.2 percentage points of IoU", () => {
    const observed = view();
    const rejected = vi.fn();
    const result = autoAlignPhotos({
      views: [
        {
          ...observed,
          camera: { ...lens, locked: true },
          landmarks: observed.landmarks.slice(0, 4).map((p) => ({ ...p, x: p.x * 1.35 })),
        },
      ],
      triangles,
      controls: blocks.map((block) => ({ block, min: -0.2, max: 0.8 })),
      initial: truth,
      evaluate,
      onSilhouetteRejection: rejected,
    });
    expect(rejected).toHaveBeenCalled();
    expect(result.iou[0]).toBeGreaterThanOrEqual(0.998);
    expect(result.controls[0]).toBeCloseTo(truth[0] as number, 2);
  });
});

describe("MediaPipe photo adapter", () => {
  it("uses normalized, Y-up photo coordinates, confidence, and mirrored mask orientation", async () => {
    const { readDetection } = await import("../src/conform/align/detect.js");
    const points = [{ x: 0.1, y: 0.25, visibility: 0.8, presence: 0.7 }];
    const mask = { width: 2, height: 1, getAsFloat32Array: () => Float32Array.of(1, 0) };
    const frame = readDetection([points], mask, 1, true);
    expect(frame.points[0]).toEqual({ x: 0.4, y: 0.25, confidence: 0.7 });
    expect(frame.silhouette?.[0]).toBe(0);
    expect(frame.silhouette?.[511]).toBe(1);
    expect(() => readDetection([points, points], undefined, 1, false)).toThrow("one person");
  });

  it("checks cache and download bytes against the SHA-256 pin", async () => {
    const { loadPhotoTask } = await import("../src/conform/align/detect.js");
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response("bad"))
      .mockResolvedValueOnce(new Response("abc"));
    const pin = {
      url: "https://example.invalid/task",
      bytes: 3,
      sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    };
    await expect(loadPhotoTask(pin, fetcher)).resolves.toEqual(Uint8Array.of(97, 98, 99));
    expect(fetcher).toHaveBeenNthCalledWith(2, pin.url, { cache: "reload" });
    await expect(
      loadPhotoTask(
        pin,
        vi.fn(async () => new Response("bad")),
      ),
    ).rejects.toThrow("SHA-256");
  });
});

it("keeps side-specific face bindings correct after the mirrored retry", async () => {
  const { createMediaPipePhotoDetector } = await import("../src/conform/index.js");
  const checksum = await import("../src/sha256.js");
  const hash = vi
    .spyOn(checksum, "sha256Hex")
    .mockResolvedValue("64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff");
  let calls = 0;
  const task = {
    detect: () => ({
      faceLandmarks:
        ++calls % 2 === 1
          ? []
          : [
              [
                { x: 0.2, y: 0.5 },
                { x: 0.8, y: 0.5 },
              ],
            ],
    }),
    close: vi.fn(),
  };
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext() {
        return { setTransform: vi.fn(), drawImage: vi.fn() };
      }
    },
  );
  const detector = createMediaPipePhotoDetector({
    loadVision: async () => ({
      FilesetResolver: { forVisionTasks: async () => ({ wasmLoaderPath: "", wasmBinaryPath: "" }) },
      FaceLandmarker: { createFromOptions: async () => task },
      PoseLandmarker: { createFromOptions: async () => task },
    }),
    fetch: async () => new Response(new Uint8Array(3758596)),
  });
  try {
    const image = new OffscreenCanvas(64, 64);
    const detection = await detector.detect(image, "face");
    expect(detection.mirrored).toBe(true);
    const view = await detector.view(image, "face", lens, [
      { landmark: 0, mirroredLandmark: 1, feature: 0 },
    ]);
    expect(view.landmarks[0]?.x).toBeCloseTo(-0.3);
    await expect(detector.view(image, "face", lens, [{ landmark: 0, feature: 0 }])).rejects.toThrow(
      "mirrored landmark",
    );
  } finally {
    await detector.close();
    hash.mockRestore();
    vi.unstubAllGlobals();
  }
});
