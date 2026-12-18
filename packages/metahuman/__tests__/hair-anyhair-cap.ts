import { readFile } from "node:fs/promises";
import { vi } from "vitest";
import type { solveMeshToGroom } from "../src/hair/mesh-solve.js";

function shell(radius: number, latitude: number, rings: number) {
  const slices = 48;
  const positions = [0, radius, 0];
  const indices: number[] = [];
  for (let ring = 1; ring <= rings; ring++) {
    const phi = (latitude * ring) / rings;
    for (let j = 0; j < slices; j++) {
      const theta = (j * Math.PI * 2) / slices;
      positions.push(
        radius * Math.sin(phi) * Math.cos(theta),
        radius * Math.cos(phi),
        radius * Math.sin(phi) * Math.sin(theta),
      );
      const current = 1 + (ring - 1) * slices + j;
      const next = 1 + (ring - 1) * slices + ((j + 1) % slices);
      if (ring === 1) indices.push(0, next, current);
      else indices.push(current - slices, next - slices, current, next - slices, next, current);
    }
  }
  const bottom = positions.length / 3;
  positions.push(0, radius * Math.cos(latitude), 0);
  for (let j = 0; j < slices; j++)
    indices.push(
      bottom,
      1 + (rings - 1) * slices + j,
      1 + (rings - 1) * slices + ((j + 1) % slices),
    );
  return { positions: Float32Array.from(positions), indices: Int32Array.from(indices) };
}

export const hairCap = () => shell(0.112, 2, 24);
export const capOptions = () => ({
  head: shell(0.095, Math.PI - 0.035, 32),
  strandCount: 256,
  frontAxis: 4 as const,
  flowPrecision: 1 as const,
});

export async function solveCap(solve: typeof solveMeshToGroom) {
  vi.stubGlobal("fetch", async (url: URL) => new Response(await readFile(url)));
  try {
    return await solve(hairCap(), capOptions());
  } finally {
    vi.unstubAllGlobals();
  }
}
