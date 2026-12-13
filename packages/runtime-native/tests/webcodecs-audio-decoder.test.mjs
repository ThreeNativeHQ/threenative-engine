import assert from "node:assert/strict";
import vm from "node:vm";
import { test } from "vitest";
import { createGuestContext, guest, readRuntimeScript } from "./embedded-js.mjs";

// PRD-979: the host's WebCodecs `AudioDecoder` for Vorbis, which `AudioBus.stream` drives on every
// target. The native decoder (`__tnVorbis*`, stb_vorbis pushdata) is faked here: each packet byte
// `n` decodes to `n` frames of value `n / 100` on two channels, and a packet starting with 0xff
// is corrupt. `tests/audio_decode_ogg_test.cpp` proves the real native half on a real Ogg file.

function setup() {
  const opened = [];
  const closed = [];
  const context = createGuestContext({
    __tnVorbisOpen(description) {
      if (description.length === 0 || description[0] !== 2) throw new Error("bad Vorbis description");
      opened.push(description.length);
      return { id: opened.length, channels: 2, sampleRate: 48000 };
    },
    __tnVorbisDecode(_id, packet) {
      if (packet[0] === 0xff) throw new Error("corrupt packet");
      const frames = packet[0];
      const planes = new Float32Array(frames * 2);
      for (let i = 0; i < frames; i++) {
        planes[i] = frames / 100;
        planes[frames + i] = -frames / 100;
      }
      return planes;
    },
    __tnVorbisClose(id) {
      closed.push(id);
    },
  });
  context.console = { error() {} };
  vm.runInContext(readRuntimeScript("webcodecs-audio-decoder"), context);
  return { context, opened, closed };
}

test("decode outputs AudioData asynchronously, in order, and flush waits for every packet", async () => {
  const { context } = setup();
  const result = await vm.runInContext(
    `(async () => {
      const outputs = [];
      const errors = [];
      const decoder = new AudioDecoder({ output: (d) => outputs.push(d), error: (e) => errors.push(e.message) });
      decoder.configure({ codec: "vorbis", sampleRate: 48000, numberOfChannels: 2, description: new Uint8Array([2, 1, 1, 9, 9, 9]) });
      const state = decoder.state;
      const reused = new Uint8Array([3]);
      decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: 0, data: reused }));
      reused[0] = 0; // the chunk owns a copy
      decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: 10, data: new Uint8Array([0]) }));
      decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: 20, data: new Uint8Array([5]) }));
      const queued = decoder.decodeQueueSize;
      const syncOutputs = outputs.length;
      await decoder.flush();
      const data = outputs[1];
      const right = new Float32Array(2);
      data.copyTo(right, { planeIndex: 1, frameOffset: 3, frameCount: 2, format: "f32-planar" });
      const shape = outputs.map((d) => [d.numberOfFrames, d.numberOfChannels, d.sampleRate, d.timestamp, d.format]);
      data.close();
      let afterClose = "";
      try { data.copyTo(right, { planeIndex: 0 }); } catch (e) { afterClose = e.name; }
      return { state, queued, syncOutputs, after: decoder.decodeQueueSize, shape, right: Array.from(right), afterClose, errors };
    })()`,
    context,
  );
  assert.deepEqual(guest(result), {
    state: "configured",
    queued: 3,
    syncOutputs: 0,
    after: 0,
    // The empty (priming) packet yields no output, as WebCodecs does for Vorbis' first packet.
    shape: [
      [3, 2, 48000, 0, "f32-planar"],
      [5, 2, 48000, 20, "f32-planar"],
    ],
    right: [-0.05000000074505806, -0.05000000074505806],
    afterClose: "InvalidStateError",
    errors: [],
  });
});

test("a corrupt packet closes the decoder through the error callback", async () => {
  const { context, closed } = setup();
  const result = await vm.runInContext(
    `(async () => {
      const errors = [];
      const decoder = new AudioDecoder({ output() {}, error: (e) => errors.push(e.name + ": " + e.message) });
      decoder.configure({ codec: "vorbis", description: new Uint8Array([2, 1, 1, 9, 9, 9]) });
      decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: 0, data: new Uint8Array([255]) }));
      let flushed = "";
      try { await decoder.flush(); flushed = "resolved"; } catch (e) { flushed = e.name; }
      let decodeAfter = "";
      try { decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: 0, data: new Uint8Array([1]) })); } catch (e) { decodeAfter = e.name; }
      return { errors, state: decoder.state, flushed, decodeAfter };
    })()`,
    context,
  );
  assert.deepEqual(guest(result), {
    errors: ["EncodingError: corrupt packet"],
    state: "closed",
    flushed: "AbortError",
    decodeAfter: "InvalidStateError",
  });
  assert.deepEqual(closed, [1]);
});

test("an unsupported codec or a bad description fails closed; close drops queued work", async () => {
  const { context, closed } = setup();
  const result = await vm.runInContext(
    `(async () => {
      const errors = [];
      const a = new AudioDecoder({ output() {}, error: (e) => errors.push(e.name) });
      a.configure({ codec: "opus" });
      const b = new AudioDecoder({ output() {}, error: (e) => errors.push(e.name) });
      b.configure({ codec: "vorbis", description: new Uint8Array([7]) });
      const outputs = [];
      const c = new AudioDecoder({ output: (d) => outputs.push(d), error: (e) => errors.push(e.name) });
      c.configure({ codec: "vorbis", description: new Uint8Array([2, 1, 1, 9, 9, 9]) });
      c.decode(new EncodedAudioChunk({ type: "key", timestamp: 0, data: new Uint8Array([4]) }));
      c.close();
      await Promise.resolve(); await Promise.resolve();
      const supported = (await AudioDecoder.isConfigSupported({ codec: "vorbis" })).supported;
      const unsupported = (await AudioDecoder.isConfigSupported({ codec: "mp3" })).supported;
      return { errors, states: [a.state, b.state, c.state], outputs: outputs.length, queue: c.decodeQueueSize, supported, unsupported };
    })()`,
    context,
  );
  assert.deepEqual(guest(result), {
    errors: ["NotSupportedError", "NotSupportedError"],
    states: ["closed", "closed", "closed"],
    outputs: 0,
    queue: 0,
    supported: true,
    unsupported: false,
  });
  assert.deepEqual(closed, [1]);
});
