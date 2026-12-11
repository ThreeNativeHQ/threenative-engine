import { THREE, startVisualScene } from "./scene-support.js";

// A 16px legacy PMREM has six extra levels, each with two rows of three 16px faces.
function cubeUVAtlas() {
  const faceSize = 16;
  const width = 3 * faceSize * 7;
  const height = 4 * faceSize;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < 2 * faceSize; ++y) {
    for (let x = 0; x < width; ++x) {
      const offset = (y * width + x) * 4;
      const channel = x >= 3 * faceSize ? 0 : 2;
      data[offset + channel] = 255;
      data[offset + 3] = 255;
    }
  }
  for (let y = 0; y < faceSize; ++y) {
    for (let x = 2 * faceSize; x < 3 * faceSize; ++x)
      data.set([0, 255, 0, 255], (y * width + x) * 4);
  }
  return new THREE.DataTexture(data, width, height);
}

function skyTexture() {
  const width = 64;
  const height = 32;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([0, 210, 60, 255], i);
  return new THREE.DataTexture(data, width, height);
}

const kMappings = [
  THREE.EquirectangularRefractionMapping,
  THREE.UVMapping,
  THREE.EquirectangularReflectionMapping,
  306, // CubeUVReflectionMapping in legacy Three.js
];

function dominant(pixels, offset, channel) {
  const value = pixels[offset + channel];
  return value > 48 && value > 2 * pixels[offset + (channel + 1) % 3]
    && value > 2 * pixels[offset + (channel + 2) % 3];
}

async function verifyReflections(renderer, probes, camera, target, mapping) {
  // The offscreen renderer prepares its own environment through the frames it draws.
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.setRenderTarget(null);
  const deadline = performance.now() + 30_000;
  let read;
  do {
    renderer.setRenderTarget(target);
    renderer.render(probes, camera);
    const pixels = renderer.readRenderTargetPixelsAsync(target, 0, 8, 32, 1);
    renderer.setRenderTarget(null);
    read = await pixels;
    if (dominant(read, 8 * 4, 1) && dominant(read, 24 * 4, mapping === 306 ? 0 : 1)) return;
    await new Promise((resolve) => setTimeout(resolve, 16));
  } while (performance.now() < deadline);
  throw new Error(`environment ${mapping} gave unexpected sharp [${read.slice(32, 35)}] and rough [${read.slice(96, 99)}] reflections`);
}

export function startScene(canvas, dimensions) {
  return startVisualScene(canvas, dimensions, "scene-environment-mapping", ({ renderer, scene }) => {
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 5);
    camera.position.z = 2;
    const probes = new THREE.Scene();
    for (const [x, roughness] of [[-0.5, 0], [0.5, 1]]) {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.9, 1.6),
        new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness }),
      );
      mesh.position.x = x;
      probes.add(mesh);
    }
    const target = new THREE.RenderTarget(32, 16);
    const owned = typeof renderer.prepareEnvironmentAsync === "function";
    // r187 WebGPU removed the legacy CubeUV mapping. Its ordinary 2D mappings still provide a reference.
    const mappings = owned ? kMappings : kMappings.slice(0, -1);
    const checkedMappings = [];
    async function verify() {
      let referenceSky;
      for (const mapping of mappings) {
        const atlas = mapping === 306;
        const texture = atlas ? cubeUVAtlas() : skyTexture();
        texture.mapping = mapping;
        texture.minFilter = texture.magFilter = THREE.LinearFilter;
        texture.needsUpdate = true;
        probes.environment = texture;
        await verifyReflections(renderer, probes, camera, target, mapping);
        checkedMappings.push(mapping);
        if (!atlas) referenceSky = texture;
      }
      // Publish the same r187-supported environment for screenshot comparison on every host.
      probes.environment = referenceSky;
      renderer.setRenderTarget(target);
      renderer.render(probes, camera);
      renderer.setRenderTarget(null);
      scene.add(new THREE.Mesh(
        new THREE.PlaneGeometry(2.4, 1.2),
        new THREE.MeshBasicMaterial({ map: target.texture }),
      ));
      globalThis.__TN_CONFORMANCE_COMPLETION__ = "TN_CONFORMANCE_ENVIRONMENT_MAPPINGS";
      console.info(globalThis.__TN_CONFORMANCE_COMPLETION__);
    }
    const detail = { checkedMappings };
    if (!owned || globalThis.__TN_CONFORMANCE_TARGET__ === "browser")
      return verify().then(() => ({ detail }));
    // The native mailbox begins stepping the event loop after startScene reports readiness.
    requestAnimationFrame(() => {
      void verify().catch((error) => console.error("[ThreeNative conformance] failed:", error));
    });
    return { detail };
  });
}
