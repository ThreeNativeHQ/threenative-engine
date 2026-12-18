import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { describe, expect, it } from "vitest";
import {
  type BodyWorkerReply,
  type IBodyWorkerRequest,
  createBodyMeasurementWorkerClient,
  fitBodyMeasurements,
  installBodyMeasurementWorker,
} from "../src/body/index.js";

describe("buffered body measurement worker", () => {
  it("completes all 20 solves sent before an ESM worker's tables finish loading", async () => {
    const require = createRequire(import.meta.url);
    const loader = pathToFileURL(require.resolve("tsx/esm/api")).href;
    const entry = new URL("../src/body/measurement-worker.ts", import.meta.url).href;
    const code = `
      import { parentPort } from "node:worker_threads";
      import { tsImport } from ${JSON.stringify(loader)};
      const { installBodyMeasurementWorker } = await tsImport(${JSON.stringify(entry)}, import.meta.url);
      installBodyMeasurementWorker({
        post: value => parentPort.postMessage(value),
        subscribe: listen => {
          parentPort.on("message", listen);
          return () => parentPort.off("message", listen);
        },
      }, async () => {
        await new Promise(resolve => setTimeout(resolve,50));
        return x => [1+x[0]+2*x[1], 0.8+x[1]-x[0]];
      });
    `;
    const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(code)}`));
    const client = createBodyMeasurementWorkerClient({
      post: (value) => worker.postMessage(value),
      subscribe: (listen) => {
        worker.on("message", listen);
        return () => worker.off("message", listen);
      },
      onFailure: (listen) => {
        worker.on("error", listen);
        return () => worker.off("error", listen);
      },
    });
    try {
      const evaluate = (x: Float64Array) => [
        1 + (x[0] as number) + 2 * (x[1] as number),
        0.8 + (x[1] as number) - (x[0] as number),
      ];
      const targets = Array.from({ length: 20 }, (_, i) => [
        { index: 0, value: 1.03 + i * 0.001 },
        { index: 1, value: 0.79 + i * 0.0005 },
      ]);
      const completed: number[] = [];
      const pending = targets.map((pins, i) =>
        client.fit([0, 0], pins).then((result) => {
          completed.push(i);
          return result;
        }),
      );
      await client.ready;
      const actual = await Promise.all(pending);
      expect(completed).toEqual(targets.map((_, i) => i));
      expect(actual).toEqual(targets.map((pins) => fitBodyMeasurements(evaluate, [0, 0], pins)));
      expect(actual.every((fit) => fit.converged)).toBe(true);
      await expect(client.fit([0, 0], [{ index: 99, value: 1 }])).rejects.toThrow("targets");
      await expect(client.fit([0, 0], targets[0] ?? [])).resolves.toMatchObject({
        converged: true,
      });
    } finally {
      client.dispose();
      await worker.terminate();
    }
  }, 15000);

  it("rejects queued requests when table initialization fails", async () => {
    const requests = new Set<(request: IBodyWorkerRequest) => void>();
    const replies = new Set<(reply: BodyWorkerReply) => void>();
    const remove = installBodyMeasurementWorker(
      {
        post: (value) => {
          for (const listener of replies) listener(value);
        },
        subscribe: (listen) => {
          requests.add(listen);
          return () => requests.delete(listen);
        },
      },
      async () => {
        throw new Error("table unavailable");
      },
    );
    const client = createBodyMeasurementWorkerClient({
      post: (value) => {
        for (const listener of requests) listener(value);
      },
      subscribe: (listen) => {
        replies.add(listen);
        return () => replies.delete(listen);
      },
    });
    try {
      await Promise.all([
        expect(client.ready).rejects.toThrow("table unavailable"),
        expect(client.fit([0], [{ index: 0, value: 1 }])).rejects.toThrow("table unavailable"),
      ]);
    } finally {
      client.dispose();
      remove();
    }
    expect(requests.size + replies.size).toBe(0);
  });
});
