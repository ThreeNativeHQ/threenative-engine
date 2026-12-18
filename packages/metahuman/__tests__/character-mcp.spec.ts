import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { expect, it } from "vitest";
import { startMcpServer } from "../../../scripts/lib/mcp-client.js";
import { readUhv1 } from "../src/rig/motion/voice.js";
import { chunks } from "../src/rig/sparse.js";

it("serves a character workspace through a cold stdio MCP client", async () => {
  const root = await mkdtemp(join(tmpdir(), "tn-character-"));
  const client = startMcpServer({
    command: process.execPath,
    args: ["--import", "tsx", fileURLToPath(new URL("../src/mcp/index.ts", import.meta.url)), root],
    timeoutMs: 5000,
  });
  const tool = (name: string, args = {}) =>
    client.request("tools/call", { name: `character_${name}`, arguments: args });
  const data = async (name: string, args = {}) => {
    const result = await tool(name, args);
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    return result.structuredContent as Record<string, unknown>;
  };
  const mesh = { positions: [-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0.1], triangles: [0, 1, 2] };
  try {
    await writeFile(
      join(root, "test.tnchar"),
      JSON.stringify({
        version: 1,
        mesh,
        controls: [
          { id: "body.height", value: 0, min: -0.4, max: 0.4, delta: [0, 0, 0, 0, 0, 0, 0, 1, 0] },
        ],
      }),
    );
    await client.initialize("character-test");
    const { tools } = (await client.request("tools/list")) as { tools: unknown[] };
    expect(tools.length).toBeGreaterThanOrEqual(15);
    const guide = await client.request("resources/read", { uri: "character://guide" });
    expect(guide.contents).toEqual([
      expect.objectContaining({ text: expect.stringContaining("expected") }),
    ]);
    await data("project_open", { name: "test.tnchar" });
    expect((await data("list_controls", { query: "height" })).controls).toEqual([
      expect.objectContaining({ value: 0 }),
    ]);
    await data("set_controls", { changes: [{ id: "body.height", value: 0.1, expected: 0 }] });
    for (const changes of [
      [{ id: "body.height", value: 0.2, expected: 0 }],
      [
        { id: "body.height", value: 0.2, expected: 0.1 },
        { id: "unknown", value: 0 },
      ],
      [
        { id: "body.height", value: 0.2 },
        { id: "body.height", value: 0.3 },
      ],
    ]) {
      expect((await tool("set_controls", { changes })).isError).toBe(true);
    }
    expect((await data("measurements")).heightMetres).toBeCloseTo(1.1);
    const capture = await tool("capture", { width: 64, height: 96 });
    const image = (capture.content as { type: string; data: string }[]).find(
      (c) => c.type === "image",
    );
    if (image === undefined) throw new Error("Capture returned no image");
    const png = Buffer.from(image.data, "base64");
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(png.readUInt32BE(16)).toBe(64);
    expect(png.readUInt32BE(20)).toBe(96);
    const idatLength = png.readUInt32BE(33);
    const pixels = inflateSync(png.subarray(41, 41 + idatLength));
    expect(pixels.includes(180)).toBe(true);
    expect(pixels.includes(24)).toBe(true);
    const scan = { ...mesh, positions: [...mesh.positions.slice(0, 7), 1.25, 0.1] };
    const { fitId, rmsMetres } = await data("fit_mesh", { scan });
    expect(rmsMetres).toBeLessThan(0.001);
    expect((await data("measurements")).heightMetres).toBeCloseTo(1.1);
    await data("apply_fit", { fitId });
    expect((await data("measurements")).heightMetres).toBeCloseTo(1.25);
    expect((await tool("apply_fit", { fitId })).isError).toBe(true);
    await data("dress", { id: "coat", mesh, color: "#338855" });
    await data("set_garment_color", { id: "coat", color: "#443355" });
    await data("groom", { mesh, color: "#221100" });
    await data("set_hair_color", { color: "#663333" });
    await data("project_save", { name: "copy.humanoit" });
    expect((await tool("project_save", { name: "test.tnchar" })).isError).toBe(true);
    expect((await data("project_list")).files).toEqual(["copy.humanoit", "test.tnchar"]);
    await data("export", { name: "result.glb" });
    const glb = chunks(await readFile(join(root, "result.glb")));
    expect(glb.json.meshes).toHaveLength(3);
    expect((await tool("export", { name: "result.glb" })).isError).toBe(true);
    expect((await tool("project_open", { name: "../test.tnchar" })).isError).toBe(true);
    await data("bake_speech", { name: "voice.uhv1", pcm: Array.from({ length: 320 }, () => 0.1) });
    const voice = readUhv1(await readFile(join(root, "voice.uhv1")));
    expect(voice.frameCount).toBe(1);
    expect(voice.sample(0)[0]).toBeCloseTo(0.3);
    await data("project_open", { name: "copy.humanoit" });
    const recipe = await readFile(join(root, "copy.humanoit"), "utf8");
    await writeFile(join(root, "copy.humanoit"), ` ${recipe}`);
    expect((await tool("project_save")).isError).toBe(true);
    expect(await readFile(join(root, "copy.humanoit"), "utf8")).toBe(` ${recipe}`);
    expect((await data("measurements")).heightMetres).toBeCloseTo(1.25);
  } finally {
    client.close();
    await rm(root, { recursive: true, force: true });
  }
}, 20_000);
