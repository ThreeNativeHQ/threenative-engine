/**
 * PRD-979 fixture: a controlled Ogg Vorbis origin for streamed music.
 *
 * Generates two Vorbis songs with ffmpeg when they are missing, then serves them with the
 * behaviours a streaming player has to survive: a first-bytes gate, byte ranges, a 403, an abrupt
 * cut and one corrupted byte, plus a probe/stats sink the game reports into. Node stdlib only.
 */
import { spawnSync } from "node:child_process";
import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pathToFileURL } from "node:url";

const PREFIX_BYTES = 64 * 1024;
const CUT_AFTER = PREFIX_BYTES + 100 * 1024;
const CORRUPT_OFFSET = 70_000;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_READINGS = 20_000;
const RUN_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SONG_NAMES = new Set(["song-2", "song-20", "song-60"]);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Cache-Control": "no-store",
};

/** Generate the fixture songs into `dir` with ffmpeg; existing files are left alone. */
export async function ensureSongs(dir) {
  mkdirSync(dir, { recursive: true });
  const pattern = join(dir, "pattern.wav");
  // Low noise under the tone: a pure sine encodes at ~26 kbps, so 64 KiB would hold the whole song
  // and the gate would prove nothing. With it the managed encoder holds ~128 kbps.
  const tone = (seed) => `0.5*sin(2*PI*(300+100*floor(t))*t)+0.05*(2*random(${seed})-1)`;
  const song = (name, loops) => [
    join(dir, `${name}.ogg`),
    "ogg",
    [
      "-stream_loop",
      String(loops),
      "-i",
      pattern,
      "-c:a",
      "libvorbis",
      "-b:a",
      "128k",
      "-minrate",
      "128k",
      "-maxrate",
      "128k",
      "-ar",
      "48000",
      "-ac",
      "2",
    ],
  ];
  const jobs = [
    [
      pattern,
      "wav",
      [
        "-f",
        "lavfi",
        "-i",
        `aevalsrc=${tone(0)}|${tone(1)}:s=48000:d=10`,
        "-c:a",
        "pcm_s16le",
        "-ac",
        "2",
      ],
    ],
    song("song-2", 11),
    song("song-20", 1),
    song("song-60", 359),
  ];
  for (const [out, format, args] of jobs) {
    if (!existsSync(out)) encode(out, format, args);
  }
  // The local-file failure cases (`source=file`): the same corrupted byte and cut the origin
  // applies on the wire, written to disk.
  const song20 = readFileSync(join(dir, "song-20.ogg"));
  const corrupt = Buffer.from(song20);
  corrupt[CORRUPT_OFFSET] ^= 0xff;
  writeFileSync(join(dir, "song-20-corrupt.ogg"), corrupt);
  writeFileSync(join(dir, "song-20-cut.ogg"), song20.subarray(0, CUT_AFTER));
}

/** Encode into a temp name and rename, so an interrupted run leaves no half file. */
function encode(out, format, args) {
  const temp = `${out}.${process.pid}.tmp`;
  rmSync(temp, { force: true });
  const result = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-nostdin", "-y", ...args, "-f", format, temp],
    {
      encoding: "utf8",
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  if (result.error || result.status !== 0) {
    rmSync(temp, { force: true });
    const reason = result.error?.message ?? `exit ${result.status}`;
    const stderr = (result.stderr ?? "").trim().split("\n").slice(-6).join("\n");
    throw new Error(`ffmpeg could not write ${out} (${reason}):\n${stderr}`);
  }
  renameSync(temp, out);
}

/** Start the fixture origin; resolves once it is listening. `port: 0` picks a free port. */
export async function startStreamOrigin({ port = 5184, host = "127.0.0.1", dir } = {}) {
  if (!dir) throw new Error("startStreamOrigin needs a dir");
  await ensureSongs(dir);
  const runs = new Map();
  const gateWaiters = new Map();
  const context = { dir, runs, gateWaiters };
  const server = createServer((request, response) => {
    handle(request, response, context).catch((error) => {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      send(response, 500, `${error?.message ?? error}\n`);
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  return {
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    async close() {
      const closed = new Promise((resolve) => server.close(() => resolve()));
      server.closeAllConnections();
      await closed;
    },
  };
}

async function handle(request, response, context) {
  const url = new URL(request.url ?? "/", "http://stream-origin");
  if (request.method === "OPTIONS") {
    response.writeHead(204, CORS_HEADERS);
    response.end();
    return;
  }
  const parts = url.pathname.split("/").filter((part) => part !== "");
  const [head, tail, action] = parts;
  if (request.method === "GET" && head === "song" && parts.length === 2 && tail.endsWith(".ogg")) {
    const name = tail.slice(0, -".ogg".length);
    if (!SONG_NAMES.has(name)) {
      send(response, 404, "unknown song\n");
      return;
    }
    await serveSong(request, response, url, name, context);
    return;
  }
  if (request.method === "POST" && head === "gate" && parts.length === 3 && action === "open") {
    await openGate(request, response, tail, context);
    return;
  }
  if (request.method === "POST" && head === "stall" && parts.length === 2) {
    await stall(request, response, tail, context);
    return;
  }
  if (request.method === "POST" && head === "probe" && parts.length === 2) {
    await recordProbe(request, response, tail, context);
    return;
  }
  if (request.method === "GET" && head === "stats" && parts.length === 2) {
    if (!RUN_ID.test(tail)) {
      send(response, 400, "bad run id\n");
      return;
    }
    const run = getRun(context.runs, tail);
    send(response, 200, JSON.stringify({ ...run, now: Date.now() }), {
      "Content-Type": "application/json",
    });
    return;
  }
  send(response, 404, "not found\n");
}

async function serveSong(request, response, url, name, { dir, runs, gateWaiters }) {
  const runId = url.searchParams.get("run") ?? "";
  if (!RUN_ID.test(runId)) {
    send(response, 400, "bad run id\n");
    return;
  }
  const run = getRun(runs, runId);
  const ranges = url.searchParams.get("ranges") !== "0";
  const gated = url.searchParams.get("gate") !== "0";
  const fail = failMode(url.searchParams.get("fail"));
  // Bytes per second after the prefix; 0 is unthrottled. Loopback socket buffers hold megabytes,
  // so without a rate a stall only drains bytes the client already has and never starves it.
  const rate = Math.max(0, Number(url.searchParams.get("rate") ?? "0") || 0);
  const file = join(dir, `${name}.ogg`);
  const size = statSync(file).size;
  const rangeHeader = request.headers.range ?? null;
  const window = ranges ? resolveWindow(size, rangeHeader) : wholeFile(size);
  const record = {
    at: Date.now(),
    name,
    range: rangeHeader,
    status: window?.status ?? 416,
    bytesSent: 0,
  };
  const counters = countBytes(run, record);
  const lifecycle = beginResponse(response, run, record);

  if (fail === "403") {
    record.status = 403;
    send(response, 403);
    return;
  }
  if (!window) {
    record.status = 416;
    send(response, 416, "", { "Content-Range": `bytes */${size}` });
    return;
  }

  const total = window.end - window.start + 1;
  const prefixBytes = writeSongHead(response, file, run, window, ranges, counters);
  if (gated && !run.gateOpen) {
    const opened = await waitForGate(runId, run, gateWaiters, (cancel) => {
      lifecycle.cancel = cancel;
    });
    if (!opened || response.destroyed) return;
  }
  if (total > prefixBytes) {
    lifecycle.stream = pipeSong(file, response, window, prefixBytes, fail, { ...counters, rate });
  } else {
    response.end();
  }
}

function failMode(requested) {
  return requested === "403" || requested === "cut" || requested === "corrupt" ? requested : "none";
}

/** Record the request and stop the file stream and gate wait when the client goes away. */
function beginResponse(response, run, record) {
  const lifecycle = { stream: null, cancel: null };
  run.requests.push(record);
  run.active += 1;
  response.on("error", () => undefined);
  response.on("close", () => {
    run.active -= 1;
    if (response.writableFinished) return;
    run.closedEarly += 1;
    lifecycle.stream?.destroy();
    lifecycle.cancel?.();
  });
  return lifecycle;
}

function countBytes(run, record) {
  return {
    run,
    sent: () => record.bytesSent,
    addBytes: (count) => {
      record.bytesSent += count;
      run.bytesSent += count;
    },
  };
}

/** Write the headers and the first bytes immediately; returns how many were written. */
function writeSongHead(response, file, run, window, ranges, { addBytes }) {
  const total = window.end - window.start + 1;
  response.writeHead(window.status, {
    ...CORS_HEADERS,
    "Content-Type": "audio/ogg",
    "Content-Length": String(total),
    ...(ranges ? { "Accept-Ranges": "bytes" } : {}),
    ...(window.contentRange ? { "Content-Range": window.contentRange } : {}),
  });
  const prefixBytes = Math.min(PREFIX_BYTES, total);
  if (prefixBytes === 0) return 0;
  addBytes(prefixBytes);
  if (run.prefixSentAt == null) run.prefixSentAt = Date.now();
  response.write(readAt(file, window.start, prefixBytes));
  return prefixBytes;
}

/** Stream the rest of the window into the response; the transform counts and mutates the bytes. */
function pipeSong(file, response, window, prefixBytes, fail, counters) {
  const body = bodyTransform(fail, window.start + prefixBytes, counters, () => response.destroy());
  body.run = counters.run;
  body.rate = counters.rate;
  body.on("error", () => response.destroy());
  const stream = createReadStream(file, {
    start: window.start + prefixBytes,
    end: window.end,
    highWaterMark: counters.rate > 0 ? 4096 : PREFIX_BYTES,
  });
  stream.on("error", () => response.destroy());
  stream.pipe(body).pipe(response);
  return stream;
}

function bodyTransform(fail, start, { sent, addBytes }, cut) {
  let offset = start;
  return new Transform({
    transform(chunk, _encoding, callback) {
      let data = chunk;
      if (fail === "corrupt") {
        const index = CORRUPT_OFFSET - offset;
        if (index >= 0 && index < data.length) {
          data = Buffer.from(chunk);
          data[index] ^= 0xff;
        }
      }
      const room = fail === "cut" ? CUT_AFTER - sent() : Number.POSITIVE_INFINITY;
      const head = data.subarray(0, room);
      offset += data.length;
      // Paced from the previous send, so the end of a stall does not burst to catch up.
      const now = Date.now();
      const due = Math.max(this.run?.stallUntil ?? 0, this.nextAt ?? 0, now);
      if (this.rate > 0) this.nextAt = due + (1000 * head.length) / this.rate;
      const wait = due - now;
      const pass = () => {
        addBytes(head.length);
        callback(null, head);
        if (head.length < data.length) setImmediate(cut);
      };
      if (wait > 0) setTimeout(pass, wait);
      else pass();
    },
  });
}

async function openGate(request, response, runId, { runs, gateWaiters }) {
  if (!RUN_ID.test(runId)) {
    send(response, 400, "bad run id\n");
    return;
  }
  const run = getRun(runs, runId);
  const raw = await readBody(request);
  run.gateOpen = true;
  if (run.gateOpenedAt == null) {
    run.gateOpenedAt = Date.now();
    run.bytesAtGateOpen = run.bytesSent;
  }
  run.gateBody = raw === "" ? null : parseOrRaw(raw);
  const waiting = gateWaiters.get(runId);
  if (waiting) {
    for (const fire of [...waiting]) fire(true);
  }
  // 200 with a body, not 204: Playwright reports a bodiless POST reply as net::ERR_ABORTED.
  send(response, 200, "ok\n");
}

/** Hold every body of the run for `ms` from now: the client starves while its socket stays open. */
async function stall(request, response, runId, { runs }) {
  if (!RUN_ID.test(runId)) {
    send(response, 400, "bad run id\n");
    return;
  }
  const body = parseOrRaw(await readBody(request));
  const ms = Number(body?.ms);
  if (!Number.isFinite(ms) || ms < 0 || ms > 60_000) {
    send(response, 400, 'expected {"ms": 0-60000}\n');
    return;
  }
  getRun(runs, runId).stallUntil = Date.now() + ms;
  // 200 with a body, not 204: Playwright reports a bodiless POST reply as net::ERR_ABORTED.
  send(response, 200, "ok\n");
}

async function recordProbe(request, response, runId, { runs }) {
  if (!RUN_ID.test(runId)) {
    send(response, 400, "bad run id\n");
    return;
  }
  let readings;
  try {
    readings = JSON.parse(await readBody(request));
  } catch {
    send(response, 400, "invalid json\n");
    return;
  }
  const isReading = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
  if (!Array.isArray(readings) || !readings.every(isReading)) {
    send(response, 400, "expected an array of objects\n");
    return;
  }
  const run = getRun(runs, runId);
  run.readings.push(...readings);
  if (run.readings.length > MAX_READINGS)
    run.readings.splice(0, run.readings.length - MAX_READINGS);
  // 200 with a body, not 204: Playwright reports a bodiless POST reply as net::ERR_ABORTED.
  send(response, 200, "ok\n");
}

function getRun(runs, runId) {
  let run = runs.get(runId);
  if (!run) {
    run = {
      requests: [],
      bytesSent: 0,
      prefixSentAt: null,
      gateOpen: false,
      gateOpenedAt: null,
      bytesAtGateOpen: null,
      stallUntil: 0,
      gateBody: null,
      active: 0,
      closedEarly: 0,
      readings: [],
    };
    runs.set(runId, run);
  }
  return run;
}

/** The byte window a response carries; null when the Range header cannot be satisfied. */
function resolveWindow(size, rangeHeader) {
  const match = rangeHeader ? /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim()) : null;
  if (!match || (match[1] === "" && match[2] === "")) return wholeFile(size);
  let start;
  let end;
  if (match[1] === "") {
    start = Math.max(0, size - Number(match[2]));
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (start > end || start >= size) return null;
  return { status: 206, start, end, contentRange: `bytes ${start}-${end}/${size}` };
}

function wholeFile(size) {
  return { status: 200, start: 0, end: size - 1, contentRange: null };
}

function readAt(file, start, length) {
  const descriptor = openSync(file, "r");
  const buffer = Buffer.allocUnsafe(length);
  try {
    readSync(descriptor, buffer, 0, length, start);
  } finally {
    closeSync(descriptor);
  }
  return buffer;
}

function waitForGate(runId, run, gateWaiters, register) {
  if (run.gateOpen) return Promise.resolve(true);
  return new Promise((resolve) => {
    let set = gateWaiters.get(runId);
    if (!set) {
      set = new Set();
      gateWaiters.set(runId, set);
    }
    const waiters = set;
    const fire = (opened) => {
      waiters.delete(fire);
      resolve(opened);
    };
    waiters.add(fire);
    register(() => fire(false));
  });
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      if (size >= MAX_BODY_BYTES) return;
      size += chunk.length;
      chunks.push(chunk);
    });
    request.on("end", () =>
      resolve(Buffer.concat(chunks).subarray(0, MAX_BODY_BYTES).toString("utf8")),
    );
    request.on("error", reject);
  });
}

function parseOrRaw(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function send(response, status, body = "", headers = {}) {
  if (status === 204) {
    response.writeHead(204, { ...CORS_HEADERS, ...headers });
    response.end();
    return;
  }
  response.writeHead(status, {
    ...CORS_HEADERS,
    "Content-Type": "text/plain; charset=utf-8",
    ...headers,
    "Content-Length": String(Buffer.byteLength(body)),
  });
  response.end(body);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const origin = await startStreamOrigin({
    port: Number(process.env.STREAM_ORIGIN_PORT || 5184),
    dir: process.env.STREAM_ORIGIN_DIR || join(import.meta.dirname, "..", ".stream-fixture"),
  });
  process.stdout.write(`TN_STREAM_ORIGIN:${origin.url}\n`);
  const stop = () => {
    origin.close().then(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
