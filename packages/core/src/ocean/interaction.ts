import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat, Vector2 } from "three";
import { float, texture, uniform } from "three/tsl";
import type { Node } from "three/webgpu";
import { type IRippleFieldOptions, RippleField } from "../ripple-field.js";

/** Endpoint-aligned height, X/Z derivatives and foam for a RippleField. */
export function createRippleMap(ripples: RippleField) {
  const rippleCenter = uniform(new Vector2(ripples.centerX, ripples.centerZ));
  const pixels = new Uint16Array(ripples.resolution * ripples.resolution * 4);
  const Half = Reflect.get(globalThis, "Float16Array") as
    | (new (
        buffer: ArrayBuffer,
      ) => { [index: number]: number })
    | undefined;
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
  return {
    rippleAt,
    dispose: () => rippleTexture.dispose(),
    upload() {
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
          const height = ripples.height[i] ?? 0;
          const foam = ripples.foam[i] ?? 0;
          if (halves) {
            halves[i * 4] = height;
            halves[i * 4 + 1] = (east - west) / (2 * ripples.dx);
            halves[i * 4 + 2] = (north - south) / (2 * ripples.dx);
            halves[i * 4 + 3] = foam;
            continue;
          }
          pixels[i * 4 + 3] = DataUtils.toHalfFloat(foam);
          pixels[i * 4] = DataUtils.toHalfFloat(height);
          pixels[i * 4 + 1] = DataUtils.toHalfFloat((east - west) / (2 * ripples.dx));
          pixels[i * 4 + 2] = DataUtils.toHalfFloat((north - south) / (2 * ripples.dx));
        }
      rippleTexture.needsUpdate = true;
      uploadedVersion = ripples.version;
    },
  };
}

export interface IOceanPhysicsOptions {
  readonly enabled: boolean;
  readonly buoyancy?: boolean;
  readonly drag?: boolean;
  readonly wakes?: boolean;
  readonly impactSplashes?: boolean;
  readonly twoWayInteraction?: boolean;
  readonly simulationRadius?: number;
  readonly ripple?: Partial<Omit<IRippleFieldOptions, "size">>;
}

/** Local, moving FluidForce3D field. Readback supplies the underlying ocean, never a guessed plane. */
export class OceanPhysics {
  readonly ripples: RippleField;
  readonly map: ReturnType<typeof createRippleMap>;
  readonly buoyancy: boolean;
  readonly dragEnabled: boolean;
  readonly twoWayInteraction: boolean;
  onImpact?: (x: number, y: number, z: number, speed: number, radius: number) => void;
  #disposed = false;
  constructor(
    readonly options: IOceanPhysicsOptions,
    public surface: (x: number, z: number) => number | undefined,
  ) {
    this.buoyancy = options.buoyancy ?? true;
    this.dragEnabled = options.drag ?? true;
    this.twoWayInteraction = options.twoWayInteraction ?? true;
    this.ripples = new RippleField({
      resolution: 128,
      speed: 4,
      damping: 1.6,
      foamHalfLife: 1.6,
      ...options.ripple,
      size: 2 * (options.simulationRadius ?? 30),
    });
    this.map = createRippleMap(this.ripples);
  }
  sample(x: number, z: number) {
    const r = this.ripples;
    if (this.#disposed || Math.hypot(x - r.centerX, z - r.centerZ) > r.size / 2) return;
    const base = this.surface(x, z);
    if (base === undefined) return;
    return { height: base + r.surfaceOffset(x, z), velocity: r.flowAt(x, z) };
  }
  interact(
    x: number,
    z: number,
    radius: number,
    previous: number,
    fraction: number,
    v: { x: number; y: number; z: number },
    dt: number,
  ) {
    if (!dt || this.#disposed || !this.twoWayInteraction) return;
    const r = this.ripples;
    const width = Math.max(2 * r.dx, radius);
    // Spread sub-cell hull points without increasing their displaced volume.
    const scale = 2 * width * (radius / width) ** 3;
    if (previous !== fraction) r.displace(x, z, width, previous * scale, fraction * scale);
    if (this.options.impactSplashes !== false && !previous && fraction && v.y < -1) {
      const y = this.surface(x, z);
      if (y !== undefined) this.onImpact?.(x, y, z, -v.y, radius);
      r.impulse(x, z, width * 2, -Math.min(0.3, -v.y * radius * 0.06), 1);
    }
    if (this.options.wakes !== false && fraction > 0 && fraction < 1) {
      const distance = Math.hypot(v.x, v.z) * dt;
      if (distance > 0)
        r.impulse(x, z, width, -distance * radius * 0.07, Math.min(1, distance * 0.8));
    }
  }
  dispose() {
    this.#disposed = true;
    this.onImpact = undefined;
    this.surface = () => undefined;
    this.map.dispose();
  }
}
