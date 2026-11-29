// Generated for you. The car's livery and the circuit's surfaces. ThreeNative does not read this
// file, and nothing in `shapes.ts` names a colour — it only names these slots. Re-livery the car,
// or repaint the circuit, entirely from here.
//
// The look is the test lab's: a light metre grid under everything you drive on or beside, a dark
// one on everything structural, and one saturated colour for the things a driver reacts to. The
// grids are built from bytes rather than shipped as files, so they cost nothing to load and run
// the same in the browser and in the native host.
import {
  AdditiveBlending,
  type BufferGeometry,
  Color,
  DataTexture,
  Float32BufferAttribute,
  LinearMipmapLinearFilter,
  MathUtils,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Vector2,
  Vector3,
} from "three";
import { TRACK_WIDTH } from "../track/circuit.js";
import { palette, toon } from "./palette.js";

/** Deterministic per-texel noise, so two captures of the same build look the same. */
function noise(x: number, y: number, seed: number): number {
  let state = (x * 73856093) ^ (y * 19349663) ^ (seed * 83492791);
  state = (state ^ (state >>> 13)) >>> 0;
  state = (state * 1274126177) >>> 0;
  return ((state ^ (state >>> 16)) >>> 0) / 4294967295;
}

function rgbaTexture(
  size: number,
  shade: (x: number, y: number) => [number, number, number],
): DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const [r, g, b] = shade(x / size, y / size);
      const at = (y * size + x) * 4;
      data[at] = r;
      data[at + 1] = g;
      data[at + 2] = b;
      data[at + 3] = 255;
    }
  }
  const texture = new DataTexture(data, size, size);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = 16;
  texture.needsUpdate = true;
  return texture;
}

/**
 * One metre of grid: a heavy line on the metre, faint lines every 25 cm, a faint per-texel grain so
 * large areas do not band. `repeat` is how many metres one UV unit spans.
 */
function gridTexture(base: number, line: number, repeat: readonly [number, number], size = 256) {
  const data = new Uint8Array(size * size * 4);
  const minorEvery = size / 4;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const major = x < 3 || y < 3;
      const minor = x % minorEvery < 1 || y % minorEvery < 1;
      const weight = major ? 0.92 : minor ? 0.22 : 0;
      const grainNoise = 1 + (noise(x, y, 3) - 0.5) * 0.04;
      const index = (y * size + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const shift = 16 - channel * 8;
        const from = ((base >> shift) & 0xff) * grainNoise;
        const to = (line >> shift) & 0xff;
        data[index + channel] = Math.min(255, Math.round(from * (1 - weight) + to * weight));
      }
      data[index + 3] = 255;
    }
  }
  const texture = new DataTexture(data, size, size);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(repeat[0], repeat[1]);
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = 16;
  texture.needsUpdate = true;
  return texture;
}

/** Accent and white, one stripe per 1.2 m of kerb. Two texels wide, so it tiles in both axes. */
const kerbStripe = rgbaTexture(2, (u) => (u < 0.5 ? [42, 108, 240] : [242, 240, 230]));

/** Black and white, a 4x2 checker. The one transverse mark the road is meant to carry. */
const checker = rgbaTexture(8, (u, v) => {
  const on = (Math.floor(u * 4) + Math.floor(v * 2)) % 2 === 0;
  return on ? [235, 233, 224] : [18, 18, 20];
});

/** A faint cast-concrete grain as a tangent-space normal map, tiling every metre. */
function grainNormalTexture(size = 128): DataTexture {
  const cells = [8, 32];
  const lattice = cells.map((count) => {
    const values = new Float32Array(count * count);
    for (let index = 0; index < values.length; index += 1)
      values[index] = noise(index, count, count);
    return { count, values };
  });
  const height = (x: number, y: number): number => {
    let total = 0;
    for (const [octave, { count, values }] of lattice.entries()) {
      const u = (x / size) * count;
      const v = (y / size) * count;
      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const fx = u - x0;
      const fy = v - y0;
      const sx = MathUtils.smoothstep(fx, 0, 1);
      const sy = MathUtils.smoothstep(fy, 0, 1);
      const at = (i: number, j: number): number =>
        values[(((j % count) + count) % count) * count + (((i % count) + count) % count)] ?? 0;
      const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
      const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
      total += (top + (bottom - top) * sy) * (octave === 0 ? 1 : 0.5);
    }
    return total;
  };
  const data = new Uint8Array(size * size * 4);
  const normal = new Vector3();
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = height(x + 1, y) - height(x - 1, y);
      const dy = height(x, y + 1) - height(x, y - 1);
      normal.set(-dx * 4, -dy * 4, 1).normalize();
      const at = (y * size + x) * 4;
      data[at] = Math.round((normal.x * 0.5 + 0.5) * 255);
      data[at + 1] = Math.round((normal.y * 0.5 + 0.5) * 255);
      data[at + 2] = Math.round((normal.z * 0.5 + 0.5) * 255);
      data[at + 3] = 255;
    }
  }
  const texture = new DataTexture(data, size, size);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const grain = grainNormalTexture();

/**
 * Rewrites a geometry's UVs as world metres, projected along each face's dominant axis.
 * Call it after the geometry is translated into place (merged geometry included).
 */
export function worldGridUVs<T extends BufferGeometry>(geometry: T): T {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const uv = new Float32Array(position.count * 2);
  const axis = new Vector3();
  for (let index = 0; index < position.count; index += 1) {
    axis.fromBufferAttribute(normal, index);
    const x = position.getX(index);
    const y = position.getY(index);
    const z = position.getZ(index);
    const ax = Math.abs(axis.x);
    const ay = Math.abs(axis.y);
    const az = Math.abs(axis.z);
    const [u, v] = ay >= ax && ay >= az ? [x, z] : ax >= az ? [z, y] : [x, y];
    uv[index * 2] = u;
    uv[index * 2 + 1] = v;
  }
  geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  return geometry;
}

export function createMaterials() {
  return {
    /** Boost chevrons and the start lights' housing. */
    boost: toon(palette.accent, 0.4),
    /** Painted white: the edge lines, the pit-lane line, the grandstand seats. */
    line: new MeshStandardMaterial({ color: 0xf1efe6, roughness: 0.7, metalness: 0 }),
    /** The kerb's red stripe. */
    kerbAlt: toon(palette.accent, 0.5),
    /** The kerb's white stripe, and the one place the tarmac is allowed to be bright. */
    curb: toon(0xf2f0e6, 0.5),
    /** The finish line and the grid-slot marks: the one transverse pattern the road carries. */
    checker: new MeshStandardMaterial({ map: checker, roughness: 0.75, metalness: 0 }),
    /** Red and white, striped by its own texture, so the whole circuit's kerbing is one draw. */
    kerb: new MeshStandardMaterial({
      map: kerbStripe,
      normalMap: grain,
      normalScale: new Vector2(0.1, 0.1),
      roughness: 0.62,
      metalness: 0.02,
    }),
    /** The infield and everything beyond the run-off: the light grid, 1 m a cell (9 m per UV). */
    ground: new MeshStandardMaterial({
      map: gridTexture(palette.floor, palette.gridLine, [9, 9]),
      normalMap: grain,
      normalScale: new Vector2(0.35, 0.35),
      roughness: 0.95,
      metalness: 0,
    }),
    /** The paved run-off past the white line, and the pit lane: a mid grid, so the road edge reads. */
    runoff: new MeshStandardMaterial({
      map: gridTexture(palette.runoff, palette.gridLine, [1, 8]),
      normalMap: grain,
      normalScale: new Vector2(0.16, 0.16),
      roughness: 0.88,
      metalness: 0.03,
    }),
    /** Grandstands, hoardings, gantries, garages, marshal posts: the dark grid, metres by world UV. */
    structure: new MeshStandardMaterial({
      map: gridTexture(palette.structure, palette.gridLine, [1, 1]),
      normalMap: grain,
      normalScale: new Vector2(0.18, 0.18),
      roughness: 0.72,
      metalness: 0.05,
    }),
    /** Armco and the pit wall: plain grey, no metal. */
    armco: toon(0xb4b1ae, 0.6),
    /** The road: the dark grid, `u` spans the 9 m width and `v` runs 8 m a tile. */
    road: new MeshStandardMaterial({
      map: gridTexture(palette.structure, palette.gridLine, [TRACK_WIDTH, 8]),
      roughness: 0.86,
      metalness: 0.04,
    }),
    shadow: new MeshStandardMaterial({ color: 0x4a4f55, roughness: 1 }),
    tire: new MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.94 }),

    /** The car. `body` is the one a game is most likely to change. */
    body: new MeshStandardMaterial({ color: palette.accent, metalness: 0.18, roughness: 0.3 }),
    /** Kept as an alias so a game that already referred to the old slot still compiles. */
    vehicle: new MeshStandardMaterial({ color: palette.accent, metalness: 0.18, roughness: 0.3 }),
    rivalBody: new MeshStandardMaterial({
      color: palette.structure,
      metalness: 0.18,
      roughness: 0.3,
    }),
    /** The field's greys, pole first: the player is the only car in the accent colour. */
    rivalLiveries: [0xe8e6e1, 0x9a9ca0, 0x5a5b5e, 0xc9c8c4, 0x3a3a3c].map(
      (color) => new MeshStandardMaterial({ color, metalness: 0.18, roughness: 0.3 }),
    ),
    glass: new MeshStandardMaterial({
      color: 0x3f5a70,
      metalness: 0.55,
      roughness: 0.1,
    }),
    // Not black. At 0x23262b every aero part on the car went to the same void and the tail read as a
    // hole; a lit dark grey still says "carbon" and keeps its own form.
    carbon: new MeshStandardMaterial({ color: 0x3a3f47, metalness: 0.24, roughness: 0.46 }),
    wing: new MeshStandardMaterial({ color: 0x2b2f36, metalness: 0.3, roughness: 0.4 }),
    alloy: new MeshStandardMaterial({ color: 0xb9c0c8, metalness: 0.86, roughness: 0.26 }),
    livery: new MeshStandardMaterial({ color: 0xf6f3ea, metalness: 0.05, roughness: 0.42 }),
    /** A shade darker than the body, so the arch lip is a line and not more bodywork. */
    archLip: new MeshStandardMaterial({ color: 0x1c4aa8, metalness: 0.3, roughness: 0.4 }),
    /** Spoke gaps: what the eye reads as the hole between spokes. */
    hubDark: new MeshStandardMaterial({ color: 0x30343a, metalness: 0.5, roughness: 0.4 }),
    headlamp: new MeshStandardMaterial({
      color: 0xfff6de,
      emissive: 0xfff0c8,
      emissiveIntensity: 0.9,
      roughness: 0.3,
    }),
    // Dim on purpose. At 2.2 the bar plus the bloom stage flared over the whole tail and the car's
    // rear became one orange smear — the emissive was brighter than the sun.
    taillamp: new MeshStandardMaterial({
      color: 0xd93a34,
      emissive: 0xff2a1c,
      emissiveIntensity: 0.75,
      roughness: 0.34,
    }),

    // The nitro flame: additive and far above 1, so it stays blue-white against a sunlit road
    // and the bloom stage has something to catch. The core is the hotter, shorter cone inside.
    flame: new MeshBasicMaterial({
      blending: AdditiveBlending,
      color: new Color(0.35, 1.5, 7),
      depthWrite: false,
      transparent: true,
    }),
    flameCore: new MeshBasicMaterial({
      blending: AdditiveBlending,
      color: new Color(5, 6, 8),
      depthWrite: false,
      transparent: true,
    }),

    /** Trackside furniture that is instanced, so it takes a flat value rather than a mapped grid. */
    crowd: toon(0x6f7681, 0.9),
    hoardingBoard: toon(palette.accent, 0.6),
  };
}
