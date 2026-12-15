/// <reference types="node" />
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startStreamOrigin } from "../scripts/stream-origin.mjs";

const SONG_BYTES = 300_000;
const PREFIX_BYTES = 64 * 1024;
const CUT_AFTER = PREFIX_BYTES + 100 * 1024;
const SONG_NAMES = ["pattern.wav", "song-2.ogg", "song-20.ogg", "song-60.ogg"];

interface IRunRequest {
  at: number;
  name: string;
  range: string | null;
  status: number;
  bytesSent: number;
}

interface IRunState {
  requests: IRunRequest[];
  bytesSent: number;
  prefixSentAt: number | null;
  gateOpen: boolean;
  gateOpenedAt: number | null;
  active: number;
  closedEarly: number;
  now: number;
}

interface IOrigin {
  url: string;
  close(): Promise<void>;
}

let origin: IOrigin;
let dir = "";

/** Deterministic fixture bytes, so the two songs and the pattern differ only by name. */
function songBytes(): Buffer {
  const buffer = Buffer.alloc(SONG_BYTES);
  for (let index = 0; index < SONG_BYTES; index += 1) buffer[index] = index % 251;
  return buffer;
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "tn-stream-origin-"));
  const bytes = songBytes();
  for (const name of SONG_NAMES) writeFileSync(join(dir, name), bytes);
  origin = await startStreamOrigin({ port: 0, dir });
});

afterAll(async () => {
  await origin?.close();
  rmSync(dir, { recursive: true, force: true });
});

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function stats(run: string): Promise<IRunState> {
  const response = await fetch(`${origin.url}/stats/${run}`);
  return (await response.json()) as IRunState;
}

async function waitFor(
  probe: () => Promise<boolean>,
  label: string,
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await probe()) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(20);
  }
}

function bodyReader(response: Response): ReadableStreamDefaultReader<Uint8Array> {
  if (!response.body) throw new Error("response has no body");
  return response.body.getReader();
}

async function readExactly(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  count: number,
): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  while (size < count) {
    const chunk = await reader.read();
    if (chunk.done) break;
    parts.push(chunk.value);
    size += chunk.value.length;
  }
  return Buffer.concat(parts);
}

function known(value: number | null, label: string): number {
  if (typeof value !== "number") throw new Error(`stats has no ${label}`);
  return value;
}

it(
  "holds a gated response after its 64 KiB prefix until the run gate opens",
  { timeout: 20_000 },
  async () => {
    const run = "gate-a";
    const response = await fetch(`${origin.url}/song/song-2.ogg?run=${run}`);
    expect(response.status).toBe(200);
    const reader = bodyReader(response);
    const prefix = await readExactly(reader, PREFIX_BYTES);
    expect(prefix.length).toBe(PREFIX_BYTES);
    expect(prefix.equals(songBytes().subarray(0, PREFIX_BYTES))).toBe(true);

    const pending = reader.read();
    const early = await Promise.race([pending, sleep(300).then(() => null)]);
    expect(early).toBeNull();

    const opened = await fetch(`${origin.url}/gate/${run}/open`, { method: "POST" });
    expect(opened.status).toBe(200);

    const first = await pending;
    let total = PREFIX_BYTES + (first.done ? 0 : first.value.length);
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      total += chunk.value.length;
    }
    expect(total).toBe(SONG_BYTES);

    await waitFor(async () => (await stats(run)).bytesSent === SONG_BYTES, "every byte sent");
    const state = await stats(run);
    expect(known(state.prefixSentAt, "prefixSentAt")).toBeLessThanOrEqual(
      known(state.gateOpenedAt, "gateOpenedAt"),
    );
    expect(state.bytesSent).toBe(SONG_BYTES);
    expect(state.active).toBe(0);
  },
);

it("answers fail=403 with an empty 403 and still records the request", async () => {
  const run = "blocked-b";
  const response = await fetch(`${origin.url}/song/song-2.ogg?run=${run}&fail=403`);
  expect(response.status).toBe(403);
  expect((await response.text()).length).toBe(0);
  const state = await stats(run);
  expect(state.requests.length).toBe(1);
  expect(state.requests[0]?.status).toBe(403);
  expect(state.requests[0]?.bytesSent).toBe(0);
});

it("corrupts exactly the byte at absolute offset 70000", async () => {
  const run = "corrupt-c";
  const response = await fetch(`${origin.url}/song/song-2.ogg?run=${run}&gate=0&fail=corrupt`);
  expect(response.status).toBe(200);
  const body = Buffer.from(await response.arrayBuffer());
  const expected = songBytes();
  expected.writeUInt8(expected.readUInt8(70_000) ^ 0xff, 70_000);
  expect(body.length).toBe(SONG_BYTES);
  expect(body.equals(expected)).toBe(true);
});

it("cuts the socket after 65536 + 102400 body bytes", { timeout: 20_000 }, async () => {
  const run = "cut-d";
  const response = await fetch(`${origin.url}/song/song-60.ogg?run=${run}&gate=0&fail=cut`);
  expect(response.status).toBe(200);
  let received: number | null = null;
  try {
    received = (await response.arrayBuffer()).byteLength;
  } catch {
    received = null;
  }
  expect(received === null || received < SONG_BYTES).toBe(true);
  await waitFor(
    async () => (await stats(run)).requests[0]?.bytesSent === CUT_AFTER,
    "the cut byte count",
  );
  const state = await stats(run);
  expect(state.requests[0]?.bytesSent).toBe(CUT_AFTER);
  await waitFor(async () => (await stats(run)).closedEarly >= 1, "the early close");
});

it("honours a byte range only when ranges=1", { timeout: 20_000 }, async () => {
  const ranged = await fetch(`${origin.url}/song/song-60.ogg?run=range-e&gate=0`, {
    headers: { Range: "bytes=100000-" },
  });
  expect(ranged.status).toBe(206);
  expect(ranged.headers.get("accept-ranges")).toBe("bytes");
  expect(ranged.headers.get("content-range")).toBe(`bytes 100000-${SONG_BYTES - 1}/${SONG_BYTES}`);
  const rangedBody = Buffer.from(await ranged.arrayBuffer());
  expect(rangedBody.length).toBe(SONG_BYTES - 100_000);
  expect(rangedBody.readUInt8(0)).toBe(100_000 % 251);

  const plain = await fetch(`${origin.url}/song/song-60.ogg?run=range-f&gate=0&ranges=0`, {
    headers: { Range: "bytes=100000-" },
  });
  expect(plain.status).toBe(200);
  expect(plain.headers.get("accept-ranges")).toBeNull();
  expect(plain.headers.get("content-range")).toBeNull();
  expect((await plain.arrayBuffer()).byteLength).toBe(SONG_BYTES);
});

it(
  "stops waiting on the gate when the client aborts, and writes nothing more",
  { timeout: 20_000 },
  async () => {
    const run = "abort-g";
    const controller = new AbortController();
    const response = await fetch(`${origin.url}/song/song-2.ogg?run=${run}`, {
      signal: controller.signal,
    });
    const reader = bodyReader(response);
    expect((await readExactly(reader, PREFIX_BYTES)).length).toBe(PREFIX_BYTES);

    controller.abort();
    await waitFor(async () => {
      const state = await stats(run);
      return state.active === 0 && state.closedEarly >= 1;
    }, "the server to notice the abort");

    const opened = await fetch(`${origin.url}/gate/${run}/open`, { method: "POST" });
    expect(opened.status).toBe(200);
    await sleep(200);
    const state = await stats(run);
    expect(state.active).toBe(0);
    expect(state.bytesSent).toBe(PREFIX_BYTES);
    expect(state.closedEarly).toBeGreaterThanOrEqual(1);
  },
);
