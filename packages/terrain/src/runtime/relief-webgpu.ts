// WebGPU flag values. The shared runtime also typechecks against hosts without WebGPU globals.
const GPUBufferUsage = { STORAGE: 128, COPY_DST: 8, COPY_SRC: 4, MAP_READ: 1 };
const GPUMapMode = { READ: 1 };
const shader = `
// Terrain relief bake for one height grid. Dispatch computeSlope, then computeRelief,
// each with ceil(columns / 8) x ceil(rows / 8) workgroups. Texel (row, column) is pixels[row * columns + column].

@group(0) @binding(0) var<storage, read> heights: array<f32>;
@group(0) @binding(1) var<storage, read_write> slopes: array<f32>;
@group(0) @binding(2) var<storage, read_write> pixels: array<vec2<u32>>;

override columns: u32;
override rows: u32;
override cell: f32;
override floatHeights: bool;

const DEGREES: f32 = 0.017453292519943295;

fn heightAt(row: i32, column: i32) -> f32 {
  let r = clamp(row, 0, i32(rows) - 1);
  let c = clamp(column, 0, i32(columns) - 1);
  return heights[u32(r) * columns + u32(c)];
}

fn slopeAt(row: i32, column: i32) -> f32 {
  let r = clamp(row, 0, i32(rows) - 1);
  let c = clamp(column, 0, i32(columns) - 1);
  return slopes[u32(r) * columns + u32(c)];
}

fn band(edge0: f32, edge1: f32, value: f32) -> f32 {
  let t = clamp((value - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

// JS Math.round: halves round up, not to even.
fn roundHalfUp(value: f32) -> i32 {
  return i32(floor(value + 0.5));
}

// Three DataUtils.toHalfFloat: clamp to +-65504, then the base and shift tables. The mantissa truncates.
fn toHalf(value: f32) -> u32 {
  let f = bitcast<u32>(clamp(value, -65504.0, 65504.0));
  let sign = (f >> 16u) & 0x8000u;
  let e = i32((f >> 23u) & 0xffu) - 127;
  let m = f & 0x007fffffu;
  if (e < -27) {
    return sign;
  }
  if (e < -14) {
    return sign | ((0x0400u >> u32(-e - 14)) + (m >> u32(-e - 1)));
  }
  if (e <= 15) {
    return sign | ((u32(e + 15) << 10u) + (m >> 13u));
  }
  if (e < 128) {
    return sign | 0x7c00u;
  }
  return sign | (0x7c00u + (m >> 13u));
}

@compute @workgroup_size(8, 8)
fn computeSlope(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= columns || id.y >= rows) {
    return;
  }
  let row = i32(id.y);
  let column = i32(id.x);
  let dx = (heightAt(row, column + 1) - heightAt(row, column - 1)) / (2.0 * cell);
  let dz = (heightAt(row + 1, column) - heightAt(row - 1, column)) / (2.0 * cell);
  slopes[id.y * columns + id.x] = atan(length(vec2<f32>(dx, dz)));
}

@compute @workgroup_size(8, 8)
fn computeRelief(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= columns || id.y >= rows) {
    return;
  }
  let row = i32(id.y);
  let column = i32(id.x);
  let index = id.y * columns + id.x;

  // The 9.8 m collar measured a hollow across 2 cells and talus within 3 cells. Keep those metres.
  let span = max(2, roundHalfUp(19.6 / cell));
  let step = max(1, roundHalfUp(9.8 / cell));

  let height = heightAt(row, column);
  let dx = (heightAt(row, column + 1) - heightAt(row, column - 1)) / (2.0 * cell);
  let dz = (heightAt(row + 1, column) - heightAt(row - 1, column)) / (2.0 * cell);
  let norm = length(vec3<f32>(dx, 1.0, dz));

  // A gully 5 m deep across 20 m reads near +1.
  let reach = f32(span) * cell;
  let laplacian =
    (heightAt(row, column - span) +
      heightAt(row, column + span) +
      heightAt(row - span, column) +
      heightAt(row + span, column) -
      4.0 * height) /
    (reach * reach);

  let slope = slopes[index];
  let talus = band(22.0 * DEGREES, 28.0 * DEGREES, slope) * (1.0 - band(38.0 * DEGREES, 44.0 * DEGREES, slope));

  // Talus lies at 25-40 degrees under a face steeper than about 45 degrees within 30 m uphill.
  // Off talus the product is 0, so the 7x7 scan runs only on talus texels.
  var cliffAbove = 0.0;
  if (talus > 0.0) {
    for (var dr = -3; dr <= 3; dr++) {
      for (var dc = -3; dc <= 3; dc++) {
        let r = row + dr * step;
        let c = column + dc * step;
        // Subtract first. Adding 8 to a large f32 height can round away a cliff at the threshold.
        let above = heightAt(r, c);
        if (select(above > height + 8.0, above - height > 8.0, floatHeights)) {
          cliffAbove = max(cliffAbove, band(42.0 * DEGREES, 50.0 * DEGREES, slopeAt(r, c)));
        }
      }
    }
  }

  let red = toHalf(-dx / norm);
  let green = toHalf(-dz / norm);
  let blue = toHalf(clamp(laplacian * 20.0, -1.0, 1.0));
  let alpha = toHalf(talus * cliffAbove);
  pixels[index] = vec2<u32>(red | (green << 16u), blue | (alpha << 16u));
}
`;

interface IGrid {
  columns: number;
  rows: number;
  cell: number;
  heights: ArrayLike<number>;
}

/** One short-lived device for a missing relief bake only. Device loss and validation fail back to CPU. */
export async function gpuRelief(grids: IGrid[]) {
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error("No WebGPU adapter");
  const device = await adapter.requestDevice();
  try {
    device.pushErrorScope("validation");
    const module = device.createShaderModule({ code: shader });
    const pixels = new Uint16Array(grids.reduce((n, g) => n + 4 * g.columns * g.rows, 0));
    let offset = 0;
    for (const { columns, rows, cell, heights } of grids) {
      const size = columns * rows * 4;
      if (size * 2 > device.limits.maxStorageBufferBindingSize)
        throw new Error("Relief exceeds WebGPU storage limit");
      const buffers = [
        device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }),
        device.createBuffer({ size, usage: GPUBufferUsage.STORAGE }),
        device.createBuffer({
          size: size * 2,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
        }),
      ] as const;
      const read = device.createBuffer({
        size: size * 2,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const input = buffers[0];
      const output = buffers[2];
      device.queue.writeBuffer(input, 0, Float32Array.from(heights));
      const encoder = device.createCommandEncoder();
      for (const entryPoint of ["computeSlope", "computeRelief"]) {
        const pipeline = await device.createComputePipelineAsync({
          layout: "auto",
          compute: {
            module,
            entryPoint,
            constants: {
              columns,
              rows,
              cell,
              floatHeights: Number(heights instanceof Float32Array),
            },
          },
        });
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(
          0,
          device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: buffers
              .slice(0, entryPoint === "computeSlope" ? 2 : 3)
              .map((buffer, binding) => ({ binding, resource: { buffer } })),
          }),
        );
        pass.dispatchWorkgroups(Math.ceil(columns / 8), Math.ceil(rows / 8));
        pass.end();
      }
      encoder.copyBufferToBuffer(output, 0, read, 0, 2 * size);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      pixels.set(new Uint16Array(read.getMappedRange()), offset);
      offset += size;
      read.unmap();
      read.destroy();
      for (const buffer of buffers) buffer.destroy();
    }
    const error = await device.popErrorScope();
    if (error) throw new Error(error.message);
    return pixels;
  } finally {
    device.destroy();
  }
}
