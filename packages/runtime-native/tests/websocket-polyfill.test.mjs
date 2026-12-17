import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { test } from "vitest";

/**
 * PRD-989 AC-2, JS half: the WebSocket polyfill's surface over a fake `__ws*` bridge. The
 * native half (`tests/websocket_surface_test.cpp`) drives the same script through libcurl
 * against a loopback server; this spec pins the state machine without a native build.
 */

const source = readFileSync(
  fileURLToPath(new URL("../src/runtime-scripts/websocket-polyfill.js", import.meta.url)),
  "utf8",
);

function install() {
  const bridge = { sent: [], closes: [], queued: 0, nextId: 7 };
  const context = {
    console: { error: () => {}, log: () => {} },
    queueMicrotask,
    TextEncoder,
    TextDecoder,
    ArrayBuffer,
    Uint8Array,
    __wsConnect: (url, protocols) => {
      bridge.url = url;
      bridge.protocols = protocols;
      return bridge.nextId;
    },
    __wsSend: (id, bytes, text) => {
      bridge.sent.push({ id, bytes: [...bytes], text });
      bridge.queued += bytes.byteLength;
      return 0;
    },
    __wsBufferedAmount: () => bridge.queued,
    __wsClose: (id, code, reason) => bridge.closes.push({ id, code, reason }),
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(source, context, { filename: "websocket-polyfill.js" });
  return { bridge, context, WebSocket: context.WebSocket, dispatch: context.__wsDispatch };
}

const thrown = (fn) => {
  try {
    fn();
  } catch (error) {
    return error.name;
  }
  return "none";
};

test("binary send and receive keep bytes, view offsets and binaryType", () => {
  const { bridge, WebSocket, dispatch } = install();
  const ws = new WebSocket("wss://example.test/game", ["tn.v1"]);
  assert.equal(bridge.protocols, "tn.v1");
  assert.equal(thrown(() => ws.send("x")), "InvalidStateError");
  const events = [];
  ws.addEventListener("open", () => events.push("open"));
  dispatch(7, "open", "tn.v1");
  assert.equal(ws.readyState, WebSocket.OPEN);
  assert.equal(ws.protocol, "tn.v1");
  ws.send(new Uint8Array([0, 1, 2, 3, 4]).subarray(1, 4));
  assert.deepEqual(bridge.sent.at(-1), { id: 7, bytes: [1, 2, 3], text: false });
  ws.send("é");
  assert.deepEqual(bridge.sent.at(-1), { id: 7, bytes: [0xc3, 0xa9], text: true });
  ws.binaryType = "arraybuffer";
  let received;
  ws.onmessage = (event) => {
    received = event.data;
  };
  dispatch(7, "message", new Uint8Array([9, 8]), false);
  assert.equal(Object.prototype.toString.call(received), "[object ArrayBuffer]");
  assert.deepEqual([...new Uint8Array(received)], [9, 8]);
  dispatch(7, "message", new TextEncoder().encode("hi"), true);
  assert.equal(received, "hi");
  assert.deepEqual(events, ["open"]);
});

test("bufferedAmount reads the native queue and counts sends after close", () => {
  const { bridge, WebSocket, dispatch } = install();
  const ws = new WebSocket("ws://127.0.0.1:1/");
  dispatch(7, "open", "");
  ws.send(new Uint8Array(100));
  assert.equal(ws.bufferedAmount, 100);
  bridge.queued = 0;
  assert.equal(ws.bufferedAmount, 0);
  ws.close(1000);
  assert.equal(ws.readyState, WebSocket.CLOSING);
  ws.send(new Uint8Array(10));
  assert.equal(bridge.sent.length, 1, "a send while CLOSING reaches no socket");
  assert.equal(ws.bufferedAmount, 10);
});

test("schemes of any case reach the native side lowercased", () => {
  const { bridge, WebSocket } = install();
  new WebSocket("WSS://h.example/x");
  assert.equal(bridge.url, "wss://h.example/x");
  new WebSocket("HTTP://h.example/x");
  assert.equal(bridge.url, "ws://h.example/x");
});

test("close codes: guards, native close event, error before abnormal close", () => {
  const { bridge, WebSocket, dispatch } = install();
  const ws = new WebSocket("http://127.0.0.1:9/game");
  assert.equal(ws.url, "ws://127.0.0.1:9/game");
  dispatch(7, "open", "");
  assert.equal(thrown(() => ws.close(1001)), "InvalidAccessError");
  assert.equal(thrown(() => ws.close(5000)), "InvalidAccessError");
  assert.equal(thrown(() => ws.close(1000, "x".repeat(124))), "SyntaxError");
  ws.close(4001, "bye");
  ws.close(4002, "again");
  assert.deepEqual(bridge.closes, [{ id: 7, code: 4001, reason: "bye" }]);
  let closeEvent;
  ws.onclose = (event) => {
    closeEvent = event;
  };
  dispatch(7, "close", 4001, "bye", true);
  assert.equal(ws.readyState, WebSocket.CLOSED);
  assert.equal(closeEvent.code, 4001);
  assert.equal(closeEvent.reason, "bye");
  assert.equal(closeEvent.wasClean, true);

  bridge.nextId = 8;
  const failed = new WebSocket("ws://127.0.0.1:9/");
  const order = [];
  failed.onerror = () => order.push("error");
  failed.addEventListener("close", (event) => order.push(`close:${event.code}:${event.wasClean}`));
  dispatch(8, "error", "refused");
  dispatch(8, "close", 1000, "", true);
  assert.deepEqual(order, ["error", "close:1006:false"]);
});

test("constructor rejects non-WebSocket URLs, fragments and bad subprotocols", () => {
  const { WebSocket } = install();
  assert.equal(thrown(() => new WebSocket("ftp://example.test/")), "SyntaxError");
  assert.equal(thrown(() => new WebSocket("wss://example.test/#frag")), "SyntaxError");
  assert.equal(thrown(() => new WebSocket("wss://example.test/", ["a", "a"])), "SyntaxError");
  assert.equal(thrown(() => new WebSocket("wss://example.test/", "bad proto")), "SyntaxError");
  assert.equal(WebSocket.CLOSED, 3);
  assert.equal(WebSocket.prototype.CONNECTING, 0);
});
