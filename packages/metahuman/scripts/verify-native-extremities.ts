import { Vector3 } from "three";
import { normals } from "../src/dna/mesh.js";
import { evaluateExtremities } from "../src/extremities/articulation.js";
import { toeContact } from "../src/extremities/contact.js";
import type { IDigitFrame } from "../src/extremities/digit-frame.js";

export function verifyNativeExtremities() {
  const scope = globalThis as typeof globalThis & {
    __THREENATIVE_NATIVE__?: { metahuman?: { extremities?: Record<string, unknown> } };
  };
  const resident = scope.__THREENATIVE_NATIVE__;
  const host = resident?.metahuman?.extremities;
  if (!resident || typeof host?.articulate !== "function" || typeof host?.contact !== "function")
    throw new Error("Missing native extremity kernels");
  const { articulate, contact: contactKernel } = host;
  let articulationCalls = 0;
  let contactCalls = 0;
  const instrumented = {
    ...resident,
    metahuman: {
      ...resident.metahuman,
      extremities: {
        articulate(...args: unknown[]) {
          articulationCalls++;
          return Reflect.apply(articulate, host, args);
        },
        contact(...args: unknown[]) {
          contactCalls++;
          return Reflect.apply(contactKernel, host, args);
        },
      },
    },
  };

  const compare = (actual: Float32Array, expected: Float32Array, label: string) => {
    if (actual.length !== expected.length) throw new Error(`${label}: wrong length`);
    for (const [i, value] of actual.entries())
      if (!(Math.abs(value - (expected[i] as number)) <= 1e-6))
        throw new Error(`${label}[${i}]: ${value} vs ${expected[i]}`);
  };

  const neutral = Float32Array.of(
    0,
    0,
    0.01,
    0,
    0.004,
    0.01,
    0,
    0.004,
    0.03,
    0,
    0,
    0.03,
    -0.0005,
    0,
    0.01,
    -0.0005,
    0.004,
    0.01,
    -0.0005,
    0.004,
    0.03,
    -0.0005,
    0,
    0.03,
    0.02,
    0.004,
    0.01,
    0.023,
    0.001,
    0.01,
    0.01,
    0.6,
    0.15,
    0.014,
    0.6,
    0.17,
    0.014,
    0.603,
    0.18,
    0.018,
    0.604,
    0.19,
    0.05,
    0.1,
    0.12,
  );
  const triangles = Uint32Array.of(0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 10, 11, 12, 11, 12, 13);
  const pins = Uint8Array.of(1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  const sourceNormals = normals(neutral, triangles);
  for (const side of ["left", "right"] as const) {
    const digits: IDigitFrame[] = [
      {
        id: "bigtoe",
        side,
        vertices: Uint32Array.of(0, 1, 2, 3),
        joints: [0.01, 0.021, 0.03].map((z) => new Vector3(0, 0.002, z)),
        dorsal: new Vector3(0, 1, 0),
      },
      {
        id: "indextoe",
        side,
        vertices: Uint32Array.of(4, 5, 6, 7),
        joints: [0.01, 0.021, 0.03].map((z) => new Vector3(0.001, 0.002, z)),
        dorsal: new Vector3(0, 1, 0),
      },
      {
        id: "index",
        side,
        vertices: Uint32Array.of(10, 11, 12, 13),
        joints: [0.15, 0.168, 0.181, 0.19].map((z) => new Vector3(0.012, 0.602, z)),
        dorsal: new Vector3(0, 1, 0),
      },
    ];
    const topology = {
      source: side === "left" ? "FRMA" : "FMR1",
      vertexCount: neutral.length / 3,
      neutral,
      triangles,
      tapes: [],
      weld: (p: Float32Array) => p,
    } as const;
    const cases = [
      {
        name: "articulation",
        settings: {
          [side]: {
            toeCurl: 85,
            indextoeDip: 24,
            toeGather: 100,
            indexWidth: 12,
            indexLength: 13,
            grip: 85,
            indexSpread: -9,
          },
        },
        contact: {},
      },
      {
        name: "soft contact",
        settings: { [side]: { toeCompliance: 100, padCompression: 100 } },
        contact: { floor: 0, plantar: { [side]: [Uint32Array.of(8, 9)] }, nailPins: pins },
      },
      {
        name: "contact without floor",
        settings: { [side]: { toeCompliance: 100 } },
        contact: { nailPins: pins },
      },
    ];
    for (const { name, settings, contact } of cases) {
      scope.__THREENATIVE_NATIVE__ = undefined;
      let expected: ReturnType<typeof evaluateExtremities>;
      try {
        expected = evaluateExtremities(topology, neutral, digits, settings, contact, sourceNormals);
      } finally {
        scope.__THREENATIVE_NATIVE__ = resident;
      }
      const label = `${side} ${name}`;
      const priorArticulations = articulationCalls;
      const priorContacts = contactCalls;
      let actual: ReturnType<typeof evaluateExtremities>;
      scope.__THREENATIVE_NATIVE__ = instrumented;
      try {
        actual = evaluateExtremities(topology, neutral, digits, settings, contact, sourceNormals);
      } finally {
        scope.__THREENATIVE_NATIVE__ = resident;
      }
      if (
        articulationCalls === priorArticulations ||
        (name !== "articulation" && contactCalls === priorContacts)
      )
        throw new Error(`${label}: native dispatch did not reach the installed kernel`);
      compare(actual.positions, expected.positions, `${label} positions`);
      compare(actual.pressure, expected.pressure, `${label} pressure`);
      compare(actual.normals as Float32Array, expected.normals as Float32Array, `${label} normals`);
      if (actual.positions === neutral || actual.positions[42] !== neutral[42])
        throw new Error(`${label}: the welded frame changed ownership`);
      if (
        name === "articulation" &&
        (actual.positions[20] === neutral[20] || actual.positions[40] === neutral[40])
      )
        throw new Error(`${label}: toe and finger articulation must move vertices`);
      if (
        name === "soft contact" &&
        (!(Number(actual.pressure[8]) > 0) || !(Number(actual.positions[25]) < Number(neutral[25])))
      )
        throw new Error(`${label}: the heel must load and compress`);
      if (
        name === "contact without floor" &&
        (actual.positions[0] !== neutral[0] ||
          !(Number(actual.positions[12]) > Number(neutral[12])))
      )
        throw new Error(`${label}: the shell must expel the free toe and preserve the pinned toe`);
    }
  }
  // Thirteen stations per strip force internal BVH nodes and leaf pruning.
  const strip = new Float32Array(2 * 26 * 3);
  const rays = [0, 1].map((toe) => {
    const start = toe * 26;
    const vertices = Uint32Array.from({ length: 26 }, (_, i) => start + i);
    const faces: number[] = [];
    for (let station = 0; station < 13; station++) {
      const i = start + 2 * station;
      strip.set([-0.0005 * toe, 0, 0.001 * station], 3 * i);
      strip.set([-0.0005 * toe, 0.003, 0.001 * station], 3 * (i + 1));
      if (station === 12) continue;
      for (const face of [
        [i, i + 1, i + 3],
        [i, i + 3, i + 2],
      ])
        faces.push(...(toe ? face.reverse() : face));
    }
    return { vertices, triangles: Uint32Array.from(faces) };
  });
  const stripPins = new Uint8Array(52).fill(1, 0, 26);
  const uncompressed = new Float32Array(52);
  const packed = Uint32Array.of(
    5,
    ...rays.flatMap(({ vertices }) => [vertices.length, ...vertices]),
    0,
    0,
    0,
    ...rays.flatMap(({ triangles }) => [triangles.length, ...triangles]),
    0,
    0,
    0,
  );
  const expectedStrip = strip.slice();
  toeContact(expectedStrip, rays, 1, undefined, stripPins);
  const actualStrip = host.contact(strip, uncompressed, packed, stripPins, 1, 0, undefined);
  compare(actualStrip.positions, expectedStrip, "subdivided BVH");
  if (!(Number(actualStrip.positions[3 * 26]) > Number(strip[3 * 26])))
    throw new Error("The free strip must move through the unilateral contact solve");

  const rejects = (operation: () => unknown) => {
    try {
      operation();
    } catch (error) {
      if (String(error).includes("TN_NATIVE_EXTREMITIES_ARGUMENT")) return;
      throw error;
    }
    throw new Error("Malformed extremity input was accepted");
  };
  rejects(() => articulate(Float64Array.of(Number.NaN), new Float64Array(9), new Float64Array(14)));
  const badGroup = packed.slice();
  badGroup[2] = 52;
  rejects(() => contactKernel(strip, uncompressed, badGroup, stripPins, 1, 0, undefined));
  return "extremity articulation/contact parity passed (7 frames, 2 malformed inputs rejected)";
}
