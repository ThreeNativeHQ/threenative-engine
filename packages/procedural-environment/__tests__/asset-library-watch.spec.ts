import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { proceduralEnvironmentSource } from "../src/asset-library.js";

it("watches the containing directory when an editor replaces a source inode", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "tn-watch-"));
  const src = path.join(cwd, "src");
  const input = path.join(src, "entry.ts");
  await mkdir(src);
  await writeFile(input, 'export const value = "before";');
  const cli = new URL("../node_modules/tsup/dist/cli-default.js", import.meta.url);
  const child = spawn(
    process.execPath,
    [cli.pathname, "src/entry.ts", "--format", "esm", "--watch", "src"],
    { cwd },
  );
  const closed = once(child, "close");
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  try {
    await vi.waitFor(() => expect(output).toContain("Watching for changes"), { timeout: 5000 });
    await delay(200);
    await rename(input, path.join(cwd, "backup"));
    await delay(400);
    await writeFile(input, 'export const value = "replacement";');
    await vi.waitFor(
      async () =>
        expect(await readFile(path.join(cwd, "dist/entry.mjs"), "utf8")).toContain("replacement"),
      { timeout: 3000 },
    );
  } finally {
    child.kill();
    await closed;
    await rm(cwd, { recursive: true, force: true });
  }
}, 12000);

it("keeps a served GLB readable across a reset and rebakes on the next request", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "tn-reset-"));
  const source = proceduralEnvironmentSource({ root, cache: path.join(root, "bakes") });
  let response = "";
  const res = {
    setHeader() {},
    end(data: string) {
      response = data;
    },
  } as unknown as ServerResponse;
  const url = new URL(
    "http://localhost/api/procedural/bake?kind=cargo-ship&id=cargo-ship-deck-mark",
  );
  const request = () => source.handle("bake", url, {} as IncomingMessage, res);
  try {
    await request();
    const first = JSON.parse(response);
    await source.reset();
    expect((await readFile(first.path)).readUInt32LE()).toBe(0x46546c67);
    await request();
    expect(JSON.parse(response).url).not.toBe(first.url);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
