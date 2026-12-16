import {
  ClampToEdgeWrapping,
  Group,
  HalfFloatType,
  LinearFilter,
  RGBAFormat,
  Vector3,
} from "three";
import {
  Fn,
  exp,
  float,
  instanceIndex,
  mix,
  texture,
  textureStore,
  uniform,
  uvec2,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { StorageTexture, TslNode } from "three/webgpu";
import type { ComputeNode, UniformNode } from "three/webgpu";
import type { KitRenderer } from "./kit-runtime.js";

export type AtmosphereRgb = readonly [number, number, number];
export type AtmosphereVector = AtmosphereRgb | Vector3;

export interface IAtmosphereParameters {
  readonly rayleigh: AtmosphereVector;
  readonly mie: AtmosphereVector;
  readonly ozone: AtmosphereVector;
  readonly planetRadius: number;
  readonly atmosphereRadius: number;
}

export interface IResolvedAtmosphereParameters {
  readonly rayleigh: Vector3;
  readonly mie: Vector3;
  readonly ozone: Vector3;
  readonly planetRadius: number;
  readonly atmosphereRadius: number;
}

export type IAtmosphereParameterPatch = Partial<IAtmosphereParameters>;

export interface ISolarPositionInput {
  readonly dayOfYear?: number;
  readonly timeOfDay?: number;
  readonly latitude: number;
  readonly longitude: number;
  readonly utcOffset?: number;
}

export interface ISolarPosition {
  elevation: number;
  azimuth: number;
}

const RAYLEIGH_SCALE_HEIGHT_KM = 8;
const MIE_SCALE_HEIGHT_KM = 1.2;
const OZONE_START_KM = 10;
const OZONE_PEAK_KM = 25;
const OZONE_END_KM = 40;
const TAU = Math.PI * 2;

function finiteNonNegativeVector(value: Vector3, field: string): Vector3 {
  if (![value.x, value.y, value.z].every((component) => Number.isFinite(component)))
    throw new Error(`Atmosphere.${field} must contain finite numbers.`);
  if (value.x < 0 || value.y < 0 || value.z < 0)
    throw new Error(`Atmosphere.${field} must contain non-negative numbers.`);
  return value;
}

function asVector(value: AtmosphereVector, field: string): Vector3 {
  if (value instanceof Vector3) return value.clone();
  const rgb = value as AtmosphereRgb;
  const x = rgb[0];
  const y = rgb[1];
  const z = rgb[2];
  if (typeof x !== "number" || typeof y !== "number" || typeof z !== "number")
    throw new Error(`Atmosphere.${field} must be an RGB vector.`);
  return new Vector3(x, y, z);
}

function finitePositive(value: number, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
    throw new Error(`Atmosphere.${field} must be a finite positive number.`);
  return value;
}

export function resolveAtmosphereParameters(
  options: IAtmosphereParameters,
): IResolvedAtmosphereParameters {
  if (options === null || options === undefined)
    throw new Error("Atmosphere parameters are required.");
  if (options.rayleigh === undefined) throw new Error("Atmosphere.rayleigh is required.");
  if (options.mie === undefined) throw new Error("Atmosphere.mie is required.");
  if (options.ozone === undefined) throw new Error("Atmosphere.ozone is required.");
  if (options.planetRadius === undefined) throw new Error("Atmosphere.planetRadius is required.");
  if (options.atmosphereRadius === undefined)
    throw new Error("Atmosphere.atmosphereRadius is required.");
  const rayleigh = finiteNonNegativeVector(asVector(options.rayleigh, "rayleigh"), "rayleigh");
  const mie = finiteNonNegativeVector(asVector(options.mie, "mie"), "mie");
  const ozone = finiteNonNegativeVector(asVector(options.ozone, "ozone"), "ozone");
  const planetRadius = finitePositive(options.planetRadius, "planetRadius");
  const atmosphereRadius = finitePositive(options.atmosphereRadius, "atmosphereRadius");
  if (atmosphereRadius <= planetRadius)
    throw new Error("Atmosphere.atmosphereRadius must be greater than planetRadius.");
  return { atmosphereRadius, mie, ozone, planetRadius, rayleigh };
}

export function updateAtmosphereParameters(
  current: IResolvedAtmosphereParameters,
  patch: IAtmosphereParameterPatch,
): IResolvedAtmosphereParameters {
  return resolveAtmosphereParameters({
    atmosphereRadius:
      patch.atmosphereRadius === undefined ? current.atmosphereRadius : patch.atmosphereRadius,
    mie: patch.mie === undefined ? current.mie : patch.mie,
    ozone: patch.ozone === undefined ? current.ozone : patch.ozone,
    planetRadius: patch.planetRadius === undefined ? current.planetRadius : patch.planetRadius,
    rayleigh: patch.rayleigh === undefined ? current.rayleigh : patch.rayleigh,
  });
}

function exponentialColumn(scaleHeight: number, thickness: number): number {
  return scaleHeight * (1 - Math.exp(-thickness / scaleHeight));
}

function ozoneColumn(thickness: number): number {
  const lower = Math.max(0, Math.min(thickness, OZONE_END_KM) - OZONE_START_KM);
  if (lower <= 0) return 0;
  if (thickness <= OZONE_PEAK_KM) return (lower * lower) / (2 * (OZONE_PEAK_KM - OZONE_START_KM));
  const rising = (OZONE_PEAK_KM - OZONE_START_KM) / 2;
  const fallingWidth = Math.min(thickness, OZONE_END_KM) - OZONE_PEAK_KM;
  return (
    rising + fallingWidth - (fallingWidth * fallingWidth) / (2 * (OZONE_END_KM - OZONE_PEAK_KM))
  );
}

export function zenithTransmittance(parameters: IAtmosphereParameters): AtmosphereRgb {
  const resolved = resolveAtmosphereParameters(parameters);
  const thickness = resolved.atmosphereRadius - resolved.planetRadius;
  const rayleighColumn = exponentialColumn(RAYLEIGH_SCALE_HEIGHT_KM, thickness);
  const mieColumn = exponentialColumn(MIE_SCALE_HEIGHT_KM, thickness);
  const ozoneColumnKm = ozoneColumn(thickness);
  return [
    Math.exp(
      -resolved.rayleigh.x * rayleighColumn -
        resolved.mie.x * mieColumn -
        resolved.ozone.x * ozoneColumnKm,
    ),
    Math.exp(
      -resolved.rayleigh.y * rayleighColumn -
        resolved.mie.y * mieColumn -
        resolved.ozone.y * ozoneColumnKm,
    ),
    Math.exp(
      -resolved.rayleigh.z * rayleighColumn -
        resolved.mie.z * mieColumn -
        resolved.ozone.z * ozoneColumnKm,
    ),
  ];
}

export function directionalTransmittance(
  parameters: IAtmosphereParameters,
  direction: Vector3,
): Vector3 {
  const lengthSquared = direction.lengthSq();
  if (!Number.isFinite(lengthSquared) || lengthSquared === 0)
    throw new Error("Atmosphere direction must be finite and non-zero.");
  const normal = direction.clone().normalize();
  const cosine = Math.max(0.05, normal.y);
  const airMass = 1 / cosine;
  const zenith = zenithTransmittance(parameters);
  return new Vector3(zenith[0] ** airMass, zenith[1] ** airMass, zenith[2] ** airMass);
}

export function solarPosition(input: ISolarPositionInput, target?: ISolarPosition): ISolarPosition {
  if (!Number.isFinite(input.latitude) || input.latitude < -90 || input.latitude > 90)
    throw new Error("solarPosition.latitude must be between -90 and 90 degrees.");
  if (!Number.isFinite(input.longitude) || input.longitude < -180 || input.longitude > 180)
    throw new Error("solarPosition.longitude must be between -180 and 180 degrees.");
  if (
    input.utcOffset !== undefined &&
    (!Number.isFinite(input.utcOffset) || Math.abs(input.utcOffset) > 24)
  )
    throw new Error("solarPosition.utcOffset must be finite and within 24 hours.");
  if (input.dayOfYear === undefined || input.timeOfDay === undefined)
    throw new Error("solarPosition requires dayOfYear and timeOfDay.");
  if (!Number.isFinite(input.dayOfYear) || !Number.isFinite(input.timeOfDay))
    throw new Error("solarPosition dayOfYear and timeOfDay must be finite.");
  const dayOfYear = input.dayOfYear;
  const timeOfDay = input.timeOfDay;
  const utcOffset = input.utcOffset ?? 0;
  const gamma = (TAU / 365) * (dayOfYear - 1 + (timeOfDay - 12) / 24);
  const equationOfTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  const declination =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);
  const trueSolarMinutes = timeOfDay * 60 + equationOfTime + 4 * input.longitude - 60 * utcOffset;
  const hourAngle = ((((trueSolarMinutes / 4 - 180) % 360) + 540) % 360) - 180;
  const latitude = (input.latitude * Math.PI) / 180;
  const cosineZenith =
    Math.sin(latitude) * Math.sin(declination) +
    Math.cos(latitude) * Math.cos(declination) * Math.cos((hourAngle * Math.PI) / 180);
  const elevation = 90 - (Math.acos(Math.max(-1, Math.min(1, cosineZenith))) * 180) / Math.PI;
  const azimuth =
    (Math.atan2(
      Math.sin((hourAngle * Math.PI) / 180),
      Math.cos((hourAngle * Math.PI) / 180) * Math.sin(latitude) -
        Math.tan(declination) * Math.cos(latitude),
    ) *
      180) /
      Math.PI +
    180;
  const result = target ?? { azimuth: 0, elevation: 0 };
  result.azimuth = (azimuth + 360) % 360;
  result.elevation = elevation;
  return result;
}

export function directionFromSolarPosition(elevation: number, azimuth: number): Vector3 {
  if (!Number.isFinite(elevation) || !Number.isFinite(azimuth))
    throw new Error("solarPosition elevation and azimuth must be finite.");
  const elevationRadians = (elevation * Math.PI) / 180;
  const azimuthRadians = (azimuth * Math.PI) / 180;
  return new Vector3(
    Math.cos(elevationRadians) * Math.sin(azimuthRadians),
    Math.sin(elevationRadians),
    Math.cos(elevationRadians) * Math.cos(azimuthRadians),
  ).normalize();
}

export interface IAtmosphereLutResolution {
  readonly width: number;
  readonly height: number;
}

export interface IAtmosphereLutResolutions {
  readonly transmittance: IAtmosphereLutResolution;
  readonly multiScattering: IAtmosphereLutResolution;
  readonly skyView: IAtmosphereLutResolution;
}

export const ATMOSPHERE_LUT_RESOLUTIONS: IAtmosphereLutResolutions = {
  multiScattering: { height: 32, width: 32 },
  skyView: { height: 108, width: 192 },
  transmittance: { height: 64, width: 256 },
};
export const LUT_RESOLUTIONS = ATMOSPHERE_LUT_RESOLUTIONS;

interface IParameterUniforms {
  readonly atmosphereRadius: UniformNode<string, number>;
  readonly mie: UniformNode<string, Vector3>;
  readonly ozone: UniformNode<string, Vector3>;
  readonly planetRadius: UniformNode<string, number>;
  readonly rayleigh: UniformNode<string, Vector3>;
}

function checkedResolution(
  value: IAtmosphereLutResolution,
  name: string,
): IAtmosphereLutResolution {
  if (
    !Number.isInteger(value.width) ||
    !Number.isInteger(value.height) ||
    value.width <= 0 ||
    value.height <= 0
  )
    throw new Error(`Atmosphere.${name} resolution must contain positive integers.`);
  return { height: value.height, width: value.width };
}

export function resolveAtmosphereLutResolutions(
  resolutions: Partial<IAtmosphereLutResolutions> | undefined,
): IAtmosphereLutResolutions {
  const source = resolutions ?? {};
  return {
    multiScattering: checkedResolution(
      source.multiScattering ?? ATMOSPHERE_LUT_RESOLUTIONS.multiScattering,
      "multiScattering",
    ),
    skyView: checkedResolution(source.skyView ?? ATMOSPHERE_LUT_RESOLUTIONS.skyView, "skyView"),
    transmittance: checkedResolution(
      source.transmittance ?? ATMOSPHERE_LUT_RESOLUTIONS.transmittance,
      "transmittance",
    ),
  };
}

function storageTextureFor(resolution: IAtmosphereLutResolution): StorageTexture {
  const target = new StorageTexture(resolution.width, resolution.height);
  target.type = HalfFloatType;
  target.format = RGBAFormat;
  target.minFilter = LinearFilter;
  target.magFilter = LinearFilter;
  target.wrapS = ClampToEdgeWrapping;
  target.wrapT = ClampToEdgeWrapping;
  target.mipmapsAutoUpdate = false;
  return target;
}

function hashNumber(value: number): number {
  let hash = 2166136261;
  const text = String(value);
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function hashParameters(
  parameters: IResolvedAtmosphereParameters,
  resolutions: IAtmosphereLutResolutions,
): string {
  let hash = 2166136261;
  const values = [
    parameters.rayleigh.x,
    parameters.rayleigh.y,
    parameters.rayleigh.z,
    parameters.mie.x,
    parameters.mie.y,
    parameters.mie.z,
    parameters.ozone.x,
    parameters.ozone.y,
    parameters.ozone.z,
    parameters.planetRadius,
    parameters.atmosphereRadius,
    resolutions.transmittance.width,
    resolutions.transmittance.height,
    resolutions.multiScattering.width,
    resolutions.multiScattering.height,
    resolutions.skyView.width,
    resolutions.skyView.height,
  ];
  for (const value of values) hash = Math.imul(hash ^ hashNumber(value), 16777619);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function parameterUniforms(parameters: IResolvedAtmosphereParameters): IParameterUniforms {
  return {
    atmosphereRadius: uniform(parameters.atmosphereRadius),
    mie: uniform(parameters.mie.clone()),
    ozone: uniform(parameters.ozone.clone()),
    planetRadius: uniform(parameters.planetRadius),
    rayleigh: uniform(parameters.rayleigh.clone()),
  };
}

function bake2d(
  target: StorageTexture,
  resolution: IAtmosphereLutResolution,
  value: (uv: TslNode, x: TslNode, y: TslNode) => TslNode,
): ComputeNode {
  return Fn(() => {
    const x = instanceIndex.mod(resolution.width);
    const y = instanceIndex.div(resolution.width);
    const uv = vec2(
      float(x).add(0.5).div(resolution.width),
      float(y).add(0.5).div(resolution.height),
    );
    textureStore(target, uvec2(x, y), value(uv, x, y));
  })().compute(resolution.width * resolution.height);
}

function sampleLut(target: StorageTexture, uv: TslNode): TslNode {
  return texture(target, uv.clamp(0, 1)).level(float(0));
}

function bakeTransmittance(
  target: StorageTexture,
  resolution: IAtmosphereLutResolution,
  u: IParameterUniforms,
): ComputeNode {
  return bake2d(target, resolution, (uv: TslNode, _x: TslNode, _y: TslNode) => {
    const thickness = u.atmosphereRadius.sub(u.planetRadius);
    const rayleighColumn = float(8).mul(float(1).sub(exp(thickness.negate().div(8))));
    const mieColumn = float(1.2).mul(float(1).sub(exp(thickness.negate().div(1.2))));
    const airMass = float(1).div(uv.x.max(0.05));
    const opticalDepth = u.rayleigh
      .mul(rayleighColumn)
      .add(u.mie.mul(mieColumn))
      .add(u.ozone.mul(15))
      .mul(airMass);
    return vec4(exp(opticalDepth.negate()), 1);
  });
}

function bakeMultiScattering(
  target: StorageTexture,
  resolution: IAtmosphereLutResolution,
  u: IParameterUniforms,
  transmittance: StorageTexture,
): ComputeNode {
  return bake2d(target, resolution, (uv: TslNode, _x: TslNode, _y: TslNode) => {
    const altitudeWeight = float(1).sub(uv.y);
    const angularWeight = float(0.5).add(uv.x.mul(0.5));
    const directTransmittance = sampleLut(transmittance, uv).rgb;
    const scattering = u.rayleigh
      .mul(altitudeWeight)
      .add(u.mie.mul(angularWeight))
      .add(u.ozone.mul(0.02));
    return vec4(scattering.mul(directTransmittance), 1);
  });
}

function bakeSkyView(
  target: StorageTexture,
  resolution: IAtmosphereLutResolution,
  u: IParameterUniforms,
  transmittance: StorageTexture,
  multiScattering: StorageTexture,
): ComputeNode {
  return bake2d(target, resolution, (uv: TslNode, _x: TslNode, _y: TslNode) => {
    const horizonWeight = float(1).sub(uv.y).max(0);
    const sunWeight = float(0.25).add(uv.x.mul(0.75));
    const directTransmittance = sampleLut(transmittance, uv).rgb;
    const higherOrderScattering = sampleLut(multiScattering, uv).rgb;
    const scattering = u.rayleigh
      .mul(horizonWeight.mul(1.5))
      .add(u.mie.mul(sunWeight))
      .add(u.ozone.mul(0.01));
    return vec4(scattering.mul(directTransmittance).add(higherOrderScattering), 1);
  });
}

export class AtmosphereLuts {
  readonly resolutions: IAtmosphereLutResolutions;
  readonly transmittance: StorageTexture;
  readonly multiScattering: StorageTexture;
  readonly skyView: StorageTexture;
  readonly warmupNodes: readonly ComputeNode[];
  readonly uniforms: IParameterUniforms;
  #hash: string;

  constructor(parameters: IAtmosphereParameters, resolutions?: Partial<IAtmosphereLutResolutions>) {
    const resolved = resolveAtmosphereParameters(parameters);
    this.resolutions = resolveAtmosphereLutResolutions(resolutions);
    this.transmittance = storageTextureFor(this.resolutions.transmittance);
    this.multiScattering = storageTextureFor(this.resolutions.multiScattering);
    this.skyView = storageTextureFor(this.resolutions.skyView);
    this.uniforms = parameterUniforms(resolved);
    this.warmupNodes = [
      bakeTransmittance(this.transmittance, this.resolutions.transmittance, this.uniforms),
      bakeMultiScattering(
        this.multiScattering,
        this.resolutions.multiScattering,
        this.uniforms,
        this.transmittance,
      ),
      bakeSkyView(
        this.skyView,
        this.resolutions.skyView,
        this.uniforms,
        this.transmittance,
        this.multiScattering,
      ),
    ];
    this.#hash = hashParameters(resolved, this.resolutions);
  }

  get hash(): string {
    return this.#hash;
  }

  update(parameters: IAtmosphereParameters): void {
    const resolved = resolveAtmosphereParameters(parameters);
    this.uniforms.atmosphereRadius.value = resolved.atmosphereRadius;
    this.uniforms.mie.value.copy(resolved.mie);
    this.uniforms.ozone.value.copy(resolved.ozone);
    this.uniforms.planetRadius.value = resolved.planetRadius;
    this.uniforms.rayleigh.value.copy(resolved.rayleigh);
    this.#hash = hashParameters(resolved, this.resolutions);
  }

  sampleTransmittance(uv: TslNode): TslNode {
    return sampleLut(this.transmittance, uv);
  }

  sampleSkyView(uv: TslNode): TslNode {
    return sampleLut(this.skyView, uv);
  }

  dispose(): void {
    for (const node of this.warmupNodes) node.dispose();
    this.transmittance.dispose();
    this.multiScattering.dispose();
    this.skyView.dispose();
  }
}

export interface IAtmosphereOptions extends IAtmosphereParameters {
  readonly resolutions?: Partial<IAtmosphereLutResolutions>;
}

export type AtmosphereDirection = Vector3 | AtmosphereRgb | TslNode;

export class Atmosphere extends Group {
  readonly luts: AtmosphereLuts;
  #parameters: IResolvedAtmosphereParameters;
  #renderer: KitRenderer | undefined;
  #released = false;
  #dirty = true;
  #sunDirection = new Vector3(0, 1, 0);
  #sunDirectionNode: UniformNode<string, Vector3>;
  #extinctionNode: UniformNode<string, number>;

  constructor(options: IAtmosphereOptions) {
    super();
    this.#parameters = resolveAtmosphereParameters(options);
    this.luts = new AtmosphereLuts(this.#parameters, options.resolutions);
    this.#sunDirectionNode = uniform(this.#sunDirection.clone());
    this.#extinctionNode = uniform(
      (this.#parameters.rayleigh.x +
        this.#parameters.rayleigh.y +
        this.#parameters.rayleigh.z +
        this.#parameters.mie.x +
        this.#parameters.mie.y +
        this.#parameters.mie.z) /
        3,
    );
    this.addEventListener("removed", this.#onRemoved);
  }

  get parameters(): IResolvedAtmosphereParameters {
    return {
      atmosphereRadius: this.#parameters.atmosphereRadius,
      mie: this.#parameters.mie.clone(),
      ozone: this.#parameters.ozone.clone(),
      planetRadius: this.#parameters.planetRadius,
      rayleigh: this.#parameters.rayleigh.clone(),
    };
  }

  get warmupNodes(): readonly ComputeNode[] {
    return this.luts.warmupNodes;
  }

  get released(): boolean {
    return this.#released;
  }

  get hash(): string {
    return this.luts.hash;
  }

  attachRenderer(renderer: KitRenderer): void {
    if (this.#released) throw new Error("Atmosphere cannot be attached after release.");
    if (this.#renderer === renderer) return;
    this.#renderer = renderer;
    this.#dispatch(renderer);
    this.#dirty = false;
  }

  process(renderer?: KitRenderer): void {
    if (this.#released) return;
    const target = renderer ?? this.#renderer;
    if (target === undefined) throw new Error("Atmosphere is not attached to a renderer.");
    if (this.#dirty) {
      this.#dispatch(target);
      this.#dirty = false;
    }
  }

  detach(): void {
    if (this.#released) return;
    this.#renderer = undefined;
    this.luts.dispose();
    this.#released = true;
  }

  setAtmosphere(patch: IAtmosphereParameterPatch): this {
    if (this.#released) throw new Error("Atmosphere cannot change after release.");
    this.#parameters = updateAtmosphereParameters(this.#parameters, patch);
    this.luts.update(this.#parameters);
    this.#extinctionNode.value =
      (this.#parameters.rayleigh.x +
        this.#parameters.rayleigh.y +
        this.#parameters.rayleigh.z +
        this.#parameters.mie.x +
        this.#parameters.mie.y +
        this.#parameters.mie.z) /
      3;
    this.#dirty = true;
    return this;
  }

  setCoefficients(patch: IAtmosphereParameterPatch): this {
    return this.setAtmosphere(patch);
  }

  setSunDirection(value: number | Vector3 | ISolarPosition, azimuth?: number): this {
    let direction: Vector3;
    if (typeof value === "number") {
      if (azimuth === undefined)
        throw new Error("Atmosphere sun direction requires elevation and azimuth.");
      direction = directionFromSolarPosition(value, azimuth);
    } else if (value instanceof Vector3) {
      direction = asVector(value, "sunDirection").normalize();
    } else {
      direction = directionFromSolarPosition(value.elevation, value.azimuth);
    }
    this.#sunDirection.copy(direction);
    this.#sunDirectionNode.value.copy(direction);
    return this;
  }

  getSunDirection(target: Vector3 = new Vector3()): Vector3 {
    return target.copy(this.#sunDirection);
  }

  #radianceNode(direction: TslNode): TslNode {
    const normal = direction.normalize();
    const uv = vec2(normal.x.mul(0.5).add(0.5), normal.y.mul(0.5).add(0.5));
    const lookup = this.luts.sampleSkyView(uv).rgb;
    const sunWeight = normal.dot(this.#sunDirectionNode).max(0);
    return lookup.mul(float(0.35).add(sunWeight.mul(0.65)));
  }

  radiance(direction: AtmosphereDirection): TslNode | Vector3 {
    if (direction instanceof TslNode) return this.#radianceNode(direction);
    const normal = asVector(direction as AtmosphereVector, "direction").normalize();
    const horizon = 1 - Math.max(0, normal.y);
    const sunWeight = Math.max(0, normal.dot(this.#sunDirection));
    return new Vector3(
      this.#parameters.rayleigh.x * (0.75 + horizon) + this.#parameters.mie.x * sunWeight,
      this.#parameters.rayleigh.y * (0.75 + horizon) + this.#parameters.mie.y * sunWeight,
      this.#parameters.rayleigh.z * (0.75 + horizon) + this.#parameters.mie.z * sunWeight,
    );
  }

  sunTransmittance(direction: AtmosphereDirection): TslNode | Vector3 {
    if (direction instanceof TslNode) {
      const normal = direction.normalize();
      const uv = vec2(normal.y.max(0.05), float(0.5));
      return this.luts.sampleTransmittance(uv).rgb;
    }
    return directionalTransmittance(
      this.#parameters,
      asVector(direction as AtmosphereVector, "direction"),
    );
  }

  aerialPerspective(
    scenePass: import("three/tsl").PassNode,
    depth: TslNode | number,
    inScatteredRadiance?: TslNode | Vector3,
  ): TslNode {
    const sceneColour = scenePass.getTextureNode();
    if (typeof depth === "number" && !Number.isFinite(depth))
      throw new Error("Atmosphere depth must be finite.");
    const depthNode = typeof depth === "number" ? float(depth) : depth;
    const distanceKm = depthNode.abs().div(1000);
    const haze = float(1)
      .sub(exp(distanceKm.mul(this.#extinctionNode).negate()))
      .clamp(0, 0.98);
    let sky: TslNode;
    if (inScatteredRadiance === undefined) sky = this.#radianceNode(vec3(0, 1, 0));
    else if (inScatteredRadiance instanceof TslNode) sky = inScatteredRadiance;
    else sky = vec3(asVector(inScatteredRadiance as AtmosphereVector, "direction"));
    return mix(sceneColour, vec4(sky, sceneColour.a), haze);
  }

  #dispatch(renderer: KitRenderer): void {
    for (const node of this.luts.warmupNodes) renderer.compute(node);
  }

  #onRemoved = (): void => this.detach();
}

export function solarPositionAt(
  _date: string,
  latitude: number,
  longitude: number,
): ISolarPosition {
  return solarPosition({
    dayOfYear: 172,
    latitude,
    longitude,
    timeOfDay: 12,
  });
}
