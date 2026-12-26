// TextDecoder fallback (only when the engine ships none — e.g. QuickJS).
// Implements the standard UTF-8 behavior the protocol needs: fatal:true
// throws a TypeError on malformed input, nonfatal decoding emits U+FFFD,
// an incomplete trailing sequence survives across { stream: true } calls,
// ArrayBuffer views honor byteOffset/byteLength, and unsupported
// labels/options are rejected instead of silently coerced.
if (typeof TextDecoder === "undefined") {
  const UTF8_LABELS = [
    "unicode-1-1-utf-8",
    "unicode11utf8",
    "unicode20utf8",
    "unicode-2-0-utf-8",
    "utf-8",
    "utf8",
    "x-unicode20utf8",
  ];

  function normalizeEncodingLabel(label) {
    const text = String(label === undefined ? "utf-8" : label)
      .toLowerCase()
      .replace(/[\t\n\f\r ]/g, "");
    if (UTF8_LABELS.indexOf(text) === -1) {
      throw new RangeError(`TextDecoder: unsupported encoding "${text}" (only utf-8 is supported)`);
    }
    return "utf-8";
  }

  function toDecoderOptions(value, what) {
    if (value === undefined || value === null) return {};
    if (typeof value !== "object") {
      throw new TypeError(`${what} must be an object`);
    }
    return value;
  }

  function toDecodeBytes(input) {
    if (input === undefined || input === null) return new Uint8Array(0);
    // ArrayBuffer.isView covers every typed array and DataView, and the
    // (buffer, byteOffset, byteLength) view honors the caller's window.
    if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    if (typeof ArrayBuffer !== "undefined" && input instanceof ArrayBuffer) {
      return new Uint8Array(input);
    }
    if (typeof SharedArrayBuffer !== "undefined" && input instanceof SharedArrayBuffer) {
      return new Uint8Array(input);
    }
    throw new TypeError("TextDecoder.decode input must be an ArrayBuffer or ArrayBuffer view");
  }

  function malformed(fatal, out) {
    if (fatal) throw new TypeError("TextDecoder: malformed UTF-8 sequence");
    out.units[out.length] = 0xfffd;
    out.length += 1;
  }

  // Lead byte -> { needed continuations, first-continuation bounds, point }.
  // The bounds reject overlongs, surrogates and out-of-range points; null
  // means a standalone continuation or impossible lead (0x80-0xC1, 0xF5-0xFF).
  function sequencePlan(lead) {
    if (lead >= 0xc2 && lead <= 0xdf) {
      return { needed: 1, lower: 0x80, upper: 0xbf, point: lead & 0x1f };
    }
    if (lead >= 0xe0 && lead <= 0xef) {
      return {
        needed: 2,
        point: lead & 0x0f,
        lower: lead === 0xe0 ? 0xa0 : 0x80,
        upper: lead === 0xed ? 0x9f : 0xbf,
      };
    }
    if (lead >= 0xf0 && lead <= 0xf4) {
      return {
        needed: 3,
        point: lead & 0x07,
        lower: lead === 0xf0 ? 0x90 : 0x80,
        upper: lead === 0xf4 ? 0x8f : 0xbf,
      };
    }
    return null;
  }

  // Consumes one multibyte sequence at bytes[cursor.index]. An incomplete
  // streaming tail rewinds and returns incomplete:true; a flush emits one
  // replacement. An out-of-bounds continuation is rejected immediately while
  // leaving the offending byte unconsumed.
  function consumeSequence(bytes, cursor, plan, fatal, out, stream) {
    const seqStart = cursor.index;
    cursor.index += 1;
    let lower = plan.lower;
    let upper = plan.upper;
    let point = plan.point;
    for (let seen = 0; seen < plan.needed; seen += 1) {
      if (cursor.index >= bytes.length) {
        if (stream) {
          cursor.index = seqStart;
          return { incomplete: true, point: null };
        }
        malformed(fatal, out);
        cursor.index = bytes.length;
        return { incomplete: false, point: null };
      }
      const continuation = bytes[cursor.index];
      if (continuation < lower || continuation > upper) {
        malformed(fatal, out);
        return { incomplete: false, point: null };
      }
      point = (point << 6) | (continuation & 0x3f);
      cursor.index += 1;
      lower = 0x80;
      upper = 0xbf;
    }
    return { incomplete: false, point };
  }

  // Decoded UTF-16 units go to a block of this size, and each block becomes one string part: an
  // engine takes 8,192 arguments, and the scratch stays bounded instead of twice the input size. One
  // string for each character made a glTF of a few MB cost hundreds of ms and a garbage collection.
  const BLOCK_UNITS = 8192;

  function flushUnits(out) {
    if (out.length === 0) return;
    out.parts.push(String.fromCharCode.apply(null, out.units.subarray(0, out.length)));
    out.length = 0;
  }

  function textOf(out) {
    flushUnits(out);
    return out.parts.join("");
  }

  // Decodes bytes as UTF-8. Returns { text, rest }: rest is the incomplete
  // trailing sequence a streaming caller keeps for the next chunk, or null
  // when everything was consumed (a truncated tail on flush is an error).
  function decodeUtf8(bytes, fatal, stream) {
    // No sequence has more UTF-16 units than bytes. A chunk of BLOCK_UNITS - 3 bytes can end in a
    // sequence of 4, so it writes at most BLOCK_UNITS units.
    const out = { units: new Uint16Array(Math.min(bytes.length, BLOCK_UNITS)), length: 0, parts: [] };
    const cursor = { index: 0 };
    while (cursor.index < bytes.length) {
      flushUnits(out);
      const stop = Math.min(bytes.length, cursor.index + BLOCK_UNITS - 3);
      while (cursor.index < stop) {
        const lead = bytes[cursor.index];
        if (lead <= 0x7f) {
          out.units[out.length] = lead;
          out.length += 1;
          cursor.index += 1;
          continue;
        }
        const plan = sequencePlan(lead);
        if (plan === null) {
          malformed(fatal, out);
          cursor.index += 1;
          continue;
        }
        const step = consumeSequence(bytes, cursor, plan, fatal, out, stream);
        if (step.incomplete) return { text: textOf(out), rest: bytes.slice(cursor.index) };
        if (step.point === null) continue;
        if (step.point > 0xffff) {
          out.units[out.length] = 0xd7c0 + (step.point >> 10);
          out.units[out.length + 1] = 0xdc00 + (step.point & 0x3ff);
          out.length += 2;
        } else {
          out.units[out.length] = step.point;
          out.length += 1;
        }
      }
    }
    const rest = cursor.index < bytes.length ? bytes.slice(cursor.index, bytes.length) : null;
    return { text: textOf(out), rest };
  }

  class TextDecoder {
    // Matches the Web IDL signature constructor(optional DOMString label = "utf-8", ...).
    // biome-ignore lint/style/useDefaultParameterLast: Web IDL default precedes options.
    constructor(label = "utf-8", options) {
      normalizeEncodingLabel(label);
      const settings = toDecoderOptions(options, "TextDecoder options");
      this.encoding = "utf-8";
      this.fatal = Boolean(settings.fatal);
      this.ignoreBOM = Boolean(settings.ignoreBOM);
      this._pending = new Uint8Array(0);
      this._bomChecked = false;
    }
    decode(input, options) {
      const settings = toDecoderOptions(options, "TextDecoder.decode options");
      const stream = Boolean(settings.stream);
      let bytes = toDecodeBytes(input);
      if (this._pending.length > 0) {
        const joined = new Uint8Array(this._pending.length + bytes.length);
        joined.set(this._pending, 0);
        joined.set(bytes, this._pending.length);
        bytes = joined;
        this._pending = new Uint8Array(0);
      }
      const result = decodeUtf8(bytes, this.fatal, stream);
      this._pending = result.rest === null ? new Uint8Array(0) : result.rest;
      let text = result.text;
      // The BOM is stripped once, at the start of the stream, unless ignored.
      if (!this._bomChecked && (text.length > 0 || !stream)) {
        this._bomChecked = true;
        if (!this.ignoreBOM && text.charCodeAt(0) === 0xfeff) {
          text = text.slice(1);
        }
      }
      return text;
    }
  }
  globalThis.TextDecoder = TextDecoder;
}

// TextEncoder polyfill (if not available)
if (typeof TextEncoder === "undefined") {
  class TextEncoder {
    constructor() {
      this.encoding = "utf-8";
    }
    encode(str) {
      const utf8 = unescape(encodeURIComponent(str));
      const result = new Uint8Array(utf8.length);
      for (let i = 0; i < utf8.length; i++) {
        result[i] = utf8.charCodeAt(i);
      }
      return result;
    }
  }
  globalThis.TextEncoder = TextEncoder;
}

// AbortController / AbortSignal polyfill (Web API standard)
// Three.js' FileLoader/GLTFLoader (r168+) construct an AbortController to
// manage fetch cancellation, so these globals must exist or loading throws
// "ReferenceError: AbortController is not defined". MystralNative's native
// fetch cannot cancel an in-flight request, but it honors an aborted signal
// by rejecting the fetch promise (see fetch() below).
if (typeof AbortSignal === "undefined") {
  class AbortSignal {
    constructor() {
      this.aborted = false;
      this.reason = undefined;
      this.onabort = null;
      this._listeners = [];
    }
    addEventListener(type, listener) {
      if (type === "abort" && typeof listener === "function") {
        this._listeners.push(listener);
      }
    }
    removeEventListener(type, listener) {
      if (type === "abort") {
        this._listeners = this._listeners.filter((l) => l !== listener);
      }
    }
    dispatchEvent(event) {
      if (event && event.type === "abort") {
        if (typeof this.onabort === "function") this.onabort(event);
        const listeners = this._listeners.slice();
        for (let i = 0; i < listeners.length; i++) listeners[i](event);
      }
      return true;
    }
    throwIfAborted() {
      if (this.aborted) throw this.reason !== undefined ? this.reason : new Error("AbortError");
    }
    _fireAbort(reason) {
      if (this.aborted) return;
      this.aborted = true;
      this.reason = reason !== undefined ? reason : new Error("AbortError");
      this.dispatchEvent({ type: "abort", target: this });
    }
    static abort(reason) {
      const signal = new AbortSignal();
      signal._fireAbort(reason);
      return signal;
    }
    static timeout(ms) {
      const signal = new AbortSignal();
      setTimeout(() => {
        signal._fireAbort(new Error("TimeoutError"));
      }, ms);
      return signal;
    }
    static any(signals) {
      const result = new AbortSignal();
      const list = Array.from(signals || []);
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (!s) continue;
        if (s.aborted) {
          result._fireAbort(s.reason);
          return result;
        }
        s.addEventListener("abort", () => {
          result._fireAbort(s.reason);
        });
      }
      return result;
    }
  }
  globalThis.AbortSignal = AbortSignal;
}

if (typeof AbortController === "undefined") {
  class AbortController {
    constructor() {
      this.signal = new AbortSignal();
    }
    abort(reason) {
      this.signal._fireAbort(reason);
    }
  }
  globalThis.AbortController = AbortController;
}

// Blob class (Web API standard)
if (typeof Blob === "undefined") {
  class Blob {
    constructor(blobParts = [], options = {}) {
      this.type = options.type || "";

      // Concatenate all parts into a single ArrayBuffer
      let totalSize = 0;
      const parts = [];

      for (const part of blobParts) {
        if (part instanceof ArrayBuffer) {
          parts.push(new Uint8Array(part));
          totalSize += part.byteLength;
        } else if (part instanceof Uint8Array) {
          parts.push(part);
          totalSize += part.byteLength;
        } else if (part instanceof Blob) {
          // Need to get the Blob's internal data
          parts.push(new Uint8Array(part._data));
          totalSize += part._data.byteLength;
        } else if (typeof part === "string") {
          const encoder = new TextEncoder();
          const encoded = encoder.encode(part);
          parts.push(encoded);
          totalSize += encoded.byteLength;
        }
      }

      // Create final buffer
      const buffer = new ArrayBuffer(totalSize);
      const view = new Uint8Array(buffer);
      let offset = 0;
      for (const part of parts) {
        view.set(part, offset);
        offset += part.byteLength;
      }

      this._data = buffer;
      this.size = totalSize;
    }

    async arrayBuffer() {
      return this._data;
    }

    async text() {
      const decoder = new TextDecoder();
      return decoder.decode(new Uint8Array(this._data));
    }

    slice(start = 0, end = this.size, type = "") {
      const data = new Uint8Array(this._data, start, end - start);
      return new Blob([data], { type });
    }

    async stream() {
      // ReadableStream not implemented yet
      throw new Error("Blob.stream() not implemented");
    }
  }
  globalThis.Blob = Blob;
}

// Headers class - mimics Web Headers API
class Headers {
  constructor(init = {}) {
    this._headers = new Map();
    if (init) {
      if (init instanceof Headers) {
        for (const [key, value] of init) {
          this._headers.set(key.toLowerCase(), value);
        }
      } else if (Array.isArray(init)) {
        for (const [key, value] of init) {
          this._headers.set(key.toLowerCase(), value);
        }
      } else if (typeof init === "object") {
        for (const [key, value] of Object.entries(init)) {
          this._headers.set(key.toLowerCase(), value);
        }
      }
    }
  }

  get(name) {
    return this._headers.get(name.toLowerCase()) || null;
  }

  set(name, value) {
    this._headers.set(name.toLowerCase(), value);
  }

  has(name) {
    return this._headers.has(name.toLowerCase());
  }

  delete(name) {
    this._headers.delete(name.toLowerCase());
  }

  entries() {
    return this._headers.entries();
  }

  keys() {
    return this._headers.keys();
  }

  values() {
    return this._headers.values();
  }

  forEach(callback) {
    this._headers.forEach((value, key) => callback(value, key, this));
  }

  [Symbol.iterator]() {
    return this._headers.entries();
  }
}
globalThis.Headers = Headers;

// Response class
//
// A body is either bytes already in hand (`data`, an ArrayBuffer) or a source read on demand
// (PRD-979): `{ read(maxBytes) -> Promise<Uint8Array | null>, readAll() -> Promise<ArrayBuffer>,
// cancel() }`. A streamed `fetch` and `new Response(readableStream)` both give a source.
//
// `body` is a ReadableStream that also hands out a BYOB reader: `read(view)` reads at most
// `view.byteLength` bytes, so a reader with a 64 KiB buffer (`AudioBus.stream`) holds 64 KiB and
// the host pauses the transfer or the file read until the next call. A default reader reads in
// bulk (everything buffered, or the rest of a file) — Three.js' FileLoader reads progress through
// `body`, and one chunk per frame would stall every asset load.
class Response {
  constructor(data, options = {}) {
    this._source = options.source || null;
    this._data = data;
    if (this._source === null && data !== null && data !== undefined) {
      if (typeof data === "string") this._data = new TextEncoder().encode(data).buffer;
      else if (ArrayBuffer.isView(data))
        this._data = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      else if (typeof data.getReader === "function") {
        this._source = streamSource(data);
        this._data = null;
      }
    }
    this._body = null;
    this._used = false;
    this.ok = options.ok !== undefined ? options.ok : true;
    this.status = options.status || 200;
    this.statusText = options.statusText || "OK";
    this.url = options.url || "";
    this.headers = new Headers(options.headers || {});
  }

  get bodyUsed() {
    return this._used;
  }

  get body() {
    if (this._body !== null) return this._body;
    if (this._source === null && !this._data) return null;
    if (this._source === null) {
      let left = this._data.byteLength > 0 ? new Uint8Array(this._data) : null;
      const data = this._data;
      this._source = {
        read: async () => {
          const chunk = left;
          left = null;
          return chunk;
        },
        readAll: async () => data,
        cancel: () => {
          left = null;
        },
      };
      this._data = null;
    }
    // Reading the stream, not reaching for it, is what uses the body: a `body` probe followed by
    // `arrayBuffer()` still works, as it does in a browser.
    this._body = bodyStream(this._source, () => {
      this._used = true;
    });
    return this._body;
  }

  async arrayBuffer() {
    if (this._source === null) return this._data;
    if (this._used) throw new TypeError("Response body has already been consumed");
    this._used = true;
    return this._source.readAll();
  }

  async text() {
    const decoder = new TextDecoder();
    return decoder.decode(new Uint8Array(await this.arrayBuffer()));
  }

  async json() {
    const text = await this.text();
    return JSON.parse(text);
  }

  async blob() {
    return new Blob([await this.arrayBuffer()]);
  }
}

/** A ReadableStream over a body source, with the BYOB reader described above. */
function bodyStream(source, onUse) {
  const stream = new globalThis.ReadableStream(
    {
      // highWaterMark 0: pull only while a read is waiting, never ahead of the reader.
      pull: async (controller) => {
        onUse();
        const chunk = await source.read(undefined);
        if (chunk === null) controller.close();
        else controller.enqueue(chunk);
      },
      cancel: () => source.cancel(),
    },
    { highWaterMark: 0 },
  );
  const defaultReader = stream.getReader.bind(stream);
  let byobLocked = false;
  stream.getReader = (options) => {
    if (!options || options.mode !== "byob") {
      if (byobLocked) throw new TypeError("ReadableStream is locked to a reader");
      return defaultReader(options);
    }
    if (byobLocked || stream.locked) throw new TypeError("ReadableStream is locked to a reader");
    byobLocked = true;
    let leftover = null;
    let finished = false;
    let closedResolve;
    const closed = new Promise((resolve) => {
      closedResolve = resolve;
    });
    return {
      closed,
      async read(view) {
        if (!ArrayBuffer.isView(view) || view.byteLength === 0)
          throw new TypeError("ReadableStreamBYOBReader.read needs a non-empty ArrayBufferView");
        onUse();
        const target = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
        if (finished) return { value: target.subarray(0, 0), done: true };
        let chunk = leftover;
        leftover = null;
        if (chunk === null) chunk = await source.read(target.byteLength);
        if (chunk === null) {
          finished = true;
          closedResolve();
          return { value: target.subarray(0, 0), done: true };
        }
        const take = Math.min(chunk.byteLength, target.byteLength);
        target.set(chunk.subarray(0, take));
        if (take < chunk.byteLength) leftover = chunk.subarray(take);
        return { value: target.subarray(0, take), done: false };
      },
      cancel() {
        finished = true;
        leftover = null;
        source.cancel();
        closedResolve();
        return Promise.resolve();
      },
      releaseLock() {
        byobLocked = false;
      },
    };
  };
  return stream;
}

/** A body source over a ReadableStream (`new Response(stream)`, as FileLoader builds). */
function streamSource(stream) {
  let reader = null;
  const source = {
    async read() {
      reader ??= stream.getReader();
      const result = await reader.read();
      if (result.done) return null;
      const value = result.value;
      if (value instanceof Uint8Array) return value;
      if (ArrayBuffer.isView(value))
        return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      if (value instanceof ArrayBuffer) return new Uint8Array(value);
      return new TextEncoder().encode(String(value));
    },
    readAll() {
      return readAllChunks(source);
    },
    cancel() {
      if (reader !== null) void reader.cancel().catch(() => undefined);
      else void stream.cancel().catch(() => undefined);
    },
  };
  return source;
}

/** Every chunk of a bulk read joined: what `arrayBuffer()` returns for a streamed body. */
async function readAllChunks(source) {
  const chunks = [];
  let length = 0;
  for (;;) {
    const chunk = await source.read(undefined);
    if (chunk === null) break;
    chunks.push(chunk);
    length += chunk.byteLength;
  }
  if (
    chunks.length === 1 &&
    chunks[0].byteOffset === 0 &&
    chunks[0].byteLength === chunks[0].buffer.byteLength
  )
    return chunks[0].buffer;
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out.buffer;
}

/**
 * The host side of one streamed HTTP body: `start(unbounded)` asks the host for the next chunk,
 * which comes back through `deliver`, and `end` reports the transfer's clean end or failure.
 * `read(maxBytes)` asks for a bounded chunk; `read(undefined)` for everything buffered.
 */
function createPullSource(start, cancelTransfer) {
  // `queue`: chunks the host sent with no read waiting (it sends the rest of a finished transfer
  // unasked). Bounded by the host's chunk size; collected with the Response if nobody reads it.
  const state = { waiting: null, done: false, failure: null, closed: false, queue: [] };
  const source = {
    read(maxBytes) {
      if (state.queue.length > 0) return Promise.resolve(state.queue.shift());
      if (state.failure !== null) return Promise.reject(state.failure);
      if (state.done || state.closed) return Promise.resolve(null);
      return new Promise((resolve, reject) => {
        state.waiting = { resolve, reject };
        start(maxBytes === undefined);
      });
    },
    readAll() {
      return readAllChunks(source);
    },
    cancel() {
      if (state.closed) return;
      state.closed = true;
      state.queue = [];
      cancelTransfer();
      const waiting = state.waiting;
      state.waiting = null;
      if (waiting !== null) waiting.resolve(null);
    },
    deliver(chunk) {
      const waiting = state.waiting;
      state.waiting = null;
      if (waiting !== null) waiting.resolve(chunk);
      else if (!state.closed) state.queue.push(chunk);
    },
    end(failure) {
      if (failure) state.failure = failure;
      else state.done = true;
      const waiting = state.waiting;
      state.waiting = null;
      if (waiting === null) return;
      if (failure) waiting.reject(failure);
      else waiting.resolve(null);
    },
  };
  return source;
}

// Request class (Web API standard) - Three.js' FileLoader (r168+) wraps the
// URL in a Request (with headers/credentials/signal) before calling fetch().
class Request {
  constructor(input, init = {}) {
    if (input && typeof input === "object" && typeof input.url === "string") {
      this.url = input.url;
      this.method = init.method || input.method || "GET";
      this.headers = new Headers(init.headers || input.headers || {});
      this.credentials = init.credentials || input.credentials || "same-origin";
      this.signal = init.signal || input.signal || null;
      this.body = init.body !== undefined ? init.body : input.body != null ? input.body : null;
    } else {
      this.url = String(input);
      this.method = init.method || "GET";
      this.headers = new Headers(init.headers || {});
      this.credentials = init.credentials || "same-origin";
      this.signal = init.signal || null;
      this.body = init.body !== undefined ? init.body : null;
    }
    this.mode = init.mode || "cors";
  }
}
globalThis.Request = Request;

// Standard `data:` URL body decoding (RFC 2397 / WHATWG fetch). Native games use data URIs for
// embedded assets — Three.js' SMAANode carries its two lookup tables as base64 PNGs — and the host
// brings no `atob` of its own. Decoding is byte-exact: a malformed escape or base64 digit rejects instead of
// yielding truncated bytes.
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_VALUES = (() => {
  const values = new Int16Array(128).fill(-1);
  for (let i = 0; i < BASE64_ALPHABET.length; i += 1) values[BASE64_ALPHABET.charCodeAt(i)] = i;
  return values;
})();

function decodeBase64Bytes(text) {
  // WHATWG forgiving-base64 decode: strip whitespace, drop one or two trailing
  // "=" only from a multiple-of-four length, reject a remainder of one, then
  // accept the remaining unpadded alphabet. A remainder of two or three is
  // valid unpadded input, not a truncated group.
  const clean = text.replace(/[\t\n\f\r ]/g, "");
  let data = clean;
  if (data.length % 4 === 0 && data.endsWith("==")) data = data.slice(0, -2);
  else if (data.length % 4 === 0 && data.endsWith("=")) data = data.slice(0, -1);
  if (data.length % 4 === 1 || !/^[A-Za-z0-9+/]*$/.test(data))
    throw new TypeError("fetch: invalid base64 in data: URL");
  const bytes = new Uint8Array(Math.floor((data.length * 3) / 4));
  let write = 0;
  let bits = 0;
  let held = 0;
  for (let i = 0; i < data.length; i += 1) {
    bits = (bits << 6) | BASE64_VALUES[data.charCodeAt(i)];
    held += 6;
    if (held < 8) continue;
    held -= 8;
    bytes[write] = bits >> held;
    write += 1;
  }
  return bytes;
}

globalThis.atob ??= (text) => {
  let result = "";
  for (const byte of decodeBase64Bytes(String(text))) result += String.fromCharCode(byte);
  return result;
};
globalThis.btoa ??= (text) => {
  const source = String(text);
  let result = "";
  for (let i = 0; i < source.length; i += 3) {
    const codes = [0, 1, 2].map((offset) => source.charCodeAt(i + offset) || 0);
    if (codes.some((code) => code > 255)) throw new RangeError("btoa: a character is outside Latin-1");
    const bits = codes[0] * 65536 + codes[1] * 256 + codes[2];
    for (let j = 0; j < 4; j += 1)
      result += j > source.length - i ? "=" : BASE64_ALPHABET[(bits >> (18 - 6 * j)) & 63];
  }
  return result;
};

function decodePercentBytes(text) {
  const bytes = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "%") {
      const hex = text.slice(i + 1, i + 3);
      if (!/^[0-9A-Fa-f]{2}$/.test(hex))
        throw new TypeError("fetch: invalid percent-encoding in data: URL");
      bytes.push(Number.parseInt(hex, 16));
      i += 2;
      continue;
    }
    const point = text.codePointAt(i);
    if (point < 0x80) {
      bytes.push(point);
    } else {
      // A literal non-ASCII character is UTF-8 encoded, as the URL parser does.
      const encoded = new TextEncoder().encode(String.fromCodePoint(point));
      for (let j = 0; j < encoded.length; j += 1) bytes.push(encoded[j]);
      if (point > 0xffff) i += 1;
    }
  }
  return new Uint8Array(bytes);
}

function normalizeMediaType(metadata) {
  if (metadata.startsWith(";")) return `text/plain${metadata}`;
  if (metadata.includes("/")) return metadata;
  return "text/plain;charset=US-ASCII";
}

function decodeDataUrl(url) {
  // The URL parser removes the fragment before the data: processor runs, so a
  // raw "#" ends the body while a percent-encoded "%23" stays in it.
  const hash = url.indexOf("#");
  const source = hash === -1 ? url : url.slice(0, hash);
  const comma = source.indexOf(",");
  if (comma === -1) throw new TypeError("fetch: invalid data: URL (missing comma)");
  const metadata = source.slice(5, comma);
  let base64 = false;
  let mimeType = metadata;
  if (/;base64$/i.test(metadata)) {
    base64 = true;
    mimeType = metadata.slice(0, metadata.length - ";base64".length);
  }
  const payload = source.slice(comma + 1);
  let bytes;
  if (base64) {
    // The body is percent-decoded before base64-decoding (WHATWG fetch). A malformed escape or a
    // byte above 0x7f stays outside the base64 alphabet, so the decoder rejects it.
    bytes = decodeBase64Bytes(
      payload.replace(/%([0-9A-Fa-f]{2})/g, (_escape, hex) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      ),
    );
  } else {
    bytes = decodePercentBytes(payload);
  }
  return new Response(bytes.buffer, {
    ok: true,
    status: 200,
    statusText: "OK",
    url: source,
    headers: { "content-type": normalizeMediaType(mimeType) },
  });
}

// Fetch function - supports file://, http://, and https://
// HTTP requests are now async via libuv (non-blocking)
// Accepts either a URL string or a Request object (Three.js passes a Request).
async function fetchRequest(input, options = {}) {
  let url;
  if (input && typeof input === "object" && typeof input.url === "string") {
    // Unwrap a Request object: pull url + per-request fields unless overridden.
    url = input.url;
    if (options.signal === undefined && input.signal) options.signal = input.signal;
    if (options.method === undefined && input.method) options.method = input.method;
    if (options.headers === undefined && input.headers) options.headers = input.headers;
    if (options.body === undefined && input.body != null) options.body = input.body;
  } else {
    url = String(input);
  }

  // AbortController support: reject up-front if the signal is already aborted.
  // The native request itself cannot be cancelled mid-flight, but a late abort
  // rejects the promise (the in-flight native op simply completes and is ignored).
  const signal = options?.signal;
  const abortError = () =>
    signal && signal.reason !== undefined ? signal.reason : new Error("AbortError");
  if (signal?.aborted) {
    return Promise.reject(abortError());
  }

  // blob: URLs - created via URL.createObjectURL(). Three.js GLTFLoader uses
  // these for embedded (GLB) and external textures, fetched by ImageBitmapLoader.
  if (url.startsWith("blob:")) {
    const blob = typeof URL !== "undefined" && URL._getBlobData ? URL._getBlobData(url) : null;
    if (!blob) {
      return new Response(new ArrayBuffer(0), {
        ok: false,
        status: 404,
        statusText: "Not Found",
        url,
      });
    }
    let data = blob._data;
    if (data instanceof Uint8Array) data = data.buffer;
    if (!(data instanceof ArrayBuffer)) data = new ArrayBuffer(0);
    return new Response(data, {
      ok: true,
      status: 200,
      statusText: "OK",
      url,
      headers: { "content-type": blob.type || "" },
    });
  }

  // data: URLs - an embedded resource, decoded here because no network stack does. Image loaders
  // and asset code pass Three.js' base64 PNG lookup tables through this path.
  if (/^data:/i.test(url)) {
    return decodeDataUrl(url);
  }

  // Check URL type
  if (url.startsWith("http://") || url.startsWith("https://")) {
    // HTTP/HTTPS via async libcurl + libuv (non-blocking). The response resolves when its headers
    // arrive and the body is read on demand (PRD-979): `body` pulls one chunk at a time and the
    // host pauses the transfer in between, `arrayBuffer()` pulls everything.
    const nativeOptions = { ...(options || {}) };
    if (nativeOptions.headers !== undefined && !(nativeOptions.headers instanceof Headers)) {
      nativeOptions.headers = new Headers(nativeOptions.headers);
    }
    if (typeof __httpStreamOpen !== "function")
      return fetchBuffered(url, nativeOptions, signal, abortError);
    return new Promise((resolve, reject) => {
      let id = 0;
      let response = null;
      const source = createPullSource(
        (unbounded) => __httpStreamPull(id, unbounded),
        () => __httpStreamCancel(id),
      );
      id = __httpStreamOpen(url, nativeOptions, (event) => {
        if (event.type === "head") {
          response = new Response(null, {
            ok: event.ok,
            status: event.status,
            statusText: event.ok ? "OK" : "Error",
            url: event.url || url,
            headers: event.headers,
            source,
          });
          resolve(response);
        } else if (event.type === "data") {
          source.deliver(new Uint8Array(event.data));
        } else if (response === null) {
          reject(new Error(`Fetch error: ${event.error || "no response"}`));
        } else {
          source.end(event.error ? new Error(`Fetch error: ${event.error}`) : null);
        }
      });
      if (signal) {
        signal.addEventListener("abort", () => {
          // A real cancel: the host drops the transfer and the server sees the connection close.
          source.end(abortError());
          source.cancel();
          reject(abortError());
        });
      }
    });
  }

  // File URL or relative path - use async file reading for non-blocking I/O
  let path = url;
  if (url.startsWith("file://")) {
    path = url;
  } else if (!url.includes("://")) {
    // Relative path - treat as file
    path = url;
  } else {
    throw new Error(`Unsupported URL scheme: ${url.split("://")[0]}`);
  }

  if (typeof __readFileRangeAsync === "function")
    return fetchFileStreamed(path, url, signal, abortError);
  return fetchFileWhole(path, url, signal, abortError);
}

// One fetch body read: a bounded chunk of a file (PRD-979). `body` reads the file forward one
// chunk per pull; `arrayBuffer()` keeps the old whole-file read, unless the first chunk already
// held the whole file.
const FILE_CHUNK_BYTES = 64 * 1024;

// Resolves the bytes, or null for a file the host reports missing (no data and no error).
function readFileRange(path, offset, length = FILE_CHUNK_BYTES) {
  return new Promise((resolve, reject) => {
    __readFileRangeAsync(path, offset, length, (data, error) => {
      if (error) reject(new Error(`File read error: ${error}`));
      else resolve(data === null || data === undefined ? null : data);
    });
  });
}

function fetchFileStreamed(path, url, signal, abortError) {
  return new Promise((resolve, reject) => {
    if (signal) signal.addEventListener("abort", () => reject(abortError()));
    readFileRange(path, 0).then((first) => {
      if (first === null) {
        resolve(
          new Response(new ArrayBuffer(0), {
            ok: false,
            status: 404,
            statusText: "Not Found",
            url,
          }),
        );
        return;
      }
      let offset = first.byteLength;
      let pendingFirst = first;
      let complete = first.byteLength < FILE_CHUNK_BYTES;
      let cancelled = false;
      const source = {
        // `maxBytes` bounds one read (a BYOB reader's buffer); undefined reads the rest.
        async read(maxBytes) {
          if (cancelled) return null;
          // A bulk reader takes the whole file in one chunk, read again from the start: joining
          // the first chunk to the rest would copy every byte once more.
          if (maxBytes === undefined && pendingFirst !== null && !complete) {
            pendingFirst = null;
            offset = 0;
          }
          if (pendingFirst !== null) {
            const chunk = pendingFirst;
            pendingFirst = null;
            return chunk.byteLength > 0 ? new Uint8Array(chunk) : null;
          }
          if (complete) return null;
          const length = maxBytes === undefined ? Number.MAX_SAFE_INTEGER : maxBytes;
          const chunk = (await readFileRange(path, offset, length)) || new ArrayBuffer(0);
          if (signal?.aborted) throw abortError();
          offset += chunk.byteLength;
          if (chunk.byteLength < length) complete = true;
          return chunk.byteLength > 0 ? new Uint8Array(chunk) : null;
        },
        readAll() {
          if (complete && pendingFirst !== null) return Promise.resolve(pendingFirst);
          return new Promise((done, fail) => {
            __readFileAsync(path, (data, error) => {
              if (error) fail(new Error(`File read error: ${error}`));
              else done(data || new ArrayBuffer(0));
            });
          });
        },
        cancel() {
          cancelled = true;
          pendingFirst = null;
        },
      };
      if (signal) signal.addEventListener("abort", () => source.cancel());
      resolve(new Response(null, { ok: true, status: 200, statusText: "OK", url, source }));
    }, reject);
  });
}

// Use async file reading to avoid blocking the render loop
function fetchFileWhole(path, url, signal, abortError) {
  return new Promise((resolve, reject) => {
    if (signal) signal.addEventListener("abort", () => reject(abortError()));
    __readFileAsync(path, (data, error) => {
      if (error) {
        reject(new Error(`File read error: ${error}`));
      } else if (data === null) {
        resolve(
          new Response(new ArrayBuffer(0), {
            ok: false,
            status: 404,
            statusText: "Not Found",
            url: url,
          }),
        );
      } else {
        resolve(
          new Response(data, {
            ok: true,
            status: 200,
            statusText: "OK",
            url: url,
          }),
        );
      }
    });
  });
}

// The whole-buffer HTTP path, for a host without streamed requests.
function fetchBuffered(url, nativeOptions, signal, abortError) {
  return new Promise((resolve, reject) => {
    if (signal) signal.addEventListener("abort", () => reject(abortError()));
    __httpRequestAsync(url, nativeOptions, (result) => {
      if (result.error) {
        reject(new Error(`Fetch error: ${result.error}`));
      } else {
        resolve(
          new Response(result.data || new ArrayBuffer(0), {
            ok: result.ok,
            status: result.status,
            statusText: result.ok ? "OK" : "Error",
            url: result.url || url,
          }),
        );
      }
    });
  });
}

// Retain actual fetch failures from startup through the final playtest observation.
const networkEntries = [];
let networkRequests = 0;
async function fetch(input, options = {}) {
  const url = input && typeof input.url === "string" ? input.url : String(input);
  const method = options.method || input?.method || "GET";
  networkRequests++;
  try {
    const response = await fetchRequest(input, options);
    if (!response.ok && networkEntries.length <= 256) networkEntries.push({ method, url });
    return response;
  } catch (error) {
    if (networkEntries.length <= 256) networkEntries.push({ method, url });
    throw error;
  }
}
fetch.network = () => {
  if (networkEntries.length > 256)
    throw new Error("TN_PLAYTEST_NETWORK_OVERFLOW: more than 256 failed requests.");
  return { requests: networkRequests, entries: networkEntries.map((entry) => ({ ...entry })) };
};

// Also expose globally
globalThis.fetch = fetch;
globalThis.Response = Response;
