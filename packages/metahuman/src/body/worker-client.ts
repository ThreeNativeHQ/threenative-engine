import type { BodyWorkerReply, IBodyWorkerPort, IBodyWorkerRequest } from "./measurement-worker.js";
import type { IBodyFit, IBodyFitOptions, IBodyMeasurementTarget } from "./solve.js";

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((success, failure) => {
    resolve = success;
    reject = failure;
  });
  return { promise, resolve, reject };
}

export interface IBodyMeasurementWorkerClient {
  readonly ready: Promise<void>;
  fit(
    initial: ArrayLike<number>,
    targets: readonly IBodyMeasurementTarget[],
    options?: IBodyFitOptions,
    fat?: IBodyMeasurementTarget,
  ): Promise<IBodyFit>;
  dispose(): void;
}

/**
 * Submit body measurement work before or after an ESM worker's readiness handshake.
 * @situation Queue character tape fitting behind an asynchronously loaded worker evaluator.
 * @requires npm i @threenative/metahuman
 * @constraint The caller owns the worker lifetime and supplies its message and failure subscriptions.
 * @example const client = createBodyMeasurementWorkerClient(port); const result = await client.fit(initial, pins);
 */
export function createBodyMeasurementWorkerClient(
  port: IBodyWorkerPort<IBodyWorkerRequest, BodyWorkerReply>,
): IBodyMeasurementWorkerClient {
  const ready = deferred<void>();
  void ready.promise.catch(() => {});
  const pending = new Map<number, ReturnType<typeof deferred<IBodyFit>>>();
  let failed: Error | undefined;
  let id = 0;
  const fail = (error: Error) => {
    if (failed) return;
    failed = error;
    ready.reject(error);
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  const unsubscribe = port.subscribe((reply) => {
    if (failed) return;
    if (reply?.kind === "ready") {
      ready.resolve();
      return;
    }
    if (reply?.kind === "failed") {
      fail(new Error(reply.error));
      return;
    }
    if (reply?.kind !== "error" && reply?.kind !== "result") return;
    const request = pending.get(reply.id);
    if (!request) return;
    pending.delete(reply.id);
    if (reply.kind === "result") request.resolve(reply.result);
    else request.reject(new Error(reply.error));
  });
  const unsubscribeFailure = port.onFailure?.(fail);
  let closed = false;
  return {
    ready: ready.promise,
    fit(initial, targets, options, fat) {
      if (failed) return Promise.reject(failed);
      const request = deferred<IBodyFit>();
      const key = id++;
      pending.set(key, request);
      try {
        port.post({
          kind: "fit",
          id: key,
          initial: Float64Array.from(initial),
          targets,
          options,
          fat,
        });
      } catch (error) {
        pending.delete(key);
        request.reject(error);
      }
      return request.promise;
    },
    dispose() {
      if (closed) return;
      closed = true;
      unsubscribe();
      unsubscribeFailure?.();
      fail(new Error("Body measurement worker client disposed"));
    },
  };
}
