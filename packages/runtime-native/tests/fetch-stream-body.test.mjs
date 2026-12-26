import assert from "node:assert/strict";
import vm from "node:vm";
import { test } from "vitest";
import { createGuestContext, createTimers, guest, readRuntimeScript } from "./embedded-js.mjs";

// PRD-979: `Response.body` on the native host reads on demand. `AudioBus.stream` holds a 64 KiB
// BYOB buffer and reads forward through it, so the host must hand over at most that much per read
// and ask the transfer (or the file) for more only when the game reads again. These tests eval the
// shipped streams and fetch scripts into a bare realm, with the native bridges faked in JS.

function setup(natives = {}) {
  const timers = createTimers();
  const context = createGuestContext({
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    ...natives,
  });
  vm.runInContext(readRuntimeScript("streams-polyfill"), context);
  vm.runInContext(readRuntimeScript("fetch-polyfill"), context);
  return context;
}

/** A fake `__httpStream*` bridge: the test decides when the head, each chunk and the end arrive. */
function fakeHttpStream() {
  const streams = new Map();
  let nextId = 1;
  const bridge = {
    streams,
    __httpStreamOpen(url, options, callback) {
      const id = nextId++;
      streams.set(id, { url, options, callback, pulls: [], cancelled: false });
      return id;
    },
    __httpStreamPull(id, unbounded) {
      streams.get(id).pulls.push(Boolean(unbounded));
    },
    __httpStreamCancel(id) {
      streams.get(id).cancelled = true;
    },
  };
  return bridge;
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test("an http body is pulled one bounded chunk per BYOB read, and only when read", async () => {
  const bridge = fakeHttpStream();
  const context = setup(bridge);
  const pending = vm.runInContext(
    `fetch("https://cdn.example/song.ogg", { cache: "no-store" })`,
    context,
  );
  const stream = bridge.streams.get(1);
  assert.equal(stream.url, "https://cdn.example/song.ogg");
  stream.callback({
    type: "head",
    ok: true,
    status: 200,
    url: stream.url,
    headers: { "content-type": "audio/ogg" },
  });
  const response = await pending;
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "audio/ogg");
  // Resolving the response asks for no body: backpressure starts at zero.
  assert.equal(stream.pulls.length, 0);

  context.__response = response;
  const reader = vm.runInContext(
    `globalThis.__reader = __response.body.getReader({ mode: "byob" })`,
    context,
  );
  assert.ok(reader);
  const read1 = vm.runInContext("__reader.read(new Uint8Array(4))", context);
  await flush();
  assert.deepEqual(stream.pulls, [false], "one bounded pull per read");
  stream.callback({ type: "data", data: new Uint8Array([1, 2, 3, 4, 5, 6]).buffer });
  const first = await read1;
  assert.deepEqual(guest({ done: first.done, value: Array.from(first.value) }), {
    done: false,
    value: [1, 2, 3, 4],
  });
  // The two bytes that did not fit are served without another pull.
  const second = await vm.runInContext("__reader.read(new Uint8Array(4))", context);
  assert.deepEqual(Array.from(second.value), [5, 6]);
  assert.equal(stream.pulls.length, 1);

  const read3 = vm.runInContext("__reader.read(new Uint8Array(4))", context);
  await flush();
  assert.equal(stream.pulls.length, 2);
  stream.callback({ type: "end" });
  const third = await read3;
  assert.equal(third.done, true);
});

test("cancelling the body cancels the transfer, and an abort after the head fails the read", async () => {
  const bridge = fakeHttpStream();
  const context = setup(bridge);
  const response = await (() => {
    const pending = vm.runInContext(
      `globalThis.__controller = new AbortController(); fetch("https://cdn.example/a.ogg", { signal: __controller.signal })`,
      context,
    );
    bridge.streams
      .get(1)
      .callback({
        type: "head",
        ok: true,
        status: 200,
        url: "https://cdn.example/a.ogg",
        headers: {},
      });
    return pending;
  })();
  context.__response = response;
  const read = vm.runInContext(
    `(async () => { const r = __response.body.getReader({ mode: "byob" }); const p = r.read(new Uint8Array(8)); __controller.abort(); try { await p; return "resolved"; } catch (e) { return e.message; } })()`,
    context,
  );
  assert.equal(await read, "AbortError");
  assert.equal(bridge.streams.get(1).cancelled, true, "abort must reach the native transfer");

  const pending2 = vm.runInContext(`fetch("https://cdn.example/b.ogg")`, context);
  bridge.streams
    .get(2)
    .callback({
      type: "head",
      ok: true,
      status: 200,
      url: "https://cdn.example/b.ogg",
      headers: {},
    });
  context.__response2 = await pending2;
  await vm.runInContext("__response2.body.cancel()", context);
  assert.equal(bridge.streams.get(2).cancelled, true);
});

test("an abort before the head rejects fetch and cancels; a failed transfer rejects fetch", async () => {
  const bridge = fakeHttpStream();
  const context = setup(bridge);
  const aborted = vm.runInContext(
    `(() => { const c = new AbortController(); const p = fetch("https://cdn.example/x.ogg", { signal: c.signal }); c.abort(); return p.then(() => "resolved", (e) => e.message); })()`,
    context,
  );
  assert.equal(await aborted, "AbortError");
  assert.equal(bridge.streams.get(1).cancelled, true);

  const refused = vm.runInContext(
    `fetch("https://cdn.example/down.ogg").then(() => "resolved", (e) => e.message)`,
    context,
  );
  bridge.streams.get(2).callback({ type: "end", error: "Couldn't connect to server" });
  assert.equal(await refused, "Fetch error: Couldn't connect to server");
});

test("arrayBuffer() on a streamed body pulls unbounded and joins every chunk", async () => {
  const bridge = fakeHttpStream();
  const context = setup(bridge);
  const pending = vm.runInContext(`fetch("https://cdn.example/level.json")`, context);
  const stream = bridge.streams.get(1);
  stream.callback({ type: "head", ok: true, status: 200, url: stream.url, headers: {} });
  context.__response = await pending;
  const text = vm.runInContext("__response.text()", context);
  await flush();
  assert.deepEqual(stream.pulls, [true]);
  stream.callback({ type: "data", data: new TextEncoder().encode('{"a":').buffer });
  await flush();
  stream.callback({ type: "data", data: new TextEncoder().encode("1}").buffer });
  await flush();
  stream.callback({ type: "end" });
  assert.equal(await text, '{"a":1}');
  await assert.rejects(
    vm.runInContext("__response.arrayBuffer()", context),
    /already been consumed/u,
  );
});

test("a file body reads bounded ranges forward, never the whole file, and 404s a missing file", async () => {
  const file = new Uint8Array(200_000).map((_, i) => i % 251);
  const reads = [];
  let wholeReads = 0;
  const context = setup({
    __readFileRangeAsync(path, offset, length, callback) {
      reads.push([path, offset, length]);
      if (path === "missing.ogg") callback(null, null);
      else callback(file.slice(offset, offset + length).buffer, undefined);
    },
    __readFileAsync(_path, callback) {
      wholeReads += 1;
      callback(file.buffer.slice(0), undefined);
    },
  });
  context.__response = await vm.runInContext(`fetch("songs/song-2.ogg")`, context);
  assert.deepEqual(reads, [["songs/song-2.ogg", 0, 65536]], "fetch reads only the first chunk");
  const result = await vm.runInContext(
    `(async () => {
      const reader = __response.body.getReader({ mode: "byob" });
      let buffer = new Uint8Array(65536);
      let total = 0, sum = 0;
      for (;;) {
        const { done, value } = await reader.read(buffer);
        if (done) break;
        total += value.byteLength;
        for (const b of value) sum += b;
        buffer = new Uint8Array(value.buffer);
      }
      return { total, sum };
    })()`,
    context,
  );
  const expectedSum = file.reduce((a, b) => a + b, 0);
  assert.deepEqual(guest(result), { total: file.length, sum: expectedSum });
  assert.ok(
    reads.every(([, , length]) => length <= 65536),
    "every range is bounded by the reader's buffer",
  );
  assert.equal(reads.at(-1)[1], 196608);
  assert.equal(wholeReads, 0);

  const missing = await vm.runInContext(`fetch("missing.ogg")`, context);
  assert.equal(missing.status, 404);
  assert.equal(missing.ok, false);

  // arrayBuffer() keeps the old single whole-file read for loaders.
  const whole = await vm.runInContext(
    `fetch("songs/song-2.ogg").then((r) => r.arrayBuffer())`,
    context,
  );
  assert.equal(whole.byteLength, file.length);
  assert.equal(wholeReads, 1);
});

test("a default reader and new Response(stream) still work for Three.js FileLoader", async () => {
  const context = setup();
  const result = await vm.runInContext(
    `(async () => {
      const source = new Response(new Uint8Array([7, 8, 9]));
      const reader = source.body.getReader();
      const chunks = [];
      const stream = new ReadableStream({
        async start(controller) {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value.byteLength);
            controller.enqueue(value);
          }
          controller.close();
        },
      });
      const wrapped = new Response(stream);
      const bytes = new Uint8Array(await wrapped.arrayBuffer());
      const probed = new Response(new Uint8Array([1]));
      void probed.body;
      const afterProbe = new Uint8Array(await probed.arrayBuffer());
      return { chunks, bytes: Array.from(bytes), afterProbe: Array.from(afterProbe) };
    })()`,
    context,
  );
  assert.deepEqual(guest(result), { chunks: [3], bytes: [7, 8, 9], afterProbe: [1] });
});

test("a finished transfer's unasked rest is kept for a later read", async () => {
  // The host hands over the rest of a finished transfer without a pull, so a response the game
  // never reads does not stay open in the host. A reader that comes later still gets every byte.
  const bridge = fakeHttpStream();
  const context = setup(bridge);
  const pending = vm.runInContext(`fetch("https://cdn.example/stats")`, context);
  const stream = bridge.streams.get(1);
  stream.callback({ type: "head", ok: true, status: 200, url: stream.url, headers: {} });
  context.__response = await pending;
  stream.callback({ type: "data", data: new TextEncoder().encode('{"ok":true}').buffer });
  stream.callback({ type: "end" });
  assert.deepEqual(guest(await vm.runInContext("__response.json()", context)), { ok: true });
  assert.deepEqual(stream.pulls, [], "nothing was pulled: the bytes were already here");
});

test("a bulk body reader gets a file in one chunk, so a FileLoader join copies nothing", async () => {
  const size = 200 * 1024;
  const reads = [];
  const context = setup({
    __readFileRangeAsync(_path, offset, length, callback) {
      const bytes = new Uint8Array(size).map((_, i) => i % 251).slice(offset, offset + Math.min(length, size));
      reads.push({ offset, bytes: bytes.byteLength, buffer: bytes.buffer });
      setImmediate(() => callback(bytes.buffer, null));
    },
    __readFileAsync() {
      throw new Error("the body path reads ranges");
    },
  });
  context.__reads = reads;
  // What three's FileLoader does: read the body, feed a new stream, take its arrayBuffer().
  const result = await vm.runInContext(
    `(async () => {
      const response = await fetch("assets/model.glb");
      const reader = response.body.getReader();
      const chunks = [];
      const relay = new ReadableStream({
        async pull(controller) {
          const { done, value } = await reader.read();
          if (done) return controller.close();
          chunks.push(value.byteLength);
          controller.enqueue(value);
        },
      });
      const buffer = await new Response(relay).arrayBuffer();
      return { chunks, length: buffer.byteLength, sum: new Uint8Array(buffer)[100000], same: buffer === __reads.at(-1).buffer };
    })()`,
    context,
  );
  assert.deepEqual(guest(result), { chunks: [size], length: size, sum: 100000 % 251, same: true });
});
