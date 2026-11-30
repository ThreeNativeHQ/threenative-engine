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
export const POSE = { position: [18, 34, 22], target: [-26, 0, -26] } as const;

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

/** Silty canyon water, and the wet sand it fades to in the last few centimetres at the shore. */
const WATER = new Color(0x2f6f78);
const WET_SAND = new Color(0x9c7c58);

/** Two passes of a separable 3-tap box blur, edges clamped: `into` gets a smooth copy of `from`. */
function blur(from: Float32Array, into: Float32Array, scratch: Float32Array, n: number): void {
  const at = (i: number, j: number, a: Float32Array): number =>
    a[Math.min(n - 1, Math.max(0, j)) * n + Math.min(n - 1, Math.max(0, i))] as number;
  into.set(from);
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++)
        scratch[j * n + i] = (at(i - 1, j, into) + at(i, j, into) + at(i + 1, j, into)) / 3;
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++)
        into[j * n + i] = (at(i, j - 1, scratch) + at(i, j, scratch) + at(i, j + 1, scratch)) / 3;
  }
}

/**
 * The sheet's height over its own ground at a vertex. `wet` is the blurred wet/dry mask: the
 * waterline runs along its 0.5 level, the midline through the solver's cell steps, so it is a
 * smooth curve along a wall as well as across a thin flood front. Through that line the sheet
 * dips steeply enough for the depth buffer to resolve the crossing; deep water sits at its real
 * level, and a vertex far from water sinks half a metre under the finer ground mesh.
 */
function sheetOverGround(depth: number, smooth: number, wet: number): number {
  const shore = Math.min(0.5 * (wet - 0.5), smooth);
  if (depth <= 0.01) return Math.min(shore, 0.02) - 0.5 * Math.max(0, 1 - wet / 0.2);
  const deep = Math.min(1, Math.max(0, (depth - 0.1) / 0.3));
  return shore + (depth - shore) * deep * deep * (3 - 2 * deep);
}

/**
 * The water sheet, on the ground's own grid: each vertex sits over a ground vertex and reads the
 * solver's cells bilinearly, so the line where the sheet meets the ground is the blurred depth's
 * contour, not a zigzag between two triangulations.
 */
export function floodSurface(
  water: ShallowWaterField,
  ground: Heightfield,
): { mesh: Mesh; update(): void } {
  const n = water.resolution;
  const geometry = new PlaneGeometry(
    ground.width,
    ground.depth,
    ground.columns - 1,
    ground.rows - 1,
  );
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute("position");
  const count = position.count;
  const colors = new Float32Array(count * 3);
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  const material = floodMaterial();
  const mesh = new Mesh(geometry, material);
  mesh.position.set(ground.origin.x, 0, ground.origin.z);
  mesh.receiveShadow = true;
  // Per vertex, once: its ground height and the four solver cells around it with their weights.
  const groundY = new Float32Array(count);
  const cell = new Int32Array(count);
  const fx = new Float32Array(count);
  const fz = new Float32Array(count);
  const first = water.size / 2 - water.dx / 2;
  for (let k = 0; k < count; k++) {
    const x = ground.origin.x + position.getX(k);
    const z = ground.origin.z + position.getZ(k);
    groundY[k] = ground.heightAt(x, z);
    const u = Math.min(n - 1.001, Math.max(0, (x - water.centerX + first) / water.dx));
    const v = Math.min(n - 1.001, Math.max(0, (z - water.centerZ + first) / water.dx));
    cell[k] = Math.floor(v) * n + Math.floor(u);
    fx[k] = u - Math.floor(u);
    fz[k] = v - Math.floor(v);
  }
  const lerp = (field: Float32Array, k: number): number => {
    const c = cell[k] as number;
    const a = fx[k] as number;
    const b = fz[k] as number;
    const top = (field[c] as number) * (1 - a) + (field[c + 1] as number) * a;
    const bottom = (field[c + n] as number) * (1 - a) + (field[c + n + 1] as number) * a;
    return top * (1 - b) + bottom * b;
  };
  const depth = new Float32Array(n * n);
  const smooth = new Float32Array(n * n);
  const wet = new Float32Array(n * n);
  const mask = new Float32Array(n * n);
  const scratch = new Float32Array(n * n);
  const tint = new Color();
  let seen = -1;
  const update = (): void => {
    // The ripples drift with the clock, whether or not the water moved.
    material.normalMap?.offset.set(performance.now() * 2e-5, performance.now() * 1.2e-5);
    if (water.version === seen) return;
    seen = water.version;
    depth.set(water.depth);
    blur(depth, smooth, scratch, n);
    for (let c = 0; c < n * n; c++) mask[c] = (depth[c] as number) > 0.01 ? 1 : 0;
    blur(mask, wet, scratch, n);
    for (let k = 0; k < count; k++) {
      const s = lerp(smooth, k);
      position.setY(k, (groundY[k] as number) + sheetOverGround(lerp(depth, k), s, lerp(wet, k)));
      tint.copy(WET_SAND).lerp(WATER, Math.min(1, Math.max(0, s / 0.25)));
      tint.toArray(colors, k * 3);
    }
    geometry.computeVertexNormals();
    position.needsUpdate = true;
    geometry.getAttribute("color").needsUpdate = true;
  };
  // The first upload carries the real surface, never the flat plane the geometry was built as.
  update();
  return { mesh, update };
}

/**
 * Glossy water: silty, fading to wet sand at the shore, and a scrolling tiled ripple normal map (the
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
    transparent: true,
    vertexColors: true,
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
