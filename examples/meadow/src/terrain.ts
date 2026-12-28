import { cos, sin } from "three/tsl";

// biome-ignore lint/suspicious/noExplicitAny: three's TSL types refuse chained swizzles.
export type Kernel = Record<string, any>;

/** The rolling ground, on the CPU. */
export function terrain(x: number, z: number): number {
  return (
    0.9 * Math.sin(x * 0.021 + 1.3) * Math.cos(z * 0.017) +
    0.3 * Math.sin(x * 0.067 + z * 0.043) +
    0.07 * Math.sin(x * 0.29 - z * 0.23)
  );
}

/** The same ground in a shader. */
export function terrainNode(xz: Kernel): Kernel {
  const { x, y: z } = xz as { x: Kernel; y: Kernel };
  const broad = (sin(x.mul(0.021).add(1.3)) as Kernel).mul(cos(z.mul(0.017))).mul(0.9);
  const mid = (sin(x.mul(0.067).add(z.mul(0.043))) as Kernel).mul(0.3);
  return broad.add(mid).add((sin(x.mul(0.29).sub(z.mul(0.23))) as Kernel).mul(0.07));
}
