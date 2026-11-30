/**
 * The look of the dam break: sandstone ground, a glossy water sheet, a crate and
 * the desert light. The solver reports numbers only; every colour and threshold here is this
 * example's choice.
 */
import type { Heightfield, ShallowWaterField } from "@threenative/core/world";
import {
  BoxGeometry,
  BufferAttribute,
  Color,
  DataTexture,
  DirectionalLight,
  EquirectangularReflectionMapping,
  HemisphereLight,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshStandardMaterial,
  PCFSoftShadowMap,
  PlaneGeometry,
  RGBAFormat,
  RepeatWrapping,
  SRGBColorSpace,
  type Scene,
  Vector2,
} from "three";

export const SKY = 0x86aed6;
/** Where the camera stands: across the canyon, looking at the mesa the reservoir sits on. */
export const POSE = { position: [10, 30, 14], target: [-30, 0, -30] } as const;

const SAND = new Color(0xd6ad78);
const STONE = new Color(0xb0603a);
const STRATA = new Color(0x7e4a33);

/** The ground the solver reads, drawn once: sand on the flats, banded sandstone on the slopes. */
export function sandstoneGround(ground: Heightfield): Mesh {
  const geometry = new PlaneGeometry(
    ground.width,
    ground.depth,
    ground.columns - 1,
    ground.rows - 1,
  );
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute("position");
  for (let k = 0; k < position.count; k++) {
    const x = ground.origin.x + position.getX(k);
    const z = ground.origin.z + position.getZ(k);
    position.setY(k, ground.heightAt(x, z));
  }
  geometry.computeVertexNormals();
  const normal = geometry.getAttribute("normal");
  const colors = new Float32Array(position.count * 3);
  const color = new Color();
  for (let k = 0; k < position.count; k++) {
    const y = position.getY(k);
    const steep = Math.min(1, Math.max(0, (1 - normal.getY(k)) * 4));
    const band = 0.5 + 0.5 * Math.sin(y * 5.4);
    const grain = hash(position.getX(k), position.getZ(k)) * 0.08 - 0.04;
    color
      .copy(SAND)
      .lerp(STONE, steep)
      .lerp(STRATA, steep * band * 0.45);
    color.offsetHSL(0, 0, grain);
    color.toArray(colors, k * 3);
  }
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  const mesh = new Mesh(
    geometry,
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }),
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * The ground past the solver's square: its edge heights carried outward into the fog, so the
 * canyon does not end at a table edge. Inside the square it drops 10 m, out of sight under the
 * real ground, because its coarse triangles would cut through the canyon floor.
 */
export function groundSkirt(ground: Heightfield, size: number): Mesh {
  // 4 m cells, so a vertex row lies on the square's border and no trough opens along it.
  const geometry = new PlaneGeometry(size, size, size / 4, size / 4);
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute("position");
  const half = { x: ground.width / 2 - 0.01, z: ground.depth / 2 - 0.01 };
  for (let k = 0; k < position.count; k++) {
    const x = Math.min(half.x, Math.max(-half.x, position.getX(k)));
    const z = Math.min(half.z, Math.max(-half.z, position.getZ(k)));
    const inside = Math.abs(position.getX(k)) < half.x && Math.abs(position.getZ(k)) < half.z;
    position.setY(
      k,
      ground.heightAt(ground.origin.x + x, ground.origin.z + z) - (inside ? 10 : 0.08),
    );
  }
  geometry.computeVertexNormals();
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: SAND, roughness: 0.95 }));
  mesh.position.set(ground.origin.x, 0, ground.origin.z);
  mesh.receiveShadow = true;
  return mesh;
}

/** Water shallower than this sinks under the ground, so the shoreline is where the sheet meets it. */
const SHOWN_DEPTH = 0.02;
/** How far a dry vertex sinks: deeper than the ground mesh bends between two water cells. */
const SUNK = 0.8;
/** Silty canyon water. One colour: the native engine does not re-upload a changed colour stream. */
const WATER = 0x2f6f78;

/**
 * Where vertex k of the sheet sits. A dry vertex beside water carries its wet neighbours' level,
 * so the flat sheet meets the ground along the ground's own contour instead of along the cell
 * edges. Far from water it sinks out of sight.
 */
function vertexLevel(water: ShallowWaterField, wet: Uint8Array, k: number): number {
  const bottom = water.bottom[k] as number;
  if (wet[k]) return bottom + (water.depth[k] as number);
  const shore = wetNeighbourLevel(water, wet, k);
  return Number.isNaN(shore) ? bottom - SUNK : Math.min(shore, bottom + 0.3);
}

/** The mean surface of vertex k's wet 4-neighbours, or NaN when none is wet. */
function wetNeighbourLevel(water: ShallowWaterField, wet: Uint8Array, k: number): number {
  const n = water.resolution;
  const i = k % n;
  let sum = 0;
  let count = 0;
  const add = (m: number): void => {
    if (!wet[m]) return;
    sum += (water.bottom[m] as number) + (water.depth[m] as number);
    count++;
  };
  if (i > 0) add(k - 1);
  if (i < n - 1) add(k + 1);
  if (k >= n) add(k - n);
  if (k < n * n - n) add(k + n);
  return count > 0 ? sum / count : Number.NaN;
}

export function floodSurface(water: ShallowWaterField): { mesh: Mesh; update(): void } {
  const n = water.resolution;
  const geometry = new PlaneGeometry(water.size - water.dx, water.size - water.dx, n - 1, n - 1);
  // PlaneGeometry's first row sits at +y; a -90° turn about x puts it at -z, where the solver's
  // row 0 is, so grid vertex k sits over cell k.
  geometry.rotateX(-Math.PI / 2);
  const material = floodMaterial();
  const mesh = new Mesh(geometry, material);
  mesh.position.set(water.centerX, 0, water.centerZ);
  mesh.receiveShadow = true;
  const position = geometry.getAttribute("position");
  const wet = new Uint8Array(n * n);
  let seen = -1;
  const update = (): void => {
    // The ripples drift with the clock, whether or not the water moved.
    material.normalMap?.offset.set(performance.now() * 2e-5, performance.now() * 1.2e-5);
    if (water.version === seen) return;
    seen = water.version;
    for (let k = 0; k < n * n; k++) wet[k] = (water.depth[k] as number) > SHOWN_DEPTH ? 1 : 0;
    for (let k = 0; k < n * n; k++) position.setY(k, vertexLevel(water, wet, k));
    geometry.computeVertexNormals();
    position.needsUpdate = true;
  };
  // The first upload carries the real surface, never the flat plane the geometry was built as.
  update();
  return { mesh, update };
}

/**
 * Glossy water: one silty colour, and a scrolling tiled ripple normal map (the
 * collectathon kit's pattern) breaks the sky and sun into glints. A classic material, because
 * the native engine draws it the same way the web does.
 */
function floodMaterial(): MeshStandardMaterial {
  const ripples = rippleMap();
  ripples.repeat.set(8, 8);
  return new MeshStandardMaterial({
    metalness: 0,
    normalMap: ripples,
    normalScale: new Vector2(0.6, 0.6),
    opacity: 0.8,
    roughness: 0.05,
    color: WATER,
    transparent: true,
  });
}

/** Tiling value-noise ripples: slope in red and green (the collectathon kit's ripplePixels). */
function rippleMap(): DataTexture {
  const n = 256;
  const hashAt = (x: number, z: number): number => {
    const a = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
    return a - Math.floor(a);
  };
  const noise = (u: number, v: number, k: number): number => {
    const x = u * k;
    const z = v * k;
    const i = Math.floor(x);
    const j = Math.floor(z);
    let a = x - i;
    let b = z - j;
    a = a * a * a * (a * (a * 6 - 15) + 10);
    b = b * b * b * (b * (b * 6 - 15) + 10);
    const h = (hx: number, hz: number): number => hashAt(((hx % k) + k) % k, ((hz % k) + k) % k);
    return (
      (h(i, j) * (1 - a) + h(i + 1, j) * a) * (1 - b) +
      (h(i, j + 1) * (1 - a) + h(i + 1, j + 1) * a) * b
    );
  };
  const height = (u: number, v: number): number =>
    noise(u, v, 8) * 0.6 + noise(u, v, 16) * 0.28 + noise(u, v, 32) * 0.12;
  const e = 1 / n;
  const data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const nx = (height(i / n + e, j / n) - height(i / n - e, j / n)) * 6;
      const nz = (height(i / n, j / n + e) - height(i / n, j / n - e)) * 6;
      const k = (j * n + i) * 4;
      data[k] = Math.max(0, Math.min(255, (nx * 0.5 + 0.5) * 255));
      data[k + 1] = Math.max(0, Math.min(255, (nz * 0.5 + 0.5) * 255));
      data[k + 2] = 255;
      data[k + 3] = 255;
    }
  }
  const map = new DataTexture(data, n, n);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

export function crateMesh(size: number): Mesh {
  const mesh = new Mesh(
    new BoxGeometry(size, size, size),
    new MeshStandardMaterial({ color: 0x9a6a36, roughness: 0.75 }),
  );
  mesh.castShadow = true;
  return mesh;
}

/**
 * The sun with shadows, a sky fill, and a sky gradient as the environment, so the water reflects a
 * sky instead of reading as wet sand.
 */
export function desertLight(
  scene: Scene,
  renderer: { shadowMap: { enabled: boolean; type: number } },
): void {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  scene.environment = skyGradient();
  const sun = new DirectionalLight(0xfff0d8, 3.2);
  sun.position.set(50, 38, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -70;
  sun.shadow.camera.right = sun.shadow.camera.top = 70;
  sun.shadow.camera.far = 200;
  sun.shadow.bias = -0.0005;
  scene.add(new HemisphereLight(0xcfe3ff, 0x8a6a48, 0.9));
  scene.add(sun);
}

/** A 128 x 64 equirect gradient: zenith blue, pale horizon, warm sand below. */
function skyGradient(): DataTexture {
  const width = 128;
  const height = 64;
  const data = new Uint8Array(width * height * 4);
  const zenith = new Color(0x4f86c6);
  const horizon = new Color(0xdbe6ef);
  const ground = new Color(0xb89a74);
  const color = new Color();
  for (let y = 0; y < height; y++) {
    const v = y / (height - 1);
    if (v < 0.5) color.copy(zenith).lerp(horizon, (v / 0.5) ** 2);
    else color.copy(horizon).lerp(ground, Math.min(1, (v - 0.5) * 6));
    for (let x = 0; x < width; x++) {
      const k = (y * width + x) * 4;
      data[k] = Math.round(color.r * 255);
      data[k + 1] = Math.round(color.g * 255);
      data[k + 2] = Math.round(color.b * 255);
      data[k + 3] = 255;
    }
  }
  const texture = new DataTexture(data, width, height, RGBAFormat);
  texture.mapping = EquirectangularReflectionMapping;
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function hash(x: number, z: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
}
