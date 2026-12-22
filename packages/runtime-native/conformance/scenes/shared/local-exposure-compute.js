import { float, texture, vec4 } from "three/tsl";
import { LocalExposureNode, localExposureGridPath } from "../../../../core/src/look/local-exposure.ts";
import { THREE, assertCondition, startVisualScene } from "./scene-support.js";

const CELL = 64;
const BINS = 32;

// Upstream WebGPU keeps 256-byte row padding; the owned renderer returns tight rows.
async function readFloatTarget(renderer, target, width, height) {
  const raw = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
  assertCondition(raw instanceof Float32Array, "missing Float32 GPU readback");
  if (raw.length === width * height * 4) return raw;
  const stride = Math.ceil((width * 16) / 256) * 64;
  assertCondition(raw.length === stride * (height - 1) + width * 4, "unexpected GPU readback row layout");
  const tight = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) tight.set(raw.subarray(y * stride, y * stride + width * 4), y * width * 4);
  return tight;
}

function floatTarget(width, height) {
  return new THREE.RenderTarget(width, height, {
    type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
  });
}

// PRD-1026: local exposure's bilateral grid from one compute dispatch against the two raster passes it replaces, on one
// source: every bin of every cell, and the per-pixel gain the look multiplies by. A partial last cell is included (720 is
// 5.6 cells high), and the source holds logs on both sides of a bin edge and rows whose ranges differ.
export function startScene(canvas, dimensions) {
  return startVisualScene(canvas, dimensions, "local-exposure-compute", async ({ renderer, scene, camera }) => {
    assertCondition(localExposureGridPath(renderer) === "compute", "this host reports no compute for the exposure grid");
    const { x: width, y: height } = renderer.getDrawingBufferSize(new THREE.Vector2());
    const cells = [Math.ceil(Math.ceil(width / 2) / CELL), Math.ceil(Math.ceil(height / 2) / CELL)];
    const edge = -10 + (30 * 7) / 31;
    const logs = [-10, -8.9, -7.5, -6.25, -4.7, -2.9, -1.35, 0.15, 1.7, 3.2, 4.7, 6.35, 8.2, 10.6, 12.3, 14.4, 15.9,
      edge - 0.0001, edge, edge + 0.0001];
    const pixels = new Float32Array(width * height * 4);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const value = 2 ** logs[(Math.floor(x / 8) + Math.floor(y / 6) * 7) % logs.length];
        pixels.set([value * 0.5, value, value * 1.5, 1], (y * width + x) * 4);
      }
    const source = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.FloatType);
    source.colorSpace = THREE.NoColorSpace;
    source.minFilter = source.magFilter = THREE.NearestFilter;
    source.generateMipmaps = false;
    source.needsUpdate = true;

    // Only a RenderPipeline draw runs the node's own passes, as WorldEnvironment draws it, and it draws to the canvas.
    // A second frame covers a host that builds the graph in the first. The quads below then copy what those passes left.
    const produce = async (local) => {
      const pipeline = new THREE.RenderPipeline(renderer);
      pipeline.outputNode = vec4(local.gainNode, local.gainNode, local.gainNode, 1);
      for (let i = 0; i < 3; i++) {
        await pipeline.render();
        await new Promise(requestAnimationFrame);
      }
      pipeline.dispose();
    };
    const copy = (node, target) => {
      const material = new THREE.NodeMaterial();
      material.fragmentNode = node;
      const quad = new THREE.QuadMesh(material);
      renderer.setRenderTarget(target);
      quad.render(renderer);
      renderer.setRenderTarget(null);
      material.dispose();
    };
    renderer.render(scene, camera);
    await new Promise(requestAnimationFrame);
    const read = {};
    for (const path of ["raster", "compute"]) {
      const local = new LocalExposureNode(texture(source), float(1), path);
      const gain = floatTarget(width, height);
      const grid = floatTarget(cells[0] * BINS, cells[1]);
      await produce(local);
      copy(vec4(local.gainNode, 0, 0, 1), gain);
      copy(local.gridNode, grid);
      read[path] = {
        gain: await readFloatTarget(renderer, gain, width, height),
        grid: await readFloatTarget(renderer, grid, cells[0] * BINS, cells[1]),
      };
      gain.dispose(); grid.dispose(); local.dispose();
    }

    let maxGridError = 0;
    let filled = 0;
    for (let i = 0; i < read.raster.grid.length; i++) {
      const expected = read.raster.grid[i];
      const actual = read.compute.grid[i];
      const error = Math.abs(actual - expected);
      // The rounding allowance the raster grid's own row gives it against the CPU sum (local-exposure-histogram).
      const tolerance = expected === 0 ? 0 : 0.02 + Math.abs(expected) * 0.00002;
      assertCondition(Number.isFinite(error) && error <= tolerance,
        `grid differs at texel ${Math.floor(i / 4)} lane ${i % 4}: compute ${actual} raster ${expected}`);
      maxGridError = Math.max(maxGridError, error);
      if (i % 4 === 1) filled += actual;
    }
    // Every half resolution sample lands in the grid once: an all-zero pair must not read as a match.
    const samples = Math.ceil(width / 2) * Math.ceil(height / 2);
    assertCondition(Math.abs(filled - samples) < 1, `the grid holds ${filled} samples, expected ${samples}`);
    let maxGainError = 0;
    let gainSpread = 0;
    for (let i = 0; i < read.raster.gain.length; i += 4) {
      maxGainError = Math.max(maxGainError, Math.abs(read.compute.gain[i] / read.raster.gain[i] - 1));
      gainSpread = Math.max(gainSpread, Math.abs(read.raster.gain[i] - 1));
    }
    assertCondition(gainSpread > 0.1, `the gain never leaves 1 (${gainSpread}), so its match proves nothing`);
    assertCondition(maxGainError < 0.0005, `the gain differs by ${maxGainError}`);
    const detail = { cells, maxGainError, maxGridError, samples: filled };
    console.info(`TN_LOCAL_EXPOSURE_COMPUTE_PASS:${JSON.stringify(detail)}`);

    const local = new LocalExposureNode(texture(source), float(1), "compute");
    const pipeline = new THREE.RenderPipeline(renderer);
    pipeline.outputNode = vec4(local.gainNode.mul(0.4), local.gainNode.mul(0.4), local.gainNode.mul(0.4), 1);
    return { detail, render: () => pipeline.render() };
  });
}
