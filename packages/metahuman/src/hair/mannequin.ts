import { N, stride } from "./curves.js";
import { scalpOrigin } from "./scalp-field.js";

/** Headless neutral bust preview, P6 PPM. The front view shares the groom's scalp origin. */
export function mannequinThumbnail(strands: Float32Array): Uint8Array {
  const size = 192;
  const scale = 460;
  const header = new TextEncoder().encode(`P6\n${size} ${size}\n255\n`);
  const image = new Uint8Array(header.length + size * size * 3);
  image.set(header);
  const depth = new Float32Array(size * size).fill(Number.NEGATIVE_INFINITY);
  const draw = (x: number, y: number, z: number, color: readonly number[]) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = y * size + x;
    if (z < (depth[i] as number)) return;
    depth[i] = z;
    image.set(color, header.length + 3 * i);
  };
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const x = (column - size / 2) / scale;
      const y = (size * 0.38 - row) / scale;
      const skull = 1 - (x / 0.09) ** 2 - (y / 0.115) ** 2;
      const neck = 1 - (x / 0.047) ** 2 - ((y + 0.12) / 0.08) ** 2;
      const shoulders = 1 - (x / 0.19) ** 2 - ((y + 0.23) / 0.06) ** 2;
      const surface = Math.max(skull, neck, shoulders);
      draw(
        column,
        row,
        surface >= 0 ? Math.sqrt(surface) * 0.09 : Number.NEGATIVE_INFINITY,
        surface >= 0 ? [185, 175, 163] : [219, 218, 213],
      );
    }
  }
  const skip = Math.max(1, Math.floor(strands.length / stride / 1800));
  for (let row = 0; row < strands.length / stride; row += skip) {
    for (let j = 1; j < N; j++) {
      const i = row * stride + j * 3;
      const x = (strands[i - 3] as number) * scale + size / 2;
      const y = size * 0.38 - ((strands[i - 2] as number) - scalpOrigin[1]) * scale;
      const z = (strands[i - 1] as number) - scalpOrigin[2];
      const dx = (strands[i] as number) * scale + size / 2 - x;
      const dy = size * 0.38 - ((strands[i + 1] as number) - scalpOrigin[1]) * scale - y;
      const dz = (strands[i + 2] as number) - scalpOrigin[2] - z;
      const steps = Math.min(size * 2, Math.max(1, Math.ceil(Math.hypot(dx, dy))));
      for (let step = 0; step <= steps; step++) {
        const t = step / steps;
        draw(Math.round(x + dx * t), Math.round(y + dy * t), z + dz * t, [71, 53, 45]);
      }
    }
  }
  return image;
}
