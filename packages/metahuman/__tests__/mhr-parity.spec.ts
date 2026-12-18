import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { afterEach, expect, it, vi } from "vitest";
import { readMomentumArchive, unpackMomentumArchive } from "../src/body/momentum/archive.js";
import { createMomentumBody } from "../src/body/momentum/index.js";

afterEach(() => vi.unstubAllGlobals());

it("fails closed when a native runtime lacks the Momentum ABI", () => {
  const archive = unpackMomentumArchive(
    gunzipSync(readFileSync(new URL("../fixtures/synthetic-mhr.fmr", import.meta.url))),
  );
  vi.stubGlobal("__THREENATIVE_NATIVE__", {});
  expect(() => createMomentumBody(archive)).toThrow("TN_NATIVE_MHR_MISSING");
});

it("loads and validates gzip when the host has no DecompressionStream", async () => {
  vi.stubGlobal("DecompressionStream", undefined);
  const bytes = new Uint8Array(
    readFileSync(new URL("../fixtures/synthetic-mhr.fmr", import.meta.url)),
  );
  const archive = await readMomentumArchive({ bytes });
  expect(archive.baseIndex).toHaveLength(73);
  const corrupt = bytes.slice();
  corrupt[corrupt.length - 8] = Number(corrupt[corrupt.length - 8]) ^ 1;
  await expect(readMomentumArchive({ bytes: corrupt })).rejects.toMatchObject({
    code: "TN_MH_FMR_TRUNCATED",
  });
});
