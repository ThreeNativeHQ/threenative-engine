import { normals } from "../dna/mesh.js";
import { bodyNativeView, nativeBodyHost } from "../native/body.js";
import type { IBodyTopology } from "./archive.js";
import { type BodySample, sampleMeasurements } from "./sampling.js";
import { type BodyTape, validateBodyTapes } from "./tables.js";

export interface IBodyMeasurements {
  sample(positions: Float32Array, vertexNormals?: Float32Array): BodySample[][];
  read(
    positions: Float32Array,
    channels?: ArrayLike<number>,
    samples?: readonly (readonly BodySample[])[],
  ): Float64Array;
}

/**
 * Reconstruct a projected tape as packed xyz coordinates in metres.
 * @situation Draw the projected tape path on a body surface using the sampled barycentric points.
 * @requires npm i @threenative/metahuman
 * @example const points = bodyTapePoints(path, topology.neutral);
 */
export function bodyTapePoints(tape: readonly BodySample[], positions: Float32Array): Float32Array {
  const result = new Float32Array(tape.length * 3);
  for (let i = 0; i < tape.length; i++) {
    const [a, b, c, u, v, w] = tape[i] as BodySample;
    if (
      ![a, b, c].every((id) => Number.isInteger(id) && id >= 0 && id * 3 + 2 < positions.length) ||
      ![u, v, w].every(Number.isFinite)
    )
      throw new RangeError("Invalid barycentric tape sample");
    for (let axis = 0; axis < 3; axis++) {
      result[i * 3 + axis] =
        (positions[a * 3 + axis] as number) * u +
        (positions[b * 3 + axis] as number) * v +
        (positions[c * 3 + axis] as number) * w;
    }
  }
  return result;
}

/**
 * Sample physical measurement tapes on welded FMR1 or locally supplied FRMA body surfaces.
 * @situation Measure stature, circumference or surface distance from a fitted character without crossing render seams.
 * @requires npm i @threenative/metahuman
 * @override tapes: supply explicit vertex paths and plane normals instead of the topology's authored tapes.
 * @constraint Positions and physical measurements use metres. Semantic tapes use raw channel scores.
 * @example const tapes = createBodyMeasurements(topology, [{ type: "Axis", vertices: [heel, crown] }]); const [height] = tapes.read(topology.neutral);
 */
export function createBodyMeasurements(
  topology: IBodyTopology,
  tapes: readonly BodyTape[] = topology.tapes,
): IBodyMeasurements {
  validateBodyTapes(tapes, topology.vertexCount);
  const surface = tapes.some((tape) => tape.type === "Circumference" || tape.type === "Geodesic");
  const sample = (positions: Float32Array, vertexNormals?: Float32Array) => {
    if (
      positions.length !== topology.vertexCount * 3 ||
      (vertexNormals && vertexNormals.length !== positions.length)
    ) {
      throw new RangeError("Body tape positions or normals do not match topology");
    }
    return sampleMeasurements(
      topology,
      tapes,
      positions,
      vertexNormals ?? (surface ? normals(positions, topology.triangles) : positions),
    );
  };
  return {
    sample,
    read(positions, channels = [], suppliedSamples = undefined) {
      const host = nativeBodyHost();
      const samples = suppliedSamples ?? sample(positions);
      if (positions.length !== topology.vertexCount * 3 || samples.length !== tapes.length)
        throw new RangeError("Invalid body tape frame");
      if (host) {
        // Each record starts with kind and count, followed by weights or six values per sample.
        const records: number[] = [];
        for (const [i, tape] of tapes.entries()) {
          if (tape.type === "Semantic") {
            records.push(2, tape.weights.length);
            for (const weight of tape.weights) records.push(weight);
          } else {
            const path = samples[i];
            if (!path) throw new RangeError("Missing body tape samples");
            records.push(tape.type === "Axis" ? 1 : 0, path.length);
            for (const point of path) {
              if (point.length !== 6) throw new RangeError("Invalid barycentric tape sample");
              records.push(...point);
            }
          }
        }
        return new Float64Array(
          host.measure(
            bodyNativeView(host, positions),
            Float64Array.from(channels),
            Float64Array.from(records),
          ),
        );
      }
      const reads = Float64Array.from(tapes, (tape, i) => {
        if (tape.type === "Semantic") {
          if (channels.length !== tape.weights.length)
            throw new RangeError("Semantic tape channel count does not match weights");
          return tape.weights.reduce(
            (score, weight, j) => score + weight * (channels[j] as number),
            0,
          );
        }
        const path = samples[i];
        if (!path || path.length < 2 || (tape.type === "Axis" && path.length !== 2))
          throw new RangeError("Invalid body tape sample count");
        const points = bodyTapePoints(path, positions);
        if (tape.type === "Axis") return (points[4] as number) - (points[1] as number);
        let length = 0;
        // Float32 differences can be squared safely in doubles. Fix the sum order across hosts.
        for (let q = 3; q < points.length; q += 3) {
          const x = (points[q] as number) - (points[q - 3] as number);
          const y = (points[q + 1] as number) - (points[q - 2] as number);
          const z = (points[q + 2] as number) - (points[q - 1] as number);
          length += Math.sqrt(x * x + y * y + z * z);
        }
        return length;
      });
      if (!reads.every(Number.isFinite)) throw new RangeError("Non-finite body tape measurement");
      return reads;
    },
  };
}
