import { headIndex } from "../indexed.js";
import { irisCentre } from "./eyes.js";
import { fibreSize, irisFibres } from "./iris-fibres.js";
import { irisPalette, paletteHeight, paletteWidth } from "./iris-palette.js";
import { scleraMaps, shellSize } from "./sclera.js";
import { pause } from "./surface.js";
export const eyeTile = 768;
const rows = 16;
export interface IEyeAtlas {
  readonly size: number;
  readonly pigment: Uint8Array;
  readonly detail?: Uint8Array;
  readonly centreMm: readonly [number, number];
  readonly irisRadiusMm: number;
  readonly bakedPupil: number;
}
interface IEyeAttachments {
  readonly pigment: Uint8Array;
  readonly detail: Uint8Array;
}
export interface ICreatorEye {
  readonly side: -1 | 1;
  readonly pattern: number;
  readonly primary?: readonly [number, number];
  readonly secondary?: readonly [number, number];
  readonly size?: number;
  readonly limbusSoftness?: number;
  readonly irisRotation?: number;
  readonly scleraRotation?: number;
  readonly colorBlend?: number;
  readonly colorBlendSoftness?: number;
  readonly structuralBlend?: boolean;
  readonly dilation?: number;
  readonly feather?: number;
  readonly saturation?: number;
  readonly shadowDetails?: number;
  readonly ringSize?: number;
  readonly ringSoftness?: number;
  readonly vascularity?: number;
  readonly vascularityCoverage?: number;
  readonly transmissionSpread?: number;
  readonly irisTint?: readonly [number, number, number];
  readonly ringTint?: readonly [number, number, number];
  readonly limbusTint?: readonly [number, number, number];
  readonly scleraTint?: readonly [number, number, number];
  readonly transmissionTint?: readonly [number, number, number];
}
const shader = /* wgsl */ `
struct Settings {
  paletteUV: vec4f, ring: vec4f, iris: vec4f, pupil: vec4f, sclera: vec4f,
  irisTint: vec4f, ringTint: vec4f, limbusTint: vec4f, scleraTint: vec4f, transmissionTint: vec4f,
  centre: vec2f,
}
struct Targets {
  @location(0) pigment: vec4f,
  @location(1) detail: vec4f,
}
@group(0) @binding(0) var<uniform> settings: Settings;
@group(0) @binding(1) var linearClamp: sampler;
@group(0) @binding(2) var linearRepeat: sampler;
@group(0) @binding(3) var palette: texture_2d<f32>;
@group(0) @binding(4) var stroma: texture_2d<f32>;
@group(0) @binding(5) var relief: texture_2d<f32>;
@group(0) @binding(6) var shell: texture_2d<f32>;
@group(0) @binding(7) var veins: texture_2d<f32>;

@vertex fn triangle(@builtin(vertex_index) id: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((id << 1u) & 2u), f32(id & 2u));
  return vec4f(2.0 * p - 1.0, 0.0, 1.0);
}
fn rotate(turn: f32) -> mat2x2f {
  let a = turn * 6.28318530718;
  return mat2x2f(vec2f(cos(a), sin(a)), vec2f(-sin(a), cos(a)));
}
fn coverage(distance: f32, size: f32, feather: f32, mid: f32) -> f32 {
  let edge = max(feather, 0.000001);
  return 1.0 - smoothstep(size - mid * edge, size + (1.0 - mid) * edge, distance);
}
fn paint(point: vec2f, detail: f32) -> vec3f {
  let delta = vec2f(0.065, -0.18);
  let a = textureSample(palette, linearClamp, point + delta).rgb;
  let b = textureSample(palette, linearClamp, point).rgb;
  let c = textureSample(palette, linearClamp, point - delta).rgb;
  return mix(mix(a, b, min(detail * 2.0, 1.0)), c, max(0.0, detail * 2.0 - 1.0));
}
@fragment fn compose(@builtin(position) pixel: vec4f) -> Targets {
  let q = (pixel.xy / 768.0 - 0.5) * 26.18 - settings.centre;
  let lengthMM = length(q);
  let axis = q / max(lengthMM, 0.00001);
  let dist = lengthMM * (0.165 / 6.04);
  let size = settings.pupil.z;
  let r = 0.5 * (1.0 - clamp((1.0 - dist / size) * settings.pupil.x, 0.0, 1.0));
  let spin = rotate(settings.ring.w);
  let p = 0.5 + spin * axis * r;
  let mask = textureSample(stroma, linearClamp, p).rgb;
  let layer = textureSample(relief, linearClamp, p).rgb;
  let a = paint(settings.paletteUV.xy, mask.r);
  let b = paint(settings.paletteUV.zw, mask.r);
  let blend = max(settings.iris.y, 0.000001);
  let amount = smoothstep(vec2f(settings.iris.x - blend), vec2f(settings.iris.x + blend), 1.0 - mask.br);
  var color = mix(mix(b, a, amount.x), mix(a, b, amount.y), settings.iris.z);
  color *= mix(vec3f(1.0), mix(vec3f(0.09, 0.075, 0.06), vec3f(1.0), mask.g), settings.iris.w);
  color = max(vec3f(0.0), mix(vec3f(dot(color, vec3f(0.3, 0.59, 0.11))), color, settings.ring.z)) * settings.irisTint.rgb;
  let edge = coverage(r, size + 1.0 - settings.ring.x, settings.ring.y, 0.5);
  color *= mix(settings.ringTint.rgb, vec3f(1.0), edge);
  let hole = max(coverage(r, 0.125, 0.02, 0.5), settings.pupil.y * coverage(r, 0.125, 0.055, 0.2));
  let shellUV = 0.5 + rotate(settings.sclera.x) * q * (0.165 / 6.04);
  var white = textureSample(shell, linearRepeat, shellUV).rgb * settings.scleraTint.rgb;
  white *= mix(vec3f(1.0), settings.transmissionTint.rgb, coverage(dist, size, settings.sclera.y, 0.0));
  let vessel = textureSample(veins, linearRepeat, shellUV).rgb;
  white *= mix(vec3f(1.0), vessel * vec3f(1.0, 0.7, 0.7), settings.sclera.z * (1.0 - coverage(dist, settings.sclera.w, 0.15, 0.5)));
  let limbus = coverage(dist, size, settings.pupil.w, 0.5);
  white *= mix(vec3f(1.0), settings.limbusTint.rgb, limbus * (1.0 - coverage(dist, size - 0.055, 0.055, 0.5)));
  let rgb = max(vec3f(0.0), mix(white, color * (1.0 - hole), limbus));
  let encoded = select(12.92 * rgb, 1.055 * pow(rgb, vec3f(1.0 / 2.4)) - 0.055, rgb >= vec3f(0.0031308));
  let strength = limbus * (1.0 - hole);
  let normal = transpose(spin) * (layer.rg * 2.0 - 1.0);
  return Targets(vec4f(encoded, 0.5 + (layer.b - 0.5) * strength),
    vec4f(0.5 + normal * strength * 0.5, 0.5, 1.0));
}
`;
async function collectEye(
  renderRows: (first: number, count: number) => Promise<IEyeAttachments>,
  yieldFrame: () => Promise<void>,
): Promise<IEyeAttachments> {
  const pigment = new Uint8Array(eyeTile * eyeTile * 4);
  const detail = new Uint8Array(pigment.length);
  for (let first = 0; first < eyeTile; first += rows) {
    const tile = await renderRows(first, rows);
    const length = rows * eyeTile * 4;
    if (tile.pigment.length !== length || tile.detail.length !== length)
      throw new RangeError("Incomplete Creator eye attachments");
    pigment.set(tile.pigment, first * eyeTile * 4);
    detail.set(tile.detail, first * eyeTile * 4);
    if (first + rows < eyeTile) await yieldFrame();
  }
  return { pigment, detail };
}
function expandRgb(input: Uint8Array): Uint8Array {
  const output = new Uint8Array((input.length / 3) * 4);
  for (let i = 0, k = 0; i < input.length; i += 3, k += 4) {
    output[k] = headIndex(input, i);
    output[k + 1] = headIndex(input, i + 1);
    output[k + 2] = headIndex(input, i + 2);
    output[k + 3] = 255;
  }
  return output;
}
/**
 * Bake Creator-compatible iris pigment and detail together using WebGPU MRT and asynchronous strip readback.
 * @requires npm i @threenative/metahuman
 * @situation prepare a textured portrait eye from one of nine Creator fibre patterns
 * @example const atlas = await bakeCreatorEye(device, { side: 1, pattern: 2 });
 */
export async function bakeCreatorEye(
  device: GPUDevice,
  options: ICreatorEye,
  yieldFrame: () => Promise<void> = pause,
): Promise<IEyeAtlas> {
  const {
    side,
    pattern,
    primary = [0.77, 0.37],
    secondary = [0.79, 0.57],
    size = 0.165,
    limbusSoftness = 0.07,
    irisRotation = 0,
    scleraRotation = 0,
    colorBlend = 0.42,
    colorBlendSoftness = 0.29,
    structuralBlend = false,
    dilation = 0.95,
    feather = 0.35,
    saturation = 1.42,
    shadowDetails = 0.84,
    ringSize = 0.716,
    ringSoftness = 0.12,
    vascularity = 0,
    vascularityCoverage = 0.2,
    transmissionSpread = 0.11,
    irisTint = [1, 1, 1],
    ringTint = [0.43, 0.42, 0.39],
    limbusTint = [0.27, 0.27, 0.28],
    scleraTint = [1, 1, 1],
    transmissionTint = [0.85, 0.86, 0.88],
  } = options;
  if (
    (side !== -1 && side !== 1) ||
    !Number.isInteger(pattern) ||
    pattern < 1 ||
    pattern > 9 ||
    size <= 0 ||
    dilation <= 0.75 ||
    [primary, secondary].some((value) => value.length !== 2) ||
    [irisTint, ringTint, limbusTint, scleraTint, transmissionTint].some(
      (value) => value.length !== 3,
    )
  )
    throw new RangeError("Invalid Creator eye settings");
  const centreMm = irisCentre(side);
  const settings = new Float32Array([
    ...primary,
    ...secondary,
    ringSize,
    ringSoftness,
    saturation,
    irisRotation,
    colorBlend,
    colorBlendSoftness,
    Number(structuralBlend),
    shadowDetails,
    dilation,
    feather,
    size,
    limbusSoftness,
    scleraRotation,
    transmissionSpread,
    vascularity,
    vascularityCoverage,
    ...irisTint,
    0,
    ...ringTint,
    0,
    ...limbusTint,
    0,
    ...scleraTint,
    0,
    ...transmissionTint,
    0,
    ...centreMm,
    0,
    0,
  ]);
  if (!settings.every(Number.isFinite)) throw new RangeError("Invalid Creator eye settings");
  const module = device.createShaderModule({ code: shader });
  const pipeline = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module, entryPoint: "triangle" },
    fragment: {
      module,
      entryPoint: "compose",
      targets: [{ format: "rgba8unorm" }, { format: "rgba8unorm" }],
    },
  });
  const fibres = await irisFibres(pattern);
  const whites = await scleraMaps();
  const resources: (GPUTexture | GPUBuffer)[] = [];
  const copyDst = 0x02;
  const copySrc = 0x01;
  const sampled = 0x04;
  const renderTarget = 0x10;
  try {
    function upload(data: Uint8Array, width: number, height: number, srgb = false): GPUTextureView {
      const map = device.createTexture({
        size: [width, height],
        usage: sampled | copyDst,
        format: srgb ? "rgba8unorm-srgb" : "rgba8unorm",
      });
      resources.push(map);
      device.queue.writeTexture(
        { texture: map },
        Uint8Array.from(data),
        { bytesPerRow: width * 4 },
        [width, height],
      );
      return map.createView();
    }
    const split = fibreSize * fibreSize * 4;
    const maps = [
      upload(irisPalette(), paletteWidth, paletteHeight, true),
      upload(fibres.subarray(0, split), fibreSize, fibreSize),
      upload(expandRgb(fibres.subarray(split)), fibreSize, fibreSize),
      upload(expandRgb(whites.base), shellSize, shellSize, true),
      upload(expandRgb(whites.veins), shellSize, shellSize, true),
    ];
    const params = device.createBuffer({ size: settings.byteLength, usage: 0x40 | 0x08 });
    resources.push(params);
    device.queue.writeBuffer(params, 0, settings);
    const clamp = device.createSampler({ minFilter: "linear", magFilter: "linear" });
    const repeat = device.createSampler({
      minFilter: "linear",
      magFilter: "linear",
      addressModeU: "repeat",
      addressModeV: "repeat",
    });
    const bind = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { resource: { buffer: params }, binding: 0 },
        ...[clamp, repeat, ...maps].map((resource, i) => ({ resource, binding: i + 1 })),
      ],
    });
    const attachments = [0, 1].map(() => {
      const texture = device.createTexture({
        size: [eyeTile, eyeTile],
        usage: renderTarget | copySrc,
        format: "rgba8unorm",
      });
      resources.push(texture);
      return texture;
    });
    const bytesPerRow = eyeTile * 4;
    const bytesPerStrip = bytesPerRow * rows;
    const readback = device.createBuffer({ size: bytesPerStrip * 2, usage: 0x01 | 0x08 });
    resources.push(readback);
    const result = await collectEye(async (first, count) => {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: attachments.map((texture) => ({
          view: texture.createView(),
          loadOp: first === 0 ? "clear" : "load",
          storeOp: "store",
          clearValue: [0, 0, 0, 0],
        })),
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bind);
      pass.setScissorRect(0, first, eyeTile, count);
      pass.draw(3);
      pass.end();
      attachments.forEach((texture, i) =>
        encoder.copyTextureToBuffer(
          { texture, origin: [0, first, 0] },
          { buffer: readback, bytesPerRow, offset: i * bytesPerStrip },
          [eyeTile, count],
        ),
      );
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(0x01);
      try {
        const mapped = new Uint8Array(readback.getMappedRange());
        return { pigment: mapped.slice(0, bytesPerStrip), detail: mapped.slice(bytesPerStrip) };
      } finally {
        readback.unmap();
      }
    }, yieldFrame);
    // Pixel row zero and texture v=0 are both the low end of the eye chart.
    return {
      size: eyeTile,
      pigment: result.pigment,
      detail: result.detail,
      centreMm,
      irisRadiusMm: (6.04 * size) / 0.165,
      bakedPupil: 1 - 0.75 / dilation,
    };
  } finally {
    for (const resource of resources) resource.destroy();
  }
}
