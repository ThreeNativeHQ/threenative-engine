export const square = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);

export function squareFrma(withBasis = false) {
  const header = new TextEncoder().encode(
    JSON.stringify({
      version: 1,
      vertexCount: 4,
      arrays: {
        base: ["f4", 0, 12],
        quads: ["u4", 48, 4],
        baseIndex: ["u4", 64, 4],
        ...(withBasis
          ? {
              basisOffsets: ["u4", 80, 5],
              basisIds: ["u2", 100, 2],
              basis: ["f4", 104, 6],
              jointBase: ["f4", 128, 3],
              jointBasis: ["f4", 140, 3],
            }
          : {}),
      },
      ...(withBasis
        ? {
            rawNames: ["stature", "jointHeight"],
            shapeCount: 1,
            jointNames: ["root"],
            contours: [{ type: "Axis", vertex: [0, 2] }],
          }
        : {}),
    }),
  );
  const start = 8 + Math.ceil(header.length / 4) * 4;
  const bytes = new Uint8Array(start + (withBasis ? 152 : 80));
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x46524d41);
  view.setUint32(4, header.length, true);
  bytes.set(header, 8);
  square.forEach((value, i) => view.setFloat32(start + i * 4, value * 100, true));
  for (let i = 0; i < 4; i++) {
    view.setUint32(start + 48 + i * 4, i, true);
    view.setUint32(start + 64 + i * 4, i, true);
  }
  if (withBasis) {
    [0, 0, 0, 1, 2].forEach((v, i) => view.setUint32(start + 80 + i * 4, v, true));
    view.setFloat32(start + 108, 20, true);
    view.setFloat32(start + 120, 20, true);
    view.setFloat32(start + 144, 10, true);
  }
  return bytes;
}
