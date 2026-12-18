import {
  type BodyMeasurementEvaluator,
  type IBodyFit,
  type IBodyFitOptions,
  type IBodyMeasurementTarget,
  adjustBodyFat,
  fitBodyMeasurements,
} from "./solve.js";

export interface IBodyWorkerPort<Send, Receive> {
  post(message: Send): void;
  subscribe(listener: (message: Receive) => void): () => void;
  onFailure?(listener: (error: Error) => void): () => void;
}

export interface IBodyWorkerRequest {
  readonly kind: "fit";
  readonly id: number;
  readonly initial: Float64Array;
  readonly targets: readonly IBodyMeasurementTarget[];
  readonly fat?: IBodyMeasurementTarget;
  readonly options?: IBodyFitOptions;
}

export type BodyWorkerReply =
  | { readonly kind: "ready" }
  | { readonly kind: "failed"; readonly error: string }
  | { readonly kind: "error"; readonly id: number; readonly error: string }
  | { readonly kind: "result"; readonly id: number; readonly result: IBodyFit };

export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * Subscribe immediately, buffer the startup burst, and announce readiness after async tables load.
 * @situation Run pinned body measurement solves off the render thread with shared browser and Node worker semantics.
 * @requires npm i @threenative/metahuman
 * @override initialize: load the topology and evaluator using your application asset loader.
 * @example const stop = installBodyMeasurementWorker(port, () => loadMeasurementEvaluator());
 */
export function installBodyMeasurementWorker(
  port: IBodyWorkerPort<BodyWorkerReply, IBodyWorkerRequest>,
  initialize: () => Promise<BodyMeasurementEvaluator>,
): () => void {
  let stopped = false;
  let evaluator: BodyMeasurementEvaluator | undefined;
  let failure: string | undefined;
  const queue: IBodyWorkerRequest[] = [];
  function solve(request: IBodyWorkerRequest, evaluate: BodyMeasurementEvaluator) {
    let result: IBodyFit;
    try {
      const { initial, targets, fat, options } = request;
      if (!(initial instanceof Float64Array) || !Array.isArray(targets))
        throw new RangeError("Invalid body worker fit request");
      result = fat
        ? adjustBodyFat(evaluate, initial, targets, fat, options)
        : fitBodyMeasurements(evaluate, initial, targets, options);
    } catch (error) {
      port.post({ kind: "error", id: request.id, error: errorText(error) });
      return;
    }
    port.post({ kind: "result", id: request.id, result });
  }
  const unsubscribe = port.subscribe((request) => {
    if (stopped || request?.kind !== "fit" || !Number.isSafeInteger(request.id) || request.id < 0)
      return;
    if (failure !== undefined) port.post({ kind: "error", id: request.id, error: failure });
    else if (evaluator) solve(request, evaluator);
    else queue.push(request);
  });
  Promise.resolve()
    .then(initialize)
    .then(
      (evaluate) => {
        if (stopped) return;
        if (typeof evaluate !== "function") {
          failure = "Body worker initialization returned no evaluator";
          queue.length = 0;
          port.post({ kind: "failed", error: failure });
          return;
        }
        // Keep the startup queue active while broadcasting ready so synchronous ports preserve FIFO too.
        port.post({ kind: "ready" });
        for (const request of queue) {
          if (stopped) return;
          solve(request, evaluate);
        }
        queue.length = 0;
        evaluator = evaluate;
      },
      (error) => {
        if (stopped) return;
        failure = errorText(error);
        queue.length = 0;
        port.post({ kind: "failed", error: failure });
      },
    );
  return () => {
    if (stopped) return;
    stopped = true;
    queue.length = 0;
    unsubscribe();
  };
}
