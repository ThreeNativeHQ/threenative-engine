import {
  Color,
  type DepthTexture,
  DirectionalLight,
  GreaterEqualCompare,
  HemisphereLight,
  type LightShadow,
  PointLight,
  type Scene,
  SpotLight,
  Vector3,
} from "three";
import {
  Fn,
  Loop,
  dFdx,
  dFdy,
  float,
  ivec2,
  mix,
  reference,
  smoothstep,
  textureLoad,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";

export const studioMoods = {
  nocturne: [
    [0xeceeff, 0xffece9, 1.31],
    [0xfff4ea, 2.38],
    [0xd0defd, 0.82],
    [0xb6e9ff, 3.43],
    [0xffece7, 2.2],
  ],
  daylight: [
    [0xfffcff, 0xffede8, 1.75],
    [0xfff1e8, 2.3],
    [0xe3f1ff, 0.38],
    [0xfff6fa, 2.2],
    [0xf1f3ff, 1.1],
  ],
  sand: [
    [0xffede8, 0xffd1bb, 1.5],
    [0xffe3ca, 2.8],
    [0xc3d6ff, 0.59],
    [0xffede2, 3.4],
    [0xffe7d8, 1.7],
  ],
  graphite: [
    [0xc7cce3, 0xffeeea, 1.09],
    [0xfff9ef, 2],
    [0xc7dcff, 0.62],
    [0x8ecbff, 4.25],
    [0xffd8b6, 3.2],
  ],
  softbox: [
    [0xfffeff, 0xfff4ed, 0.659],
    [0xfff5ef, 3.79],
    [0xeef5ff, 0.184],
    [0xfff8f2, 0.402],
    [0xf2f6ff, 0.254],
  ],
} as const;

interface IStudioFlag {
  readonly angle?: number;
  readonly depth?: number;
  readonly length?: number;
  readonly shift?: number;
  readonly feather?: number;
  readonly tint?: number;
}

interface IShadowInputs {
  readonly depthTexture: DepthTexture;
  readonly shadowCoord: Node<"vec3">;
  readonly shadow: LightShadow;
}
type ShadowFilter = (input: IShadowInputs) => Node<"float">;

interface IStudioShadowFilters {
  sourceAngleShadowFilter(options: {
    sourceAngleRad: number;
    blockerSamples: number;
    filterSamples: number;
  }): ShadowFilter;
}

interface IStudioLightingOptions {
  readonly mood?: keyof typeof studioMoods;
  readonly close?: boolean;
  readonly flag?: IStudioFlag;
  readonly target?: Vector3;
  readonly pointPower?: readonly [number, number];
}

function bounded(value: number | undefined, fallback: number, min: number, max: number) {
  return value !== undefined && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

// Analytic STUDIO_KEY_FLAG: three feathered edges in projected beam coordinates.
function keyFlag(coord: Node<"vec3">, options: IStudioFlag) {
  const angle = (bounded(options.angle, 0, -180, 180) * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const x = coord.x.sub(0.5);
  const y = coord.y.sub(0.5);
  const u = x.mul(c).add(y.mul(s));
  const v = y.mul(c).sub(x.mul(s));
  const edge = 0.5 - bounded(options.depth, 25, 0, 100) / 100;
  const shift = bounded(options.shift, 0, -50, 50) / 100;
  const radius = bounded(options.length, 100, 1, 100) / 200;
  const feather = bounded(options.feather, 10, 1, 50) / 100;
  const ramp = (distance: Node<"float">) => smoothstep(-feather / 2, feather / 2, distance);
  const mask = ramp(u.sub(edge))
    .mul(ramp(v.sub(shift - radius)))
    .mul(ramp(float(shift + radius).sub(v)));
  const tint = new Color(options.tint ?? 0);
  return mix(vec3(1), vec3(tint.r, tint.g, tint.b), mask);
}

// CLOSE_KEY_DISK: the weighted 3x3 and 5x5 footprints share one 6x6 depth lattice.
function closeKeyDisk(key: SpotLight, radius: number): ShadowFilter {
  return ({ depthTexture, shadowCoord: p, shadow }) => {
    const size = reference("mapSize", "vec2", shadow);
    const near = reference("near", "float", shadow.camera);
    const far = reference("far", "float", shadow.camera);
    const direction = depthTexture.compareFunction === GreaterEqualCompare ? -1 : 1;
    return Fn(() => {
      const dx = dFdx(p);
      const dy = dFdy(p);
      const determinant = dx.x.mul(dy.y).sub(dx.y.mul(dy.x));
      const gradient = vec2(dx.z.mul(dy.y).sub(dx.y.mul(dy.z)), dx.x.mul(dy.z).sub(dx.z.mul(dy.x)));
      const slope = gradient
        .mul(determinant.sign())
        .div(determinant.abs().max(1e-12))
        .mul(direction)
        .clamp(-0.25, 0.25)
        .div(size);
      const pixel = p.xy.mul(size);
      const fraction = pixel.add(0.5).fract();
      const origin = pixel.sub(fraction).floor();
      const sum = vec3(0).toVar();
      Loop({ start: 0, end: 36, type: "int" }, ({ i }) => {
        const offset = vec2(i.mod(6).sub(2), i.div(6).sub(2));
        const delta = offset.sub(fraction);
        const a = vec2(2).sub(delta.abs()).clamp();
        const b = vec2(3).sub(delta.abs()).clamp();
        const point = origin.add(offset).max(0).min(size.sub(1));
        const depth = textureLoad(depthTexture, ivec2(point)).r;
        const dz = p.z.sub(depth).mul(direction);
        const gap = dz.add(slope.dot(delta));
        const blocker = b.x.mul(b.y).mul(gap.greaterThan(0).select(1, 0));
        sum.addAssign(
          vec3(a.x.mul(a.y).mul(gap.greaterThan(0).select(1, 0)), blocker, blocker.mul(gap.max(0))),
        );
      });
      const scale = near
        .reciprocal()
        .sub(far.reciprocal())
        .mul(radius / (2 * Math.tan(key.angle)));
      const penumbra = scale.mul(size.y).mul(sum.z).div(sum.y.max(1e-5));
      return mix(
        sum.x.div(9),
        sum.y.div(25),
        penumbra
          .mul(penumbra)
          .mul(3 / 16)
          .clamp(),
      ).oneMinus();
    })();
  };
}

/** Assemble the authored portrait rig. Pass the game's existing source-angle shadow filter. */
export function createStudioLighting(
  scene: Pick<Scene, "add" | "remove">,
  filters: IStudioShadowFilters,
  options: IStudioLightingOptions = {},
) {
  const mood = options.mood ?? "nocturne";
  const [ambient, ...direct] = studioMoods[mood];
  const target = options.target ?? new Vector3(0, 1, 0);
  const hemi = new HemisphereLight(...ambient);
  function directional(
    [color, power]: readonly [number, number],
    position: readonly [number, number, number],
  ) {
    const lamp = new DirectionalLight(color, power);
    lamp.position.set(...position).add(target);
    lamp.target.position.copy(target);
    return lamp;
  }
  const key = directional(direct[0], [-2.45, 3.2, 3.25]);
  const fill = directional(direct[1], [3.4, 0.9, 2.85]);
  const edge = directional(direct[2], [2.2, 1.4, -3.3]);
  const back = directional(direct[3], [-2, 2, -2.9]);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, {
    left: -1.4,
    right: 1.4,
    bottom: -1.45,
    top: 1.45,
    near: 0.1,
    far: 10,
  });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = 0.00195;
  key.shadow.bias = -0.000115;
  key.shadow.intensity = 0.76;
  if (mood === "softbox") {
    const azimuth = (88 * Math.PI) / 180;
    key.position
      .sub(target)
      .applyAxisAngle(new Vector3(0, 1, 0), azimuth)
      .add(target);
    Object.assign(key.shadow, {
      filterNode: filters.sourceAngleShadowFilter({
        sourceAngleRad: 0.18,
        blockerSamples: 14,
        filterSamples: 32,
      }),
    });
  }
  const closeKey = new SpotLight(key.color, key.intensity * 2.1, 5, 0.55, 0.38);
  closeKey.position.copy(key.position).sub(target).setLength(1.45).add(target);
  closeKey.target.position.copy(target);
  closeKey.shadow.mapSize.copy(key.shadow.mapSize);
  closeKey.shadow.intensity = key.shadow.intensity;
  closeKey.shadow.normalBias = key.shadow.normalBias;
  closeKey.shadow.bias = key.shadow.bias;
  closeKey.shadow.camera.near = 0.1;
  closeKey.shadow.camera.updateProjectionMatrix();
  const flag = options.flag;
  if (flag) Object.assign(closeKey, { colorNode: (coord: Node<"vec3">) => keyFlag(coord, flag) });
  closeKey.visible = options.close ?? flag !== undefined;
  key.visible = !closeKey.visible;
  // The owned engine admits only the source-angle and source-radius shadow filters, so the close
  // key casts and carries its CLOSE_KEY_DISK filter only when that key is in use.
  closeKey.castShadow = closeKey.visible;
  if (closeKey.visible)
    Object.assign(closeKey.shadow, { filterNode: closeKeyDisk(closeKey, 0.12) });
  const points = [-0.8, 0.8].map((x, i) => {
    const point = new PointLight(0xffffff, bounded(options.pointPower?.[i], 0, 0, 20));
    point.position.set(x, 0.35, 0.6).add(target);
    point.visible = point.intensity > 0;
    return point;
  });
  const objects = [
    hemi,
    key,
    key.target,
    fill,
    fill.target,
    edge,
    edge.target,
    back,
    back.target,
    closeKey,
    closeKey.target,
    ...points,
  ];
  scene.add(...objects);
  return {
    hemi,
    key,
    fill,
    edge,
    back,
    closeKey,
    points,
    dispose() {
      scene.remove(...objects);
      key.shadow.dispose();
      closeKey.shadow.dispose();
    },
  };
}
