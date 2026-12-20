/**
 * WebSocket JavaScript polyfill (WHATWG WebSocket client).
 *
 * Defines `globalThis.WebSocket` on top of the `__ws*` native bridge registered by
 * websocket.cpp (libcurl on desktop). Native events enter through `globalThis.__wsDispatch`
 * on the main thread. Binary messages, `bufferedAmount` and close codes follow the browser.
 */
(() => {
  if (typeof globalThis.WebSocket !== 'undefined' && globalThis.__wsSockets) return;

  const sockets = new Map();
  globalThis.__wsSockets = sockets;
  const readyStates = { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 };
  const connecting = readyStates.CONNECTING;
  const open = readyStates.OPEN;
  const closing = readyStates.CLOSING;
  const closed = readyStates.CLOSED;

  function domError(name, message) {
    if (typeof globalThis.DOMException === 'function') return new DOMException(message, name);
    const error = new Error(message);
    error.name = name;
    return error;
  }

  function makeEvent(type, fields) {
    const event = typeof globalThis.Event === 'function' ? new Event(type) : { type };
    return Object.assign(event, fields);
  }

  function toBytes(data) {
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return null;
  }

  class WebSocket {
    constructor(url, protocols) {
      let href = String(url);
      // The WHATWG constructor maps http(s) to ws(s), rejects anything else and fragments;
      // the scheme is serialized lowercase, as the native side expects.
      href = href.replace(/^(?:http|ws)(s?):/i, (_match, tls) => (tls ? 'wss:' : 'ws:'));
      if (!/^wss?:\/\/[^/?#]+/i.test(href)) {
        throw domError('SyntaxError', `Failed to construct 'WebSocket': The URL '${url}' is invalid.`);
      }
      if (href.includes('#')) {
        throw domError('SyntaxError', `Failed to construct 'WebSocket': The URL contains a fragment identifier.`);
      }
      const list = protocols === undefined ? [] : Array.isArray(protocols) ? protocols.map(String) : [String(protocols)];
      if (new Set(list).size !== list.length || list.some((p) => !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(p))) {
        throw domError('SyntaxError', `Failed to construct 'WebSocket': The subprotocol is invalid.`);
      }
      this.url = href;
      this.protocol = '';
      this.extensions = '';
      this.binaryType = 'blob';
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      this.onclose = null;
      this._readyState = connecting;
      this._listeners = new Map();
      this._discarded = 0;
      this._id = __wsConnect(href, list.join(', '));
      if (this._id === 0) {
        // Native refused the URL (or the backend is missing): report it like a failed connect.
        queueMicrotask(() => this._fail('WebSocket connection failed', 1006));
        return;
      }
      sockets.set(this._id, this);
    }

    get readyState() { return this._readyState; }

    get bufferedAmount() {
      const queued = this._id !== 0 && this._readyState !== closed ? __wsBufferedAmount(this._id) : 0;
      return queued + this._discarded;
    }

    get binaryType() { return this._binaryType; }
    set binaryType(value) {
      if (value === 'blob' || value === 'arraybuffer') this._binaryType = value;
    }

    send(data) {
      if (this._readyState === connecting) {
        throw domError('InvalidStateError', "Failed to execute 'send' on 'WebSocket': Still in CONNECTING state.");
      }
      let bytes;
      let text = false;
      if (typeof data === 'string') {
        bytes = new TextEncoder().encode(data);
        text = true;
      } else if (typeof Blob === 'function' && data instanceof Blob) {
        bytes = new Uint8Array(data._data ?? []);
      } else {
        bytes = toBytes(data);
        if (bytes === null) {
          bytes = new TextEncoder().encode(String(data));
          text = true;
        }
      }
      // Per spec a send after close only grows bufferedAmount; the bytes are discarded.
      if (this._readyState !== open || __wsSend(this._id, bytes, text) !== 0) {
        this._discarded += bytes.byteLength;
      }
    }

    close(rawCode, reason) {
      const code = rawCode === undefined ? undefined : Number(rawCode);
      if (code !== undefined && !(code === 1000 || (code >= 3000 && code <= 4999 && Number.isInteger(code)))) {
        throw domError('InvalidAccessError', `Failed to execute 'close' on 'WebSocket': The close code must be either 1000, or between 3000 and 4999. ${rawCode} is neither.`);
      }
      const reasonText = reason === undefined ? '' : String(reason);
      if (new TextEncoder().encode(reasonText).byteLength > 123) {
        throw domError('SyntaxError', "Failed to execute 'close' on 'WebSocket': The close reason must not be greater than 123 UTF-8 bytes.");
      }
      if (this._readyState === closing || this._readyState === closed) return;
      this._readyState = closing;
      if (this._id !== 0) __wsClose(this._id, code ?? 0, reasonText);
    }

    addEventListener(type, listener, options) {
      if (typeof listener !== 'function' && typeof listener?.handleEvent !== 'function') return;
      const list = this._listeners.get(type) ?? [];
      if (list.some((entry) => entry.listener === listener)) return;
      list.push({ listener, once: typeof options === 'object' && options !== null && Boolean(options.once) });
      this._listeners.set(type, list);
    }

    removeEventListener(type, listener) {
      const list = this._listeners.get(type);
      if (!list) return;
      this._listeners.set(type, list.filter((entry) => entry.listener !== listener));
    }

    dispatchEvent(event) {
      event.target = this;
      event.currentTarget = this;
      const handler = this[`on${event.type}`];
      const report = (error) => console.error('[WebSocket] listener threw:', error?.stack ?? String(error));
      if (typeof handler === 'function') {
        try { handler.call(this, event); } catch (error) { report(error); }
      }
      for (const entry of [...(this._listeners.get(event.type) ?? [])]) {
        if (entry.once) this.removeEventListener(event.type, entry.listener);
        try {
          if (typeof entry.listener === 'function') entry.listener.call(this, event);
          else entry.listener.handleEvent(event);
        } catch (error) { report(error); }
      }
      return true;
    }

    _fail(message, code) {
      if (this._readyState === closed) return;
      this.dispatchEvent(makeEvent('error', { message }));
      this._closed(code, '', false);
    }

    _closed(code, reason, wasClean) {
      if (this._readyState === closed) return;
      this._readyState = closed;
      sockets.delete(this._id);
      this.dispatchEvent(makeEvent('close', { code, reason, wasClean }));
    }
  }

  for (const [name, value] of Object.entries(readyStates)) {
    Object.defineProperty(WebSocket, name, { value, enumerable: true });
    Object.defineProperty(WebSocket.prototype, name, { value, enumerable: true });
  }

  // Native events: ('open', protocol) | ('message', bytes, isText) | ('error', message)
  // | ('close', code, reason, wasClean).
  globalThis.__wsDispatch = (id, type, a, b, c) => {
    const socket = sockets.get(id);
    if (!socket) return;
    if (type === 'open') {
      if (socket._readyState !== connecting) return;
      socket._readyState = open;
      socket.protocol = a || '';
      socket.dispatchEvent(makeEvent('open', {}));
    } else if (type === 'message') {
      if (socket._readyState !== open) return;
      let data;
      if (b) data = new TextDecoder().decode(a);
      else if (socket._binaryType === 'arraybuffer' || typeof Blob !== 'function') {
        data = a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength);
      } else data = new Blob([a]);
      socket.dispatchEvent(makeEvent('message', { data, origin: socket.url, lastEventId: '' }));
    } else if (type === 'error') {
      socket._fail(String(a || 'WebSocket error'), 1006);
    } else if (type === 'close') {
      socket._closed(Number(a), String(b || ''), Boolean(c));
    }
  };

  globalThis.WebSocket = WebSocket;
})();
