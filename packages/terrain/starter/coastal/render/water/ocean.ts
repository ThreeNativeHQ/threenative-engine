import { type ISpectralOceanOptions, SpectralOcean } from "@threenative/core";
import { shoreField } from "@threenative/core/world";
import {
  Color,
  DataTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  Mesh,
  PlaneGeometry,
  RGBAFormat,
} from "three";
import {
  cameraPosition,
  clamp,
  color,
  float,
  fwidth,
  mix,
  mrt,
  mx_noise_float,
  normalize,
  output,
  positionLocal,
  positionWorld,
  smoothstep,
  texture,
  time,
  transformNormalToView,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { MeshStandardNodeMaterial } from "three/webgpu";

/** The coast's spectral sea state; two non-overlapping wave bands. */
export const SEA = {
  amplitude: 0.0018,
  cascades: [{ patchSize: 190 }, { patchSize: 37 }],
  choppiness: 1.2,
  directionality: 2.6,
  gravity: 9.81,
  // Keep the scenario's throttled CPU wave observations.
  readbackEveryFrames: 3,
  readbackResolution: 32,
  resolution: 128,
  seed: 20_260_906,
  smallWaveCutoff: 0.32,
  windDirection: 0.55,
  windSpeed: 10.5,
} satisfies ISpectralOceanOptions;

/** Dense inner grid; its outer vertices stretch to the distant horizon below. */
export const SURFACE = { segments: 512, size: 1024 } as const;

/**
 * How far one axis of the sea plane spreads: dense to 320 m either side, then squared outwards so the
 * surface reaches the fogged horizon instead of ending at the survey's edge.
 */
function stretchMetres(value: number): number {
  const distance = Math.abs(value);
  return (
    Math.sign(value) * (distance <= 320 ? distance : 320 + ((distance - 320) / 192) ** 2 * 3800)
  );
}

/** Metres from the origin the drawn sea surface reaches, either side of it. */
export const SEA_EXTENT = stretchMetres(SURFACE.size / 2);

/**
 * The sea's two body colours as live uniforms, so an editor can retint the water without rebuilding
 * its material. The defaults are this game's look: nothing here changes it until a caller writes.
 */
export function oceanLook(deep = 0x082e45, shallow = 0x24646a) {
  return { deep: uniform(new Color(deep)), shallow: uniform(new Color(shallow)) };
}
// The Gulf of Maine uses a colder grey-green palette.
export const OCEAN_LOOK = oceanLook(0x10302f, 0x2e5a52);

export interface ICoastalBed {
  readonly heights: ArrayLike<number>;
  readonly resolution: number;
  readonly size: number;
  readonly waterLevel: number | null;
}
export interface ICoastalWaterOptions {
  readonly look?: ReturnType<typeof oceanLook>;
  readonly diagnostics?: "off" | "water" | "foam";
}
/** Thin breaking surf on exposed shores. */
const FOAM = 0xd8e9ed;

export function createOcean(physics?: ISpectralOceanOptions["physics"]): SpectralOcean {
  return new SpectralOcean({ ...SEA, physics });
}

/** Bilinear periodic sampling; fract wraps negative coordinates before indexing. */
function cascadeAt(
  ocean: SpectralOcean,
  index: number,
  x: Node<"float">,
  z: Node<"float">,
): Node<"vec4"> {
  const grid = float(ocean.resolution);
  const patch = float(ocean.cascadePatchSize(index));
  const buffer = ocean.cascadeDisplacement(index);
  const u = x.div(patch).fract().mul(grid);
  const v = z.div(patch).fract().mul(grid);
  const u0 = u.floor();
  const v0 = v.floor();
  const u1 = u0.add(1).lessThan(grid).select(u0.add(1), 0);
  const v1 = v0.add(1).lessThan(grid).select(v0.add(1), 0);
  const read = (cx: Node<"float">, cz: Node<"float">) =>
    buffer.element(cz.mul(grid).add(cx).toUint()) as Node<"vec4">;
  const near = mix(read(u0, v0), read(u1, v0), u.sub(u0));
  const far = mix(read(u0, v1), read(u1, v1), u.sub(u0));
  return mix(near, far, v.sub(v0)) as Node<"vec4">;
}

/** Summed displacement of both cascades at a world position. */
function displacementAt(ocean: SpectralOcean, x: Node<"float">, z: Node<"float">): Node<"vec3"> {
  const broad = cascadeAt(ocean, 0, x, z);
  const fine = cascadeAt(ocean, 1, x, z);
  return vec3(broad.x.add(fine.x), broad.y.add(fine.y), broad.z.add(fine.z));
}

/**
 * The sea surface: displaced by the simulation, and lit by the scene.
 *
 * The vertex stage reads the cascade buffers directly, so what is drawn is the same field the
 * height query is copied from. If the two disagreed the ship would ride water nothing renders and
 * every assertion in this template would still be green.
 */
export function createWaterMesh(
  ocean: SpectralOcean,
  data: ICoastalBed,
  { look = OCEAN_LOOK, diagnostics = "off" }: ICoastalWaterOptions = {},
): Mesh<PlaneGeometry, MeshStandardNodeMaterial> {
  const level = data.waterLevel;
  if (level === null || !Number.isFinite(level))
    throw new Error("TN_COASTAL_SEA: the coastal bake has no finite sea level");
  // Distance to dry land and connection to deep open water, measured once from the bake.
  // Flooding only through >2 m water leaves sheltered lagoons out of the breaking-surf mask.
  const n = data.resolution;
  if (ocean.physics)
    ocean.physics.surface = (x, z) => {
      const h = ocean.sampleHeight(x, z)?.height;
      if (h === undefined) return;
      const at = (v: number) => Math.round((v / data.size + 0.5) * (n - 1));
      const i = at(x);
      const j = at(z);
      if (i < 0 || j < 0 || i >= n || j >= n) return level + h;
      const depth = level - (data.heights[j * n + i] as number);
      const t = Math.max(0, Math.min(1, (depth - 0.15) / 2.85));
      return depth > 0 ? level + h * t * t * (3 - 2 * t) : undefined;
    };
  const cell = data.size / (n - 1);
  // The surveyed deepest bed sets the tint range and the open-sea continuation.
  let deepDepth = cell;
  const { distance, exposed } = shoreField(data.heights, n, data.size, level);
  const pixels = new Uint16Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    const height = data.heights[i] as number;
    deepDepth = Math.max(deepDepth, level - height);
    pixels[i * 4] = DataUtils.toHalfFloat(height);
    // Filter the grid steps before using shore distance as a wave phase. Direction length
    // carries exposure, so a sheltered lagoon does not need a separate mask texture.
    const x = i % n;
    const left = distance[x ? i - 1 : i] as number;
    const right = distance[x < n - 1 ? i + 1 : i] as number;
    const back = distance[i >= n ? i - n : i] as number;
    const ahead = distance[i + n < n * n ? i + n : i] as number;
    const dx = right - left;
    const dz = ahead - back;
    const scale = (exposed[i] as number) / Math.max(cell, Math.hypot(dx, dz));
    pixels[i * 4 + 1] = DataUtils.toHalfFloat(
      ((distance[i] as number) * 4 + left + right + back + ahead) / 8,
    );
    pixels[i * 4 + 2] = DataUtils.toHalfFloat(dx * scale);
    pixels[i * 4 + 3] = DataUtils.toHalfFloat(dz * scale);
  }
  const heightTexture = new DataTexture(pixels, n, n, RGBAFormat, HalfFloatType);
  heightTexture.minFilter = LinearFilter;
  heightTexture.magFilter = LinearFilter;
  heightTexture.needsUpdate = true;
  const geometry = new PlaneGeometry(
    SURFACE.size,
    SURFACE.size,
    SURFACE.segments,
    SURFACE.segments,
  );
  geometry.rotateX(-Math.PI / 2);
  // Dense near shore, sparse beyond it; the sea reaches the fogged horizon instead of ending at 512 m.
  const vertices = geometry.getAttribute("position");
  for (let i = 0; i < vertices.count; i++)
    vertices.setXYZ(i, stretchMetres(vertices.getX(i)), 0, stretchMetres(vertices.getZ(i)));
  geometry.computeBoundingSphere();

  const material = new MeshStandardNodeMaterial({
    metalness: 0,
    transparent: true,
    depthWrite: true,
    roughness: 0.12,
  });
  const shoreUV = (x: Node<"float">, z: Node<"float">) =>
    vec2(x.div(data.size).add(0.5), z.div(data.size).add(0.5))
      .mul((n - 1) / n)
      .add(0.5 / n);
  // Outside the surveyed bed, continue its edge depth before easing into open sea.
  const inside = (x: Node<"float">, z: Node<"float">) =>
    float(1).sub(smoothstep(data.size / 2, data.size * 0.75, x.abs().max(z.abs())));
  const field = texture(heightTexture, shoreUV(positionLocal.x, positionLocal.z));
  const vertexInside = inside(positionLocal.x, positionLocal.z);
  const vertexDepth = mix(float(deepDepth), float(level).sub(field.r), vertexInside);
  const shoal = smoothstep(0.15, 3, vertexDepth);
  const vertexDistance = positionLocal.xz.sub(cameraPosition.xz).length();
  const swellFade = float(1).sub(smoothstep(240, 1600, vertexDistance));
  // Metres offshore increase away from land, so adding time carries crests in.
  const phase = (distance: Node<"float">) => distance.mul(1.23).add(time.mul(2.03));
  const lift = phase(field.g)
    .sin()
    .mul(0.21)
    .mul(field.ba.length())
    .mul(smoothstep(-0.2, 0.45, vertexDepth))
    .mul(float(1).sub(smoothstep(2, 5, vertexDepth)))
    .mul(vertexInside);
  const interaction = ocean.physics?.map.rippleAt(positionWorld.xz);
  const push = ocean.physics?.map.rippleAt(positionLocal.xz);
  material.positionNode = positionLocal
    .add(vec3(0, push ? lift.add(push.x) : lift, 0))
    .add(displacementAt(ocean, positionLocal.x, positionLocal.z).mul(shoal).mul(swellFade));

  const eyeDistance = positionWorld.sub(cameraPosition).length();
  const slopeFade = float(1).sub(smoothstep(100, 950, eyeDistance));
  const step = float(0.45).add(eyeDistance.mul(0.006));
  const east = displacementAt(ocean, positionWorld.x.add(step), positionWorld.z);
  const west = displacementAt(ocean, positionWorld.x.sub(step), positionWorld.z);
  const north = displacementAt(ocean, positionWorld.x, positionWorld.z.add(step));
  const south = displacementAt(ocean, positionWorld.x, positionWorld.z.sub(step));
  // Two wind-aligned slope bands replace nine noise evaluations per fragment.
  const drift = positionWorld.xz.mul(vec2(1.8, 3.2)).add(time.mul(vec2(-0.36, 0.21)));
  const ripple = vec3(
    mx_noise_float(drift).mul(0.14),
    1,
    mx_noise_float(drift.yx.mul(1.67).add(time.mul(0.43))).mul(0.19),
  );
  const shore = texture(heightTexture, shoreUV(positionWorld.x, positionWorld.z));
  const local = inside(positionWorld.x, positionWorld.z);
  const depth = mix(float(deepDepth), float(level).sub(shore.r), local);
  const column = depth.add(positionWorld.y.sub(level)).max(0);
  const damp = smoothstep(0.01, 1.65, column);
  const wind = mx_noise_float(
    vec3(positionWorld.x.mul(0.07).sub(time.mul(0.04)), positionWorld.z.mul(0.07), time.mul(0.015)),
  )
    .mul(0.6)
    .add(0.6);
  const fineFade = float(1)
    .sub(smoothstep(18, 100, eyeDistance))
    .mul(damp)
    .mul(wind);
  const p = positionWorld.xz;
  const broad = mx_noise_float(p.mul(0.52).add(time.mul(0.18)));
  const front = phase(shore.g).add(broad.mul(1.48));
  const reach = float(1)
    .sub(smoothstep(1.45, 3.4, column))
    .mul(float(1).sub(smoothstep(6, 13, shore.g)))
    .mul(local);
  const face = shore.ba.mul(front.cos().mul(-0.255)).mul(reach).mul(damp);
  const normal = normalize(
    vec3(
      west.y
        .sub(east.y)
        .div(step.mul(2))
        .mul(slopeFade)
        .mul(damp)
        .add(ripple.x.mul(fineFade))
        .add(interaction ? face.x.sub(interaction.y) : face.x),
      1,
      south.y
        .sub(north.y)
        .div(step.mul(2))
        .mul(slopeFade)
        .mul(damp)
        .add(ripple.z.mul(fineFade))
        .add(interaction ? face.y.sub(interaction.z) : face.y),
    ),
  );
  material.normalNode = transformNormalToView(normal);
  const view = normalize(cameraPosition.sub(positionWorld));
  const bounced = view.negate().reflect(normal);
  // The standard material supplies Fresnel and the actual sun's specular lobe; the sky supplies radiance.
  material.envNode = mix(color(0xb6cbd5), color(0x568fbd), clamp(bounced.y, 0, 1)).mul(1.15);
  const water = mix(
    look.shallow.mul(1.4),
    look.deep,
    float(1).sub(column.mul(-3 / deepDepth).exp()),
  );
  // Foam collects on the moving crest. A weaker, broken tail drains back over wet sand.
  const crest = smoothstep(0.62, 0.995, front.sin().add(broad.mul(0.16)));
  const wash = smoothstep(0.14, 0.96, front.sub(0.83).sin()).mul(0.52);
  const churn = mx_noise_float(p.mul(3.8).add(vec2(time.mul(0.36), front.mul(0.57))));
  const fine = mx_noise_float(p.mul(14).add(front.mul(0.51)).add(time.mul(0.63)));
  const lace = churn.mul(0.54).add(fine.mul(0.32)).add(broad.mul(0.23));
  const surge = crest.max(wash).mul(shore.ba.length()).mul(reach);
  const rim = float(1)
    .sub(smoothstep(0.015, 0.15, column))
    .mul(local);
  const wet = smoothstep(0.002, 0.055, column);
  const cover = surge.max(rim.mul(0.86)).mul(wet);
  const aa = fwidth(lace).clamp(0.035, 0.34);
  const filaments = smoothstep(float(0.7).sub(aa), float(1.17).add(aa), cover.add(lace));
  const foam = diagnostics === "foam" ? float(1) : cover.mul(filaments.mul(0.7).add(0.12));
  const swash = diagnostics === "foam" ? float(0) : wash.mul(reach).mul(wet).mul(0.12);
  const white = foam.add(interaction ? swash.add(interaction.w.mul(filaments)) : swash).clamp();
  material.colorNode = mix(water, color(FOAM), white);
  material.opacityNode = float(1).sub(column.mul(-1.78).exp()).max(white.mul(0.93));
  material.roughnessNode = mix(
    float(0.16).add(smoothstep(18, 150, eyeDistance).mul(0.13)),
    float(0.7),
    white,
  );
  if (diagnostics !== "off") {
    // The probe observes the exact mask used by the beauty pass, including the forced-foam control.
    material.mrtNode = mrt({
      output,
      diagnostic: vec4(float(1).sub(white), float(1), float(0), float(1)),
    });
  }
  material.addEventListener("dispose", () => heightTexture.dispose());

  const mesh = new Mesh(geometry, material);
  mesh.position.y = level;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.name = "sea-surface";
  return mesh;
}
