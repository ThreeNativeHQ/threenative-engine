import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { statSync } from "node:fs";
import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import { join } from "node:path";
import { layers } from "./mesh-output.js";
import type { CharacterSession } from "./session.js";

// The narrow build-time calibrator (Charter: no general editor in this repo). It is read-only:
// the page can pair and watch, never change the character. Pairing follows Humanoit's mutual
// HMAC-SHA256 loopback handshake (mcp/bridge.mjs), carried over HTTP and one SSE stream so it needs
// no WebSocket dependency. The pairing code reaches the page only in the URL fragment, which a
// browser never sends; the wire carries nonces and HMACs.

const LABEL = "threenative-calibrator/v1";
const ROWS = 64;
const MAX_BODY = 64 * 1024;
const MAX_FAILURES = 8;
const MAX_PENDING = 16;
const PENDING_MS = 60_000;
const TICK_MS = 1000;
// ponytail: stature fractions (Drillis & Contini 1966: chest 0.720 H, hip 0.530 H; waist between),
// not authored tapes. Read IBodyTopology.tapes when a recipe carries a measured topology.
const TAPES = [
  { name: "chest", fraction: 0.72 },
  { name: "waist", fraction: 0.63 },
  { name: "hip", fraction: 0.53 },
] as const;

type Vec3 = [number, number, number];

export interface ICalibratorFrame {
  readonly project: string | null;
  readonly rows: number;
  readonly ruler: {
    readonly minY: number;
    readonly maxY: number;
    readonly heightMetres: number;
    readonly widthMetres: number;
    readonly depthMetres: number;
  };
  /** Per row, bottom to top: [min, max] of the cross-section in x (front) and z (side); null when empty. */
  readonly outlines: readonly {
    readonly name: string;
    readonly color: string;
    readonly front: readonly (number | null)[];
    readonly side: readonly (number | null)[];
  }[];
  readonly tapes: readonly {
    readonly name: string;
    readonly y: number;
    readonly circumferenceMetres: number;
  }[];
  /** Front-view clearance of each layer outside the body outline; negative cuts inside it. */
  readonly gaps: readonly {
    readonly name: string;
    readonly minGapMetres: number | null;
    readonly rows: readonly { readonly row: number; readonly gapMetres: number }[];
  }[];
  readonly landmarks: readonly {
    readonly name: string;
    readonly vertex: number;
    readonly position: Vec3;
    readonly scan?: Vec3;
    readonly residualMetres?: number;
  }[];
}

/**
 * Segments where each plane y = h cuts the mesh, as packed x0, z0, x1, z1 per height. Heights must
 * ascend. A triangle meets only the planes inside its own y range, so the cost stays near one pass.
 */
function slice(positions: Float32Array, triangles: Uint32Array, heights: readonly number[]) {
  const result = heights.map((): number[] => []);
  for (let i = 0; i < triangles.length; i += 3) {
    const ys = [0, 1, 2].map((k) => positions[(triangles[i + k] as number) * 3 + 1] as number);
    const low = Math.min(...ys);
    const high = Math.max(...ys);
    // A plane crosses the triangle when some vertex lies below it and another on or above it.
    let first = 0;
    let last = heights.length;
    while (first < last) {
      const middle = (first + last) >> 1;
      if ((heights[middle] as number) > low) last = middle;
      else first = middle + 1;
    }
    for (let row = first; row < heights.length && (heights[row] as number) <= high; row++) {
      const h = heights[row] as number;
      const hit: number[] = [];
      for (let edge = 0; edge < 3; edge++) {
        const a = (triangles[i + edge] as number) * 3;
        const b = (triangles[i + ((edge + 1) % 3)] as number) * 3;
        const ya = positions[a + 1] as number;
        const yb = positions[b + 1] as number;
        if (ya >= h === yb >= h) continue;
        const t = (h - ya) / (yb - ya);
        const ax = positions[a] as number;
        const az = positions[a + 2] as number;
        hit.push(
          ax + t * ((positions[b] as number) - ax),
          az + t * ((positions[b + 2] as number) - az),
        );
      }
      if (hit.length === 4) result[row]?.push(...hit);
    }
  }
  return result;
}

function extent(segments: readonly number[], axis: 0 | 1): [number | null, number | null] {
  if (segments.length === 0) return [null, null];
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (let i = axis; i < segments.length; i += 2) {
    min = Math.min(min, segments[i] as number);
    max = Math.max(max, segments[i] as number);
  }
  return [min, max];
}

function vertex(positions: Float32Array, index: number): Vec3 {
  return [
    positions[index * 3] as number,
    positions[index * 3 + 1] as number,
    positions[index * 3 + 2] as number,
  ];
}

/**
 * Measure the open character for the calibrator page: height ruler, stature tapes, front and side
 * outlines, garment and hair clearance, and the extremal conform landmarks with fit residuals.
 */
export function calibratorFrame(session: CharacterSession): ICalibratorFrame {
  const surfaces = layers(session);
  const body = surfaces[0];
  if (!body) throw new Error("Missing character surface");
  const { positions } = body;
  const min = [0, 1, 2].map((axis) => {
    let value = Number.POSITIVE_INFINITY;
    for (let i = axis; i < positions.length; i += 3)
      value = Math.min(value, positions[i] as number);
    return value;
  }) as Vec3;
  const max = [0, 1, 2].map((axis) => {
    let value = Number.NEGATIVE_INFINITY;
    for (let i = axis; i < positions.length; i += 3)
      value = Math.max(value, positions[i] as number);
    return value;
  }) as Vec3;
  const height = max[1] - min[1];
  const rowHeights = Array.from(
    { length: ROWS },
    (_, row) => min[1] + ((row + 0.5) * height) / ROWS,
  );

  const outlines = surfaces.map(({ name, color, positions, triangles }) => {
    const front: (number | null)[] = [];
    const side: (number | null)[] = [];
    for (const segments of slice(positions, triangles, rowHeights)) {
      front.push(...extent(segments, 0));
      side.push(...extent(segments, 1));
    }
    return { name, color, front, side };
  });
  const bodyFront = outlines[0]?.front ?? [];
  const gaps = outlines.slice(1).map(({ name, front }) => {
    const rows: { row: number; gapMetres: number }[] = [];
    for (let row = 0; row < ROWS; row++) {
      const [bodyMin, bodyMax, layerMin, layerMax] = [
        bodyFront[row * 2],
        bodyFront[row * 2 + 1],
        front[row * 2],
        front[row * 2 + 1],
      ];
      if (bodyMin == null || bodyMax == null || layerMin == null || layerMax == null) continue;
      rows.push({ row, gapMetres: Math.min(bodyMin - layerMin, layerMax - bodyMax) });
    }
    return {
      name,
      minGapMetres: rows.length ? Math.min(...rows.map(({ gapMetres }) => gapMetres)) : null,
      rows,
    };
  });
  const tapeHeights = TAPES.map(({ fraction }) => min[1] + fraction * height).sort((a, b) => a - b);
  const tapeSegments = slice(positions, body.triangles, tapeHeights);
  const tapes = TAPES.map(({ name, fraction }) => {
    const y = min[1] + fraction * height;
    const segments = tapeSegments[tapeHeights.indexOf(y)] ?? [];
    let circumferenceMetres = 0;
    for (let i = 0; i < segments.length; i += 4) {
      circumferenceMetres += Math.hypot(
        (segments[i + 2] as number) - (segments[i] as number),
        (segments[i + 3] as number) - (segments[i + 1] as number),
      );
    }
    return { name, y, circumferenceMetres };
  });

  const preview = session.fitPreview;
  const usable = preview && preview.scan.length === positions.length ? preview : undefined;
  const extremes = [
    ["crown", 1, 1],
    ["sole", 1, -1],
    ["left", 0, 1],
    ["right", 0, -1],
    ["front", 2, 1],
    ["back", 2, -1],
  ] as const;
  const landmarks = extremes.map(([name, axis, sign]) => {
    let best = 0;
    for (let i = 1; i < positions.length / 3; i++) {
      if (
        sign * (positions[i * 3 + axis] as number) >
        sign * (positions[best * 3 + axis] as number)
      )
        best = i;
    }
    const position = vertex(positions, best);
    if (!usable) return { name, vertex: best, position };
    const scan = vertex(usable.scan, best);
    const fitted = vertex(usable.positions, best);
    return {
      name,
      vertex: best,
      position,
      scan,
      residualMetres: Math.hypot(...fitted.map((value, axis) => value - (scan[axis] as number))),
    };
  });
  return {
    project: session.current,
    rows: ROWS,
    ruler: {
      minY: min[1],
      maxY: max[1],
      heightMetres: height,
      widthMetres: max[0] - min[0],
      depthMetres: max[2] - min[2],
    },
    outlines,
    tapes,
    gaps,
    landmarks,
  };
}

const mac = (key: string, text: string) =>
  createHmac("sha256", key).update(text).digest("base64url");

function same(left: unknown, right: string) {
  if (typeof left !== "string") return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

const NONCE = /^[A-Za-z0-9_-]{43}$/u;

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Character calibrator</title><link rel="stylesheet" href="/app.css"></head><body><header><b>Character calibrator</b><span id="status" role="status">Pairing…</span></header><main><figure><svg id="front" viewBox="0 0 400 520" role="img" aria-label="Front view"></svg><figcaption>Front</figcaption></figure><figure><svg id="side" viewBox="0 0 400 520" role="img" aria-label="Side view"></svg><figcaption>Side</figcaption></figure><aside><h2>Ruler</h2><dl id="ruler"></dl><h2>Tapes</h2><dl id="tapes"></dl><h2>Outline gaps</h2><dl id="gaps"></dl><h2>Landmarks</h2><dl id="landmarks"></dl></aside></main><script type="module" src="/app.js"></script></body></html>`;

const CSS =
  ":root{color-scheme:dark;font:12px ui-monospace,monospace;background:#0b0e0d;color:#dbe3de}body{margin:0}header{display:flex;gap:16px;align-items:center;padding:10px 14px;border-bottom:1px solid #27302c}#status{color:#8a968f}main{display:grid;grid-template-columns:1fr 1fr 300px;gap:12px;padding:12px}figure{margin:0;border:1px solid #27302c;background:#101513}figcaption{padding:4px 8px;color:#8a968f}svg{display:block;width:100%;height:auto}aside h2{margin:12px 0 4px;font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:#8a968f}dl{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin:0}dt{color:#8a968f}dd{margin:0}.bad{color:#ff7a66}";

const CLIENT = `const LABEL = ${JSON.stringify(LABEL)};
const status = document.getElementById("status");
const code = new URLSearchParams(location.hash.slice(1)).get("pair");
history.replaceState(null, "", location.pathname);
const enc = new TextEncoder();
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
async function mac(key, text) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64(await crypto.subtle.sign("HMAC", k, enc.encode(text)));
}
async function post(path, body) {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(path + " answered " + response.status);
  return response.json();
}
const NS = "http://www.w3.org/2000/svg";
function el(parent, name, attrs, text) {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}
function list(id, rows) {
  const dl = document.getElementById(id);
  dl.replaceChildren();
  for (const [term, value, bad] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = term;
    const dd = document.createElement("dd");
    dd.textContent = value;
    if (bad) dd.className = "bad";
    dl.append(dt, dd);
  }
}
const m = (value) => value == null ? "–" : value.toFixed(3) + " m";
function draw(svg, frame, key, axis) {
  svg.replaceChildren();
  const { minY, maxY } = frame.ruler;
  const span = Math.max(maxY - minY, 1e-6);
  const scale = 440 / span;
  const sx = (value) => 220 + value * scale;
  const sy = (value) => 480 - (value - minY) * scale;
  const rowY = (row) => minY + ((row + 0.5) * span) / frame.rows;
  for (let tick = Math.ceil(minY * 10); tick <= Math.floor(maxY * 10); tick++) {
    const y = sy(tick / 10);
    el(svg, "line", { x1: 40, x2: tick % 5 === 0 ? 58 : 50, y1: y, y2: y, stroke: "#6b7770" });
    if (tick % 5 === 0) el(svg, "text", { x: 4, y: y + 4, fill: "#8a968f", "font-size": 11 }, (tick / 10).toFixed(1));
  }
  el(svg, "line", { x1: 40, x2: 40, y1: sy(minY), y2: sy(maxY), stroke: "#6b7770" });
  for (const outline of frame.outlines) {
    const values = outline[key];
    const left = [];
    const right = [];
    for (let row = 0; row < frame.rows; row++) {
      const lo = values[row * 2];
      const hi = values[row * 2 + 1];
      if (lo == null || hi == null) continue;
      left.push(sx(lo) + "," + sy(rowY(row)));
      right.unshift(sx(hi) + "," + sy(rowY(row)));
    }
    if (left.length) el(svg, "polygon", { points: [...left, ...right].join(" "), fill: outline.color, "fill-opacity": outline.name === "body" ? 0.35 : 0.2, stroke: outline.color });
  }
  for (const tape of frame.tapes) {
    const y = sy(tape.y);
    el(svg, "line", { x1: 70, x2: 380, y1: y, y2: y, stroke: "#68d9d0", "stroke-dasharray": "4 3" });
    el(svg, "text", { x: 382, y: y - 3, fill: "#68d9d0", "font-size": 10, "text-anchor": "end" }, tape.name + " " + m(tape.circumferenceMetres));
  }
  if (key === "front") {
    const body = frame.outlines[0].front;
    for (const gap of frame.gaps) {
      for (const { row, gapMetres } of gap.rows) {
        if (gapMetres >= 0.005) continue;
        const y = sy(rowY(row));
        for (const value of [body[row * 2], body[row * 2 + 1]]) el(svg, "circle", { cx: sx(value), cy: y, r: 2.5, fill: "#ff7a66" });
      }
    }
  }
  for (const landmark of frame.landmarks) {
    const [x, y, z] = landmark.position;
    const cx = sx(key === "front" ? x : z);
    el(svg, "circle", { cx, cy: sy(y), r: 4, fill: "none", stroke: "#b7f34a" });
    if (landmark.scan) {
      const [scanX, scanY, scanZ] = landmark.scan;
      el(svg, "line", { x1: cx, y1: sy(y), x2: sx(key === "front" ? scanX : scanZ), y2: sy(scanY), stroke: "#ffcc66" });
    }
  }
}
function render(frame) {
  draw(document.getElementById("front"), frame, "front", 0);
  draw(document.getElementById("side"), frame, "side", 2);
  const { heightMetres, widthMetres, depthMetres } = frame.ruler;
  list("ruler", [["height", m(heightMetres)], ["width", m(widthMetres)], ["depth", m(depthMetres)]]);
  list("tapes", frame.tapes.map((tape) => [tape.name, m(tape.circumferenceMetres)]));
  list("gaps", frame.gaps.map((gap) => [gap.name, m(gap.minGapMetres), gap.minGapMetres != null && gap.minGapMetres < 0]));
  list("landmarks", frame.landmarks.map((landmark) => [landmark.name, landmark.residualMetres == null ? "v" + landmark.vertex : "residual " + m(landmark.residualMetres)]));
}
async function main() {
  if (!code) throw new Error("Open the URL printed by threenative-character-mcp --view calibrator.");
  const clientNonce = b64(crypto.getRandomValues(new Uint8Array(32)));
  const { pairId, serverNonce } = await post("/pair", { clientNonce });
  const context = pairId + " " + serverNonce + " " + clientNonce;
  const { proof } = await post("/prove", { pairId, proof: await mac(code, LABEL + " client " + context) });
  if (proof !== (await mac(code, LABEL + " server " + context))) throw new Error("The server failed to prove the pairing code.");
  const key = await mac(code, LABEL + " session " + context);
  const ticket = await mac(key, LABEL + " events " + pairId);
  const source = new EventSource("/events?pair=" + encodeURIComponent(pairId) + "&ticket=" + encodeURIComponent(ticket));
  let seq = 0;
  source.addEventListener("frame", async (event) => {
    const message = JSON.parse(event.data);
    if (message.seq <= seq || message.mac !== (await mac(key, LABEL + " frame " + message.seq + " " + message.frame))) {
      source.close();
      status.textContent = "Rejected an unsigned frame; reload to pair again.";
      return;
    }
    seq = message.seq;
    const frame = JSON.parse(message.frame);
    status.textContent = "Paired · " + (frame.project ?? "no project") + " · frame " + seq;
    render(frame);
  });
  source.addEventListener("close", () => {
    source.close();
    status.textContent = "The calibrator closed.";
  });
  source.onerror = () => {
    if (source.readyState === EventSource.CLOSED) status.textContent = "Disconnected.";
  };
}
main().catch((error) => {
  status.textContent = error.message;
});
`;

export interface ICalibratorViewOptions {
  /** Loopback port; 0 (the default) picks a free one. */
  readonly port?: number;
  /** Workspace directory to watch, so the view re-reads a recipe another process saves. */
  readonly root?: string;
  /** Let the process exit while the view is open, as the stdio MCP server must when its client leaves. */
  readonly unref?: boolean;
}

export interface ICalibratorView {
  /** The page URL; the pairing code rides in its fragment, which browsers never send. */
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

/**
 * Serve the read-only calibrator page for one character session on 127.0.0.1.
 */
export async function startCalibratorView(
  session: CharacterSession,
  options: ICalibratorViewOptions = {},
): Promise<ICalibratorView> {
  const code = randomBytes(16).toString("hex");
  const pending = new Map<string, { serverNonce: string; clientNonce: string; expires: number }>();
  const paired = new Map<
    string,
    { key: string; stream?: ServerResponse; seq: number; last: string }
  >();
  let failures = 0;
  let port = 0;
  let disk = "";

  const send = (
    response: ServerResponse,
    status: number,
    body: string,
    type = "application/json; charset=utf-8",
  ) => {
    response.writeHead(status, {
      "cache-control": "no-store",
      "content-type": type,
      "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    });
    response.end(body);
  };
  const json = (response: ServerResponse, status: number, value: unknown) =>
    send(response, status, JSON.stringify(value));

  const readBody = async (request: IncomingMessage) => {
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      size += (chunk as Buffer).length;
      if (size > MAX_BODY) throw new Error("Request exceeds 64 KiB");
      chunks.push(chunk as Buffer);
    }
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (typeof value !== "object" || value === null) throw new Error("Expected a JSON object");
    return value as Record<string, unknown>;
  };

  const push = (entry: { key: string; stream?: ServerResponse; seq: number; last: string }) => {
    if (!entry.stream) return;
    const frame = JSON.stringify(calibratorFrame(session));
    if (frame === entry.last) return;
    entry.last = frame;
    entry.seq += 1;
    const message = {
      seq: entry.seq,
      frame,
      mac: mac(entry.key, `${LABEL} frame ${entry.seq} ${frame}`),
    };
    entry.stream.write(`event: frame\ndata: ${JSON.stringify(message)}\n\n`);
  };

  // Re-read the recipe when another process (the agent's MCP server) saves it.
  const reload = () => {
    const name = session.current;
    if (!options.root || !name) return;
    try {
      const stat = statSync(join(options.root, name));
      const signature = `${stat.ino}:${stat.size}:${stat.mtimeMs}`;
      if (disk && signature !== disk) session.open(name);
      disk = signature;
    } catch {
      // A recipe mid-rename keeps the last good frame; the next tick retries.
    }
  };
  reload();
  const timer = setInterval(() => {
    const streams = [...paired.values()].filter(({ stream }) => stream);
    if (streams.length === 0) return;
    reload();
    for (const entry of streams) {
      try {
        push(entry);
      } catch (error) {
        entry.stream?.write(
          `event: problem\ndata: ${JSON.stringify(error instanceof Error ? error.message : String(error))}\n\n`,
        );
      }
    }
  }, TICK_MS);
  timer.unref();

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    // Loopback only: a foreign Host is DNS rebinding, a foreign Origin a cross-site request.
    if (request.headers.host !== `127.0.0.1:${port}`) return json(response, 403, { error: "Host" });
    const origin = request.headers.origin;
    if (origin !== undefined && origin !== `http://127.0.0.1:${port}`)
      return json(response, 403, { error: "Origin" });
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
    const route = `${request.method} ${url.pathname}`;
    if (route === "GET /") return send(response, 200, PAGE, "text/html; charset=utf-8");
    if (route === "GET /app.js")
      return send(response, 200, CLIENT, "text/javascript; charset=utf-8");
    if (route === "GET /app.css") return send(response, 200, CSS, "text/css; charset=utf-8");
    if (route === "POST /pair") {
      if (failures >= MAX_FAILURES) return json(response, 429, { error: "Pairing locked" });
      const { clientNonce } = await readBody(request);
      if (typeof clientNonce !== "string" || !NONCE.test(clientNonce))
        return json(response, 400, { error: "clientNonce must be 32 base64url bytes" });
      const now = Date.now();
      for (const [id, entry] of pending) if (entry.expires < now) pending.delete(id);
      if (pending.size >= MAX_PENDING) return json(response, 429, { error: "Too many pairings" });
      const pairId = randomUUID();
      const serverNonce = randomBytes(32).toString("base64url");
      pending.set(pairId, { serverNonce, clientNonce, expires: now + PENDING_MS });
      return json(response, 200, { pairId, serverNonce });
    }
    if (route === "POST /prove") {
      const { pairId, proof } = await readBody(request);
      const entry = typeof pairId === "string" ? pending.get(pairId) : undefined;
      if (!entry || entry.expires < Date.now() || typeof pairId !== "string")
        return json(response, 404, { error: "Unknown pairing" });
      pending.delete(pairId);
      const context = `${pairId} ${entry.serverNonce} ${entry.clientNonce}`;
      if (failures >= MAX_FAILURES || !same(proof, mac(code, `${LABEL} client ${context}`))) {
        failures += 1;
        return json(response, 401, { error: "Pairing proof rejected" });
      }
      paired.set(pairId, { key: mac(code, `${LABEL} session ${context}`), seq: 0, last: "" });
      return json(response, 200, { proof: mac(code, `${LABEL} server ${context}`) });
    }
    if (route === "GET /events") {
      const pairId = url.searchParams.get("pair") ?? "";
      const entry = paired.get(pairId);
      if (
        !entry ||
        !same(url.searchParams.get("ticket"), mac(entry.key, `${LABEL} events ${pairId}`))
      )
        return json(response, 401, { error: "Unpaired" });
      if (entry.stream) return json(response, 409, { error: "Stream already open" });
      response.writeHead(200, {
        "cache-control": "no-store",
        "content-type": "text/event-stream; charset=utf-8",
        "x-content-type-options": "nosniff",
      });
      entry.stream = response;
      response.on("close", () => {
        if (entry.stream === response) paired.delete(pairId);
      });
      return push(entry);
    }
    return json(response, 404, { error: "Not found" });
  };

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      if (!response.headersSent)
        json(response, 400, { error: error instanceof Error ? error.message : String(error) });
      else response.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", resolve);
  });
  if (options.unref) server.unref();
  const address = server.address();
  port = typeof address === "object" && address !== null ? address.port : 0;
  let closing: Promise<void> | undefined;
  return {
    port,
    url: `http://127.0.0.1:${port}/#pair=${code}`,
    close: () => {
      closing ??= new Promise<void>((resolve, reject) => {
        clearInterval(timer);
        for (const { stream } of paired.values()) stream?.end("event: close\ndata: {}\n\n");
        paired.clear();
        pending.clear();
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeIdleConnections();
      });
      return closing;
    },
  };
}
