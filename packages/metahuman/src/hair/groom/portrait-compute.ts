import { N } from "../curves.js";
import {
  type IPortraitPose,
  maxFan,
  maxSlip,
  portraitKeyframe,
  validatePortraitPose,
} from "./portrait-pose.js";

const workgroupLocks = 4;
const copySource = 0x01;
const copyDestination = 0x08;
const uniform = 0x40;
const storage = 0x80;
const textureBinding = 0x04;
const storageBinding = 0x08;

const shader = /* wgsl */ `
struct Params {
  origin: vec3f,
  stride: u32,
  step: vec3f,
  key: u32,
  nextKey: u32,
  fraction: f32,
}

struct Sample {
  position: vec3f,
  rotation: vec4i,
  shear: vec2f,
}

@group(0) @binding(0) var<storage, read> packed: array<u32>;
@group(0) @binding(1) var<uniform> params: Params;
@group(0) @binding(2) var palette: texture_storage_2d<rgba32float, write>;

fn unpack(word: u32) -> vec2u {
  return vec2u(word & 65535u, word >> 16u);
}

fn readSample(stations: u32, sampleIndex: u32) -> Sample {
  let at = stations + 4u * sampleIndex;
  let position = vec4u(unpack(packed[at]), unpack(packed[at + 1u]));
  let rotation = vec4u(unpack(packed[at + 2u]), unpack(packed[at + 3u]));
  let fan = f32(position.w & 255u) * (${maxFan} / 255.0);
  let slip = (f32(position.w >> 8u) - 128.0) * (${maxSlip} / 127.0);
  return Sample(
    params.origin + vec3f(position.xyz) * params.step,
    2 * vec4i(rotation) - vec4i(65535),
    vec2f(fan, slip),
  );
}

fn opposite(a: vec4i, b: vec4i, alignment: f32) -> bool {
  if (abs(alignment) > 0.25) {
    return alignment < 0.0;
  }
  // Near a hemisphere tie, the final integer dot fits i32. Wrapping products cancel exactly.
  let products = a * b;
  return products.x + products.y + products.z + products.w < 0;
}

@compute @workgroup_size(${N}, ${workgroupLocks})
fn UHP_WRITE_PALETTE(@builtin(global_invocation_id) id: vec3u) {
  let locks = textureDimensions(palette).y;
  if (id.y >= locks) { return; }
  let entry = packed[id.y * ${N}u + id.x];
  let base = entry >> 1u;
  let stride = (entry & 1u) * params.stride;
  let first = readSample(locks * ${N}u, base + stride * params.key);
  var position = first.position;
  var q = normalize(vec4f(first.rotation));
  var shear = first.shear;
  if (stride != 0u && params.fraction > 0.0) {
    let second = readSample(locks * ${N}u, base + stride * params.nextKey);
    let q1 = normalize(vec4f(second.rotation));
    let flip = opposite(first.rotation, second.rotation, dot(q, q1));
    q = normalize(mix(q, select(q1, -q1, flip), params.fraction));
    position = mix(position, second.position, params.fraction);
    shear = mix(shear, second.shear, params.fraction);
  }
  let n = vec3f(1.0 - 2.0 * (q.y * q.y + q.z * q.z),
                2.0 * (q.x * q.y + q.z * q.w),
                2.0 * (q.x * q.z - q.y * q.w));
  let b = vec3f(2.0 * (q.x * q.y - q.z * q.w),
                1.0 - 2.0 * (q.x * q.x + q.z * q.z),
                2.0 * (q.y * q.z + q.x * q.w));
  let t = cross(n, b);
  let width = n * (1.0 + shear.x) + t * shear.y;
  let texel = vec2i(i32(id.x) * 3, i32(id.y));
  textureStore(palette, texel, vec4f(width, position.x));
  textureStore(palette, texel + vec2i(1, 0), vec4f(b, position.y));
  textureStore(palette, texel + vec2i(2, 0), vec4f(t, position.z));
}
`;

export async function createPortraitPaletteCompute(device: GPUDevice, pose: IPortraitPose) {
  const pipeline = await device.createComputePipelineAsync({
    layout: "auto",
    compute: {
      module: device.createShaderModule({ code: shader }),
      entryPoint: "UHP_WRITE_PALETTE",
    },
  });
  validatePortraitPose(pose);
  const { fps, keys, loop, locks, stride } = pose;
  const byteSize = pose.index.byteLength + pose.samples * 16;
  if (
    byteSize > device.limits.maxStorageBufferBindingSize ||
    byteSize > device.limits.maxBufferSize ||
    Math.max(3 * N, locks) > device.limits.maxTextureDimension2D
  )
    throw new Error("UHP1 pose exceeds WebGPU device limits.");

  const resources: (GPUBuffer | GPUTexture)[] = [];
  let disposed = false;
  function dispose() {
    disposed = true;
    for (const resource of resources) resource.destroy();
    resources.length = 0;
  }
  try {
    const packed = device.createBuffer({ size: byteSize, usage: storage, mappedAtCreation: true });
    resources.push(packed);
    const mapped = packed.getMappedRange();
    new Uint32Array(mapped, 0, pose.index.length).set(pose.index);
    new Uint16Array(mapped, pose.index.byteLength).set(pose.data.subarray(0, pose.samples * 8));
    packed.unmap();

    const params = device.createBuffer({ size: 48, usage: uniform | copyDestination });
    resources.push(params);
    const values = new Float32Array(8);
    const integers = new Uint32Array(values.buffer);
    values.set(pose.origin);
    integers[3] = stride;
    values.set(pose.step, 4);
    device.queue.writeBuffer(params, 0, values);

    const texture = device.createTexture({
      size: [3 * N, locks],
      format: "rgba32float",
      usage: copySource | textureBinding | storageBinding,
    });
    resources.push(texture);
    const bindings = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: packed } },
        { binding: 1, resource: { buffer: params } },
        { binding: 2, resource: texture.createView() },
      ],
    });
    const frame = new Uint32Array(3);
    const time = new Float32Array(frame.buffer);
    return {
      texture,
      dispatch(seconds: number) {
        if (disposed) throw new Error("UHP1 palette compute is disposed.");
        const { key, next, mix } = portraitKeyframe({ fps, keys, loop }, seconds);
        frame[0] = key;
        frame[1] = next;
        time[2] = mix;
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bindings);
        pass.dispatchWorkgroups(1, Math.ceil(locks / workgroupLocks));
        pass.end();
        // Queue the uniform write and dispatch together so each submission sees its own keys.
        device.queue.writeBuffer(params, 28, frame);
        device.queue.submit([encoder.finish()]);
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
