import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { compileAssets } from "../src/index.js";

it("publishes a miss with a bearer token and restores a fresh game over HTTP", async () => {
  const stored = new Map<string, Buffer>();
  const requests: string[] = [];
  const server = createServer(async (request, response) => {
    const key = request.url ?? "";
    requests.push(`${request.method} ${key}`);
    if (request.headers.authorization !== "Bearer local-test") {
      response.writeHead(401).end();
      return;
    }
    if (request.method === "PUT") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      stored.set(key, Buffer.concat(chunks));
      response.writeHead(201).end();
      return;
    }
    const held = stored.get(key);
    response.writeHead(held === undefined ? 404 : 200).end(held);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("No test listener");
  vi.stubEnv("THREENATIVE_COOK_CACHE_URL", `http://127.0.0.1:${address.port}/cook-cache`);
  vi.stubEnv("THREENATIVE_COOK_CACHE_TOKEN", "local-test");
  const input = await readFile(new URL("./fixtures/fir/fir-b-lod1.glb", import.meta.url));
  const compile = async (name: string) => {
    const cwd = await makeTempDir(name);
    await mkdir(path.join(cwd, "assets"));
    await writeFile(path.join(cwd, "assets/fir.glb"), input);
    return (await compileAssets({ cwd, config: { models: { textures: "none" } } })).passCosts.find(
      (row) => row.pass === "model",
    );
  };
  try {
    expect(await compile("remote-cold")).toMatchObject({ ranInputs: 1 });
    expect(requests).toEqual([
      expect.stringMatching(/^GET \/cook-cache\/[a-f0-9]{64}$/u),
      expect.stringMatching(/^PUT \/cook-cache\/[a-f0-9]{64}$/u),
    ]);
    expect(await compile("remote-hit")).toMatchObject({ cachedInputs: 1, ranInputs: 0 });
    expect(requests[2]).toBe(requests[0]);
    const first = stored.keys().next().value;
    if (first === undefined) throw new Error("The cold cook uploaded no bundle");
    stored.set(first, Buffer.from("{}"));
    expect(await compile("remote-invalid")).toMatchObject({ ranInputs: 1, cachedInputs: 0 });
    vi.stubEnv("THREENATIVE_COOK_CACHE_DIR", await makeTempDir("tn-local-cook-cache"));
    expect(await compile("local-warmup")).toMatchObject({ cachedInputs: 1 });
    const before = requests.length;
    expect(await compile("local-hit")).toMatchObject({ cachedInputs: 1 });
    expect(requests).toHaveLength(before);
  } finally {
    vi.unstubAllEnvs();
    await new Promise<void>((done) => server.close(() => done()));
  }
});
