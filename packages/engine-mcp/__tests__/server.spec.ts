import { spawnSync } from "node:child_process";
import { copyFileSync, readFileSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";
import { handleLine, runCli } from "../src/index.js";

const manifestFile = path.resolve("packages/core/capabilities.json");

function frame(id: unknown, method: string, params?: unknown): string {
  return JSON.stringify({ id, jsonrpc: "2.0", method, params });
}

describe("call.mjs bundled CLI", () => {
  const mcp = path.resolve("packages/core/mcp");

  function call(...args: string[]) {
    const project = makeTempDirSync("engine-call-");
    const cli = path.join(project, "call.mjs");
    copyFileSync(path.join(mcp, "call.mjs"), cli);
    writeFileSync(
      path.join(project, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          engine: {
            args: [path.join(mcp, "engine.mjs")],
            command: process.execPath,
            env: {
              THREENATIVE_CAPABILITIES_MANIFEST: manifestFile,
              THREENATIVE_ENGINE_MCP_LOG: "off",
            },
          },
        },
      }),
    );
    return spawnSync(process.execPath, [cli, "engine", ...args], {
      encoding: "utf8",
      timeout: 3_000,
    });
  }

  it("shows inline parameters and prints the same JSON schema as tools/list", async () => {
    const list = call();
    expect(list.status).toBe(0);
    expect(list.stdout).toContain("engine_search_capabilities(situation, scope?)");
    expect(list.stdout).toContain("engine_reference_detail(game, id, kind)");
    const schema = call("engine_search_capabilities", "--schema");
    expect(schema.status).toBe(0);
    const response = JSON.parse((await handleLine(frame(1, "tools/list"), manifestFile)) ?? "");
    expect(JSON.parse(schema.stdout)).toEqual(response.result.tools[0].inputSchema);
  });

  it.each([
    ["engine_search_capabilities", { query: "driving" }, /'situation' instead of 'query'/u],
    ["engine_search_references", { query: "driving" }, /'situation' instead of 'query'/u],
    ["engine_reference_detail", { game: "sm64", id: "camera" }, /"kind":"node" or "kind":"card"/u],
    ["engine_capability_detail", { symbol: "beforeRender" }, /Did you mean 'ctx\.beforeRender'/u],
  ] as const)("exits 1 and gives the correction for %s", (tool, payload, expected) => {
    const failed = call(tool, JSON.stringify(payload));
    expect(failed.status).toBe(1);
    expect(failed.stderr).toMatch(expected);
  });
});

describe("threenative-engine-mcp stdio contract", async () => {
  // Every tools/call below would otherwise append to the launch directory's real log.
  beforeEach(async () => {
    process.env.THREENATIVE_ENGINE_MCP_LOG = "off";
  });
  afterEach(async () => {
    process.env.THREENATIVE_ENGINE_MCP_LOG = "off";
  });

  it("queries saved windows by session, area and name without mutating the capture", async () => {
    const root = makeTempDirSync("telemetry-");
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(root);
    const file = path.join(root, "report.json");
    const call = async (args: Record<string, unknown>) =>
      JSON.parse(
        (await handleLine(
          frame(1, "tools/call", {
            name: "engine_query_telemetry",
            arguments: { capture: "report.json", ...args },
          }),
          manifestFile,
        )) ?? "",
      );
    const report = (window: number) => ({
      schemaVersion: 1,
      backend: "webgpu",
      runtime: "web",
      session: "first",
      window,
      frames: 2,
      durationMs: 30,
      dropped: 3,
      gpu: { mean: 1, max: 2, p95: 2, samples: 1 },
      contentScaled: {
        byUnit: {
          count: [
            {
              name: "bridge:get Mesh.count",
              area: "bridge",
              caller: "test",
              unit: "count",
              total: 9,
            },
          ],
        },
      },
      findings: [],
      offenders: [],
      observations: {
        sceneCallbacksCalls: {
          area: "update",
          caller: "Scene.update",
          mean: window,
          p95: window,
          max: window,
          samples: 2,
          unit: "count",
        },
      },
    });
    const save = (...rows: unknown[]) =>
      writeFileSync(
        file,
        JSON.stringify({
          observations: {
            console: rows.map((row) => ({ text: `TN_DEBUG_REPORT:${JSON.stringify(row)}` })),
          },
        }),
      );
    try {
      save(report(1), report(2));
      const before = readFileSync(file, "utf8");
      const result = await call({
        name: "sceneCallbacksCalls",
        area: "update",
        recent: 2,
        session: "first",
      });
      const data = JSON.parse(result.result.content[0].text);
      expect(data).toMatchObject({
        provenance: "captured",
        capture: "report.json",
        backend: "webgpu",
        runtime: "web",
        session: "first",
      });
      expect(data.windows[1]).toMatchObject({
        dropped: 3,
        observations: [{ change: 1, unit: "count" }],
      });
      const unfiltered = JSON.parse((await call({})).result.content[0].text);
      expect(unfiltered.windows[0]).toMatchObject({
        gpu: { basis: "gpu-execution", mean: 1 },
        totals: [{ name: "bridge:get Mesh.count", total: 9, unit: "count" }],
      });
      expect(readFileSync(file, "utf8")).toBe(before);
      expect(
        JSON.parse((await call({ name: "noSuchMetric" })).result.content[0].text).windows[0],
      ).toMatchObject({ availability: "missing", observations: [] });
      for (const args of [
        { session: "stale" },
        { limit: null },
        { limit: 101 },
        { limit: 0 },
        { recent: 9 },
        { recent: 0.5 },
        { sql: "select" },
        { capture: "../escape.json" },
        { capture: file },
      ]) {
        expect((await call(args)).error?.code).toBe(-32000);
      }
      save({ ...report(1), truncated: true, observations: {} });
      expect(JSON.parse((await call({})).result.content[0].text).windows[0].availability).toBe(
        "incomplete",
      );
      for (const bad of [
        { schemaVersion: 9 },
        ...[{ unit: "unsupported" }, { samples: 3 }, { mean: 10 }, { p95: 7 }].map((fields) => ({
          observations: {
            sceneCallbacksCalls: { ...report(1).observations.sceneCallbacksCalls, ...fields },
          },
        })),
        { observations: { secret: {} } },
        { durationMs: -1 },
        { window: 0 },
        { session: "bad?secret" },
        { session: "https://user:private@cdn.example/path" },
        { extra: "x".repeat(256 * 1024) },
      ]) {
        save({ ...report(1), ...bad });
        expect((await call({})).error?.code).toBe(-32000);
      }
      save();
      expect((await call({})).error?.code).toBe(-32000);
      writeFileSync(file, "invalid");
      expect((await call({})).error?.code).toBe(-32000);
      truncateSync(file, 8 * 1024 * 1024 + 1);
      expect((await call({})).error.message).toContain("8 MiB");
      if (process.platform !== "win32") {
        symlinkSync(file, path.join(root, "link.json"));
        expect((await call({ capture: "link.json" })).error.message).toContain("symlink");
      }
    } finally {
      cwd.mockRestore();
    }
  });

  it("answers initialize with the pinned protocol version and server info", async () => {
    const response = JSON.parse((await handleLine(frame(1, "initialize", {}), manifestFile)) ?? "");
    expect(response.result.instructions).not.toContain("scope");
    expect(response.result.instructions).toContain(
      "Keep upstream code, close translations, level layouts, character names, and distinctive audiovisual elements out of the game.",
    );
    expect(response).toEqual({
      id: 1,
      jsonrpc: "2.0",
      result: {
        capabilities: { tools: { listChanged: false } },
        instructions: expect.stringContaining("threenative-capabilities"),
        protocolVersion: "2025-06-18",
        serverInfo: { name: "threenative-engine-mcp", version: "0.2.44" },
      },
    });
  });

  it("points MCP clients to the kit Authoring flow without restating its steps", async () => {
    const response = JSON.parse((await handleLine(frame(1, "initialize", {}), manifestFile)) ?? "");
    const instructions = response.result.instructions as string;
    expect(instructions).toContain("Start a new game with `npx create-threenative <dir>`");
    expect(instructions).toContain("Authoring flow in the game's AGENTS.md");
    expect(instructions).toContain("every change to an existing game");
    expect(instructions).toContain("subagents focused on specific areas");
    expect(instructions).toContain("coordinator integration before mechanics playtests");
    expect(instructions).toContain("similar mechanics tuned to this game");
    expect(instructions).not.toMatch(/steps? \d/u);
    expect(instructions).not.toContain("Before planning or writing game source");
  });

  it("lists capability and reference tools in order", async () => {
    const response = JSON.parse((await handleLine(frame(1, "tools/list"), manifestFile)) ?? "");
    expect(response.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "engine_search_capabilities",
      "engine_capability_detail",
      "engine_search_references",
      "engine_reference_detail",
      "engine_save_reference",
      "engine_watch_reference",
      "engine_query_telemetry",
    ]);
    expect(response.result.tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          annotations: { destructiveHint: false, openWorldHint: false, readOnlyHint: true },
        }),
      ]),
    );
  });

  it("answers tools/call for a search with the results as text content", async () => {
    const response = JSON.parse(
      (await handleLine(
        frame(1, "tools/call", {
          arguments: { situation: "put a weapon in a character's hand" },
          name: "engine_search_capabilities",
        }),
        manifestFile,
      )) ?? "",
    );
    expect(response.error).toBeUndefined();
    expect(JSON.parse(response.result.content[0].text)).toMatchObject({
      guidance: "",
      results: expect.arrayContaining([expect.objectContaining({ symbol: "attachToBone" })]),
      verdict: "matched",
    });
  });

  it("answers tools/call for a detail lookup", async () => {
    const response = JSON.parse(
      (await handleLine(
        frame(1, "tools/call", {
          arguments: { symbol: "GroundSnap" },
          name: "engine_capability_detail",
        }),
        manifestFile,
      )) ?? "",
    );
    expect(JSON.parse(response.result.content[0].text).symbol).toBe("GroundSnap");
  });

  it("answers a detail lookup for a shared symbol with every match in one call", async () => {
    const detail = async (
      argumentsValue: Record<string, string>,
    ): Promise<Record<string, unknown>> => {
      const response = JSON.parse(
        (await handleLine(
          frame(1, "tools/call", { arguments: argumentsValue, name: "engine_capability_detail" }),
          manifestFile,
        )) ?? "",
      );
      expect(response.result.isError).not.toBe(true);
      return JSON.parse(response.result.content[0].text);
    };

    const shared = (await detail({ symbol: "createThreeObject" })) as {
      matches: { importPath: string }[];
    };
    expect(shared.matches.map((match) => match.importPath)).toEqual([
      "@threenative/raw-unreal",
      "@threenative/ueformat",
    ]);
    expect(
      (await detail({ importPath: "@threenative/ueformat", symbol: "createThreeObject" }))
        .importPath,
    ).toBe("@threenative/ueformat");
  });

  it("answers a malformed JSON line with a -32700 parse error addressed to id null", async () => {
    const response = JSON.parse((await handleLine("not json", manifestFile)) ?? "");
    expect(response.id).toBeNull();
    expect(response.error.code).toBe(-32700);
    expect(response.error.message).toContain("Invalid JSON");
  });

  it("answers an unknown method with -32601", async () => {
    const response = JSON.parse((await handleLine(frame(1, "resources/list"), manifestFile)) ?? "");
    expect(response.error.code).toBe(-32601);
    expect(response.error.message).toBe("Method not found: resources/list");
  });

  it("answers a non-object tools/call params with -32000", async () => {
    const response = JSON.parse(
      (await handleLine(frame(1, "tools/call", "nope"), manifestFile)) ?? "",
    );
    expect(response.error.code).toBe(-32000);
    expect(response.error.message).toContain("tools/call requires an object params value");
  });

  it("answers an unknown tool name with -32000 naming it", async () => {
    const response = JSON.parse(
      (await handleLine(
        frame(1, "tools/call", { arguments: { situation: "zoom" }, name: "engine_explode" }),
        manifestFile,
      )) ?? "",
    );
    expect(response.error.code).toBe(-32000);
    expect(response.error.message).toBe("Unknown engine MCP tool 'engine_explode'.");
  });

  it("answers a tool call with missing arguments as a -32000 tool error", async () => {
    const response = JSON.parse(
      (await handleLine(
        frame(1, "tools/call", { arguments: {}, name: "engine_search_capabilities" }),
        manifestFile,
      )) ?? "",
    );
    expect(response.error.code).toBe(-32000);
    expect(response.error.message).toContain("situation");
  });

  it("consumes silently: blank lines, notifications without an id, and non-record lines", async () => {
    expect(await handleLine("", manifestFile)).toBeUndefined();
    expect(await handleLine("   \t ", manifestFile)).toBeUndefined();
    expect(
      await handleLine(JSON.stringify({ jsonrpc: "2.0", method: "ping" }), manifestFile),
    ).toBeUndefined();
    expect(await handleLine(JSON.stringify([]), manifestFile)).toBeUndefined();
  });

  it("answers tools/call whose arguments are missing the required key with -32000", async () => {
    const noArguments = JSON.parse(
      (await handleLine(
        frame(1, "tools/call", { name: "engine_search_capabilities" }),
        manifestFile,
      )) ?? "",
    );
    expect(noArguments.error.code).toBe(-32000);
    expect(noArguments.error.message).toContain("requires a string 'situation' argument");
  });

  it("errors a numeric situation argument instead of searching with its string form", async () => {
    const response = JSON.parse(
      (await handleLine(
        frame(1, "tools/call", { arguments: { situation: 0 }, name: "engine_search_capabilities" }),
        manifestFile,
      )) ?? "",
    );
    expect(response.error.code).toBe(-32000);
    expect(response.error.message).toContain("situation");
  });

  it("refuses a null scope instead of quietly searching as mechanic", async () => {
    const response = JSON.parse(
      (await handleLine(
        frame(1, "tools/call", {
          arguments: { scope: null, situation: "spawn many identical props" },
          name: "engine_search_capabilities",
        }),
        manifestFile,
      )) ?? "",
    );
    expect(response.error.code).toBe(-32000);
    expect(response.error.message).toBe(
      "engine_search_capabilities scope must be 'request' or 'mechanic'.",
    );
  });

  it.each([
    [
      "engine_search_capabilities",
      { scope: "deep", situation: "x" },
      "engine_search_capabilities scope must be 'request' or 'mechanic'.",
    ],
    [
      "engine_search_capabilities",
      { scope: 1, situation: "x" },
      "engine_search_capabilities scope must be 'request' or 'mechanic'.",
    ],
    [
      "engine_capability_detail",
      { symbol: 5 },
      "engine_capability_detail requires a string 'symbol' argument.",
    ],
    [
      "engine_capability_detail",
      { importPath: 5, symbol: "Foo" },
      "engine_capability_detail 'importPath' must be a string when given.",
    ],
    [
      "engine_capability_detail",
      { importPath: null, symbol: "Foo" },
      "engine_capability_detail 'importPath' must be a string when given.",
    ],
  ])(
    "refuses %s called with %j as a named -32000 tool error",
    async (name, arguments_, message) => {
      const response = JSON.parse(
        (await handleLine(frame(1, "tools/call", { arguments: arguments_, name }), manifestFile)) ??
          "",
      );
      expect(response.error.code).toBe(-32000);
      expect(response.error.message).toBe(message);
    },
  );

  it("refuses a manifest whose notOwned ids repeat, naming the duplicate", async () => {
    const file = path.join(
      makeTempDirSync("threenative-engine-mcp-manifest-"),
      "capabilities.json",
    );
    const situation = { guidance: "Write it in src/.", id: "dup", situations: ["spawn props"] };
    writeFileSync(
      file,
      JSON.stringify({ entries: [], notOwned: [situation, situation], version: 2 }),
    );
    const response = JSON.parse(
      (await handleLine(
        frame(1, "tools/call", {
          arguments: { situation: "spawn props" },
          name: "engine_search_capabilities",
        }),
        file,
      )) ?? "",
    );
    expect(response.error.code).toBe(-32000);
    expect(response.error.message).toContain("notOwned contains duplicate id 'dup'");
  });

  it("appends one JSON line per tool call, rejections included", async () => {
    const logFile = path.join(makeTempDirSync("threenative-engine-mcp-log-"), "calls.log");
    process.env.THREENATIVE_ENGINE_MCP_LOG = logFile;
    await handleLine(
      frame(1, "tools/call", {
        arguments: { situation: "spawn many identical props" },
        name: "engine_search_capabilities",
      }),
      manifestFile,
    );
    await handleLine(
      frame(2, "tools/call", {
        arguments: { symbol: "nope" },
        name: "engine_capability_detail",
      }),
      manifestFile,
    );
    const lines = readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      situation: "spawn many identical props",
      tool: "engine_search_capabilities",
      verdict: "matched",
    });
    expect(Array.isArray(lines[0]?.results)).toBe(true);
    expect(String(lines[1]?.error)).toContain("nope");
  });

  it("writes nothing when the log is off", async () => {
    const logFile = path.join(makeTempDirSync("threenative-engine-mcp-log-"), "calls.log");
    process.env.THREENATIVE_ENGINE_MCP_LOG = "off";
    await handleLine(
      frame(1, "tools/call", {
        arguments: { situation: "spawn many identical props" },
        name: "engine_search_capabilities",
      }),
      manifestFile,
    );
    expect(() => readFileSync(logFile, "utf8")).toThrow();
  });

  // Kit-loop row 1 (PRD-750): a session started outside the project never loads .mcp.json, so the
  // same tools answer one call from the command line.
  it("answers one tool call from the command line, and fails closed on a bad call", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const io = {
      stderr: (text: string) => err.push(text),
      stdout: (text: string) => out.push(text),
    };
    expect(
      await runCli(
        ["engine_search_capabilities", '{"situation":"make me a game like mario"}'],
        manifestFile,
        io,
      ),
    ).toBe(0);
    expect(JSON.parse(out.join("")).starterKits?.[0]?.name).toBe("platformer");
    expect(await runCli(["engine_search_capabilities", "{not json"], manifestFile, io)).toBe(1);
    expect(await runCli(["engine_no_such_tool", "{}"], manifestFile, io)).toBe(1);
    expect(err.join("")).toMatch(/engine_no_such_tool/u);
  });
});
