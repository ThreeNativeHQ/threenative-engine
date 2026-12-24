#!/usr/bin/env node
import { realpathSync, statSync, readFileSync, existsSync, mkdirSync, rmSync, writeFileSync, appendFileSync, lstatSync, openSync, constants, fstatSync, readSync, closeSync, mkdtempSync, renameSync, readdirSync } from 'fs';
import path from 'path';
import { createInterface } from 'readline';
import { fileURLToPath } from 'url';
import { execFile } from 'child_process';
import { createHash } from 'crypto';
import os from 'os';
import { promisify } from 'util';
import { gunzipSync } from 'zlib';

// ../core/src/profiling/telemetry-query.ts
var DEBUG_MARKER = "TN_DEBUG_REPORT:";
var WINDOW_LIMIT = 8;
var MAX_BYTES = 256 * 1024;
function check(condition, why) {
  if (!condition) throw new Error(`TN_TELEMETRY: ${why}`);
}
function record(value) {
  check(value !== null && typeof value === "object" && !Array.isArray(value), "expected object");
  return value;
}
function label(value, bytes = 256) {
  check(
    typeof value === "string" && value.length > 0 && value.length <= bytes && new TextEncoder().encode(value).length <= bytes && !/[\r\n?#]|\/\/[^/\s]*@/u.test(value) && !Object.hasOwn(Object.prototype, value) && value !== "prototype",
    "invalid label"
  );
  return value;
}
function number(value) {
  check(typeof value === "number" && Number.isFinite(value) && value >= 0, "invalid measurement");
  return value;
}
function integer(value, max) {
  check(
    typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= max,
    "invalid range"
  );
  return value;
}
function rows(value) {
  check(Array.isArray(value) && value.length <= 512, "invalid rows");
  return value.map(record);
}
function unitOf(value) {
  const unit = label(value, 32);
  check(
    [
      "ms",
      "estimated-ms",
      "async-ms",
      "gauge",
      "count",
      "bytes",
      "estimated-bytes",
      "encoded bytes"
    ].includes(unit),
    "unsupported unit"
  );
  return unit;
}
function summary(item, frames) {
  const samples = integer(item.samples, Math.min(1024, frames));
  const mean = number(item.mean);
  const max = number(item.max);
  const p95 = number(item.p95);
  const p50 = item.p50 === void 0 ? void 0 : number(item.p50);
  const p99 = item.p99 === void 0 ? void 0 : number(item.p99);
  check(
    mean <= max && p95 <= max && (p50 === void 0 || p50 <= p95) && (p99 === void 0 || p95 <= p99 && p99 <= max),
    "inconsistent measurement"
  );
  return { samples, mean, max, p50, p95, p99 };
}
function decode(line2) {
  check(
    line2.startsWith(DEBUG_MARKER) && line2.length <= MAX_BYTES && new TextEncoder().encode(line2).length <= MAX_BYTES,
    "invalid window size"
  );
  const data = record(JSON.parse(line2.slice(DEBUG_MARKER.length)));
  check(data.schemaVersion === 1, "unsupported schema version");
  const session = label(data.session);
  const runtime = label(data.runtime);
  const backend = label(data.backend);
  const window = integer(data.window, Number.MAX_SAFE_INTEGER);
  const frames = integer(data.frames, Number.MAX_SAFE_INTEGER);
  const durationMs = data.durationMs === null ? null : number(data.durationMs);
  const dropped = number(data.dropped);
  check(Number.isSafeInteger(dropped), "invalid drop count");
  for (const flag of [data.truncated, data.incomplete])
    check(flag === void 0 || typeof flag === "boolean", "invalid availability");
  const observations = Object.entries(record(data.observations)).map(([name, value]) => {
    const item = record(value);
    const unit = unitOf(item.unit);
    return {
      name: label(name),
      area: label(item.area, 64),
      caller: label(item.caller, 512),
      unit,
      ...summary(item, frames),
      basis: unit.startsWith("estimated") ? "estimated" : "measured",
      kind: unit === "async-ms" ? "async-wall" : unit.endsWith("ms") ? "cpu" : unit === "gauge" ? "gauge" : "counter"
    };
  });
  check(observations.length <= 512, "too many observations");
  const gpu = data.gpu === void 0 ? void 0 : {
    name: "gpu",
    area: "gpu",
    unit: "ms",
    basis: "gpu-execution",
    ...summary(record(data.gpu), frames)
  };
  const content = data.contentScaled === void 0 ? {} : record(data.contentScaled);
  const totals = Object.entries(record(content.byUnit ?? {})).flatMap(([unit, group]) => {
    const values = rows(group);
    check(values.length <= 10, "invalid ranking");
    return values.map((item) => {
      check(unit === unitOf(item.unit), "inconsistent ranking units");
      return {
        name: label(item.name),
        area: label(item.area, 64),
        caller: label(item.caller, 512),
        unit,
        total: number(item.total),
        basis: "run-total"
      };
    });
  });
  const offenders = rows(data.offenders).map((item) => ({
    name: label(item.name),
    area: label(item.area, 64),
    caller: label(item.caller, 512),
    ms: number(item.ms),
    basis: label(item.basis)
  }));
  const findings = rows(data.findings).map((item) => ({
    code: label(item.code),
    caller: label(item.caller, 512),
    ...item.ratio === void 0 ? {} : { ratio: number(item.ratio) },
    ...item.perFrame === void 0 ? {} : { perFrame: number(item.perFrame) }
  }));
  return {
    gpu,
    totals,
    session,
    runtime,
    backend,
    window,
    frames,
    durationMs,
    dropped,
    truncated: data.truncated === true,
    incomplete: data.incomplete === true,
    observations,
    offenders,
    findings
  };
}
function queryTelemetry(lines, selector = {}, capture) {
  check(
    Object.keys(record(selector)).every(
      (key) => ["session", "recent", "area", "name", "limit"].includes(key)
    ),
    "unknown selector"
  );
  const limit = integer(selector.limit === void 0 ? 20 : selector.limit, 100);
  const recent = integer(selector.recent === void 0 ? 1 : selector.recent, WINDOW_LIMIT);
  for (const field of [selector.session, selector.area, selector.name])
    if (field !== void 0) label(field);
  check(lines.length > 0, "no completed window");
  const decoded = (capture === void 0 ? lines.slice(-recent) : lines).map(decode);
  const session = selector.session ?? decoded.at(-1)?.session;
  const selected = decoded.filter((row) => row.session === session);
  const latest = selected.at(-1);
  check(latest, "unknown session");
  const matches = (row) => (selector.area === void 0 || selector.area === row.area) && (selector.name === void 0 || selector.name === row.name);
  const windows = selected.slice(-recent).map((row, index, all) => {
    const previous = all[index - 1];
    check(
      row.runtime === latest.runtime && row.backend === latest.backend && (!previous || previous.window < row.window),
      "inconsistent window history"
    );
    const old = new Map(previous?.observations.map((item) => [item.name, item]));
    const matching = row.observations.filter(matches);
    const observations = matching.slice(0, limit).map((item) => {
      const prior = old.get(item.name);
      return {
        ...item,
        ...prior && prior.unit === item.unit && !previous?.incomplete && !row.incomplete ? { change: item.mean - prior.mean } : {}
      };
    });
    const gpu = row.gpu && matches(row.gpu) ? row.gpu : void 0;
    const totals = row.totals.filter(matches);
    const offenders = row.offenders.filter(matches);
    const findings = row.findings.filter(
      (f) => !selector.name && !selector.area || matching.some((item) => item.caller === f.caller)
    );
    return {
      window: row.window,
      durationMs: row.durationMs,
      frames: row.frames,
      dropped: row.dropped,
      gpu,
      totals: totals.slice(0, limit),
      truncated: row.truncated || totals.length > limit || matching.length > limit || offenders.length > limit || findings.length > limit,
      availability: row.incomplete || row.truncated ? "incomplete" : observations.length || offenders.length || gpu || totals.length ? "available" : "missing",
      observations,
      offenders: offenders.slice(0, limit),
      findings: findings.slice(0, limit)
    };
  });
  const answer = {
    schemaVersion: 1,
    provenance: capture === void 0 ? "live" : "captured",
    capture,
    session,
    runtime: latest.runtime,
    backend: latest.backend,
    windows
  };
  check(
    new TextEncoder().encode(JSON.stringify(answer)).length <= MAX_BYTES,
    "response exceeds 256 KiB, narrow the selectors"
  );
  return answer;
}
var DEFAULT_REFERENCES_URL = "https://github.com/ThreeNativeHQ/threenative-reverse-engineer-mcp/releases/latest/download/";
var FETCH_TIMEOUT_MS = 5e3;
var GAME_FETCH_TIMEOUT_MS = 3e4;
var ID = /^[a-z0-9][a-z0-9-]*$/u;
function referencesBaseUrl() {
  const value = process.env.THREENATIVE_REFERENCES_URL?.trim() || DEFAULT_REFERENCES_URL;
  return value.endsWith("/") ? value : `${value}/`;
}
function referencesCacheDir() {
  const override = process.env.THREENATIVE_REFERENCES_CACHE?.trim();
  const source = createHash("sha256").update(referencesBaseUrl()).digest("hex").slice(0, 16);
  if (override) return path.join(path.resolve(override), source);
  const cacheHome = process.env.XDG_CACHE_HOME?.trim() || path.join(os.homedir(), ".cache");
  return path.join(cacheHome, "threenative", "refs", source);
}
function localReferencesDir(cwd = process.cwd()) {
  return path.join(cwd, ".threenative", "refs");
}
function fail(where, reason) {
  throw new Error(`TN_REFERENCES_MALFORMED: ${where}: ${reason}`);
}
function record2(value, where, keys) {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    fail(where, "expected an object");
  const unknown = Object.keys(value).filter((key) => !keys.includes(key));
  if (unknown.length > 0)
    fail(where, `unknown field ${unknown.map((key) => `'${key}'`).join(", ")}`);
  return value;
}
function text(value, where) {
  if (typeof value !== "string" || value.trim().length === 0)
    fail(where, "expected a non-empty string");
  if (/```|~~~/u.test(value)) fail(where, "holds a code block; describe the behaviour instead");
  return value;
}
function id(value, where) {
  const result = text(value, where);
  if (!ID.test(result)) fail(where, `'${result}' is not a lowercase kebab-case id`);
  return result;
}
function texts(value, where) {
  if (!Array.isArray(value)) fail(where, "expected an array of strings");
  return value.map((entry, index) => text(entry, `${where}[${index}]`));
}
function list(value, where, item) {
  if (!Array.isArray(value)) fail(where, "expected an array");
  return value.map((entry, index) => item(entry, `${where}[${index}]`));
}
function line(value, where) {
  if (!Number.isInteger(value) || value < 1) fail(where, "expected a line number");
  return value;
}
function sourcePath(value, where) {
  const result = text(value, where);
  if (path.isAbsolute(result) || result.split("/").includes("..") || !/^[a-zA-Z0-9_./-]+$/u.test(result))
    fail(where, "expected a safe relative source path");
  return result;
}
function prose(value, where) {
  const result = text(value, where);
  if (result.includes("```")) fail(where, "holds a code block; describe the behaviour instead");
  return result;
}
function validateStub(value, where) {
  const stub = record2(value, where, [
    "id",
    "game",
    "kind",
    "name",
    "summary",
    "tags",
    "capabilities"
  ]);
  if (stub.kind !== "node" && stub.kind !== "card") fail(`${where}.kind`, "expected node or card");
  return {
    capabilities: texts(stub.capabilities, `${where}.capabilities`),
    game: id(stub.game, `${where}.game`),
    id: id(stub.id, `${where}.id`),
    kind: stub.kind,
    name: text(stub.name, `${where}.name`),
    summary: prose(stub.summary, `${where}.summary`),
    tags: texts(stub.tags, `${where}.tags`)
  };
}
function validateReferenceIndex(value, where = "index") {
  const index = record2(value, where, ["version", "games", "stubs"]);
  if (index.version !== 1) fail(`${where}.version`, "expected 1");
  const games = list(index.games, `${where}.games`, (entry, at) => {
    const game = record2(entry, at, [
      "id",
      "title",
      "platform",
      "repo",
      "tier",
      "kind",
      "rating",
      "genre",
      "subgenre"
    ]);
    if (game.tier !== 1 && game.tier !== 2) fail(`${at}.tier`, "expected 1 or 2");
    return {
      id: id(game.id, `${at}.id`),
      platform: text(game.platform, `${at}.platform`),
      repo: text(game.repo, `${at}.repo`),
      tier: game.tier,
      title: text(game.title, `${at}.title`)
    };
  });
  const stubs = list(index.stubs, `${where}.stubs`, validateStub);
  unique(
    games.map((game) => game.id),
    `${where}.games`
  );
  unique(
    stubs.map((stub) => `${stub.game}/${stub.kind}/${stub.id}`),
    `${where}.stubs`
  );
  for (const stub of stubs)
    if (!games.some((game) => game.id === stub.game)) fail(where, `missing game '${stub.game}'`);
  return { games, stubs, version: 1 };
}
function validateNode(value, where) {
  const node = record2(value, where, [
    "id",
    "name",
    "purpose",
    "parent",
    "paths",
    "functions",
    "dependsOn"
  ]);
  return {
    dependsOn: texts(node.dependsOn, `${where}.dependsOn`),
    functions: list(node.functions, `${where}.functions`, (entry, at) => {
      const fn = record2(entry, at, ["name", "path", "lines"]);
      if (!Array.isArray(fn.lines) || fn.lines.length !== 2)
        fail(`${at}.lines`, "expected [from, to]");
      const from = line(fn.lines[0], `${at}.lines[0]`);
      const to = line(fn.lines[1], `${at}.lines[1]`);
      if (to < from) fail(`${at}.lines`, "ends before it starts");
      return {
        lines: [from, to],
        name: text(fn.name, `${at}.name`),
        path: sourcePath(fn.path, `${at}.path`)
      };
    }),
    id: id(node.id, `${where}.id`),
    name: text(node.name, `${where}.name`),
    paths: list(node.paths, `${where}.paths`, sourcePath),
    purpose: prose(node.purpose, `${where}.purpose`),
    ...node.parent === void 0 ? {} : { parent: id(node.parent, `${where}.parent`) }
  };
}
function validateCard(value, where) {
  const card = record2(value, where, [
    "id",
    "node",
    "name",
    "summary",
    "behavior",
    "constants",
    "sources",
    "capabilities",
    "tags"
  ]);
  const sources = list(card.sources, `${where}.sources`, (entry, at) => {
    const source = record2(entry, at, ["path", "line"]);
    return { line: line(source.line, `${at}.line`), path: sourcePath(source.path, `${at}.path`) };
  });
  if (sources.length === 0) fail(`${where}.sources`, "expected at least one source");
  return {
    behavior: prose(card.behavior, `${where}.behavior`),
    capabilities: texts(card.capabilities, `${where}.capabilities`),
    constants: list(card.constants, `${where}.constants`, (entry, at) => {
      const constant = record2(entry, at, ["name", "value", "unit", "source"]);
      if ((typeof constant.value !== "number" || !Number.isFinite(constant.value)) && typeof constant.value !== "string")
        fail(`${at}.value`, "expected a number or a string");
      const source = text(constant.source, `${at}.source`);
      const citation = /^(.*):([1-9][0-9]*)$/u.exec(source);
      if (!citation) fail(`${at}.source`, "expected source path:line");
      sourcePath(citation[1], `${at}.source`);
      return {
        name: text(constant.name, `${at}.name`),
        source,
        unit: text(constant.unit, `${at}.unit`),
        value: typeof constant.value === "string" ? text(constant.value, `${at}.value`) : constant.value
      };
    }),
    id: id(card.id, `${where}.id`),
    name: text(card.name, `${where}.name`),
    node: id(card.node, `${where}.node`),
    sources,
    summary: prose(card.summary, `${where}.summary`),
    tags: texts(card.tags, `${where}.tags`)
  };
}
function unique(ids, where) {
  const seen = /* @__PURE__ */ new Set();
  for (const value of ids) {
    if (seen.has(value)) fail(where, `duplicate id '${value}'`);
    seen.add(value);
  }
}
function validateReferenceGame(value, where = "game") {
  const game = record2(value, where, ["version", "id", "title", "repo", "sha", "nodes", "cards"]);
  if (game.version !== 1) fail(`${where}.version`, "expected 1");
  const nodes = list(game.nodes, `${where}.nodes`, validateNode);
  const cards = list(game.cards, `${where}.cards`, validateCard);
  unique(
    nodes.map((node) => node.id),
    `${where}.nodes`
  );
  unique(
    cards.map((card) => card.id),
    `${where}.cards`
  );
  const nodeIds = new Set(nodes.map((node) => node.id));
  for (const node of nodes) {
    for (const dependency of node.dependsOn)
      if (!nodeIds.has(dependency)) fail(where, `missing dependency '${dependency}'`);
    const ancestors = /* @__PURE__ */ new Set([node.id]);
    let parent = node.parent;
    while (parent !== void 0) {
      if (ancestors.has(parent)) fail(where, `cyclic parent '${parent}'`);
      ancestors.add(parent);
      parent = nodes.find((entry) => entry.id === parent)?.parent;
    }
  }
  for (const node of nodes)
    if (node.parent !== void 0 && !nodeIds.has(node.parent))
      fail(`${where}.nodes.${node.id}.parent`, `no node '${node.parent}'`);
  for (const card of cards)
    if (!nodeIds.has(card.node)) fail(`${where}.cards.${card.id}.node`, `no node '${card.node}'`);
  const sha = text(game.sha, `${where}.sha`);
  if (!/^[0-9a-f]{40}$/u.test(sha)) fail(`${where}.sha`, "expected a commit SHA");
  return {
    cards,
    id: id(game.id, `${where}.id`),
    nodes,
    repo: text(game.repo, `${where}.repo`),
    sha,
    title: text(game.title, `${where}.title`),
    version: 1
  };
}
function referenceStubs(game) {
  return [
    ...game.nodes.map((node) => ({
      capabilities: [],
      game: game.id,
      id: node.id,
      kind: "node",
      name: node.name,
      summary: node.purpose,
      tags: []
    })),
    ...game.cards.map((card) => ({
      capabilities: card.capabilities,
      game: game.id,
      id: card.id,
      kind: "card",
      name: card.name,
      summary: card.summary,
      tags: card.tags
    }))
  ];
}
async function cachedAsset(name, parse, timeout = FETCH_TIMEOUT_MS) {
  const file = path.join(referencesCacheDir(), name);
  const etagFile = `${file}.etag`;
  let response;
  try {
    const etag2 = existsSync(file) && existsSync(etagFile) ? readFileSync(etagFile, "utf8") : "";
    response = await fetch(new URL(name, referencesBaseUrl()), {
      headers: etag2.length > 0 ? { "if-none-match": etag2 } : {},
      signal: AbortSignal.timeout(timeout)
    });
  } catch (error) {
    if (existsSync(file)) return parse(readFileSync(file));
    throw new Error(`TN_REFERENCES_UNAVAILABLE: ${name}: ${String(error)}`);
  }
  if (response.status === 304 && existsSync(file)) return parse(readFileSync(file));
  if (!response.ok) {
    if (existsSync(file)) return parse(readFileSync(file));
    throw new Error(`TN_REFERENCES_UNAVAILABLE: ${name}: HTTP ${response.status}`);
  }
  let body;
  try {
    body = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    if (existsSync(file)) return parse(readFileSync(file));
    throw new Error(`TN_REFERENCES_UNAVAILABLE: ${name}: ${String(error)}`);
  }
  const parsed = parse(body);
  mkdirSync(path.dirname(file), { recursive: true });
  atomicWrite(file, body);
  const etag = response.headers.get("etag");
  if (etag === null) rmSync(etagFile, { force: true });
  else writeFileSync(etagFile, etag);
  return parsed;
}
function parseJson(body, name) {
  try {
    return JSON.parse(body.toString("utf8"));
  } catch (error) {
    return fail(name, `cannot parse JSON: ${String(error)}`);
  }
}
var indexLoad;
var gameLoads = /* @__PURE__ */ new Map();
function loadReferenceIndex() {
  indexLoad ??= cachedAsset(
    "index.json.gz",
    (body) => validateReferenceIndex(parseJson(gunzipSync(body), "index.json.gz"), "index.json.gz")
  ).catch((error) => {
    indexLoad = void 0;
    throw error;
  });
  return indexLoad;
}
function loadLocalReferenceGames(cwd = process.cwd()) {
  const directory = localReferencesDir(cwd);
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter((file) => file.endsWith(".json")).sort().map((file) => {
    const game = validateReferenceGame(
      parseJson(readFileSync(path.join(directory, file)), file),
      path.join(".threenative", "refs", file)
    );
    if (game.id !== path.basename(file, ".json"))
      fail(file, `id '${game.id}' differs from filename`);
    return game;
  });
}
function loadReferenceGame(gameId, cwd = process.cwd()) {
  id(gameId, "game id");
  const file = path.join(localReferencesDir(cwd), `${gameId}.json`);
  if (existsSync(file)) {
    const local = validateReferenceGame(parseJson(readFileSync(file), file), file);
    if (local.id !== gameId) fail(file, `id '${local.id}' differs from requested '${gameId}'`);
    return Promise.resolve(local);
  }
  return loadReleaseReferenceGame(gameId);
}
function loadReleaseReferenceGame(gameId) {
  const name = `game-${id(gameId, "game id")}.json`;
  let load = gameLoads.get(name);
  if (load === void 0) {
    load = cachedAsset(
      name,
      (body) => {
        const game = validateReferenceGame(parseJson(body, name), name);
        if (game.id !== gameId) fail(name, `id '${game.id}' differs from requested '${gameId}'`);
        return game;
      },
      GAME_FETCH_TIMEOUT_MS
    ).catch((error) => {
      gameLoads.delete(name);
      throw error;
    });
    gameLoads.set(name, load);
  }
  return load;
}
function atomicWrite(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, value);
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}
function shellQuote(value) {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}
var CONTRIBUTION_REPO = "ThreeNativeHQ/threenative-reverse-engineer-mcp";
function saveReferenceGame(value, cwd = process.cwd()) {
  const incoming = record2(value, "reference", [
    "version",
    "id",
    "title",
    "repo",
    "sha",
    "nodes",
    "cards"
  ]);
  const gameId = id(incoming.id, "reference.id");
  const file = path.join(localReferencesDir(cwd), `${gameId}.json`);
  const previous = existsSync(file) ? validateReferenceGame(parseJson(readFileSync(file), file), file) : void 0;
  if (previous !== void 0 && previous.sha !== incoming.sha)
    fail(
      "reference.sha",
      `saved game '${gameId}' is pinned to ${previous.sha}; cannot merge revision ${String(incoming.sha)}`
    );
  const merge = (old, next) => {
    if (!Array.isArray(next)) fail("reference", "expected an array");
    const replacements = new Set(
      next.map(
        (entry) => typeof entry === "object" && entry !== null && "id" in entry ? entry.id : void 0
      )
    );
    return [...old.filter((entry) => !replacements.has(entry.id)), ...next];
  };
  const merged = validateReferenceGame(
    previous === void 0 ? incoming : {
      ...incoming,
      cards: merge(previous.cards, incoming.cards),
      nodes: merge(previous.nodes, incoming.nodes)
    },
    "reference"
  );
  mkdirSync(path.dirname(file), { recursive: true });
  atomicWrite(file, `${JSON.stringify(merged, null, 2)}
`);
  const relative = path.relative(cwd, file);
  const title = `Reference cards: ${merged.title} (${merged.nodes.length} nodes, ${merged.cards.length} cards)`;
  return {
    contribution: {
      command: `gh issue create --repo ${CONTRIBUTION_REPO} --title ${shellQuote(title)} --body-file ${shellQuote(relative)}`,
      title
    },
    saved: relative
  };
}
var WATCH_TOOLS = [
  ["yt-dlp", "install it with `pipx install yt-dlp`"],
  ["ffmpeg", "install it with `sudo apt install ffmpeg` or `brew install ffmpeg`"]
];
var WATCH_TIMEOUT_MS = 3e5;
function onPath(name) {
  return [
    ...(process.env.PATH ?? "").split(path.delimiter),
    path.join(os.homedir(), ".local", "bin")
  ].filter((directory) => directory.length > 0).some((directory) => existsSync(path.join(directory, name)));
}
async function watchReference(options) {
  for (const [name, install] of WATCH_TOOLS)
    if (!onPath(name))
      throw new Error(`TN_WATCH_TOOL_MISSING: ${name} is not on PATH: ${install}.`);
  const url = new URL("watch.mjs", referencesBaseUrl()).href;
  try {
    await cachedAsset("watch.mjs", (body) => body, GAME_FETCH_TIMEOUT_MS);
  } catch (error) {
    throw new Error(`TN_WATCH_UNAVAILABLE: cannot fetch ${url}: ${String(error)}`);
  }
  const out = mkdtempSync(path.join(os.tmpdir(), "threenative-watch-"));
  const flags = Object.entries({
    "--duration": options.duration,
    "--frames": options.frames,
    "--at": options.at,
    "--pick": options.pick,
    "--from": options.from
  }).flatMap(([flag, value]) => value === void 0 ? [] : [flag, String(value)]);
  try {
    await promisify(execFile)(
      process.execPath,
      [path.join(referencesCacheDir(), "watch.mjs"), options.query, ...flags, "--out", out],
      { maxBuffer: 16 * 1024 * 1024, timeout: WATCH_TIMEOUT_MS }
    );
  } catch (error) {
    rmSync(out, { recursive: true, force: true });
    const stderr = String(error.stderr ?? "").trim();
    throw new Error(`TN_WATCH_FAILED: ${stderr || String(error)}`);
  }
  const watch = JSON.parse(readFileSync(path.join(out, "watch.json"), "utf8"));
  return {
    sheet: watch.sheet === null ? null : path.join(out, watch.sheet),
    frames: watch.frames.map((frame) => path.join(out, frame.path)),
    watch,
    guidance: "Read the sheet first: every frame in order. Then aim with pick, from or at. Reference only: borrow the mechanic, never commit the frames."
  };
}

// src/index.ts
var ENGINE_MCP_TOOL_NAMES = [
  "engine_search_capabilities",
  "engine_capability_detail",
  "engine_search_references",
  "engine_reference_detail",
  "engine_save_reference",
  "engine_watch_reference",
  "engine_query_telemetry"
];
var DEFAULT_MANIFEST_FILE = "capabilities.json";
var STOP_WORDS = /* @__PURE__ */ new Set([
  "a",
  "able",
  "about",
  "add",
  "after",
  "again",
  "all",
  "also",
  "am",
  "an",
  "and",
  "any",
  "are",
  "around",
  "as",
  "at",
  "be",
  "because",
  "been",
  "being",
  "both",
  "build",
  "but",
  "by",
  "can",
  "could",
  "create",
  "did",
  "do",
  "does",
  "doing",
  "done",
  "each",
  "either",
  "else",
  "every",
  "everywhere",
  "for",
  "from",
  "game",
  "get",
  "give",
  "goes",
  "going",
  "gone",
  "got",
  "had",
  "has",
  "have",
  "her",
  "herself",
  "him",
  "himself",
  "his",
  "how",
  "if",
  "in",
  "instead",
  "into",
  "is",
  "it",
  "its",
  "itself",
  "just",
  "keep",
  "know",
  "let",
  "like",
  "lot",
  "made",
  "make",
  "may",
  "me",
  "might",
  "must",
  "my",
  "myself",
  "need",
  "no",
  "nor",
  "not",
  "of",
  "on",
  "once",
  "one",
  "only",
  "or",
  "other",
  "our",
  "ourselves",
  "own",
  "please",
  "put",
  "rather",
  "really",
  "same",
  "shall",
  "she",
  "should",
  "since",
  "so",
  "some",
  "such",
  "take",
  "than",
  "that",
  "the",
  "their",
  "them",
  "themselves",
  "then",
  "there",
  "these",
  "they",
  "thing",
  "things",
  "this",
  "those",
  "though",
  "thus",
  "to",
  "too",
  "us",
  "use",
  "very",
  "was",
  "want",
  "way",
  "we",
  "well",
  "went",
  "were",
  "what",
  "when",
  "whenever",
  "where",
  "whether",
  "which",
  "while",
  "who",
  "whose",
  "why",
  "will",
  "with",
  "within",
  "without",
  "would",
  "yet",
  "you",
  "your",
  "yourself"
]);
var MAX_COMPLETE_REQUEST_RESULTS = 15;
var MAX_SITUATION_RESULTS = 5;
var MAX_NEAR_MATCHES = 3;
var RELEVANCE_FLOOR = 0.27;
var AUTHORING_INSTRUCTIONS = "Follow the Authoring flow in the game's AGENTS.md (the threenative-capabilities skill holds the detail): search capabilities and references before the first new src/ file, for a new game and for every change to an existing game. Follow binding capability constraints. Execute with subagents focused on specific areas: bounded tasks, file ownership, then coordinator integration before mechanics playtests. Use reference cards to build similar mechanics tuned to this game. Read relevant pinned source only for open questions and when authorized. Cite file:line. Keep upstream code, close translations, level layouts, character names, and distinctive audiovisual elements out of the game.";
var GENERIC_GUIDANCE = "No installed engine capability matches this situation. Decompose it into concrete mechanics and write the game-owned behavior in your project's src/ in TypeScript; inspect the relevant template AGENTS.md before adding a package. Only a measured hot loop over hundreds of items becomes a C++ kernel: node_modules/create-threenative/agent-docs/references/cpp-kernels.md.";
function defaultManifestPath(cwd = process.cwd()) {
  const override = process.env.THREENATIVE_CAPABILITIES_MANIFEST;
  if (override !== void 0 && override.trim().length > 0) return path.resolve(cwd, override);
  for (let directory = path.resolve(cwd); ; directory = path.dirname(directory)) {
    const nodeModules = path.join(directory, "node_modules");
    const installed = path.join(nodeModules, "@threenative", "core", "capabilities.json");
    if (existsSync(installed)) {
      const relative = path.relative(realpathSync(directory), realpathSync(nodeModules));
      if (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
        return installed;
    }
    const parent = path.dirname(directory);
    if (parent === directory) break;
  }
  for (let directory = path.dirname(fileURLToPath(import.meta.url)); ; directory = path.dirname(directory)) {
    const repository = path.join(directory, "packages", "core", "capabilities.json");
    if (existsSync(repository)) return repository;
    const parent = path.dirname(directory);
    if (parent === directory) break;
  }
  return path.resolve(cwd, DEFAULT_MANIFEST_FILE);
}
function manifestError(file, reason) {
  return new Error(`TN_ENGINE_CAPABILITIES_MANIFEST: ${file}: ${reason}`);
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}
function validateManifest(value, file) {
  if (!isRecord(value) || value.version !== 2 || !Array.isArray(value.entries) || !Array.isArray(value.notOwned)) {
    throw manifestError(
      file,
      "root must contain manifest version 2, entries array, and notOwned array"
    );
  }
  for (const [index, raw] of value.entries.entries()) {
    if (!isRecord(raw) || typeof raw.symbol !== "string" || typeof raw.package !== "string" || typeof raw.importPath !== "string" || typeof raw.kind !== "string" || typeof raw.signature !== "string" || typeof raw.summary !== "string" || typeof raw.example !== "string" || !Array.isArray(raw.situations) || !Array.isArray(raw.aliases) || !Array.isArray(raw.constraints) || raw.members !== void 0 && !isStringArray(raw.members) || raw.requires !== void 0 && !isStringArray(raw.requires) || raw.source !== void 0 && typeof raw.source !== "string" || raw.deprecated !== void 0 && !isStringArray(raw.deprecated) || !raw.situations.every((situation) => typeof situation === "string") || !raw.aliases.every((alias) => typeof alias === "string") || !raw.constraints.every((constraint) => typeof constraint === "string")) {
      throw manifestError(file, `entry ${index} is malformed`);
    }
  }
  for (const [index, raw] of (Array.isArray(value.starterKits) ? value.starterKits : []).entries()) {
    if (!isRecord(raw) || typeof raw.name !== "string" || typeof raw.title !== "string" || typeof raw.blurb !== "string" || !isStringArray(raw.words)) {
      throw manifestError(file, `starterKits ${index} is malformed`);
    }
  }
  const notOwnedIds = /* @__PURE__ */ new Set();
  for (const [index, raw] of value.notOwned.entries()) {
    if (!isRecord(raw) || typeof raw.id !== "string" || raw.id.trim().length === 0 || !Array.isArray(raw.situations) || raw.situations.length === 0 || !raw.situations.every(
      (situation) => typeof situation === "string" && situation.trim().length > 0
    ) || typeof raw.guidance !== "string" || raw.guidance.trim().length === 0) {
      throw manifestError(file, `notOwned ${index} is malformed`);
    }
    if (notOwnedIds.has(raw.id)) {
      throw manifestError(file, `notOwned contains duplicate id '${raw.id}'`);
    }
    notOwnedIds.add(raw.id);
  }
  return value;
}
var manifestCache = /* @__PURE__ */ new Map();
function loadCapabilityManifest(file = defaultManifestPath()) {
  let raw;
  let stamp;
  try {
    const stat = statSync(file);
    stamp = `${stat.mtimeMs}:${stat.size}`;
    const cached = manifestCache.get(file);
    if (cached?.stamp === stamp) return cached.manifest;
    raw = readFileSync(file, "utf8");
  } catch (error) {
    throw manifestError(file, `cannot read committed manifest: ${String(error)}`);
  }
  try {
    const manifest = validateManifest(JSON.parse(raw), file);
    manifestCache.set(file, { stamp, manifest });
    return manifest;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("TN_ENGINE_CAPABILITIES_MANIFEST:"))
      throw error;
    throw manifestError(file, `cannot parse JSON: ${String(error)}`);
  }
}
function undouble(stem2) {
  const last = stem2.at(-1);
  return stem2.length > 3 && last !== void 0 && last === stem2.at(-2) && !"aeiou".includes(last) ? stem2.slice(0, -1) : stem2;
}
var IRREGULAR_PLURALS = /* @__PURE__ */ new Map([
  ["axes", "axis"],
  ["calves", "calf"],
  ["children", "child"],
  ["elves", "elf"],
  ["feet", "foot"],
  ["halves", "half"],
  ["knives", "knife"],
  ["leaves", "leaf"],
  ["loaves", "loaf"],
  ["men", "man"],
  ["mice", "mouse"],
  ["shelves", "shelf"],
  ["teeth", "tooth"],
  ["thieves", "thief"],
  ["wolves", "wolf"],
  ["women", "woman"]
]);
function stem(token) {
  const irregular = IRREGULAR_PLURALS.get(token);
  const stripped = irregular ?? suffixStripped(token);
  return stripped.length > 3 && stripped.endsWith("e") ? stripped.slice(0, -1) : stripped;
}
function stripAdverb(token) {
  if (token.length <= 5 || !token.endsWith("ly")) return void 0;
  if (token.endsWith("ically")) return token.slice(0, -4);
  if (token.endsWith("ily") && token !== "family") return `${token.slice(0, -3)}y`;
  if (token.endsWith("ply")) return void 0;
  const base = token.slice(0, -2);
  return /[aeiouy]/u.test(base) ? base : void 0;
}
function suffixStripped(token) {
  const adverb = stripAdverb(token);
  if (adverb !== void 0) return adverb;
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && token.endsWith("ing")) {
    const base = undouble(token.slice(0, -3));
    if (/[aeiouy]/u.test(base)) return base;
  }
  if (token.length > 4 && token.endsWith("ed") && !token.endsWith("eed")) {
    const base = undouble(token.slice(0, -2));
    if (/[aeiouy]/u.test(base)) return base;
  }
  if (token.length > 3 && token.endsWith("s") && !/(?:ss|us|is)$/u.test(token)) {
    return token.slice(0, -1);
  }
  return token;
}
var STOP_WORD_STEMS = new Set([...STOP_WORDS].map(stem));
function splitSymbolCase(value) {
  return value.replace(/([a-z0-9])([A-Z])/gu, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/gu, "$1 $2");
}
function capabilitySituationTokens(value) {
  return splitSymbolCase(
    value.replace(/\bC\+\+/giu, "cpp").replace(/\b([2-4])D\b/giu, (_, digit) => `${digit}d`)
  ).toLocaleLowerCase().split(/[^a-z0-9]+/u).filter((token) => token.length > 1 && !STOP_WORDS.has(token)).map(stem).filter((token) => !STOP_WORD_STEMS.has(token));
}
var tokenCache = /* @__PURE__ */ new Map();
var TOKEN_CACHE_LIMIT = 2e4;
function tokens(value) {
  let cached = tokenCache.get(value);
  if (cached === void 0) {
    if (tokenCache.size >= TOKEN_CACHE_LIMIT) tokenCache.clear();
    cached = Object.freeze(capabilitySituationTokens(value));
    tokenCache.set(value, cached);
  }
  return cached;
}
var USER_QUERY_SYNONYMS = [
  ["hero", "character player"],
  ["rival", "enemy"],
  ["leap", "jump"],
  ["twice", "double"],
  ["lives", "health score hud"],
  ["heart", "health hud"],
  ["box", "crate prop body"],
  ["tumble", "roll"],
  ["rifle", "gun"],
  ["shoot", "fire gun"],
  ["shotgun", "pellet"],
  ["bullet", "hitscan shot"],
  ["detect", "query find"],
  ["view", "camera fov"],
  ["zoom", "fov"],
  ["wheel", "suspension traction tyre"],
  ["tire", "exhaust trail"],
  ["skid", "spray exhaust trail"],
  ["circuit", "path curve"],
  ["cruise", "patrol follow"],
  ["swoosh", "arc trail"],
  ["dirt", "dust ground"],
  ["boots", "foot"],
  ["jog", "walk run"],
  ["sprint", "run"],
  ["raindrop", "rain drop fall"],
  ["loud", "sound audio"],
  ["lightning", "lightning thunder storm"],
  ["pond", "pool water"]
];
var SYNONYM_WEIGHT = 0.9;
var QUERY_SYNONYMS = /* @__PURE__ */ new Map();
for (const [from, to] of USER_QUERY_SYNONYMS) {
  const [key] = capabilitySituationTokens(from);
  if (key === void 0) continue;
  const derived = capabilitySituationTokens(to);
  if (derived.length === 0) continue;
  QUERY_SYNONYMS.set(key, [.../* @__PURE__ */ new Set([...QUERY_SYNONYMS.get(key) ?? [], ...derived])]);
}
function capabilityQuerySynonyms(words) {
  const authored = new Set(words);
  const synonyms = /* @__PURE__ */ new Set();
  for (const word of words) {
    for (const synonym of QUERY_SYNONYMS.get(word) ?? []) {
      if (!authored.has(synonym)) synonyms.add(synonym);
    }
  }
  return [...synonyms];
}
function lexicalIndex(rows2, fieldsOf, boosts) {
  const fields = rows2.map(
    (row) => fieldsOf(row).map((phrases) => phrases.map((text2) => ({ text: text2, words: tokens(text2) })))
  );
  const lengths = boosts.map((_, field) => {
    const phrases = fields.flatMap((row) => row[field] ?? []).filter(({ words }) => words.length);
    return phrases.reduce((sum, { words }) => sum + words.length, 0) / (phrases.length || 1);
  });
  const frequency = /* @__PURE__ */ new Map();
  const documents = fields.map((row) => {
    const seen = /* @__PURE__ */ new Set();
    const indexed = row.map(
      (phrases, field) => phrases.map(({ text: text2, words }) => {
        const terms = /* @__PURE__ */ new Map();
        for (const word of words) {
          seen.add(word);
          terms.set(word, (terms.get(word) ?? 0) + 1);
        }
        const average = lengths[field] || 1;
        const norm = 1 - BM25_B + BM25_B * (words.length / average);
        return { boost: (boosts[field] ?? 0) / norm, terms, text: text2, words };
      })
    );
    for (const word of seen) frequency.set(word, (frequency.get(word) ?? 0) + 1);
    return indexed;
  });
  const idf = /* @__PURE__ */ new Map();
  for (const [word, df] of frequency) {
    idf.set(word, Math.log1p((rows2.length - df + 0.5) / (df + 0.5)));
  }
  return { documents, idf };
}
var BM25_B = 0.45;
var BM25_K1 = 1.2;
var DISTINCTIVE_FLOOR = Math.log1p(1 / 0.02);
var RARE_TERM_FLOOR = Math.log1p(1 / 6e-3);
var CORROBORATION_IDF_FLOOR = 3;
var CAPABILITY_IDF_LIMIT = 4;
function hasTokenSubsequence(haystack, needle) {
  return needle.length > 0 && needle.length <= haystack.length && haystack.some(
    (word, start) => word === needle[0] && needle.every((part, offset) => haystack[start + offset] === part)
  );
}
function lexicalQuery(words, idf, maxWeight = Number.POSITIVE_INFINITY, synonyms = []) {
  const uniqueAuthored = [...new Set(words)];
  const weights = new Map(
    uniqueAuthored.map((word) => [word, Math.min(idf.get(word) ?? 2, maxWeight)])
  );
  const rare = new Set(uniqueAuthored.filter((word) => (idf.get(word) ?? 0) >= RARE_TERM_FLOOR));
  const total = [...weights.values()].reduce((sum, weight) => sum + weight, 0);
  for (const synonym of synonyms) {
    if (!weights.has(synonym)) {
      weights.set(synonym, Math.min(idf.get(synonym) ?? 2, maxWeight) * SYNONYM_WEIGHT);
    }
  }
  return { rare, total, weights, words };
}
function scoreField(phrase, query) {
  let matched = 0;
  let count = 0;
  let score = 0;
  let hasRare = false;
  const matchedTerms = [];
  for (const [word, tf] of phrase.terms) {
    const weight = query.weights.get(word);
    if (weight === void 0) continue;
    matched += weight;
    count += 1;
    if (query.rare.has(word)) hasRare = true;
    score += weight * saturate(tf * phrase.boost);
    matchedTerms.push([word, tf]);
  }
  if (count === 0) return void 0;
  const exact = hasTokenSubsequence(query.words, phrase.words) || hasTokenSubsequence(phrase.words, query.words);
  const bonus = exact ? 1.6 : 1;
  const boost = phrase.boost * bonus;
  const distinctive = exact && (count > 1 || query.weights.size === 1 || matched >= DISTINCTIVE_FLOOR) || matched >= DISTINCTIVE_FLOOR && (count > 1 || phrase.words.length <= 3 || hasRare && phrase.words.length <= 6);
  const terms = new Map(matchedTerms.map(([word, tf]) => [word, boost * tf]));
  return { boost, count, distinctive, exact, phrase, score: score * bonus, terms };
}
function mergeSecondaryPhrases(best, matches, query) {
  const terms = new Map(best.terms);
  let anyDistinctive = false;
  for (const match of matches) {
    if (match === best) continue;
    if (match.distinctive) anyDistinctive = true;
    for (const [word, boostedTf] of match.terms) {
      if (best.terms.has(word) || (query.weights.get(word) ?? 0) < CORROBORATION_IDF_FLOOR)
        continue;
      const discounted = boostedTf * 0.5;
      if (discounted > (terms.get(word) ?? 0)) terms.set(word, discounted);
    }
  }
  let combinedMatched = 0;
  for (const word of terms.keys()) combinedMatched += query.weights.get(word) ?? 0;
  const distinctive = anyDistinctive || terms.size > 1 && combinedMatched >= DISTINCTIVE_FLOOR;
  return {
    ...best,
    combined: !anyDistinctive && distinctive,
    count: terms.size,
    distinctive,
    terms
  };
}
function bestField(phrases, query, isAlias = false, combinePhrases = false) {
  let best;
  const matches = [];
  for (const phrase of phrases ?? []) {
    const match = scoreField(phrase, query);
    if (match === void 0 || isAlias && match.count === 1 && phrase.words.length > 1) continue;
    matches.push(match);
    if (best === void 0 || match.score > best.score) best = match;
  }
  if (best === void 0 || !combinePhrases || best.distinctive || matches.length === 1) {
    return best;
  }
  return mergeSecondaryPhrases(best, matches, query);
}
function partialAliasField(phrases, query) {
  let best;
  const terms = /* @__PURE__ */ new Map();
  for (const phrase of phrases ?? []) {
    const match = scoreField(phrase, query);
    if (match === void 0 || match.count !== 1 || phrase.words.length <= 1) continue;
    for (const [word, boostedTf] of match.terms) {
      if ((query.weights.get(word) ?? 0) < CORROBORATION_IDF_FLOOR) continue;
      if (best === void 0 || match.score > best.score) best = match;
      const discounted = boostedTf * 0.5;
      if (discounted > (terms.get(word) ?? 0)) terms.set(word, discounted);
    }
  }
  return best === void 0 ? void 0 : { ...best, count: terms.size, distinctive: false, terms };
}
function saturate(tf) {
  return (BM25_K1 + 1) * tf / (BM25_K1 + tf);
}
function bm25f(query, fields, clauses = []) {
  if (fields.every((field) => field === void 0)) return 0;
  let matched = 0;
  let score = 0;
  for (const [word, weight] of query.weights) {
    let tf = 0;
    for (const field of fields) {
      if (field !== void 0) tf += field.terms.get(word) ?? 0;
    }
    if (tf === 0) continue;
    matched += weight;
    score += weight * saturate(tf);
  }
  if (matched === 0) return 0;
  let coverage = query.total === 0 ? 0 : Math.min(1, matched / query.total);
  for (const clause of clauses) {
    let clauseMatched = 0;
    let count = 0;
    for (const [word, weight] of clause.weights) {
      if (!fields.some((field) => field?.terms.has(word))) continue;
      clauseMatched += weight;
      count += 1;
    }
    if (count > 1) {
      coverage = Math.max(
        coverage,
        clause.total === 0 ? 0 : Math.min(1, 0.55 * (clauseMatched / clause.total))
      );
    }
  }
  const evidence = 1 - 0.25 * Math.exp(-matched / 5);
  return score / matched * coverage ** 0.65 * evidence;
}
function weakMatch(score) {
  return RELEVANCE_FLOOR * score / (1 + score);
}
function nameWords(value) {
  return splitSymbolCase(value.replace(/([a-zA-Z])(\d+)/gu, "$1 $2")).toLowerCase().split(/[^a-z]+/u).filter((word) => word.length > 1 && !STOP_WORDS.has(word));
}
function normaliseName(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/gu, "");
}
function spelledNames(value) {
  const words = value.toLowerCase().match(/[a-z0-9]+/gu) ?? [];
  const names = /* @__PURE__ */ new Set();
  for (let start = 0; start < words.length; start += 1) {
    let name = "";
    for (const word of words.slice(start, start + 4)) {
      name += word;
      names.add(name);
    }
  }
  return names;
}
function capabilityQuery(situation, idf, scope) {
  const clauses = scope === "request" ? situation.split(/[,;:\n]|[.!?]+(?=\s|$)/u) : [situation];
  const identifiers = situation.match(/[a-zA-Z0-9_$]+(?:\.[a-zA-Z0-9_$]+)*/gu) ?? [];
  const verbatim = new Set(identifiers);
  for (const identifier of identifiers) {
    const qualified = /^([A-Z][\w$]*)\./u.exec(identifier)?.[1];
    if (qualified !== void 0) verbatim.add(qualified);
  }
  const queryWords = tokens(situation);
  const queryFor = (words) => lexicalQuery(words, idf, CAPABILITY_IDF_LIMIT, capabilityQuerySynonyms(words));
  return {
    ...queryFor(queryWords),
    clauses,
    clauseQueries: clauses.length < 2 ? [] : clauses.map((clause) => queryFor(tokens(clause))).filter((clause) => clause.weights.size > 1),
    names: spelledNames(situation),
    nameWords: nameWords(situation),
    normalised: normaliseName(situation),
    verbatim
  };
}
var NAMED_SHARE_FLOOR = 0.4;
function scoreSymbolName(entry, { name, specificity, words }, query) {
  if (query.normalised === name) return { score: 5, specificity };
  if (query.verbatim.has(entry.symbol) && /[A-Z0-9.]/u.test(entry.symbol)) {
    return { score: 4, specificity };
  }
  const share = Math.min(1, specificity / query.total);
  if (query.names.has(name)) {
    if (words.length > 1 && share >= NAMED_SHARE_FLOOR) {
      return { score: 2 + share, specificity };
    }
    if (specificity >= 2.5 && share >= 0.3) return { score: 3.4 * share, specificity };
  }
  if (words.length > 1 && share >= NAMED_SHARE_FLOOR && hasTokenSubsequence(query.nameWords, words)) {
    return { score: 1.8 + share, specificity };
  }
  if (words.length > 1 && specificity >= DISTINCTIVE_FLOOR && words.every((word) => query.nameWords.includes(word))) {
    return { score: 0.55 + share * 0.6, specificity };
  }
  return void 0;
}
var LIFECYCLE_INTENT = /* @__PURE__ */ new Map([
  [
    "ctx.quit",
    /\bquit\b|\b(?:close|exit)\s+(?:the\s+)?(?:app(?:lication)?|game|window)\b|\b(?:app(?:lication)?|game|window)\s+(?:is\s+)?(?:closed|closes)\b/iu
  ],
  [
    "leaveScene",
    /\b(?:leave|leaving|exit|exiting|unload)\s+(?:(?:the|a|current)\s+)*(?:scene|level)\b/iu
  ],
  [
    "onLaunchFailure",
    /\b(?:launch|startup|boot)\s+(?:fails?|failed|failure|error|crash)\b|\b(?:fail(?:s|ed)?|error|crash)\s+(?:to\s+|during\s+)?(?:launch|start|boot)\b/iu
  ]
]);
function isCrossFieldDistinctive(activeFields, query) {
  const combinedTerms = /* @__PURE__ */ new Set();
  for (const field of activeFields) {
    for (const word of field?.terms.keys() ?? []) combinedTerms.add(word);
  }
  let combinedMatched = 0;
  let substantiveCount = 0;
  for (const word of combinedTerms) {
    const weight = query.weights.get(word) ?? 0;
    combinedMatched += weight;
    if (weight >= CORROBORATION_IDF_FLOOR) substantiveCount += 1;
  }
  return combinedTerms.size > 1 && substantiveCount >= 1 && combinedMatched >= DISTINCTIVE_FLOOR;
}
function capabilityScore(query, entry, nameInfo, fields, scope) {
  const symbol = scoreSymbolName(entry, nameInfo, query);
  const intent = LIFECYCLE_INTENT.get(entry.symbol);
  const explicit = intent === void 0 || scope === "mechanic" && entry.symbol !== "ctx.quit" || query.verbatim.has(entry.symbol) || query.normalised === nameInfo.name || query.clauses.some((clause) => intent.test(clause));
  if (symbol !== void 0 && explicit && symbol.score >= 1.8) {
    return { ...symbol, matchedSituation: entry.symbol };
  }
  const name = bestField(fields[0], query);
  const alias = bestField(fields[1], query, true);
  const situation = bestField(fields[2], query, false, true);
  const summary2 = bestField(fields[3], query);
  const singlePhraseDistinctive = alias?.distinctive && entry.situations.length > 0 || Boolean(situation?.distinctive && !situation.combined) || Boolean(summary2?.distinctive);
  const alreadyDistinctive = singlePhraseDistinctive || Boolean(situation?.distinctive);
  const nonAliasTerms = /* @__PURE__ */ new Set([
    ...situation?.terms.keys() ?? [],
    ...summary2?.terms.keys() ?? []
  ]);
  const partialAlias = !alreadyDistinctive && nonAliasTerms.size > 0 && entry.situations.length > 0 ? partialAliasField(fields[1], query) : void 0;
  const corroboratingAlias = partialAlias !== void 0 && [...partialAlias.terms.keys()].some((word) => !nonAliasTerms.has(word)) ? partialAlias : void 0;
  const anchoredName = name !== void 0 && (name.count > 1 || name.phrase.words[0] === query.words[0] && (situation?.count ?? 0) > 1);
  const activeFields = [
    anchoredName ? name : void 0,
    alias,
    corroboratingAlias,
    situation,
    summary2
  ];
  const lexical = bm25f(query, activeFields, query.clauseQueries);
  const crossFieldDistinctive = !alreadyDistinctive && nonAliasTerms.size > 0 && isCrossFieldDistinctive(activeFields, query);
  const distinctive = alreadyDistinctive || crossFieldDistinctive;
  const rescued = distinctive && !singlePhraseDistinctive;
  const score = distinctive && explicit ? rescued ? lexical * 0.65 : lexical : weakMatch(lexical);
  if (symbol !== void 0 && explicit && symbol.score > score) {
    return { ...symbol, matchedSituation: entry.symbol };
  }
  return {
    matchedSituation: lexical === 0 ? "" : situation?.phrase.text ?? entry.situations[0] ?? entry.summary,
    score,
    specificity: 0
  };
}
function notOwnedSituationScore(query, situations) {
  if (query.length === 0) return { matchedSituation: "", score: 0 };
  let best = 0;
  let matchedSituation = "";
  for (const situation of situations) {
    const phrase = tokens(situation);
    const overlap = new Set(phrase.filter((token) => query.includes(token))).size;
    const score = overlap / Math.max(query.length, phrase.length);
    const phraseBonus = hasTokenSubsequence(query, phrase) || hasTokenSubsequence(phrase, query) ? 1 : 0;
    if (overlap < (query.length >= 4 ? 2 : 1) && phraseBonus === 0) continue;
    const candidate = score + phraseBonus;
    if (candidate > best) {
      best = candidate;
      matchedSituation = situation;
    }
  }
  return { matchedSituation, score: best };
}
function notOwnedMatch(manifest, query) {
  return manifest.notOwned.map((entry) => ({ entry, ...notOwnedSituationScore(query, entry.situations) })).filter(
    ({ matchedSituation, score }) => matchedSituation.length > 0 && score >= RELEVANCE_FLOOR
  ).sort(
    (left, right) => right.score - left.score || left.entry.id.localeCompare(right.entry.id)
  )[0];
}
function isSpecificNotOwnedMatch(query, matchedSituation) {
  const queryText = query.join(" ");
  const phrase = tokens(matchedSituation);
  const phraseText = phrase.join(" ");
  if (queryText === phraseText) return true;
  if (query.length === 1 && phrase.length <= 2 && phrase.includes(query[0] ?? "")) return true;
  if (query.length > phrase.length + 1) return false;
  return new Set(phrase.filter((token) => query.includes(token))).size >= 2;
}
function matchedStarterKits(situation, kits) {
  const words = (text2) => ` ${text2.toLowerCase().replace(/[^a-z0-9]+/gu, " ").trim()} `;
  const request = words(situation);
  const claims = kits.map((kit) => ({
    kit,
    spans: kit.words.flatMap((word) => {
      const at = request.indexOf(words(word));
      return at < 0 ? [] : [{ at, end: at + words(word).length }];
    })
  }));
  const inside = (span, own) => claims.some(
    (other) => other !== own && other.spans.some(
      (o) => o.at <= span.at && o.end >= span.end && o.end - o.at > span.end - span.at
    )
  );
  return claims.map((claim) => ({
    at: Math.min(...claim.spans.filter((span) => !inside(span, claim)).map((span) => span.at)),
    kit: claim.kit
  })).filter(({ at }) => Number.isFinite(at)).sort((left, right) => left.at - right.at).map(({ kit: { blurb, name, title } }) => ({
    blurb,
    command: `npx create-threenative <dir> --template ${name}`,
    name,
    title
  }));
}
var starterKitIndexes = /* @__PURE__ */ new WeakMap();
function starterKitIndex(kits) {
  let cached = starterKitIndexes.get(kits);
  if (cached !== void 0) return cached;
  const frequency = /* @__PURE__ */ new Map();
  const indexed = kits.map((kit) => {
    const wordPhrases = kit.words.map((word) => [...new Set(tokens(word))]);
    const titleWords = [...new Set(tokens(`${kit.name} ${kit.title}`))];
    const blurbWords = [...new Set(tokens(kit.blurb))];
    for (const word of /* @__PURE__ */ new Set([...wordPhrases.flat(), ...titleWords, ...blurbWords]))
      frequency.set(word, (frequency.get(word) ?? 0) + 1);
    return { blurbWords, kit, titleWords, wordPhrases };
  });
  const idf = /* @__PURE__ */ new Map();
  for (const [word, df] of frequency) {
    idf.set(word, Math.log1p((kits.length - df + 0.5) / (df + 0.5)));
  }
  cached = { idf, kits: indexed };
  starterKitIndexes.set(kits, cached);
  return cached;
}
var KIT_FALLBACK_TERM_IDF = 2.2;
var KIT_FALLBACK_SCORE_FLOOR = 6.5;
var KIT_ALIAS_BOOST = 1.8;
var KIT_TITLE_BOOST = 1.3;
var KIT_CORROBORATION_BOOST = 1.2;
function kitTermMatch(queryWord, kitWord) {
  if (queryWord === kitWord) return 1;
  if (queryWord.length < 4 || kitWord.length < 4) return 0;
  return kitWord.startsWith(queryWord) || queryWord.startsWith(kitWord) ? 0.85 : 0;
}
function kitPhraseMatches(queryWords, phrase, idfOf) {
  const hits = [];
  for (const query of queryWords) {
    let best = 0;
    for (const term of phrase) best = Math.max(best, kitTermMatch(query, term));
    if (best > 0) hits.push({ query, weight: idfOf(query) * best });
  }
  if (hits.length === 0) return hits;
  const coverage = 0.6 + 0.4 * hits.length / Math.max(1, phrase.length);
  return hits.map(({ query, weight }) => ({ query, weight: weight * coverage }));
}
function lexicalStarterKits(situation, kits) {
  if (kits.length === 0) return [];
  const { idf, kits: indexed } = starterKitIndex(kits);
  const queryWords = [...new Set(tokens(situation))];
  if (queryWords.length < 2) return [];
  const unknownIdf = Math.log1p((kits.length + 0.5) / 0.5);
  const idfOf = (word) => idf.get(word) ?? unknownIdf;
  const scored = indexed.map(({ blurbWords, kit, titleWords, wordPhrases }) => {
    const hits = new Map(
      queryWords.map((query) => [query, { max: 0, title: false, word: false }])
    );
    for (const phrase of wordPhrases) {
      for (const { query, weight } of kitPhraseMatches(queryWords, phrase, idfOf)) {
        const hit = hits.get(query);
        if (hit === void 0) continue;
        hit.word = true;
        hit.max = Math.max(hit.max, weight * KIT_ALIAS_BOOST);
      }
    }
    for (const { query, weight } of kitPhraseMatches(queryWords, titleWords, idfOf)) {
      const hit = hits.get(query);
      if (hit === void 0) continue;
      hit.title = true;
      hit.max = Math.max(hit.max, weight * KIT_TITLE_BOOST);
    }
    for (const query of queryWords) {
      let best = 0;
      for (const term of blurbWords) best = Math.max(best, kitTermMatch(query, term));
      if (best === 0) continue;
      const hit = hits.get(query);
      if (hit !== void 0) hit.max = Math.max(hit.max, idfOf(query) * best);
    }
    let score = 0;
    let strong = 0;
    for (const query of queryWords) {
      const hit = hits.get(query);
      if (hit === void 0 || hit.max <= 0) continue;
      score += hit.max;
      const weight = idfOf(query);
      if (weight >= KIT_FALLBACK_TERM_IDF) strong += 1;
      if (hit.word && hit.title) score += weight * KIT_CORROBORATION_BOOST;
    }
    return { kit, score, strong };
  }).filter(({ score, strong }) => strong >= 2 && score >= KIT_FALLBACK_SCORE_FLOOR).sort((left, right) => right.score - left.score || left.kit.name.localeCompare(right.kit.name));
  const lead = scored[0];
  if (lead === void 0) return [];
  return scored.filter(({ score }) => score >= lead.score * 0.85).slice(0, 2).map(({ kit: { blurb, name, title } }) => ({
    blurb,
    command: `npx create-threenative <dir> --template ${name}`,
    name,
    title
  }));
}
function searchCapabilities(situation, manifestFile = defaultManifestPath(), scope = "mechanic") {
  if (typeof situation !== "string" || situation.trim().length === 0)
    throw new Error("engine_search_capabilities requires a non-empty situation string.");
  const manifest = loadCapabilityManifest(manifestFile);
  const kits = manifest.starterKits ?? [];
  const exactKits = matchedStarterKits(situation, kits);
  const starterKits = exactKits.length > 0 ? exactKits : scope === "request" && notOwnedMatch(manifest, tokens(situation)) === void 0 ? lexicalStarterKits(situation, kits) : [];
  const response = withReferenceTools(
    situation,
    searchMechanics(situation, manifest, scope, starterKits.length === 0)
  );
  if (starterKits.length === 0) return response;
  return {
    starterKits,
    ...response,
    ...response.verdict === "none" ? {
      guidance: `Scaffold from the starter kit first, then search the mechanics it does not cover. ${response.guidance}`,
      verdict: "starterKit"
    } : {}
  };
}
var REVERSE_ENGINEER = /\breverse[\s-]?engineer|\bdecomp|\bdisassembl/iu;
var REFERENCE_TOOLS = [
  "engine_search_references",
  "engine_reference_detail",
  "engine_save_reference",
  "engine_watch_reference"
];
function withReferenceTools(situation, response) {
  if (!REVERSE_ENGINEER.test(situation)) return { referenceTools: REFERENCE_TOOLS, ...response };
  return {
    referenceTools: REFERENCE_TOOLS,
    ...response,
    guidance: `Reverse engineer the game with engine_search_references, then engine_reference_detail for its pinned cards. ${response.guidance}`
  };
}
function indexCapabilities(entries) {
  const { documents, idf } = lexicalIndex(
    entries,
    (entry) => [
      [entry.symbol],
      entry.aliases,
      entry.situations,
      entry.summary.split(/(?<=[.!?])\s+/u)
    ],
    [2.8, 2.1, 1.25, 0.4]
  );
  return {
    entries: entries.map((entry, index) => {
      const words = nameWords(entry.symbol);
      const specificity = words.reduce((sum, word) => sum + (idf.get(stem(word)) ?? 0), 0);
      return {
        entry,
        fields: documents[index] ?? [],
        symbol: { name: normaliseName(entry.symbol), specificity, words }
      };
    }),
    idf
  };
}
var capabilityIndexes = /* @__PURE__ */ new WeakMap();
function capabilityIndex(entries) {
  let index = capabilityIndexes.get(entries);
  if (index === void 0) {
    index = indexCapabilities(entries);
    capabilityIndexes.set(entries, index);
  }
  return index;
}
function byScore(left, right) {
  return right.score - left.score || right.specificity - left.specificity || `${left.entry.importPath}:${left.entry.symbol}`.localeCompare(
    `${right.entry.importPath}:${right.entry.symbol}`
  );
}
var DUPLICATE_ANSWER_DISCOUNT = 0.7;
function searchMechanics(situation, manifest, scope, suggest = true) {
  const limit = scope === "request" ? MAX_COMPLETE_REQUEST_RESULTS : MAX_SITUATION_RESULTS;
  const { entries, idf } = capabilityIndex(manifest.entries);
  const query = capabilityQuery(situation, idf, scope);
  const notOwned = notOwnedMatch(manifest, query.words);
  const specific = notOwned !== void 0 && isSpecificNotOwnedMatch(query.words, notOwned.matchedSituation);
  const optionalPackage = specific ? `@threenative/${notOwned.entry.id}` : void 0;
  const includesEntry = (entry) => optionalPackage === void 0 || entry.importPath === optionalPackage || entry.importPath.startsWith(`${optionalPackage}/`);
  if (specific && !manifest.entries.some(includesEntry)) {
    return { guidance: notOwned.entry.guidance, results: [], verdict: "none" };
  }
  const floor = optionalPackage === void 0 ? RELEVANCE_FLOOR : Number.MIN_VALUE;
  const scored = entries.flatMap(
    ({ entry, fields, symbol }) => includesEntry(entry) ? [{ entry, ...capabilityScore(query, entry, symbol, fields, scope) }] : []
  ).filter(({ matchedSituation }) => matchedSituation.length > 0).sort(byScore);
  const answerCounts = /* @__PURE__ */ new Map();
  const diversified = scored.map((row) => {
    const key = `${row.entry.importPath}
${row.entry.summary}
${row.entry.situations.join("\n")}`;
    const seen = answerCounts.get(key) ?? 0;
    answerCounts.set(key, seen + 1);
    return seen === 0 ? row : { ...row, score: row.score * DUPLICATE_ANSWER_DISCOUNT };
  }).sort(byScore);
  const results = diversified.filter(({ score }) => score >= floor).slice(0, limit).map(({ entry, matchedSituation, score }) => ({
    constraints: entry.constraints,
    ...entry.deprecated === void 0 ? {} : { deprecated: entry.deprecated },
    example: entry.example,
    importPath: entry.importPath,
    matchedSituation,
    ...entry.overrides === void 0 ? {} : { overrides: entry.overrides },
    ...entry.requires === void 0 ? {} : { requires: entry.requires },
    score,
    signature: entry.signature,
    ...entry.source === void 0 ? {} : { source: entry.source },
    summary: entry.summary,
    symbol: entry.symbol
  }));
  if (results.length > 0)
    return { guidance: specific ? notOwned.entry.guidance : "", results, verdict: "matched" };
  const nearMatches = suggest && notOwned === void 0 ? scored.filter(({ score }) => score < floor).slice(0, MAX_NEAR_MATCHES).map(({ entry, matchedSituation, score }) => ({
    importPath: entry.importPath,
    matchedSituation,
    score,
    summary: entry.summary,
    symbol: entry.symbol
  })) : [];
  return {
    guidance: notOwned?.entry.guidance ?? GENERIC_GUIDANCE,
    results: [],
    verdict: "none",
    ...nearMatches.length > 0 ? { nearMatches } : {}
  };
}
function editDistance(a, b) {
  let costs = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 0; i < a.length; i += 1) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j += 1) {
      next.push(
        Math.min(
          (next[j] ?? 0) + 1,
          (costs[j + 1] ?? 0) + 1,
          (costs[j] ?? 0) + (a[i] === b[j] ? 0 : 1)
        )
      );
    }
    costs = next;
  }
  return costs[b.length] ?? a.length;
}
function nearbySymbols(symbol, entries) {
  const sought = normaliseName(symbol);
  if (sought.length < 3 || sought.length > 80) return "";
  const names = [...new Set(entries.map((entry) => entry.symbol))];
  const best = names.map((name) => {
    const full = normaliseName(name);
    const member = normaliseName(name.split(".").at(-1) ?? name);
    const distance = [full, member].filter((part) => Math.abs(part.length - sought.length) <= 2).reduce((lowest, part) => Math.min(lowest, editDistance(part, sought)), 3);
    return { distance, name };
  }).filter(({ distance }) => distance <= (sought.length >= 7 ? 2 : 1)).sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name)).slice(0, 3);
  return best.length ? ` Did you mean ${best.map(({ name }) => `'${name}'`).join(" or ")}?` : "";
}
function capabilityDetails(symbol, manifestFile = defaultManifestPath(), importPath) {
  if (typeof symbol !== "string" || symbol.trim().length === 0)
    throw new Error("engine_capability_detail requires a non-empty symbol string.");
  const entries = loadCapabilityManifest(manifestFile).entries.filter(
    (candidate) => importPath === void 0 || candidate.importPath === importPath
  );
  const matches = entries.filter((candidate) => candidate.symbol === symbol);
  if (matches.length === 0)
    throw new Error(
      `Unknown engine capability '${symbol}'${importPath === void 0 ? "" : ` in '${importPath}'`}.${nearbySymbols(symbol, entries)}`
    );
  return matches;
}
function capabilityDetail(symbol, manifestFile = defaultManifestPath(), importPath) {
  const matches = capabilityDetails(symbol, manifestFile, importPath);
  if (matches.length > 1)
    throw new Error(
      `Ambiguous engine capability '${symbol}': pass importPath, one of ${matches.map((match) => `'${match.importPath}'`).join(", ")}.`
    );
  return matches[0];
}
var TOOL_DEFINITIONS = [
  {
    annotations: { destructiveHint: false, openWorldHint: false, readOnlyHint: true },
    name: "engine_search_capabilities",
    description: 'Search the installed engine by concrete gameplay mechanic, performance symptom, config option, `TN_*` console code or exact exported symbol name. Decompose genres first. Use scope "request" for the mechanically explicit full request and "mechanic" for each focused search; matchedSituation and score explain every result. A row carries the answer (importPath, signature, example, constraints, overrides, deprecations, and source, the shipped TypeScript to read when the row is not enough), so call engine_capability_detail only for a symbol the search did not return. The response verdict "none" is an actionable answer with guidance, not a failed search; its nearMatches are below-floor suggestions that are not binding capabilities.',
    inputSchema: {
      additionalProperties: false,
      properties: {
        scope: {
          description: "Use request for the complete cross-system game request; use mechanic or omit it for one mechanic.",
          enum: ["request", "mechanic"],
          type: "string"
        },
        situation: { type: "string" }
      },
      required: ["situation"],
      type: "object"
    }
  },
  {
    annotations: { destructiveHint: false, openWorldHint: false, readOnlyHint: true },
    name: "engine_capability_detail",
    description: "Inspect one engine capability's import, signature, type surface (option fields and public members), example, constraints, and overrides. When several packages export the symbol, every match is returned under `matches`.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        importPath: {
          description: "The search result's importPath; required when two packages export the same symbol.",
          type: "string"
        },
        symbol: { type: "string" }
      },
      required: ["symbol"],
      type: "object"
    }
  },
  {
    name: "engine_search_references",
    description: "Reverse engineer classic games: search mechanic cards and repository map nodes from their decomps. Tier-2 titles link to repos to explore and save. References describe feel only; borrow algorithms, cite pinned sources, copy no code or art. An empty reply lists nearMatches: near misses that are suggestions, not capabilities.",
    annotations: { destructiveHint: false, openWorldHint: true, readOnlyHint: true },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { situation: { type: "string" } },
      required: ["situation"]
    }
  },
  {
    name: "engine_reference_detail",
    description: "Reverse engineer a game: read its pinned map or mechanic card. A node includes files, key functions, dependencies and child nodes; a card includes constants and sources.",
    annotations: { destructiveHint: false, openWorldHint: true, readOnlyHint: true },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        game: { type: "string" },
        id: { type: "string" },
        kind: { type: "string", enum: ["node", "card"] }
      },
      required: ["game", "id", "kind"]
    }
  },
  {
    name: "engine_save_reference",
    description: "Save what you reverse engineer: validate and save a pinned game's repository map and mechanic cards to .threenative/refs, merged by id at the same SHA; conflicting revisions are refused. Pass a game object with version:1, id, title, repo, sha, nodes and cards. Returns a POSIX-shell contribution command for review; does not send it. Unknown fields and fenced code are refused.",
    annotations: { destructiveHint: false, openWorldHint: false, readOnlyHint: false },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        game: {
          type: "object",
          description: "Pinned game reference: version, id, title, repo, sha (40 hex), nodes [{id,name,purpose,parent?,paths,functions:[{name,path,lines:[from,to]}],dependsOn}], cards [{id,node,name,summary,behavior,constants:[{name,value,unit,source}],sources:[{path,line}],capabilities,tags}]. No extra fields or code fences."
        }
      },
      required: ["game"]
    }
  },
  {
    name: "engine_watch_reference",
    description: "Watch what you reverse engineer: see a game mechanic before you build it. Searches YouTube for gameplay of a reference game, download one short segment and slice frames plus one contact sheet into a tmp folder. Returns sheet (read it first), frames and watch.json (video, segment, frame times). Needs yt-dlp and ffmpeg. Frames are reference only: never commit them.",
    annotations: { destructiveHint: false, openWorldHint: true, readOnlyHint: true },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: {
          type: "string",
          description: "Game and mechanic, e.g. 'super mario 64 triple jump'."
        },
        duration: { type: "number", description: "Seconds of gameplay to sample (default 90)." },
        frames: { type: "number", description: "Frames to slice from the segment (default 12)." },
        at: { type: "string", description: "Exact timestamps, comma separated, e.g. '12,35,61'." },
        pick: { type: "number", description: "Search result index (default 0, the top one)." },
        from: {
          type: "string",
          description: "Segment start: seconds, mm:ss or NN% (default 10%)."
        }
      },
      required: ["query"]
    }
  },
  {
    name: "engine_query_telemetry",
    description: "Read completed TN_DEBUG_REPORT windows from a saved playtest report under this project. Only captured measurements are returned. No game is started.",
    annotations: { destructiveHint: false, readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["capture"],
      properties: {
        capture: {
          type: "string",
          description: "Relative path to a full playtest JSON report (up to 8 MiB)"
        },
        session: { type: "string", description: "Session id, defaults to the most recent" },
        recent: { type: "number", description: "Number of recent windows, 1 to 8" },
        area: { type: "string", description: "Exact subsystem name" },
        name: { type: "string", description: "Exact observation name" },
        limit: { type: "number", description: "Results per window, default 20 and maximum 100" }
      }
    }
  }
];
function toolDefinitions() {
  return TOOL_DEFINITIONS;
}
var DEFAULT_LOG_FILE = path.join(".threenative", "engine-mcp.log");
var logBroken = false;
function logToolCall(entry) {
  if (logBroken) return;
  const target = process.env.THREENATIVE_ENGINE_MCP_LOG ?? DEFAULT_LOG_FILE;
  if (target === "off") return;
  try {
    mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
    appendFileSync(target, `${JSON.stringify({ time: (/* @__PURE__ */ new Date()).toISOString(), ...entry })}
`);
  } catch (error) {
    logBroken = true;
    process.stderr.write(`engine-mcp log disabled (${target}): ${String(error)}
`);
  }
}
function jsonRpcError(id2, code, message) {
  return JSON.stringify({ id: id2, jsonrpc: "2.0", error: { code, message } });
}
function jsonRpcResult(id2, result) {
  return JSON.stringify({ id: id2, jsonrpc: "2.0", result });
}
function writeLine(value) {
  process.stdout.write(`${value}
`);
}
function toolText(value) {
  return { content: [{ text: JSON.stringify(value), type: "text" }] };
}
async function searchReferences(situation, limit = 5) {
  const local = loadLocalReferenceGames();
  let release;
  try {
    release = await loadReferenceIndex();
  } catch (error) {
    if (!(error instanceof Error && error.message.startsWith("TN_REFERENCES_UNAVAILABLE:")))
      throw error;
    if (local.length === 0)
      return {
        results: [],
        guidance: "references unavailable: no release cache or network; capability search still works."
      };
  }
  const localIds = new Set(local.map((game) => game.id));
  const localStubs = local.flatMap(referenceStubs);
  const localKeys = new Set(localStubs.map((stub) => `${stub.game}/${stub.kind}/${stub.id}`));
  const games = [
    ...(release?.games ?? []).filter((game) => !localIds.has(game.id)),
    ...local.map((game) => ({
      id: game.id,
      title: game.title,
      repo: game.repo,
      platform: "local",
      tier: 1
    }))
  ];
  const stubs = [
    ...(release?.stubs ?? []).filter(
      (stub) => !localKeys.has(`${stub.game}/${stub.kind}/${stub.id}`)
    ),
    ...localStubs
  ];
  const titles = new Map(games.map((game) => [game.id, game.title]));
  const candidates = [
    ...stubs.map((stub) => ({
      ...stub,
      title: titles.get(stub.game) ?? ""
    })),
    ...games.filter((game) => game.tier === 2).map((game) => ({
      ...game,
      game: game.id,
      kind: "game",
      name: game.title,
      summary: game.title,
      tags: [],
      capabilities: [],
      guidance: "Explore this repository, then call engine_save_reference."
    }))
  ];
  const { documents, idf } = lexicalIndex(
    candidates,
    (stub) => [[stub.name], [stub.title], stub.tags, [stub.summary]],
    [2.4, 1.6, 1.2, 0.7]
  );
  const query = lexicalQuery(tokens(situation), idf);
  const scored = candidates.map((stub, index) => {
    const matches = documents[index]?.map((field) => bestField(field, query)) ?? [];
    const [name, title, tag, summary2] = matches;
    const score = bm25f(query, matches);
    const content = [name, tag, summary2].reduce(
      (best, match) => match !== void 0 && (best === void 0 || match.score > best.score) ? match : best,
      void 0
    );
    const matched = content ?? title;
    const relevant = matches.some((match) => match?.distinctive);
    return {
      near: { score, situation: matched?.phrase.text ?? "" },
      stub: {
        ...stub,
        matchedSituation: relevant ? matched?.phrase.text ?? "" : "",
        score: relevant ? score : 0
      }
    };
  });
  const results = scored.filter(({ stub }) => stub.score >= RELEVANCE_FLOOR).sort((a, b) => b.stub.score - a.stub.score || a.stub.id.localeCompare(b.stub.id)).slice(0, limit).map(({ stub }) => stub);
  const nearMatches = results.length === 0 ? referenceSuggestions(scored) : [];
  return {
    guidance: "",
    results,
    // An empty reply still names what came close, with the ids engine_reference_detail takes, so a
    // miss is not a dead end (PRD-063). The score is the one the phrase reached: a capability search
    // drops a row for being under the floor, while a reference search also drops it for resting on a
    // word too common to answer alone, so a suggestion here can outscore the floor and still not be
    // a result. Reference rows carry no binding promise either way.
    ...nearMatches.length > 0 ? { nearMatches } : {}
  };
}
function referenceSuggestions(scored) {
  return scored.filter(({ near }) => near.score > 0 && near.situation.length > 0).sort((a, b) => b.near.score - a.near.score || a.stub.id.localeCompare(b.stub.id)).slice(0, MAX_NEAR_MATCHES).map(({ near, stub }) => ({
    game: stub.game,
    id: stub.id,
    kind: stub.kind,
    matchedSituation: near.situation,
    // A tier-2 title is a repository, not a card: engine_reference_detail refuses kind "game", so
    // the link is what makes the suggestion actionable.
    ..."repo" in stub && typeof stub.repo === "string" && stub.repo.length > 0 ? { repo: stub.repo } : {},
    score: near.score,
    summary: stub.summary,
    title: stub.title
  }));
}
function searchSituation(tool, argumentsValue) {
  const { situation, query } = argumentsValue;
  if (typeof situation === "string" && situation.trim().length > 0) return situation;
  const hint = query === void 0 ? "" : " Pass 'situation' instead of 'query'.";
  throw new Error(`${tool} requires a string 'situation' argument with text.${hint}`);
}
function readTelemetryCapture(args) {
  const { capture, ...selector } = args;
  if (typeof capture !== "string" || !capture.endsWith(".json") || capture.length > 512 || path.isAbsolute(capture) || /[?#:\\]/u.test(capture))
    throw new Error("Expected a relative playtest capture.json path");
  const root = realpathSync(process.cwd());
  let file = root;
  for (const part of capture.split("/")) {
    if (!part || part === ".." || part === ".") throw new Error("Invalid capture path");
    file = path.join(file, part);
    if (lstatSync(file).isSymbolicLink()) throw new Error("Capture symlinks are unsupported");
  }
  const stat = lstatSync(file);
  const max = 8 * 1024 * 1024;
  if (!stat.isFile() || stat.size > max || !stat.size)
    throw new Error("Expected a regular capture file of 1 byte to 8 MiB");
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let report;
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size || realpathSync(file) !== file)
      throw new Error("Capture changed during open");
    const buffer = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < buffer.length) {
      const n = readSync(fd, buffer, offset, buffer.length - offset, offset);
      if (!n) throw new Error("Truncated capture");
      offset += n;
    }
    if (fstatSync(fd).size !== stat.size) throw new Error("Capture changed during read");
    try {
      report = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer));
    } catch {
      throw new Error("Malformed capture JSON");
    }
  } finally {
    closeSync(fd);
  }
  if (!isRecord(report) || !isRecord(report.observations) || !Array.isArray(report.observations.console))
    throw new Error("Expected a full playtest report with console observations");
  const lines = [];
  for (const row of report.observations.console) {
    if (!isRecord(row) || typeof row.text !== "string")
      throw new Error("Malformed console observation");
    if (row.text.startsWith(DEBUG_MARKER)) lines.push(row.text);
  }
  return queryTelemetry(lines.slice(-WINDOW_LIMIT), selector, capture);
}
async function handleToolCall(params, manifestFile) {
  const name = params.name;
  const argumentsValue = isRecord(params.arguments) ? params.arguments : {};
  if (name === "engine_query_telemetry") return toolText(readTelemetryCapture(argumentsValue));
  if (name === "engine_search_capabilities") {
    const situation = searchSituation(name, argumentsValue);
    const scope = argumentsValue.scope === void 0 ? "mechanic" : argumentsValue.scope;
    if (scope !== "request" && scope !== "mechanic")
      throw new Error("engine_search_capabilities scope must be 'request' or 'mechanic'.");
    const response = searchCapabilities(situation, manifestFile, scope);
    logToolCall({
      results: response.results.map((result) => result.symbol),
      scope,
      situation,
      tool: name,
      verdict: response.verdict
    });
    return toolText({
      ...response,
      references: await searchReferences(situation, 3).catch((error) => ({
        results: [],
        guidance: `references unavailable: ${String(error)}`
      }))
    });
  }
  if (name === "engine_capability_detail") {
    if (typeof argumentsValue.symbol !== "string")
      throw new Error("engine_capability_detail requires a string 'symbol' argument.");
    if (argumentsValue.importPath !== void 0 && typeof argumentsValue.importPath !== "string")
      throw new Error("engine_capability_detail 'importPath' must be a string when given.");
    const matches = capabilityDetails(
      argumentsValue.symbol,
      manifestFile,
      argumentsValue.importPath
    );
    const detail = matches.length === 1 ? matches[0] : {
      guidance: `${matches.length} packages export '${argumentsValue.symbol}'. Import the match whose summary fits; pass importPath to get one.`,
      matches
    };
    logToolCall({
      importPath: argumentsValue.importPath,
      symbol: argumentsValue.symbol,
      tool: name
    });
    return toolText(detail);
  }
  if (name === "engine_search_references") {
    const situation = searchSituation(name, argumentsValue);
    const response = await searchReferences(situation);
    logToolCall({
      tool: name,
      situation,
      results: response.results.map((entry) => entry.id)
    });
    return toolText(response);
  }
  if (name === "engine_reference_detail") {
    if (typeof argumentsValue.game !== "string" || typeof argumentsValue.id !== "string" || argumentsValue.kind !== "node" && argumentsValue.kind !== "card")
      throw new Error(
        'engine_reference_detail requires "game" and "id" strings and "kind":"node" or "kind":"card".'
      );
    let game = await loadReferenceGame(argumentsValue.game);
    const { id: id2, kind } = argumentsValue;
    let entry = kind === "node" ? game.nodes.find((node) => node.id === id2) : game.cards.find((card) => card.id === id2);
    if (!entry) {
      game = await loadReleaseReferenceGame(argumentsValue.game);
      entry = kind === "node" ? game.nodes.find((node) => node.id === id2) : game.cards.find((card) => card.id === id2);
    }
    if (!entry) throw new Error(`No reference ${kind} '${id2}' in '${game.id}'.`);
    logToolCall({ tool: name, game: game.id, id: id2, kind });
    return toolText({
      game: game.id,
      title: game.title,
      repo: game.repo,
      sha: game.sha,
      ...kind === "node" ? { node: entry, children: game.nodes.filter((node) => node.parent === id2) } : { card: entry }
    });
  }
  if (name === "engine_save_reference") {
    const saved = saveReferenceGame(argumentsValue.game);
    logToolCall({ tool: name, saved: saved.saved });
    return toolText(saved);
  }
  if (name === "engine_watch_reference") {
    const { query, duration, frames, at, pick, from } = argumentsValue;
    if (typeof query !== "string" || !query.trim())
      throw new Error("engine_watch_reference requires a non-empty string 'query'.");
    for (const [key, value] of Object.entries({ duration, frames, pick }))
      if (value !== void 0 && typeof value !== "number")
        throw new Error(`engine_watch_reference '${key}' must be a number when given.`);
    for (const [key, value] of Object.entries({ at, from }))
      if (value !== void 0 && typeof value !== "string")
        throw new Error(`engine_watch_reference '${key}' must be a string when given.`);
    const result = await watchReference({
      query,
      ...typeof duration === "number" ? { duration } : {},
      ...typeof frames === "number" ? { frames } : {},
      ...typeof at === "string" ? { at } : {},
      ...typeof pick === "number" ? { pick } : {},
      ...typeof from === "string" ? { from } : {}
    });
    logToolCall({ tool: name, query, sheet: result.sheet });
    return toolText(result);
  }
  throw new Error(`Unknown engine MCP tool '${String(name)}'.`);
}
async function handleLine(line2, manifestFile) {
  if (line2.trim().length === 0) return void 0;
  let request;
  try {
    request = JSON.parse(line2);
  } catch (error) {
    return jsonRpcError(null, -32700, `Invalid JSON: ${String(error)}`);
  }
  if (!isRecord(request) || request.id === void 0 || typeof request.method !== "string")
    return void 0;
  try {
    if (request.method === "initialize") {
      return jsonRpcResult(request.id, {
        capabilities: { tools: { listChanged: false } },
        instructions: AUTHORING_INSTRUCTIONS,
        protocolVersion: "2025-06-18",
        serverInfo: { name: "threenative-engine-mcp", version: "0.2.44" }
      });
    }
    if (request.method === "tools/list") {
      return jsonRpcResult(request.id, { tools: TOOL_DEFINITIONS });
    }
    if (request.method === "tools/call") {
      if (!isRecord(request.params)) throw new Error("tools/call requires an object params value.");
      return jsonRpcResult(request.id, await handleToolCall(request.params, manifestFile));
    }
    return jsonRpcError(request.id, -32601, `Method not found: ${request.method}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (request.method === "tools/call") logToolCall({ error: message, request: request.params });
    return jsonRpcError(request.id, -32e3, message);
  }
}
async function runCli(argv, manifestFile = defaultManifestPath(), io = {
  stderr: (text2) => void process.stderr.write(text2),
  stdout: (text2) => void process.stdout.write(text2)
}) {
  const [name, json = "{}"] = argv;
  try {
    const result = await handleToolCall(
      { arguments: JSON.parse(json), name },
      manifestFile
    );
    let text2 = result.content[0].text;
    try {
      text2 = JSON.stringify(JSON.parse(text2), null, 2);
    } catch {
    }
    io.stdout(`${text2}
`);
    return 0;
  } catch (error) {
    io.stderr(`${name}: ${error instanceof Error ? error.message : String(error)}
`);
    return 1;
  }
}
function runServer(manifestFile = defaultManifestPath()) {
  const tool = process.argv[2];
  if (tool?.startsWith("engine_") === true) {
    void runCli(process.argv.slice(2), manifestFile).then((code) => {
      process.exitCode = code;
    });
    return;
  }
  loadCapabilityManifest(manifestFile);
  const input = createInterface({ input: process.stdin });
  void loadReferenceIndex().catch((error) => process.stderr.write(`${String(error)}
`));
  input.on("line", (line2) => {
    void handleLine(line2, manifestFile).then((response) => {
      if (response !== void 0) writeLine(response);
    });
  });
}
var entryPath = process.argv[1];
if (entryPath !== void 0 && realpathSync(path.resolve(entryPath)) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    runServer();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}
`);
    process.exitCode = 1;
  }
}

export { ENGINE_MCP_TOOL_NAMES, RELEVANCE_FLOOR, capabilityDetail, capabilityDetails, capabilitySituationTokens, defaultManifestPath, handleLine, loadCapabilityManifest, runCli, runServer, searchCapabilities, toolDefinitions };
