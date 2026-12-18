import { unzlibSync } from "fflate";
import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PlaneGeometry,
  RenderTarget,
  Scene,
  Vector3,
} from "three";
import { float, vec3 } from "three/tsl";
import { MeshLambertNodeMaterial, WebGPURenderer } from "three/webgpu";
import { sourceAngleShadowFilter } from "../../core/src/render/soft-shadow.js";
import { createStudioFloor } from "../../create-threenative/templates/starter/src/render/character/studio-floor.js";
import { createStudioLighting } from "../../create-threenative/templates/starter/src/render/character/studio-lighting.js";
import { bakeOutfit, studioUvRaster } from "../src/studio/bake.js";

async function tiltedReceiver(renderer: WebGPURenderer, close: boolean) {
  const scene = new Scene();
  const studio = createStudioLighting(
    scene,
    { sourceAngleShadowFilter },
    { close, mood: "softbox" },
  );
  for (const lamp of [studio.hemi, studio.fill, studio.edge, studio.back]) lamp.visible = false;
  const lamp = close ? studio.closeKey : studio.key;
  lamp.intensity = 0.8;
  const camera = new OrthographicCamera(-0.3, 0.3, 0.3, -0.3, 0.01, 10);
  camera.position.copy(lamp.position);
  camera.lookAt(lamp.target.position);
  const plane = new PlaneGeometry(1.4, 1.4);
  const material = new MeshLambertNodeMaterial({ side: DoubleSide, shadowSide: DoubleSide });
  const mesh = new Mesh(plane, material);
  mesh.quaternion.copy(camera.quaternion);
  mesh.rotateY(0.65);
  mesh.position.copy(lamp.target.position);
  mesh.receiveShadow = mesh.castShadow = true;
  scene.add(mesh);
  const target = new RenderTarget(8, 8);
  const shadowEnabled = renderer.shadowMap.enabled;
  const savedTarget = renderer.getRenderTarget();
  async function sample() {
    renderer.render(scene, camera);
    const pixels = await renderer.readRenderTargetPixelsAsync(target, 2, 2, 4, 4);
    let brightness = 0;
    for (let i = 0; i < pixels.length; i += 4) brightness += pixels[i] ?? 0;
    return brightness;
  }
  try {
    renderer.setRenderTarget(target);
    renderer.shadowMap.enabled = true;
    const first = await sample();
    const second = await sample();
    mesh.receiveShadow = false;
    material.needsUpdate = true;
    const unshadowed = await sample();
    return { first, second, unshadowed };
  } finally {
    renderer.shadowMap.enabled = shadowEnabled;
    renderer.setRenderTarget(savedTarget);
    target.dispose();
    studio.dispose();
    plane.dispose();
    material.dispose();
  }
}

Object.assign(globalThis, {
  async runStudioGpuFixture() {
    const renderer = new WebGPURenderer({ canvas: document.createElement("canvas") });
    await renderer.init();
    const device = Reflect.get(renderer.backend, "device") as GPUDevice;
    device.pushErrorScope("validation");
    const geometry = new BufferGeometry().setAttribute(
      "uv",
      new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 1, 1, 0, 1, 0, 0]), 2),
    );
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(18), 3));
    const raster = studioUvRaster(renderer, {
      baseColor: vec3(0.25, 0.5, 1),
      roughness: float(0.5),
      metalness: float(0.25),
      tangentNormal: vec3(0, 0, 1),
    });
    const floor = createStudioFloor();
    const box = new Mesh(new BoxGeometry(0.4, 0.4, 0.4), new MeshBasicMaterial());
    const target = new RenderTarget(8, 8);
    try {
      const atlas = await bakeOutfit(geometry, raster, { resolution: 2 });
      const rgb = atlas.png.map((png) => {
        const length = new DataView(png.buffer).getUint32(33);
        return [...unzlibSync(png.subarray(41, 41 + length)).slice(1, 4)];
      });
      const casters = new Scene();
      box.position.y = 0.2;
      casters.add(box);
      floor.refresh(
        renderer,
        casters,
        new Box3(new Vector3(-0.2, 0, -0.2), new Vector3(0.2, 0.4, 0.2)),
      );
      const floorScene = new Scene().add(floor.floor);
      const camera = new OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.01, 10);
      camera.up.set(0, 0, -1);
      camera.position.set(0, 2, 0);
      camera.lookAt(0, 0, 0);
      renderer.setClearColor(0xffffff, 1);
      renderer.setRenderTarget(target);
      renderer.render(floorScene, camera);
      const floorPixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, 8, 8);
      return {
        rgb,
        floorCenter: floorPixels[(4 * 8 + 4) * 4],
        floorCorner: floorPixels[0],
        directional: await tiltedReceiver(renderer, false),
        spotlight: await tiltedReceiver(renderer, true),
        error: (await device.popErrorScope())?.message ?? null,
      };
    } finally {
      target.dispose();
      floor.dispose();
      box.geometry.dispose();
      box.material.dispose();
      geometry.dispose();
      renderer.dispose();
    }
  },
});
