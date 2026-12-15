// WebCodecs `AudioDecoder`, `EncodedAudioChunk` and `AudioData` for Ogg Vorbis (PRD-979).
//
// `AudioBus.stream` decodes through the platform's WebCodecs decoder on every target, so the host
// supplies one instead of a second, native-only streaming path. Only codec "vorbis" is
// implemented: `configure` takes the Xiph-laced headers as `description`, each chunk is one Vorbis
// packet, and the output is planar float. The native half (`__tnVorbisOpen`, `__tnVorbisDecode`,
// `__tnVorbisClose` in audio_bindings.cpp) wraps stb_vorbis's pushdata API.
//
// Decoding runs on the game thread in a promise job queued by `decode`, so `output` is always
// asynchronous to the call, `decodeQueueSize` counts the queued packets and `flush` resolves after
// every one of them. It never runs on the mixer's callback.
(() => {
  if (typeof globalThis.AudioDecoder !== "undefined") return;
  const open = globalThis.__tnVorbisOpen;
  const decodePacket = globalThis.__tnVorbisDecode;
  const closeNative = globalThis.__tnVorbisClose;
  if (typeof open !== "function") return;

  const named = (name, message) => {
    const error = new Error(message);
    error.name = name;
    return error;
  };

  const messageOf = (error) => (error && typeof error.message === "string" ? error.message : String(error));

  const bytesOf = (data, what) => {
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    throw new TypeError(`${what} must be an ArrayBuffer or an ArrayBufferView`);
  };

  class EncodedAudioChunk {
    constructor(init) {
      if (init === null || typeof init !== "object") throw new TypeError("EncodedAudioChunk needs an init object");
      if (init.type !== "key" && init.type !== "delta")
        throw new TypeError("EncodedAudioChunk: type must be 'key' or 'delta'");
      if (typeof init.timestamp !== "number" || !Number.isFinite(init.timestamp))
        throw new TypeError("EncodedAudioChunk: timestamp must be a finite number");
      // The chunk owns a copy, as the spec says, so the caller may reuse its buffer at once.
      this._data = bytesOf(init.data, "EncodedAudioChunk data").slice();
      this.type = init.type;
      this.timestamp = init.timestamp;
      this.duration = init.duration === undefined ? null : init.duration;
      this.byteLength = this._data.byteLength;
    }

    copyTo(destination) {
      const target = bytesOf(destination, "EncodedAudioChunk.copyTo destination");
      if (target.byteLength < this.byteLength) throw new TypeError("EncodedAudioChunk.copyTo destination is too small");
      target.set(this._data);
    }
  }

  class AudioData {
    constructor(init) {
      if (init === null || typeof init !== "object") throw new TypeError("AudioData needs an init object");
      if (init.format !== "f32-planar") throw named("NotSupportedError", "AudioData: only f32-planar is supported");
      const frames = init.numberOfFrames;
      const channels = init.numberOfChannels;
      if (!(frames > 0) || !(channels > 0) || !(init.sampleRate > 0))
        throw new TypeError("AudioData: numberOfFrames, numberOfChannels and sampleRate must be positive");
      const samples = init.data instanceof Float32Array ? init.data : new Float32Array(bytesOf(init.data, "AudioData data").slice().buffer);
      if (samples.length < frames * channels) throw new TypeError("AudioData: data is shorter than its frames");
      this._planes = samples;
      this.numberOfFrames = frames;
      this.numberOfChannels = channels;
      this.sampleRate = init.sampleRate;
      this.timestamp = init.timestamp;
      this.duration = Math.round((frames / init.sampleRate) * 1e6);
    }

    get format() {
      return this._planes === null ? null : "f32-planar";
    }

    #range(options) {
      if (this._planes === null) throw named("InvalidStateError", "AudioData is closed");
      if (options === null || typeof options !== "object") throw new TypeError("AudioData: copy options are required");
      const format = options.format === undefined ? "f32-planar" : options.format;
      if (format !== "f32-planar") throw named("NotSupportedError", `AudioData: cannot convert to ${format}`);
      const plane = options.planeIndex;
      if (!Number.isInteger(plane) || plane < 0 || plane >= this.numberOfChannels)
        throw new RangeError("AudioData: planeIndex is out of range");
      const offset = options.frameOffset === undefined ? 0 : options.frameOffset;
      if (!Number.isInteger(offset) || offset < 0 || offset > this.numberOfFrames)
        throw new RangeError("AudioData: frameOffset is out of range");
      const count = options.frameCount === undefined ? this.numberOfFrames - offset : options.frameCount;
      if (!Number.isInteger(count) || count < 0 || offset + count > this.numberOfFrames)
        throw new RangeError("AudioData: frameCount is out of range");
      const start = plane * this.numberOfFrames + offset;
      return [start, count];
    }

    allocationSize(options) {
      return this.#range(options)[1] * 4;
    }

    copyTo(destination, options) {
      const [start, count] = this.#range(options);
      const target =
        destination instanceof Float32Array
          ? destination
          : ArrayBuffer.isView(destination) || destination instanceof ArrayBuffer
            ? new Float32Array(
                destination instanceof ArrayBuffer ? destination : destination.buffer,
                destination instanceof ArrayBuffer ? 0 : destination.byteOffset,
                Math.floor((destination.byteLength) / 4),
              )
            : null;
      if (target === null) throw new TypeError("AudioData.copyTo destination must be a buffer");
      if (target.length < count) throw new RangeError("AudioData.copyTo destination is too small");
      target.set(this._planes.subarray(start, start + count));
    }

    clone() {
      if (this._planes === null) throw named("InvalidStateError", "AudioData is closed");
      return new AudioData({
        data: this._planes,
        format: "f32-planar",
        numberOfChannels: this.numberOfChannels,
        numberOfFrames: this.numberOfFrames,
        sampleRate: this.sampleRate,
        timestamp: this.timestamp,
      });
    }

    close() {
      this._planes = null;
    }
  }

  class AudioDecoder {
    constructor(init) {
      if (init === null || typeof init !== "object" || typeof init.output !== "function" || typeof init.error !== "function")
        throw new TypeError("AudioDecoder needs output and error callbacks");
      this._outputCallback = init.output;
      this._errorCallback = init.error;
      this._native = null;
      this._tail = Promise.resolve();
      // Bumped by reset and close: queued work from an older epoch is dropped, not delivered.
      this._epoch = 0;
      this.state = "unconfigured";
      this.decodeQueueSize = 0;
    }

    static isConfigSupported(config) {
      return Promise.resolve({ supported: Boolean(config) && config.codec === "vorbis", config });
    }

    configure(config) {
      if (this.state === "closed") throw named("InvalidStateError", "AudioDecoder is closed");
      if (config === null || typeof config !== "object" || typeof config.codec !== "string")
        throw new TypeError("AudioDecoder.configure needs a config with a codec");
      this.#release();
      if (config.codec !== "vorbis") {
        this.#fail(named("NotSupportedError", `AudioDecoder: codec '${config.codec}' is not supported`));
        return;
      }
      try {
        this._native = open(bytesOf(config.description, "AudioDecoder description"));
      } catch (error) {
        this.#fail(named("NotSupportedError", messageOf(error)));
        return;
      }
      this.state = "configured";
    }

    decode(chunk) {
      if (this.state !== "configured") throw named("InvalidStateError", "AudioDecoder is not configured");
      if (!(chunk instanceof EncodedAudioChunk)) throw new TypeError("AudioDecoder.decode needs an EncodedAudioChunk");
      const epoch = this._epoch;
      this.decodeQueueSize += 1;
      this._tail = this._tail.then(() => {
        if (epoch !== this._epoch) return;
        this.decodeQueueSize -= 1;
        const native = this._native;
        let planes;
        try {
          planes = decodePacket(native.id, chunk._data);
        } catch (error) {
          this.#fail(named("EncodingError", messageOf(error)));
          return;
        }
        if (planes.length === 0) return;
        const data = new AudioData({
          data: planes,
          format: "f32-planar",
          numberOfChannels: native.channels,
          numberOfFrames: planes.length / native.channels,
          sampleRate: native.sampleRate,
          timestamp: chunk.timestamp,
        });
        try {
          this._outputCallback(data);
        } catch (error) {
          console.error(`AudioDecoder output callback threw: ${messageOf(error)}`);
        }
      });
    }

    flush() {
      if (this.state !== "configured")
        return Promise.reject(named("InvalidStateError", "AudioDecoder is not configured"));
      const epoch = this._epoch;
      return this._tail.then(() => {
        if (epoch !== this._epoch) throw named("AbortError", "AudioDecoder was reset or closed during flush");
      });
    }

    reset() {
      if (this.state === "closed") throw named("InvalidStateError", "AudioDecoder is closed");
      this.#release();
      this.state = "unconfigured";
    }

    close() {
      this.#release();
      this.state = "closed";
    }

    #release() {
      this._epoch += 1;
      this.decodeQueueSize = 0;
      if (this._native !== null) closeNative(this._native.id);
      this._native = null;
    }

    #fail(error) {
      if (this.state === "closed") return;
      this.close();
      try {
        this._errorCallback(error);
      } catch (_) {
        // The error callback's own failure has nowhere further to go.
      }
    }
  }

  globalThis.EncodedAudioChunk = EncodedAudioChunk;
  globalThis.AudioData = AudioData;
  globalThis.AudioDecoder = AudioDecoder;
})();
