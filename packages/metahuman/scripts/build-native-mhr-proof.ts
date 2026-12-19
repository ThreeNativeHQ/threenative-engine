import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { unpackMomentumArchive } from "../src/body/momentum/archive.js";

const tsup = import.meta.resolve("tsup");
const { build } = await import(pathToFileURL(createRequire(tsup).resolve("esbuild")).href);
const fixture = (name: string) => new URL(`../fixtures/synthetic-mhr.${name}`, import.meta.url);
const archive = unpackMomentumArchive(gunzipSync(readFileSync(fixture("fmr"))));
const tables = Object.entries(archive).map(([name, value]) => {
  const literal = ArrayBuffer.isView(value)
    ? `new ${value.constructor.name}(${JSON.stringify(Array.from(value as Float32Array))})`
    : JSON.stringify(value);
  return `${JSON.stringify(name)}: ${literal}`;
});
const reference = JSON.parse(readFileSync(fixture("reference.json"), "utf8"));
const [output] = process.argv.slice(2);
if (!output) throw new Error("Expected an output path for the native MHR proof");

await build({
  stdin: {
    contents: `
      import { verifyNativeExtremities } from "./verify-native-extremities.ts";
      import { verifyNativeHeadKernels } from "./verify-native-head-kernels.ts";
      import { verifyNativeMomentum } from "./verify-native-mhr.ts";
      import { verifyNativeBody, startBodyWorker, bodyWorkerProof } from "./verify-native-body.ts";
      import { verifyNativeSoftTissue } from "./verify-native-soft-tissue.ts";
      import { verifyNativeConform } from "./verify-native-conform.ts";
      import { verifyNativeRig } from "./verify-native-rig.ts";
      if (typeof __workerPostMessage === "undefined") {
        const archive = { ${tables.join(",")} };
        const mhrReport = verifyNativeMomentum(archive, ${JSON.stringify(reference.cases)});
        verifyNativeBody(archive);
        const proof = bodyWorkerProof();
        globalThis.__tnBodyRequests = proof.messages;
        globalThis.__tnVerifyBodyReplies = replies => __tnMhrReport(proof.verify(replies));
        __tnMhrReport(mhrReport + "\\n" + "native metahuman " + verifyNativeHeadKernels() + "\\n" + "native metahuman " + verifyNativeExtremities() + "\\nnative metahuman " + verifyNativeRig() + "\\nnative metahuman " + verifyNativeSoftTissue() + "\\nnative metahuman " + verifyNativeConform());
      } else {
        startBodyWorker();
      }
    `,
    resolveDir: dirname(fileURLToPath(import.meta.url)),
  },
  bundle: true,
  format: "iife",
  target: "es2022",
  outfile: resolve(output),
});
