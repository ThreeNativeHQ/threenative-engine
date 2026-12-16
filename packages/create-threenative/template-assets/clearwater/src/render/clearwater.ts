// Generated for you: the complete water appearance is editable here, not hidden in core.
import {
  DataTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  Mesh,
  PlaneGeometry,
  RGBAFormat,
  Vector2,
  Vector3,
} from "three";
import {
  cameraPosition,
  cameraProjectionMatrixInverse,
  cameraWorldMatrix,
  clamp,
  dFdx,
  dFdy,
  float,
  getViewPosition,
  mix,
  mx_noise_vec3,
  positionLocal,
  positionWorld,
  screenUV,
  select,
  texture,
  time,
  transformNormalToView,
  uniform,
  vec2,
  vec3,
  vec4,
  viewportDepthTexture,
} from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";
import type { Node, StorageBufferNode } from "three/webgpu";
import { DisposalScope } from "../clearwaterLifetime.js";
import { createClearwaterCaustics } from "./clearwaterCaustics.js";
import { beerLambert, dielectricFresnel } from "./clearwaterOptics.js";
import type { IResolvedClearwaterOptions } from "./clearwaterOptions.js";

/** Structural inputs keep generated render code independent of framework imports. */
export interface IClearwaterOceanSource {
  readonly resolution: number;
  readonly cascades: readonly { readonly patchSize: number }[];
  cascadePatchSize(index: number): number;
  cascadeDisplacement(index: number): StorageBufferNode<"vec4">;
}
export interface IClearwaterRippleSource {
  readonly resolution: number;
  readonly size: number;
  readonly dx: number;
  readonly centerX: number;
  readonly centerZ: number;
  readonly version: number;
  readonly height: Float32Array;
}
export interface IClearwaterSurfaceSource {
  reflectionAt(offset?: Node<"vec2">): Node<"vec3">;
  refractionAt(offset?: Node<"vec2">): Node<"vec3">;
  thicknessAt(offset?: Node<"vec2">): Node<"float">;
}

export function createClearwaterAppearance(
  ocean: IClearwaterOceanSource,
  ripples: IClearwaterRippleSource,
  surface: IClearwaterSurfaceSource,
  options: IResolvedClearwaterOptions,
) {
  const scope = new DisposalScope();
  try {
    const level = uniform(options.level);
    const sunDirection = uniform(new Vector3(...options.sunDirection));
    const rippleCenter = uniform(new Vector2(ripples.centerX, ripples.centerZ));
    const pixels = new Uint16Array(ripples.resolution * ripples.resolution * 4);
    const Half = (
      globalThis as { Float16Array?: new (buffer: ArrayBuffer) => { [key: number]: number } }
    ).Float16Array;
    const halves = Half ? new Half(pixels.buffer) : undefined;
    const rippleTexture = new DataTexture(
      pixels,
      ripples.resolution,
      ripples.resolution,
      RGBAFormat,
      HalfFloatType,
    );
    rippleTexture.minFilter = LinearFilter;
    rippleTexture.magFilter = LinearFilter;
    rippleTexture.generateMipmaps = false;
    rippleTexture.needsUpdate = true;
    scope.defer(() => rippleTexture.dispose());
    const rippleImage = texture(rippleTexture);
    let uploadedVersion = -1;

    function rippleAt(xz: Node<"vec2">): Node<"vec4"> {
      const uv = xz.sub(rippleCenter).div(ripples.size).add(0.5);
      const edge = uv.min(uv.oneMinus());
      const inside = edge.x.min(edge.y).smoothstep(0, 2 / ripples.resolution);
      // Core stores endpoint samples, not texel-centre samples. Match its CPU heightAt convention.
      const sampleUV = uv
        .mul((ripples.resolution - 1) / ripples.resolution)
        .add(0.5 / ripples.resolution);
      return rippleImage.sample(sampleUV.clamp(0, 1)).level(float(0)).mul(inside);
    }
    function waveSample(xz: Node<"vec2">) {
      let height: Node<"float"> = float(0);
      let slope: Node<"vec2"> = vec2(0, 0);
      const grid = float(ocean.resolution);
      for (let index = 0; index < ocean.cascades.length; index += 1) {
        const patch = ocean.cascadePatchSize(index);
        const p = xz.div(patch).fract().mul(grid);
        const base = p.add(0.5).floor();
        const f = p.sub(base);
        const buffer = ocean.cascadeDisplacement(index);
        const wrap = (v: Node<"float">) =>
          v.lessThan(0).select(v.add(grid), v.greaterThanEqual(grid).select(v.sub(grid), v));
        // Quadratic B-spline weights and their derivatives give continuous slopes from nine texels.
        const weights = (t: Node<"float">) =>
          vec3(
            t.sub(0.5).mul(t.sub(0.5)).mul(0.5),
            float(0.75).sub(t.mul(t)),
            t.add(0.5).pow(2).mul(0.5),
          );
        const derivative = (t: Node<"float">) => vec3(t.sub(0.5), t.mul(-2), t.add(0.5));
        const row = (z: number) => {
          const start = wrap(base.y.add(z)).mul(grid);
          const read = (x: number) => buffer.element(start.add(wrap(base.x.add(x))).toUint()).y;
          return vec3(read(-1), read(0), read(1));
        };
        const a = row(-1);
        const b = row(0);
        const c = row(1);
        const wx = weights(f.x);
        const wy = weights(f.y);
        const rows = vec3(a.dot(wx), b.dot(wx), c.dot(wx));
        height = height.add(rows.dot(wy));
        const dx = derivative(f.x);
        slope = slope.add(
          vec2(vec3(a.dot(dx), b.dot(dx), c.dot(dx)).dot(wy), rows.dot(derivative(f.y))).mul(
            ocean.resolution / patch,
          ),
        );
      }
      return { height, slope };
    }
    // Capillary waves below the caustic grid spacing give the sun a broken path.
    function capillary(p: Node<"vec2">) {
      const phase = p.mul(vec2(2.2, 3.1)).add(time.mul(vec2(0.57, -0.68)));
      return mx_noise_vec3(phase).xy.mul(Math.min(0.044, Math.sqrt(options.waveAmplitude) * 3.1));
    }
    const field = {
      heightAt(xz: Node<"vec2">): Node<"float"> {
        return waveSample(xz).height.add(rippleAt(xz).x);
      },
      normalAt(xz: Node<"vec2">): Node<"vec3"> {
        const slope = waveSample(xz)
          .slope.add(rippleAt(xz).yz)
          .add(capillary(xz.mul(0.53)));
        return vec3(slope.x.negate(), 1, slope.y.negate()).normalize();
      },
    };
    const caustics = options.caustics
      ? createClearwaterCaustics(field, level, sunDirection, options)
      : undefined;
    if (caustics !== undefined) scope.defer(() => caustics.dispose());
    const geometry = new PlaneGeometry(
      options.size,
      options.size,
      options.segments,
      options.segments,
    );
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(options.center[0], 0, options.center[1]);
    scope.defer(() => geometry.dispose());
    // Transparent is required for the opaque colour/depth snapshot, despite final alpha being one.
    const material = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      opacity: 1,
    });
    scope.defer(() => material.dispose());
    material.positionNode = vec3(
      positionLocal.x,
      level.add(field.heightAt(positionLocal.xz)),
      positionLocal.z,
    );
    const swell = waveSample(positionLocal.xz).slope.add(capillary(positionLocal.xz)).toVarying();
    const slope = swell
      .add(rippleAt(positionWorld.xz).yz)
      .add(capillary(positionWorld.zx.mul(4.1)).mul(0.65));
    const normal = vec3(slope.x.negate(), 1, slope.y.negate()).normalize();
    const view = cameraPosition.sub(positionWorld).normalize();
    const normalView = transformNormalToView(normal);
    const proposedOffset = normalView.xy.mul(options.distortion);
    const offset = select(
      surface.thicknessAt(proposedOffset).greaterThan(0),
      proposedOffset,
      vec2(0),
    );
    const uv = clamp(screenUV.add(offset), vec2(0), vec2(1));
    const behind = getViewPosition(uv, viewportDepthTexture(uv), cameraProjectionMatrixInverse);
    const receiver = cameraWorldMatrix.mul(vec4(behind, 1)).xyz;
    const verticalDepth = level.sub(receiver.y).max(0);
    // View-space depth difference alone under-attenuates at oblique angles. Use reconstructed metres.
    const pathLength = receiver
      .sub(positionWorld)
      .length()
      .min(options.depth * 12);
    const extinction = options.absorption.map((a, index) => a + (options.scattering[index] ?? 0));
    const transmittance = vec3(
      beerLambert(pathLength, extinction[0] ?? 0),
      beerLambert(pathLength, extinction[1] ?? 0),
      beerLambert(pathLength, extinction[2] ?? 0),
    );
    let floorLight: Node<"vec3"> = surface.refractionAt(offset);
    if (caustics !== undefined) {
      // The ray grid is focused at one depth. Fade its approximation away from that receiver plane.
      const depthConfidence = float(1)
        .sub(verticalDepth.sub(options.depth).abs().div(options.depth))
        .clamp(0, 1);
      floorLight = floorLight.mul(
        mix(
          vec3(1),
          caustics.at(receiver.xz.add(slope.mul(verticalDepth.min(2)))),
          depthConfidence.mul(options.causticsStrength),
        ),
      );
    }
    const singleScatter = vec3(
      options.scattering[0] / Math.max(extinction[0] ?? 0, 1e-6),
      options.scattering[1] / Math.max(extinction[1] ?? 0, 1e-6),
      options.scattering[2] / Math.max(extinction[2] ?? 0, 1e-6),
    )
      .mul(transmittance.oneMinus())
      .mul(vec3(...options.sunColor))
      .mul(0.045);
    const under = floorLight.mul(transmittance).add(singleScatter);
    const facing = normal.dot(view).max(0.001);
    const fresnel = dielectricFresnel(facing, options.ior);
    // Reflection-off is an explicit performance/appearance choice, not a fake sky texture.
    const reflected = options.reflection
      ? surface.reflectionAt(normalView.xy.mul(options.distortion))
      : mix(vec3(0.22, 0.46, 0.69), vec3(0.08, 0.23, 0.48), view.y.clamp());
    const half = view.add(sunDirection).normalize();
    const nh = normal.dot(half).clamp(0.001, 1);
    const nl = normal.dot(sunDirection).max(0);
    // Screen derivatives widen glints at distance rather than aliasing into single-pixel fireflies.
    const variance = dFdx(normal).length().pow(2).add(dFdy(normal).length().pow(2));
    const a2 = variance.mul(1.2).add(0.00012).min(1);
    const cos2 = nh.mul(nh);
    const tan2 = cos2.oneMinus().div(cos2);
    const distribution = tan2
      .negate()
      .div(a2)
      .exp()
      .div(a2.mul(Math.PI).mul(cos2.mul(cos2)));
    const visibility = float(0.5).div(
      nl
        .mul(facing.mul(facing).mul(a2.oneMinus()).add(a2).sqrt())
        .add(facing.mul(nl.mul(nl).mul(a2.oneMinus()).add(a2).sqrt()))
        .add(0.00001),
    );
    const specular = distribution
      .mul(visibility)
      .mul(dielectricFresnel(half.dot(view), options.ior))
      .mul(nl)
      .min(12000);
    material.colorNode = mix(under, reflected, fresnel).add(
      vec3(...options.sunColor).mul(specular),
    );
    const mesh = new Mesh(geometry, material);
    mesh.name = "clearwater-surface";
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    return {
      mesh,
      material,
      level,
      sunDirection,
      caustics,
      uploadRipples(): void {
        if (scope.disposed) return;
        rippleCenter.value.set(ripples.centerX, ripples.centerZ);
        if (uploadedVersion === ripples.version) return;
        const n = ripples.resolution;
        for (let z = 0; z < n; z += 1)
          for (let x = 0; x < n; x += 1) {
            const i = z * n + x;
            const west = ripples.height[z * n + Math.max(0, x - 1)] ?? 0;
            const east = ripples.height[z * n + Math.min(n - 1, x + 1)] ?? 0;
            const north = ripples.height[Math.min(n - 1, z + 1) * n + x] ?? 0;
            const south = ripples.height[Math.max(0, z - 1) * n + x] ?? 0;
            if (halves) {
              halves[i * 4] = ripples.height[i] ?? 0;
              halves[i * 4 + 1] = (east - west) / (2 * ripples.dx);
              halves[i * 4 + 2] = (north - south) / (2 * ripples.dx);
              continue;
            }
            pixels[i * 4] = DataUtils.toHalfFloat(ripples.height[i] ?? 0);
            pixels[i * 4 + 1] = DataUtils.toHalfFloat((east - west) / (2 * ripples.dx));
            pixels[i * 4 + 2] = DataUtils.toHalfFloat((north - south) / (2 * ripples.dx));
          }
        rippleTexture.needsUpdate = true;
        uploadedVersion = ripples.version;
      },
      dispose(): void {
        scope.dispose();
      },
    };
  } catch (error) {
    try {
      scope.dispose();
    } catch {
      /* Preserve the construction error. */
    }
    throw error;
  }
}
