import { type ChildProcess, spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  type ICalibratorFrame,
  calibratorFrame,
  startCalibratorView,
} from "../src/mcp/calibrator-view.js";
import { CharacterSession } from "../src/mcp/session.js";

const label = "threenative-calibrator/v1";
const mac = (key: string, text: string) =>
  createHmac("sha256", key).update(text).digest("base64url");

// A 0.2 m radius, 1.6 m tall octagonal prism body and a 0.25 m radius coat over its middle.
function prism(radius: number, bottom: number, top: number, sides = 8) {
  const positions: number[] = [];
  const triangles: number[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    positions.push(x, bottom, z, x, top, z);
    const a = i * 2;
    const b = ((i + 1) % sides) * 2;
    triangles.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return { positions, triangles };
}

const body = prism(0.2, 0, 1.6);
const recipe = {
  version: 1,
  mesh: body,
  controls: [
    {
      id: "body.height",
      value: 0,
      min: -0.4,
      max: 0.4,
      delta: body.positions.map((v, i) => (i % 3 === 1 ? v / 1.6 : 0)),
    },
  ],
  garments: [{ id: "coat", color: "#334455", ...{ mesh: prism(0.25, 0.6, 1.2) } }],
};

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), "tn-calibrator-"));
  await writeFile(join(root, "body.tnchar"), JSON.stringify(recipe));
  return root;
}

interface IRecorded {
  readonly sent: string[];
  readonly received: string[];
}

function http(
  url: string,
  options: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
  record?: IRecorded,
): Promise<{ status: number; text: string; headers: Record<string, unknown> }> {
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);
  record?.sent.push(url, body ?? "");
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: options.method ?? (body === undefined ? "GET" : "POST"),
        headers: { ...(body ? { "content-type": "application/json" } : {}), ...options.headers },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          text += chunk;
        });
        res.on("end", () => {
          record?.received.push(text);
          resolve({ status: res.statusCode ?? 0, text, headers: res.headers });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

interface IStream {
  readonly status: number;
  next(): Promise<{ event: string; data: string }>;
  readonly ended: Promise<void>;
  close(): void;
}

function events(url: string, record?: IRecorded): Promise<IStream> {
  record?.sent.push(url);
  return new Promise((resolve, reject) => {
    const req = request(url, (res) => {
      res.setEncoding("utf8");
      let buffer = "";
      const queue: { event: string; data: string }[] = [];
      const waiting: ((value: { event: string; data: string }) => void)[] = [];
      const ended = new Promise<void>((done) => res.on("end", done).on("close", done));
      res.on("data", (chunk: string) => {
        record?.received.push(chunk);
        buffer += chunk;
        for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const event = /^event: (.*)$/mu.exec(block)?.[1] ?? "message";
          const data = /^data: (.*)$/mu.exec(block)?.[1] ?? "";
          const item = { event, data };
          const take = waiting.shift();
          if (take) take(item);
          else queue.push(item);
        }
      });
      resolve({
        status: res.statusCode ?? 0,
        ended,
        close: () => req.destroy(),
        next: () =>
          new Promise((done, fail) => {
            const item = queue.shift();
            if (item) return done(item);
            const timer = setTimeout(() => fail(new Error("No event within 5 s")), 5000);
            waiting.push((value) => {
              clearTimeout(timer);
              done(value);
            });
          }),
      });
    });
    req.on("error", reject);
    req.end();
  });
}

// The page's own handshake, run by a Node client: hello, client proof, server proof, ticket.
async function pair(base: string, code: string, record?: IRecorded, proofCode = code) {
  const clientNonce = randomBytes(32).toString("base64url");
  const hello = await http(`${base}/pair`, { body: { clientNonce } }, record);
  expect(hello.status).toBe(200);
  const { pairId, serverNonce } = JSON.parse(hello.text) as {
    pairId: string;
    serverNonce: string;
  };
  const context = `${pairId} ${serverNonce} ${clientNonce}`;
  const prove = await http(
    `${base}/prove`,
    { body: { pairId, proof: mac(proofCode, `${label} client ${context}`) } },
    record,
  );
  if (prove.status !== 200) return { status: prove.status, pairId };
  const { proof } = JSON.parse(prove.text) as { proof: string };
  expect(proof).toBe(mac(code, `${label} server ${context}`));
  const key = mac(code, `${label} session ${context}`);
  return {
    status: prove.status,
    pairId,
    key,
    ticket: mac(key, `${label} events ${pairId}`),
  };
}

async function frameFrom(stream: IStream, key: string, seq: number) {
  const { event, data } = await stream.next();
  expect(event).toBe("frame");
  const message = JSON.parse(data) as { seq: number; frame: string; mac: string };
  expect(message.seq).toBe(seq);
  expect(message.mac).toBe(mac(key, `${label} frame ${message.seq} ${message.frame}`));
  return JSON.parse(message.frame) as ICalibratorFrame;
}

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step();
});

describe("calibrator frame", () => {
  it("measures rulers, tapes, outline gaps and conform landmarks in metres", async () => {
    const root = await workspace();
    cleanup.push(() => rm(root, { recursive: true, force: true }));
    const session = new CharacterSession(root);
    session.open("body.tnchar");
    const frame = calibratorFrame(session);
    expect(frame.project).toBe("body.tnchar");
    expect(frame.ruler.heightMetres).toBeCloseTo(1.6, 6);
    expect(frame.ruler.minY).toBeCloseTo(0, 6);
    expect(frame.ruler.maxY).toBeCloseTo(1.6, 6);
    // An octagon of circumradius r has perimeter 16 r sin(pi / 8).
    const octagon = 16 * 0.2 * Math.sin(Math.PI / 8);
    expect(frame.tapes.map((tape) => tape.name)).toEqual(["chest", "waist", "hip"]);
    for (const tape of frame.tapes) expect(tape.circumferenceMetres).toBeCloseTo(octagon, 6);
    expect(frame.tapes[0]?.y).toBeCloseTo(0.72 * 1.6, 6);
    const [bodyOutline, coat] = frame.outlines;
    expect(bodyOutline?.name).toBe("body");
    expect(coat?.name).toBe("coat");
    const row = Math.floor(frame.rows / 2);
    expect(bodyOutline?.front[row * 2]).toBeCloseTo(-0.2, 6);
    expect(bodyOutline?.front[row * 2 + 1]).toBeCloseTo(0.2, 6);
    expect(coat?.front[0]).toBeNull();
    const gap = frame.gaps.find((entry) => entry.name === "coat");
    expect(gap?.minGapMetres).toBeCloseTo(0.05, 6);
    expect(gap?.rows.length).toBeGreaterThan(10);
    expect(frame.landmarks.map((landmark) => landmark.name)).toEqual([
      "crown",
      "sole",
      "left",
      "right",
      "front",
      "back",
    ]);
    expect(frame.landmarks[0]?.position[1]).toBeCloseTo(1.6, 6);
    expect(frame.landmarks[0]?.residualMetres).toBeUndefined();

    const scan = { ...body, positions: body.positions.map((v, i) => (i % 3 === 1 ? v * 1.1 : v)) };
    session.fit(scan);
    const fitted = calibratorFrame(session);
    expect(fitted.landmarks[0]?.scan?.[1]).toBeCloseTo(1.76, 5);
    expect(fitted.landmarks[0]?.residualMetres).toBeLessThan(1e-4);
    expect(fitted.landmarks[1]?.residualMetres).toBeLessThan(1e-4);
  });

  it("flags a garment that cuts inside the body outline as a negative gap", async () => {
    const root = await workspace();
    cleanup.push(() => rm(root, { recursive: true, force: true }));
    await writeFile(
      join(root, "tight.tnchar"),
      JSON.stringify({
        ...recipe,
        garments: [{ ...recipe.garments[0], mesh: prism(0.15, 0.6, 1.2) }],
      }),
    );
    const session = new CharacterSession(root);
    session.open("tight.tnchar");
    expect(calibratorFrame(session).gaps[0]?.minGapMetres).toBeCloseTo(-0.05, 6);
  });
});

describe("calibrator view", () => {
  it("pairs over mutual HMAC loopback without sending the code and streams signed frames", async () => {
    const root = await workspace();
    cleanup.push(() => rm(root, { recursive: true, force: true }));
    const session = new CharacterSession(root);
    session.open("body.tnchar");
    const view = await startCalibratorView(session);
    cleanup.push(() => view.close());
    const url = new URL(view.url);
    expect(url.hostname).toBe("127.0.0.1");
    const code = new URLSearchParams(url.hash.slice(1)).get("pair") ?? "";
    expect(code).toMatch(/^[0-9a-f]{32}$/u);
    const base = url.origin;
    const record: IRecorded = { sent: [], received: [] };

    const page = await http(`${base}/`, {}, record);
    expect(page.status).toBe(200);
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(page.headers["x-frame-options"]).toBe("DENY");
    for (const asset of ["/app.js", "/app.css"])
      expect((await http(base + asset, {}, record)).status).toBe(200);

    // A wrong code fails closed and burns its pairing.
    const wrong = await pair(base, code, record, "0".repeat(32));
    expect(wrong.status).toBe(401);
    expect(
      (await http(`${base}/prove`, { body: { pairId: wrong.pairId, proof: "x" } }, record)).status,
    ).toBe(404);

    const paired = await pair(base, code, record);
    if (!paired.key || !paired.ticket) throw new Error("Pairing failed");
    expect((await events(`${base}/events?pair=${paired.pairId}&ticket=bad`, record)).status).toBe(
      401,
    );
    const stream = await events(
      `${base}/events?pair=${paired.pairId}&ticket=${paired.ticket}`,
      record,
    );
    expect(stream.status).toBe(200);
    cleanup.push(() => stream.close());
    expect((await frameFrom(stream, paired.key, 1)).ruler.heightMetres).toBeCloseTo(1.6, 6);
    // One stream per pairing.
    expect(
      (await events(`${base}/events?pair=${paired.pairId}&ticket=${paired.ticket}`, record)).status,
    ).toBe(409);

    session.change([{ id: "body.height", value: 0.4, expected: 0 }]);
    expect((await frameFrom(stream, paired.key, 2)).ruler.heightMetres).toBeCloseTo(2, 6);

    // DNS rebinding and cross-site requests are refused.
    expect((await http(`${base}/`, { headers: { host: "evil.test" } })).status).toBe(403);
    expect(
      (
        await http(`${base}/pair`, {
          body: { clientNonce: randomBytes(32).toString("base64url") },
          headers: { origin: "http://evil.test" },
        })
      ).status,
    ).toBe(403);

    const wire = [...record.sent, ...record.received].join("\n");
    expect(wire).not.toContain(code);

    await view.close();
    expect((await stream.next()).event).toBe("close");
    await stream.ended;
    await expect(http(`${base}/`)).rejects.toThrow();
  });

  it("stops accepting proofs after repeated failures", async () => {
    const root = await workspace();
    cleanup.push(() => rm(root, { recursive: true, force: true }));
    const session = new CharacterSession(root);
    session.open("body.tnchar");
    const view = await startCalibratorView(session);
    cleanup.push(() => view.close());
    const url = new URL(view.url);
    const code = new URLSearchParams(url.hash.slice(1)).get("pair") ?? "";
    // Humanoit's 64 KiB inbound frame cap.
    const oversized = await http(`${url.origin}/pair`, {
      body: { clientNonce: randomBytes(32).toString("base64url"), pad: "x".repeat(70 * 1024) },
    });
    expect(oversized.status).toBe(400);
    expect(oversized.text).toContain("64 KiB");
    for (let i = 0; i < 8; i++)
      expect((await pair(url.origin, code, undefined, "f".repeat(32))).status).toBe(401);
    const hello = await http(`${url.origin}/pair`, {
      body: { clientNonce: randomBytes(32).toString("base64url") },
    });
    expect(hello.status).toBe(429);
  });
});

describe("threenative-character-mcp --view calibrator", () => {
  let child: ChildProcess | undefined;
  afterEach(() => {
    child?.kill("SIGKILL");
    child = undefined;
  });

  it("serves the page from the CLI and closes cleanly on SIGTERM", async () => {
    const root = await workspace();
    cleanup.push(() => rm(root, { recursive: true, force: true }));
    const entry = fileURLToPath(new URL("../src/mcp/index.ts", import.meta.url));
    const proc = spawn(
      process.execPath,
      ["--import", "tsx", entry, "--view", "calibrator", root, "body.tnchar"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    child = proc;
    let stderr = "";
    proc.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const line = await new Promise<string>((resolve, reject) => {
      let out = "";
      const timer = setTimeout(() => reject(new Error(`No URL: ${stderr}`)), 10_000);
      proc.stdout?.on("data", (chunk: Buffer) => {
        out += chunk.toString();
        const match = /Calibrator view: (\S+)/u.exec(out);
        if (match?.[1]) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
    });
    const url = new URL(line);
    const code = new URLSearchParams(url.hash.slice(1)).get("pair") ?? "";
    const paired = await pair(url.origin, code);
    if (!paired.key) throw new Error("Pairing failed");
    const stream = await events(
      `${url.origin}/events?pair=${paired.pairId}&ticket=${paired.ticket}`,
    );
    expect((await frameFrom(stream, paired.key, 1)).project).toBe("body.tnchar");

    // The view re-reads the recipe when an MCP session saves it.
    const saved = JSON.parse(await readFile(join(root, "body.tnchar"), "utf8"));
    saved.controls[0].value = 0.2;
    await writeFile(join(root, "body.tnchar"), JSON.stringify(saved));
    expect((await frameFrom(stream, paired.key, 2)).ruler.heightMetres).toBeCloseTo(1.8, 6);

    const exit = new Promise<number | null>((resolve) => proc.on("exit", resolve));
    proc.kill("SIGTERM");
    expect((await stream.next()).event).toBe("close");
    expect(await exit).toBe(0);
  }, 20_000);

  it("adds no runtime dependency to games", async () => {
    const source = await readFile(
      new URL("../src/mcp/calibrator-view.ts", import.meta.url),
      "utf8",
    );
    const imports = [...source.matchAll(/from "([^"]+)"/gu)].map((match) => match[1] ?? "");
    expect(imports.length).toBeGreaterThan(0);
    for (const specifier of imports) expect(specifier).toMatch(/^(?:node:|\.\/|\.\.\/)/u);
    const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
    expect(Object.keys(pkg.dependencies)).toEqual(["fflate"]);
    const runtimeEntry = await readFile(new URL("../src/index.ts", import.meta.url), "utf8");
    expect(runtimeEntry).not.toMatch(/mcp\//u);
  });
});
