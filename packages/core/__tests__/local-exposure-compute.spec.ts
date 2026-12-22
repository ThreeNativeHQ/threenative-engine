import { Color, type RenderTarget, Texture } from "three";
import { float, texture } from "three/tsl";
import { NodeFrame, QuadMesh, type Renderer } from "three/webgpu";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LocalExposureNode,
  localExposureGridPath,
  localExposureSizes,
} from "../src/look/local-exposure.js";

interface IKernel {
  readonly count: number;
  readonly workgroupSize: readonly number[];
}

function harness(path: "compute" | "raster") {
  const node = new LocalExposureNode(texture(new Texture()), float(1), path);
  const frame = new NodeFrame();
  let size: [number, number] = [1920, 1080];
  const targets: RenderTarget[] = [];
  const order: string[] = [];
  const kernels: IKernel[] = [];
  let bound: RenderTarget | null = null;
  vi.mocked(QuadMesh.prototype.render).mockImplementation(() => {
    if (bound !== null) order.push(`${bound.width}x${bound.height}`);
  });
  frame.renderer = {
    getDrawingBufferSize: (target: { set(x: number, y: number): unknown }) =>
      target.set(size[0], size[1]),
    setRenderTarget: (target: RenderTarget | null) => {
      bound = target;
      if (target !== null) targets.push(target);
    },
    compute: (kernel: IKernel) => {
      order.push("compute");
      kernels.push(kernel);
    },
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getRenderObjectFunction: () => null,
    setRenderObjectFunction: vi.fn(),
    getPixelRatio: () => 1,
    setPixelRatio: vi.fn(),
    getMRT: () => null,
    setMRT: vi.fn(),
    getClearColor: () => new Color(),
    getClearAlpha: () => 1,
    setClearColor: vi.fn(),
    getScissorTest: () => false,
    setScissorTest: vi.fn(),
  } as unknown as Renderer;
  return {
    node,
    frame,
    order,
    kernels,
    resize: (width: number, height: number) => {
      size = [width, height];
    },
  };
}

describe("local exposure's grid in compute (PRD-1026)", () => {
  beforeEach(() => {
    vi.spyOn(QuadMesh.prototype, "render").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("dispatches one workgroup per cell after the log pass and draws neither grid pass", () => {
    const { node, frame, order, kernels } = harness("compute");
    node.updateBefore(frame);
    // log, luminance, blur X, blur Y; the 240x576 row pass and the 480x9 grid pass are the kernel's.
    expect(order).toEqual(["240x540", "120x68", "120x68", "120x68", "compute"]);
    const { cells } = localExposureSizes(1920, 1080);
    expect(kernels[0]?.count).toBe(cells[0] * cells[1] * 64);
    expect(kernels[0]?.workgroupSize[0]).toBe(64);
    node.dispose();
  });

  it("keeps one kernel while the size holds and sizes a new one when it changes", () => {
    const { node, frame, kernels, resize } = harness("compute");
    node.updateBefore(frame);
    node.updateBefore(frame);
    expect(kernels[1]).toBe(kernels[0]);
    resize(1280, 720);
    node.updateBefore(frame);
    const { cells } = localExposureSizes(1280, 720);
    expect(kernels[2]?.count).toBe(cells[0] * cells[1] * 64);
    node.dispose();
  });

  it("draws the six raster passes and dispatches nothing on the raster path", () => {
    const { node, frame, order } = harness("raster");
    node.updateBefore(frame);
    expect(order).toEqual(["240x540", "120x68", "120x68", "120x68", "240x576", "480x9"]);
    node.dispose();
  });

  it("picks the raster path for a renderer without compute", () => {
    const compute = () => {};
    expect(localExposureGridPath({ compute, backend: { isWebGPUBackend: true } })).toBe("compute");
    // The owned engine's renderer has kernels and names no three backend.
    expect(localExposureGridPath({ compute, backend: {} })).toBe("compute");
    expect(localExposureGridPath({ compute, backend: { isWebGLBackend: true } })).toBe("raster");
    expect(localExposureGridPath({ backend: {} })).toBe("raster");
    expect(localExposureGridPath(undefined)).toBe("raster");
  });
});
