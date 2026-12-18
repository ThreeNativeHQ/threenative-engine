import { unzlibSync } from "fflate";
import {
  Color,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  SphereGeometry,
} from "three";
import { WebGPURenderer } from "three/webgpu";
import { captureAlphaFrame } from "../src/studio/capture.js";

/**
 * An opaque orange disc and a half-transparent green square over a blue background, captured
 * 64 x 64, 2x supersampled: the disc edge averages against the zero clear and the square blends into it.
 */
Object.assign(globalThis, {
  async runAlphaCaptureFixture() {
    const renderer = new WebGPURenderer({ canvas: document.createElement("canvas") });
    await renderer.init();
    const device = Reflect.get(renderer.backend, "device") as GPUDevice;
    device.pushErrorScope("validation");
    const scene = new Scene();
    const background = new Color(0x336699);
    scene.background = background;
    const disc = new Mesh(
      new SphereGeometry(0.45, 64, 32),
      new MeshBasicMaterial({ color: 0xff8040 }),
    );
    disc.position.x = -0.4;
    const glass = new Mesh(
      new PlaneGeometry(0.5, 0.5),
      new MeshBasicMaterial({
        color: 0x40ff80,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
      }),
    );
    glass.position.set(0.55, 0, 0.5);
    scene.add(disc, glass);
    const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 2;
    renderer.setClearColor(new Color(0x00ff00), 1);
    try {
      const pending = captureAlphaFrame(renderer, scene, camera, 64, 64);
      // The game keeps drawing while the readback is in flight: its state is already back.
      const duringReadback = {
        target: renderer.getRenderTarget() === null,
        background: scene.background === background,
        clearAlpha: renderer.getClearAlpha(),
      };
      const frame = await pending;
      const idatLength = new DataView(frame.png.buffer, frame.png.byteOffset).getUint32(33);
      const rows = unzlibSync(frame.png.subarray(41, 41 + idatLength));
      return {
        rgba: [...frame.rgba],
        colorType: frame.png[25],
        pngMatches:
          rows.length === 64 * 257 &&
          rows.every((v, i) =>
            i % 257 === 0 ? v === 0 : v === frame.rgba[Math.floor(i / 257) * 256 + (i % 257) - 1],
          ),
        backgroundRestored: scene.background === background,
        clearAlpha: renderer.getClearAlpha(),
        clearColor: renderer.getClearColor(new Color()).getHex(),
        targetRestored: renderer.getRenderTarget() === null,
        duringReadback,
        error: (await device.popErrorScope())?.message ?? null,
      };
    } finally {
      renderer.dispose();
    }
  },
});
