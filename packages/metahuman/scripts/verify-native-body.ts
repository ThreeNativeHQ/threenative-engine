import { squareFrma } from "../__tests__/body-topology-fixture.js";
import {
  type IBodyTopology,
  momentumBodyTopology,
  unpackFrmaTopology,
} from "../src/body/archive.js";
import {
  type BodyWorkerReply,
  type IBodyWorkerRequest,
  installBodyMeasurementWorker,
} from "../src/body/measurement-worker.js";
import type { IMomentumArchive } from "../src/body/momentum/archive.js";
import { createMomentumBody } from "../src/body/momentum/index.js";
import {
  BODY_EVALUATION_STAGES,
  type IBodyBindFrame,
  evaluateBodyShape,
} from "../src/body/pipeline.js";
import { fitBodyMeasurements } from "../src/body/solve.js";
import type { BodyTape } from "../src/body/tables.js";
import { createBodyMeasurements } from "../src/body/tapes.js";

function frmaEvaluator() {
  const topology = unpackFrmaTopology(squareFrma(true));
  const measure = createBodyMeasurements(topology);
  return (channels: Float64Array) =>
    measure.read(topology.evaluateBind(channels).positions, channels);
}

function withoutNative<T>(evaluate: () => T): T {
  const runtime = globalThis as typeof globalThis & { __THREENATIVE_NATIVE__?: object };
  const host = runtime.__THREENATIVE_NATIVE__;
  runtime.__THREENATIVE_NATIVE__ = undefined;
  try {
    return evaluate();
  } finally {
    runtime.__THREENATIVE_NATIVE__ = host;
  }
}

function binary(value: Float32Array | Float64Array) {
  return {
    __tnNativeWorkerBinary: value.constructor.name,
    bytes: Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)),
  };
}

export function startBodyWorker() {
  const scope = globalThis as typeof globalThis & {
    postMessage(value: BodyWorkerReply): void;
    addEventListener(kind: "message", listen: (event: MessageEvent) => void): void;
    removeEventListener(kind: "message", listen: (event: MessageEvent) => void): void;
  };
  const initialized = new Promise<void>((resolve) => {
    const release = (event: MessageEvent) => {
      if (event.data.kind === "release") {
        scope.removeEventListener("message", release);
        resolve();
      }
    };
    scope.addEventListener("message", release);
  });
  installBodyMeasurementWorker(
    {
      post: (value) => scope.postMessage(value),
      subscribe(listen) {
        const dispatch = (event: MessageEvent<IBodyWorkerRequest>) => listen(event.data);
        scope.addEventListener("message", dispatch);
        return () => scope.removeEventListener("message", dispatch);
      },
    },
    async () => {
      await initialized;
      // Require the real native ABI inside the worker isolate.
      const runtime = globalThis as typeof globalThis & {
        __THREENATIVE_NATIVE__?: { metahuman?: { body?: object } };
      };
      if (!runtime.__THREENATIVE_NATIVE__?.metahuman?.body)
        throw new Error("Native body worker has no ABI");
      return frmaEvaluator();
    },
  );
}

export function verifyNativeBody(archive: IMomentumArchive) {
  const frma = unpackFrmaTopology(squareFrma(true));
  const momentum = createMomentumBody(archive);
  const mhr = momentumBodyTopology(momentum);
  const posed = momentum.evaluate({ height: 172, muscle: 20 }, "a");
  const mhrFrame = {
    positions: mhr.weld(posed.positions),
    joints: posed.joints,
    channels: [0.125],
  };
  const compare = (topology: IBodyTopology, frame: IBodyBindFrame, tapes: readonly BodyTape[]) => {
    const padded = new Float32Array(frame.positions.length + 1);
    padded.set(frame.positions, 1);
    const input = { ...frame, positions: padded.subarray(1) };
    const stages: string[] = [];
    const options = { tapes, survey: { pelvisLift: 7 }, ground: true };
    const reference = withoutNative(() => evaluateBodyShape(topology, input, options));
    const actual = evaluateBodyShape(topology, input, {
      ...options,
      onStage: (s) => stages.push(s),
    });
    if (stages.join(",") !== BODY_EVALUATION_STAGES.join(","))
      throw new Error(`${topology.source} evaluation order changed`);
    for (const field of [
      "positions",
      "joints",
      "normals",
      "measurements",
      "restPositions",
      "restJoints",
    ] as const) {
      if (JSON.stringify(binary(actual[field])) !== JSON.stringify(binary(reference[field])))
        throw new Error(`${topology.source} ${field} differs at the byte level`);
    }
  };
  compare(frma, frma.evaluateBind([0.3, 0.2]), [
    { type: "Axis", vertices: [0, 2] },
    { type: "Geodesic", vertices: [0, 2], normal: [0, 0, 1] },
    { type: "Circumference", vertices: [0, 1, 2, 3], normal: [0, 0, 1] },
    { type: "IndexedLine", vertices: [0, 1, 2] },
    { type: "Semantic", weights: [2, 3] },
  ]);
  compare(mhr, mhrFrame, [
    { type: "Axis", vertices: [0, 18] },
    { type: "Geodesic", vertices: [11, 18], normal: [0, 0, 1] },
    { type: "Circumference", vertices: [14, 15, 16, 17, 18, 19, 20, 21], normal: [0, 1, 0] },
    { type: "IndexedLine", vertices: [0, 1, 2] },
    { type: "Semantic", weights: [3] },
  ]);
  const measure = createBodyMeasurements(frma);
  try {
    measure.read(
      frma.neutral,
      [],
      [
        [
          [99, 0, 0, 1, 0, 0],
          [1, 1, 1, 1, 0, 0],
        ],
      ],
    );
  } catch (error) {
    if (String(error).includes("TN_NATIVE_BODY_ARGUMENT")) return;
    throw error;
  }
  throw new Error("Native body tape accepted a malformed sample");
}

export function bodyWorkerProof() {
  const initial = new Float64Array(2);
  const requests = Array.from({ length: 20 }, (_, id) => ({
    kind: "fit",
    id,
    initial: binary(initial),
    targets: [{ index: 0, value: 1 + id * 0.003 }],
  }));
  const expected = withoutNative(() => {
    const evaluate = frmaEvaluator();
    return requests.map(({ id, targets }) => {
      const result = fitBodyMeasurements(evaluate, initial, targets);
      if (!result.converged) throw new Error(`Reference fit ${id} did not converge`);
      return {
        kind: "result",
        id,
        result: {
          ...result,
          channels: binary(result.channels),
          measurements: binary(result.measurements),
        },
      };
    });
  });
  return {
    messages: [...requests, { kind: "release" }].map((message) => JSON.stringify(message)),
    verify(replies: unknown[]) {
      if (JSON.stringify(replies) !== JSON.stringify([{ kind: "ready" }, ...expected]))
        throw new Error(
          "Native body worker replies dropped, reordered or differed at the byte level",
        );
      return `body worker parity passed (${requests.length}/${requests.length} startup fits)`;
    },
  };
}
