// PRD-1003: `run.mjs --census` runs every static Scriptw stage report-only and prints one table,
// so a new game finds all its holes in one run instead of one stage at a time.
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import ts from "typescript";

/** Census mode is process-wide: run.mjs sets it before the stage modules run. */
export const censusMode = () => process.env.TN_SCRIPTW_CENSUS === "1";

export class Census {
  #holes = new Map();
  hole(stage, code, where, detail) {
    const key = [stage, code, where, detail].join("\u0000");
    if (!this.#holes.has(key)) this.#holes.set(key, { stage, code, where, detail });
  }
  /** Forget a stage's rows (the HUD rows once the web-overlay route takes the HUD). */
  drop(stage) {
    let dropped = 0;
    for (const [key, row] of this.#holes) if (row.stage === stage && this.#holes.delete(key)) dropped++;
    return dropped;
  }
  get count() {
    return this.#holes.size;
  }
  table() {
    const rows = [...this.#holes.values()];
    const lines = [`TN_SCRIPTW_CENSUS ${rows.length} hole(s)`];
    const order = ["stage", "bindings", "hud", "types", "runtime", "crash", "package", "run"];
    const extras = [...new Set(rows.map((row) => row.stage).filter((stage) => !order.includes(stage)))];
    for (const stage of [...order, ...extras]) {
      const group = rows.filter((row) => row.stage === stage);
      if (!group.length) continue;
      lines.push(`\n## ${stage} (${group.length})`);
      for (const row of group) lines.push(`${row.code}  ${row.where}  ${row.detail}`);
    }
    return lines.join("\n");
  }
}

export const census = new Census();

/** Paths print relative to the staged player or scriptc dir so one table reads the same on every machine. */
const local = (path) =>
  path
    .replace(/^.*?\/player\//u, "")
    .replace(/^.*?\/packages\/runtime-native\/spikes\/scriptc\//u, "scriptc/")
    .replace(/^.*?\/packages\//u, "packages/");

/** The bindings generator prints every unbound export or missing member it meets, then exits 1. */
export function bindingHoles(stderr) {
  const holes = [];
  for (const raw of `${stderr ?? ""}`.split("\n")) {
    const line = raw.trim();
    const match = /^(TN_[A-Z0-9_]+) (\S+) \((.+):(\d+)\)(?:: .*)?$/u.exec(line);
    if (match) holes.push({ stage: "bindings", code: match[1], where: `${local(match[3])}:${match[4]}`, detail: match[2] });
  }
  return holes;
}

/** Fallback when the bindings generator crashes or fails without structured TN_* diagnostic lines. */
export function bindingProcessHoles(result) {
  const stderr = `${result?.stderr ?? ""}`;
  const holes = bindingHoles(stderr);
  if (result?.error || result?.signal || (result?.status !== 0 && !holes.length)) {
    const firstErr = stderr
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l && !/^\d+ catalog names not bound/u.test(l));
    const detail = result?.error
      ? String(result.error.message ?? result.error)
      : result?.signal
        ? `signal ${result.signal}`
        : firstErr?.slice(0, 160) || `exit ${result?.status ?? "unknown"}`;
    holes.push({ stage: "bindings", code: "TN_SCRIPTW_BINDINGS_FAILED", where: "bindings", detail });
  }
  return holes;
}

const SHIM_GAP_PREFIXES = ["@threenative/", "three/", "three-", "node:"];

/** Value imports/exports in staged game files targeting engine/three/node specifiers absent from shim paths. */
export function unmappedImportHoles(
  gameFiles,
  paths = {},
  allowedSpecifiers = ["three", "three/webgpu", "three/tsl", "scriptw/weak", "scriptw/math3d"],
) {
  const allowed = new Set(allowedSpecifiers);
  const pathKeys = Object.keys(paths ?? {});
  const isMapped = (spec) =>
    allowed.has(spec) ||
    pathKeys.some((k) => (k.endsWith("/*") ? spec.startsWith(k.slice(0, -1)) : spec === k));
  const isShimTarget = (spec) => spec === "@threenative" || SHIM_GAP_PREFIXES.some((p) => spec.startsWith(p));
  const holes = [];
  const seen = new Set();
  for (const { file, text } of gameFiles) {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const record = (spec, node) => {
      if (spec.startsWith(".") || spec.startsWith("/") || isMapped(spec) || !isShimTarget(spec)) return;
      const whereFile = local(file);
      const key = `${spec}\u0000${whereFile}`;
      if (seen.has(key)) return;
      seen.add(key);
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      holes.push({ stage: "bindings", code: "TN_SCRIPTW_SHIM_GAP", where: `${whereFile}:${line}`, detail: spec });
    };
    const visit = (node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const clause = node.importClause;
        const typeOnly =
          clause?.isTypeOnly ||
          (!clause?.name &&
            clause?.namedBindings &&
            ts.isNamedImports(clause.namedBindings) &&
            clause.namedBindings.elements.length > 0 &&
            clause.namedBindings.elements.every((e) => e.isTypeOnly));
        if (!typeOnly) record(node.moduleSpecifier.text, node.moduleSpecifier);
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const typeOnly =
          node.isTypeOnly ||
          (node.exportClause &&
            ts.isNamedExports(node.exportClause) &&
            node.exportClause.elements.length > 0 &&
            node.exportClause.elements.every((e) => e.isTypeOnly));
        if (!typeOnly) record(node.moduleSpecifier.text, node.moduleSpecifier);
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        record(node.arguments[0].text, node.arguments[0]);
      } else if (
        ts.isImportEqualsDeclaration(node) &&
        ts.isExternalModuleReference(node.moduleReference) &&
        ts.isStringLiteral(node.moduleReference.expression)
      ) {
        record(node.moduleReference.expression.text, node.moduleReference.expression);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return holes;
}

/** Compiler diagnostics carry a byte offset; print a line, as an editor jumps to it. */
export function typeHole(diagnostic, readText) {
  const file = diagnostic.loc?.file;
  let where = file ? local(file) : "?";
  if (file && Number.isInteger(diagnostic.loc.start)) {
    const text = readText(file);
    if (text !== undefined) where += `:${text.slice(0, diagnostic.loc.start).split("\n").length}`;
  }
  return { stage: "types", code: diagnostic.code, where, detail: diagnostic.message };
}

const SHIM_HOLE_CODE =
  /^(?:TN_(?:NATIVE|SCRIPTW|PLAYER)_[A-Z0-9_]*(?:UNSUPPORTED|NOT_IMPLEMENTED)[A-Z0-9_]*|TN_NATIVE_POST_STAGE_SKIPPED|TN_NATIVE_WELD_MORPH|TN_NATIVE_WEB_RENDERER|TN_NET_UNAVAILABLE)$/u;

/**
 * A shim `throw "TN_NATIVE_*_UNSUPPORTED"` the game can reach. A guarded throw counts when the game
 * writes a name its guard reads (`options.rootMotion` and a `rootMotion:` key); an unguarded throw
 * counts when the game names its enclosing function, method or class.
 */
// What a census run of the built player counts: an uncaught error is a hole; so is a TN_ fault that
// names an unported or refused path, and a stage native drops that web draws (a parity gap). Notes
// both targets print, such as TN_POST_NORMAL_SKIPPED, are not holes.
const RUN_NON_FAULTS = new Set([
  "TN_FRAME_BUDGET",
  "TN_BRIDGE_CENSUS",
  "TN_STARTUP_OFFSCREEN_BYTES",
  "TN_ASSET_UNUSED",
  "TN_PROGRAM_LATE",
  "TN_NATIVE_MATERIAL_APPROXIMATED",
  "TN_AUDIO_CUE",
  "TN_AUDIO_BUS",
  "TN_GPU_PASSES",
  "TN_SCRIPTW_WINDOW_READY",
  "TN_SCRIPTW_PRESENT",
  "TN_PLAYER_STATE",
  "TN_PLAYER_CHECKPOINT",
  "TN_TELEMETRY",
  "TN_POST_NORMAL_SKIPPED",
  "TN_WORLD_ENVIRONMENT",
  "TN_QUALITY_TIER",
  "TN_PROJECTION",
  "TN_RENDER_PROJECTION",
  "TN_PHYSICS_INTERPOLATION",
  "TN_LOAD_ALL",
  "TN_ENVIRONMENT_CONTRIBUTION",
  "TN_RENDERLIST_VALIDATE",
  "TN_FRAME_SPANS",
  "TN_PROCESS_PRIORITY",
  "TN_PLAYER_GPU",
  "TN_GAMEPAD",
  "TN_ASSETS_CONFIG",
  "TN_ASSETS_EXCLUDED",
  "TN_ASSETS_NATIVE_PACKAGE",
  "TN_ASSETS_BUDGET",
  "TN_ASSETS_STANDALONE_DEDUPE",
  "TN_ASSETS_MODEL_DECODE_OFF",
  "TN_ASSET_MEMO",
  "TN_AUTO_BATCH",
  "TN_AUTO_EXPOSURE",
  "TN_CLOUD_TEXTURES",
  "TN_COLD_START",
  "TN_CSS_UI_CLOCK",
  "TN_CSS_UI_ENV",
  "TN_ENGINE_CATALOG",
  "TN_ENVIRONMENT_BAKE",
  "TN_FIRST_FRAME",
  "TN_GPU_CLASS",
  "TN_GPU_JOINT_DRAW_USE",
  "TN_LIFECYCLE",
  "TN_LIFECYCLE_SURFACE",
  "TN_LOD_BIAS",
  "TN_NATIVE_ENGINE_UNBOUND",
  "TN_NATIVE_WORKER_CREATED",
  "TN_NATIVE_WORKER_TERMINATED",
  "TN_PIPELINE_CACHE",
  "TN_PIPELINE_CAPTURE",
  "TN_PIPELINE_CHECKPOINT",
  "TN_PIPELINE_COMPLETE",
  "TN_PIPELINE_EVENT",
  "TN_PIPELINE_FIRST_PRESENT",
  "TN_PLAYER_FRAME",
  "TN_PRESENTATION_PACING",
  "TN_PRESENTS_TICK",
  "TN_RENDER_CHAIN",
  "TN_RENDER_CHAIN_COST_OVERRIDE",
  "TN_SCRIPTW_BACKDROP",
  "TN_SCRIPTW_HUD_ROUTE",
  "TN_SCRIPTW_WEB_UI",
  "TN_STARTUP_WARMUP",
  "TN_STARTUP_WARMUP_COVERAGE",
  "TN_STRESS_REPORT",
  "TN_SURFACE_CONFIG",
  "TN_SURFACE_FORMAT",
  "TN_SURFACE_FRAME",
  "TN_TERRAIN_SPLAT",
  "TN_TRACED_REFLECTIONS",
  "TN_UI_COMPOSITE",
  "TN_UI_COMPOSITE_PATH",
  "TN_UI_COMPOSITE_TRACE",
  "TN_UI_FULLSCREEN",
  "TN_UI_HIT_REGIONS",
  "TN_UI_LATENCY_TRACE",
  "TN_UI_POINTER_ROUTE",
  "TN_UI_SNAPSHOT",
  "TN_UI_WHEEL_ROUTE",
  "TN_VISIBILITY",
  "TN_WARMUP",
  "TN_WEBGPU_FEATURES",
  "TN_WINDOW_MODE",
  "TN_STATIC_COLLIDERS",
  "TN_SCATTER_COLLIDERS",
  "TN_STAGE_COLLAPSE",
  "TN_NATIVE_STARTER_ASSETS_LOADED",
  "TN_REPLAY",
  "TN_LOAD_STEP",
  "TN_MIDWAY_SLOW_TICK",
  "TN_HERO_INPUT",
  "TN_SURFACE_SAMPLING",
  "TN_TEMPEST",
  "TN_TEMPORAL_DETAIL",
  "TN_WOODLAND_FLOOR",
  "TN_RENDER_CHAIN_TIER_OVERRIDE",
  "TN_UI_STARTUP_OVERRIDE",
  "TN_ADD_SLICES",
  "TN_ASSET",
  "TN_ASSET_REVEAL",
  "TN_ASSETS_STREAM_MESHES_OFF",
  "TN_ASSETS_STREAM_TEXTURES_OFF",
  "TN_CANVAS_LAYER",
  "TN_DISCRETE_LOD_JOINED",
  "TN_ENVIRONMENT_REPLACED",
  "TN_GI",
  "TN_PARTICLES_SOFT_SPRITE",
  "TN_PLAYER_POINTER",
  "TN_PLAYER_SCENE_CHECKPOINT",
  "TN_PLAYER_SCENE_STATE",
  "TN_PLAYER_WAIT_READY",
  "TN_RESOLUTION_SUBRECT",
  "TN_SHADOW_TIER",
  "TN_SOFTBODY_RESET",
  "TN_STARTUP_HOLDS",
  "TN_STREAMING_POOL",
  "TN_TERRAIN_TILES",
  "TN_TEXTURE_PROJECTION_ANISOTROPY",
  "TN_TRANSITION_WARMUP",
  "TN_TRANSITION_COMPUTE_WARMUP",
  "TN_VIRTUAL_SHADOW_LADDER",
  "TN_VIRTUAL_SHADOW_OVERRIDE",
  "TN_WATER_REFLECTION_DEFAULT",
  "TN_WATER_REFLECTION_NATIVE",
  "TN_WORLD_ASSET_ALIAS",
  "TN_WORLD_BUNDLE",
  "TN_WORLD_CHUNK_MERGE",
  "TN_WORLD_GPU_SCENE_OCCLUSION",
  "TN_WORLD_HLOD",
  "TN_WORLD_LOD_CHAIN",
  "TN_WORLD_MAIN_CULL",
  "TN_WORLD_PREWARM",
  "TN_WORLD_SHADOW_ADMISSION",
]);

const RUN_UNCAUGHT =
  /^(?:\[[^\]]+\]\s*)*(?:Unhandled promise rejection: |Uncaught (?:exception: )?|(?:Type|Range|Reference|Syntax|URI|Eval|Aggregate)?Error:\s*)(.*)$/u;
const RUN_SCRIPTC = /^(?:\[[^\]]+\]\s*)*scriptc:\s*(.*)$/iu;
const RUN_RUST_PANIC = /(?:thread '[^']+' panicked at|\bpanicked at\b)/u;
const RUN_SANITIZER_OR_FATAL =
  /(?:==\d+==\s*ERROR:\s*(?:AddressSanitizer|LeakSanitizer|ThreadSanitizer)|(?:AddressSanitizer|LeakSanitizer|UndefinedBehaviorSanitizer):|\bruntime error:\s|Assertion\s+[`'"][^`'"]+[`'"]\s+failed|^(?:FATAL|Fatal error)\b)/u;
const RUN_WEBGPU = /\b(?:Validation Error:|Uncaptured (?:device )?error\b|Device lost\b|wgpu error:)/iu;

const isBenignCaptureLine = (line) =>
  /\bTN_SCRIPTW_CAPTURE\b/u.test(line) &&
  /\b\d+\s*(?:bytes|px|x\d+)\b/iu.test(line) &&
  !/\b(?:fail(?:ed)?|error|unable|cannot)\b/iu.test(line);

const isBenignUiOverlayLine = (line) => /\bTN_UI_OVERLAY\b/u.test(line) && /"attached"\s*:\s*true\b/u.test(line);

const normalizeRunLine = (line) =>
  line
    .replace(/^\[frame \d+\]\s*/iu, "")
    .replace(/\bframe \d+\b/giu, "frame #")
    .replace(/\b0x[0-9a-f]+\b/giu, "0x#")
    .slice(0, 160);

/** Holes in one census run of the built player: its output, exit status, signal, error and frames reached. */
export function runHoles(output, { status, signal, error, expected, reached }) {
  const holes = [];
  const seen = new Set();
  for (const raw of `${output ?? ""}`.split("\n")) {
    const line = raw.trim();
    if (!line || /^TN_SCRIPTW_CENSUS\b/u.test(line)) continue;
    let code;
    const scriptcMatch = RUN_SCRIPTC.exec(line);
    if (RUN_UNCAUGHT.test(line)) {
      code = /\bTN_[A-Z0-9_]+\b/u.exec(line)?.[0] ?? "TN_SCRIPTW_UNCAUGHT";
    } else if (scriptcMatch) {
      code =
        /\bTN_[A-Z0-9_]+\b/u.exec(line)?.[0] ??
        (/\b(?:trap|unreachable)\b/iu.test(scriptcMatch[1]) ? "TN_SCRIPTW_TRAP" : "TN_SCRIPTW_UNCAUGHT");
    } else if (RUN_RUST_PANIC.test(line)) {
      code = /\bTN_[A-Z0-9_]+\b/u.exec(line)?.[0] ?? "TN_NATIVE_PANIC";
    } else if (RUN_SANITIZER_OR_FATAL.test(line)) {
      code = /\bTN_[A-Z0-9_]+\b/u.exec(line)?.[0] ?? "TN_NATIVE_CRASH";
    } else if (RUN_WEBGPU.test(line)) {
      code = /\bTN_[A-Z0-9_]+\b/u.exec(line)?.[0] ?? "TN_WEBGPU_ERROR";
    } else {
      for (const tokenMatch of line.matchAll(/\bTN_[A-Z0-9_]+\b/gu)) {
        const token = tokenMatch[0];
        if (token === "TN_SCRIPTW_CAPTURE") {
          if (!isBenignCaptureLine(line)) {
            code = token;
            break;
          }
        } else if (token === "TN_UI_OVERLAY") {
          if (!isBenignUiOverlayLine(line)) {
            code = token;
            break;
          }
        } else if (!RUN_NON_FAULTS.has(token)) {
          code = token;
          break;
        }
      }
    }
    if (code) {
      const normalized = normalizeRunLine(line);
      const key = `${code}\u0000${normalized}`;
      if (!seen.has(key)) {
        seen.add(key);
        holes.push({ stage: "run", code, where: "player", detail: line.slice(0, 160) });
      }
    }
  }
  if (error) {
    const code = error.code === "ETIMEDOUT" ? "TN_PLAYER_TIMEOUT" : "TN_PLAYER_SPAWN";
    holes.push({ stage: "run", code, where: "player", detail: String(error.message ?? error).slice(0, 160) });
  } else if (signal) {
    holes.push({
      stage: "run",
      code: "TN_PLAYER_SIGNAL",
      where: "player",
      detail: `signal ${signal}${reached ? ` at frame ${reached}/${expected}` : ""}`,
    });
  } else if (status !== 0) {
    holes.push({ stage: "run", code: "TN_PLAYER_EXIT", where: "player", detail: `exit ${status}` });
  } else if (reached < expected) {
    holes.push({ stage: "run", code: "TN_PLAYER_INCOMPLETE", where: "player", detail: `frame ${reached} of ${expected}` });
  }
  return holes;
}

const parsedSourceCache = new Map();
function parseTs(file, text) {
  const cached = parsedSourceCache.get(file);
  if (cached && cached.text === text) return cached.source;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  if (parsedSourceCache.size > 256) parsedSourceCache.clear();
  parsedSourceCache.set(file, { text, source });
  return source;
}

/** Reachable runtime, skipped-stage, and unsupported-path faults in staged/external shims. */
export function runtimeHoles(files, gameInput) {
  const gameFiles =
    typeof gameInput === "string"
      ? [{ file: "game.ts", text: gameInput }]
      : Array.isArray(gameInput)
        ? gameInput
        : [];
  const gameIndex = buildGameIndex(gameFiles);
  const shimIndex = buildShimIndex(files);
  const seen = new Set();
  const holes = [];
  for (const fault of shimIndex.faults) {
    const ownerLabel = fault.entity.label;
    const key = `${fault.code}\u0000${ownerLabel}\u0000${fault.tag}`;
    if (seen.has(key)) continue;
    const reach = evaluateFaultReachability(fault, shimIndex, gameIndex);
    if (!reach) continue;
    seen.add(key);
    const detail = fault.tag && fault.tag !== ownerLabel ? `${ownerLabel}: ${fault.tag}` : ownerLabel;
    const hole = { stage: "runtime", code: fault.code, where: `${local(fault.file)}:${fault.line}`, detail };
    holes.push(reach === "conditional" ? { ...hole, conditional: true } : hole);
  }
  return holes;
}

function parseMarkerText(raw) {
  const trimmed = raw.trim();
  const match = /^(TN_[A-Z0-9_]+)(?:[\s:]+([^\n]+?))?\s*$/u.exec(trimmed);
  if (!match) return undefined;
  const code = match[1];
  if (!SHIM_HOLE_CODE.test(code)) return undefined;
  const tag = (match[2] ?? "").replace(/[:\s]+$/u, "").trim();
  return { code, tag };
}

function findLiteral(node) {
  if (!node) return undefined;
  if (ts.isStringLiteralLike(node)) return parseMarkerText(node.text);
  if (ts.isTemplateExpression(node)) return parseMarkerText(node.head.text);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return findLiteral(node.left) ?? findLiteral(node.right);
  }
  let found;
  ts.forEachChild(node, (child) => {
    found ??= findLiteral(child);
  });
  return found;
}

const isIIFE = (fn) => {
  let cur = fn;
  while (cur.parent && ts.isParenthesizedExpression(cur.parent)) cur = cur.parent;
  return Boolean(cur.parent && ts.isCallExpression(cur.parent) && cur.parent.expression === cur);
};

function enclosingClassLikeName(node) {
  for (let at = node; at; at = at.parent) {
    if (ts.isClassLike(at) && at.name) return at.name.text;
    if (ts.isObjectLiteralExpression(at) && at.parent) {
      if (ts.isVariableDeclaration(at.parent) && ts.isIdentifier(at.parent.name)) return at.parent.name.text;
      if (ts.isBinaryExpression(at.parent) && at.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(at.parent.left))
        return at.parent.left.text;
    }
  }
  return undefined;
}

function functionMetadata(fn) {
  let label = "";
  let cls;
  let method;
  let fnName;
  let kind = "fn";
  if (ts.isConstructorDeclaration(fn)) {
    cls = enclosingClassLikeName(fn.parent);
    kind = "ctor";
    label = cls ? `${cls}.constructor` : "constructor";
  } else if (ts.isSetAccessorDeclaration(fn) && ts.isIdentifier(fn.name)) {
    cls = enclosingClassLikeName(fn.parent);
    method = fn.name.text;
    kind = "setter";
    label = cls ? `${cls}.set ${method}` : `set ${method}`;
  } else if (ts.isGetAccessorDeclaration(fn) && ts.isIdentifier(fn.name)) {
    cls = enclosingClassLikeName(fn.parent);
    method = fn.name.text;
    kind = "getter";
    label = cls ? `${cls}.get ${method}` : `get ${method}`;
  } else if (ts.isMethodDeclaration(fn) && ts.isIdentifier(fn.name)) {
    cls = enclosingClassLikeName(fn.parent);
    method = fn.name.text;
    kind = cls ? "method" : "fn";
    label = cls ? `${cls}.${method}` : method;
  } else if (ts.isFunctionDeclaration(fn) && fn.name) {
    fnName = fn.name.text;
    label = fnName;
  } else if (fn.parent && ts.isPropertyAssignment(fn.parent) && ts.isIdentifier(fn.parent.name)) {
    cls = enclosingClassLikeName(fn.parent);
    method = fn.parent.name.text;
    kind = cls ? "method" : "fn";
    if (!cls) fnName = method;
    label = cls ? `${cls}.${method}` : method;
  } else if (fn.parent && ts.isPropertyDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)) {
    cls = enclosingClassLikeName(fn.parent);
    method = fn.parent.name.text;
    kind = cls ? "method" : "fn";
    label = cls ? `${cls}.${method}` : method;
  } else if (fn.parent && ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)) {
    fnName = fn.parent.name.text;
    label = fnName;
  } else if (
    fn.parent &&
    ts.isBinaryExpression(fn.parent) &&
    fn.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
  ) {
    const left = fn.parent.left;
    if (ts.isPropertyAccessExpression(left) && ts.isIdentifier(left.name)) {
      cls = ts.isIdentifier(left.expression) ? left.expression.text : left.expression.getText();
      method = left.name.text;
      kind = "method";
      label = `${cls}.${method}`;
    } else if (ts.isIdentifier(left)) {
      fnName = left.text;
      label = fnName;
    }
  } else if ("name" in fn && fn.name && ts.isIdentifier(fn.name)) {
    fnName = fn.name.text;
    label = fnName;
  }
  return { label, cls, method, fnName, kind };
}

function enclosingFunctionUnit(node) {
  for (let at = node.parent; at; at = at.parent) {
    if (!ts.isFunctionLike(at)) continue;
    if (isIIFE(at)) continue;
    if (ts.isArrowFunction(at) || ts.isFunctionExpression(at)) {
      const meta = functionMetadata(at);
      if (!meta.label) continue;
    }
    return at;
  }
  return undefined;
}

function stmtAlwaysReturns(stmt) {
  if (!stmt) return false;
  if (ts.isReturnStatement(stmt)) return true;
  if (ts.isBlock(stmt) && stmt.statements.length > 0) return stmtAlwaysReturns(stmt.statements[stmt.statements.length - 1]);
  return false;
}

function collectGuardChain(node, stopAtFn) {
  const chain = [];
  let child = node;
  for (let at = node.parent; at && at !== stopAtFn; child = at, at = at.parent) {
    if (ts.isIfStatement(at)) {
      if (child === at.thenStatement) chain.push({ ifStmt: at, inElse: false });
      else if (child === at.elseStatement) chain.push({ ifStmt: at, inElse: true });
    } else if (ts.isBlock(at)) {
      for (const st of at.statements) {
        if (st === child) break;
        // Only happy-path `return` short-circuits later code statically; an earlier `throw` is itself a hole.
        if (ts.isIfStatement(st) && !st.elseStatement && stmtAlwaysReturns(st.thenStatement)) {
          chain.push({ ifStmt: st, inElse: true });
        }
      }
    }
  }
  return chain;
}

function collectExprGuards(node, stopAtFn) {
  const guards = [];
  let cur = node;
  while (cur && cur !== stopAtFn && !ts.isStatement(cur)) {
    const p = cur.parent;
    if (!p || p === stopAtFn) break;
    if (ts.isBinaryExpression(p) && p.right === cur) {
      const op = p.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) guards.push({ kind: "truthy", expr: p.left, atNode: p });
      else if (op === ts.SyntaxKind.BarBarToken) guards.push({ kind: "falsy", expr: p.left, atNode: p });
      else if (op === ts.SyntaxKind.QuestionQuestionToken) guards.push({ kind: "nil", expr: p.left, atNode: p });
    } else if (ts.isConditionalExpression(p)) {
      if (p.whenTrue === cur) guards.push({ kind: "truthy", expr: p.condition, atNode: p });
      else if (p.whenFalse === cur) guards.push({ kind: "falsy", expr: p.condition, atNode: p });
    }
    cur = p;
  }
  return guards;
}

function isNullableTypeNode(typeNode) {
  if (!typeNode) return true;
  const K = ts.SyntaxKind;
  if (ts.isParenthesizedTypeNode(typeNode)) return isNullableTypeNode(typeNode.type);
  if (
    typeNode.kind === K.NullKeyword ||
    typeNode.kind === K.UndefinedKeyword ||
    typeNode.kind === K.VoidKeyword ||
    typeNode.kind === K.AnyKeyword ||
    typeNode.kind === K.UnknownKeyword
  ) {
    return true;
  }
  if (ts.isLiteralTypeNode(typeNode)) {
    return typeNode.literal.kind === K.NullKeyword || (ts.isIdentifier(typeNode.literal) && typeNode.literal.text === "undefined");
  }
  if (ts.isUnionTypeNode(typeNode)) return typeNode.types.some(isNullableTypeNode);
  return false;
}

function buildShimIndex(files) {
  const entitiesByAst = new Map();
  const byName = new Map();
  const faults = [];
  const rawEdges = [];
  const staticConsts = new Map(); // "ClassName.MEMBER" -> initializer AST node
  const nonNullishFns = new Set(); // fn/method names whose return type excludes null/undefined/void/any/unknown

  const registerEntity = (fn, source, file) => {
    if (entitiesByAst.has(fn)) return entitiesByAst.get(fn);
    const meta = functionMetadata(fn);
    const id = `${file}#${fn.getStart()}`;
    const entity = { id, fn, source, file, ...meta };
    entitiesByAst.set(fn, entity);
    if (meta.fnName) {
      if (!byName.has(`fn:${meta.fnName}`)) byName.set(`fn:${meta.fnName}`, []);
      byName.get(`fn:${meta.fnName}`).push(entity);
    }
    if (meta.cls && meta.kind === "ctor") {
      if (!byName.has(`ctor:${meta.cls}`)) byName.set(`ctor:${meta.cls}`, []);
      byName.get(`ctor:${meta.cls}`).push(entity);
    }
    if (meta.method) {
      const key = meta.cls ? `method:${meta.cls}.${meta.method}` : `method:*.${meta.method}`;
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(entity);
    }
    if (fn.type && !isNullableTypeNode(fn.type)) {
      if (meta.fnName) nonNullishFns.add(meta.fnName);
      if (meta.method) nonNullishFns.add(meta.method);
    }
    return entity;
  };

  for (const { file, text } of files) {
    const source = parseTs(file, text);
    const isFaultCall = (node) => {
      if (!ts.isCallExpression(node)) return false;
      if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression)) {
        const obj = node.expression.expression.text;
        const m = node.expression.name.text;
        return (obj === "Promise" && m === "reject") || (obj === "console" && (m === "warn" || m === "error"));
      }
      return false;
    };
    const isStandaloneErrorNew = (node) => {
      if (!ts.isNewExpression(node) || !ts.isIdentifier(node.expression)) return false;
      if (!["Error", "TypeError", "RangeError"].includes(node.expression.text)) return false;
      let p = node.parent;
      while (p && ts.isParenthesizedExpression(p)) p = p.parent;
      if (p && (ts.isThrowStatement(p) || (ts.isCallExpression(p) && isFaultCall(p)))) return false;
      return true;
    };

    const visit = (node) => {
      if (ts.isClassLike(node) && node.name) {
        for (const member of node.members) {
          if (
            ts.isPropertyDeclaration(member) &&
            ts.isIdentifier(member.name) &&
            member.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword) &&
            member.initializer
          ) {
            staticConsts.set(`${node.name.text}.${member.name.text}`, member.initializer);
          }
        }
      }
      if (ts.isFunctionLike(node) && !isIIFE(node)) {
        const meta = functionMetadata(node);
        if (meta.label) registerEntity(node, source, file);
      }
      const fn = enclosingFunctionUnit(node);
      if (fn) {
        const entity = entitiesByAst.get(fn) ?? registerEntity(fn, source, file);
        let marker;
        if (ts.isThrowStatement(node) && node.expression) {
          marker = findLiteral(node.expression);
        } else if (isFaultCall(node)) {
          marker = node.arguments[0] && findLiteral(node.arguments[0]);
        } else if (isStandaloneErrorNew(node)) {
          marker = node.arguments?.[0] && findLiteral(node.arguments[0]);
        }
        if (marker) {
          const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
          faults.push({
            ...marker,
            file,
            line,
            entity,
            guardChain: collectGuardChain(node, fn),
            exprGuards: collectExprGuards(node, fn),
          });
        }
        if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
          rawEdges.push({
            caller: entity,
            targetKey: `ctor:${node.expression.text}`,
            argNodes: node.arguments ?? [],
            guardChain: collectGuardChain(node, fn),
            exprGuards: collectExprGuards(node, fn),
          });
        } else if (ts.isCallExpression(node)) {
          if (ts.isIdentifier(node.expression)) {
            rawEdges.push({
              caller: entity,
              targetKey: `fn:${node.expression.text}`,
              argNodes: node.arguments,
              guardChain: collectGuardChain(node, fn),
              exprGuards: collectExprGuards(node, fn),
            });
          } else if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.name)) {
            const mName = node.expression.name.text;
            const recv = node.expression.expression;
            if (recv.kind === ts.SyntaxKind.ThisKeyword && entity.cls) {
              rawEdges.push({
                caller: entity,
                targetKey: `method:${entity.cls}.${mName}`,
                argNodes: node.arguments,
                guardChain: collectGuardChain(node, fn),
                exprGuards: collectExprGuards(node, fn),
              });
            } else if (ts.isIdentifier(recv)) {
              rawEdges.push({
                caller: entity,
                targetKey: `method:${recv.text}.${mName}`,
                argNodes: node.arguments,
                guardChain: collectGuardChain(node, fn),
                exprGuards: collectExprGuards(node, fn),
              });
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  const incoming = new Map();
  for (const edge of rawEdges) {
    for (const target of byName.get(edge.targetKey) ?? []) {
      if (target === edge.caller) continue;
      if (!incoming.has(target.id)) incoming.set(target.id, []);
      incoming.get(target.id).push({
        caller: edge.caller,
        target,
        argNodes: edge.argNodes ?? [],
        guardChain: edge.guardChain,
        exprGuards: edge.exprGuards ?? [],
      });
    }
  }
  return { faults, incoming, staticConsts, nonNullishFns };
}

function isStaticBoolOrUndefinedLiteral(node) {
  const K = ts.SyntaxKind;
  if (!node) return undefined;
  if (node.kind === K.TrueKeyword) return "truthy";
  if (node.kind === K.FalseKeyword) return "falsy";
  if (node.kind === K.NullKeyword) return "nil";
  if (ts.isIdentifier(node) && node.text === "undefined") return "nil";
  if (ts.isStringLiteralLike(node)) return node.text ? "truthy" : "falsy";
  if (ts.isNumericLiteral(node)) return Number(node.text) !== 0 ? "truthy" : "falsy";
  if (ts.isArrayLiteralExpression(node) || ts.isObjectLiteralExpression(node)) return "truthy";
  // Web-only runtime guards (`getPlatform().runtime === "web"`) are statically false in native Scriptw.
  if (
    ts.isBinaryExpression(node) &&
    (node.operatorToken.kind === K.EqualsEqualsEqualsToken || node.operatorToken.kind === K.EqualsEqualsToken) &&
    ts.isPropertyAccessExpression(node.left) &&
    (node.left.name.text === "runtime" || node.left.name.text === "platform") &&
    ts.isStringLiteralLike(node.right) &&
    (node.right.text === "web" || node.right.text === "browser")
  ) {
    return "falsy";
  }
  return "dynamic";
}

function buildGameIndex(gameFiles) {
  const named = new Set();
  const bareCalls = new Set();
  const bareCallbackRefs = new Set();
  const methodCalls = new Set();
  const nsCalls = new Set();
  const constructed = new Set();
  const optionKeys = new Set();
  const optionValues = new Map(); // prop -> Set<"truthy"|"falsy"|"nil"|"dynamic">
  const assignedProps = new Set();
  const readProps = new Set();
  const nonCallPropReads = new Set();
  const callArgLiterals = new Map(); // targetKey -> Array<Map<prop, Set<kind>> | null>
  const callSites = new Map(); // targetKey -> Array<Array<ts.Node>>
  const fileAliases = new WeakMap(); // SourceFile -> Map<localName, origName>
  const classBase = new Map(); // subclass -> direct base class name
  const hasOwnCtor = new Set();

  const noteOptionValue = (prop, kind) => {
    optionKeys.add(prop);
    if (!optionValues.has(prop)) optionValues.set(prop, new Set());
    optionValues.get(prop).add(kind);
  };

  const addCallSite = (targetKey, args) => {
    if (!callSites.has(targetKey)) callSites.set(targetKey, []);
    callSites.get(targetKey).push([...(args ?? [])]);
  };

  const recordCallArgs = (targetKey, args) => {
    if (!callArgLiterals.has(targetKey)) callArgLiterals.set(targetKey, []);
    const slots = callArgLiterals.get(targetKey);
    const maxSlots = Math.max(slots.length, args.length);
    for (let i = 0; i < maxSlots; i++) {
      if (i >= args.length) {
        slots[i] = null;
        continue;
      }
      if (slots[i] === null) continue;
      const arg = args[i];
      if (!arg || !ts.isObjectLiteralExpression(arg) || arg.properties.some((p) => ts.isSpreadAssignment(p))) {
        slots[i] = null;
        continue;
      }
      if (!slots[i]) slots[i] = new Map();
      const map = slots[i];
      for (const p of arg.properties) {
        let name;
        let kind;
        if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
          name = p.name.text;
          kind = isStaticBoolOrUndefinedLiteral(p.initializer);
        } else if (ts.isShorthandPropertyAssignment(p)) {
          name = p.name.text;
          kind = "dynamic";
        }
        if (name) {
          if (!map.has(name)) map.set(name, new Set());
          map.get(name).add(kind);
        }
      }
    }
  };

  for (const { file, text } of gameFiles) {
    const isManifest = /[/\\]threenative\.config\.[cm]?[jt]sx?$/u.test(file);
    const source = parseTs(file, text);
    const aliases = new Map();
    fileAliases.set(source, aliases);
    const namespaces = new Set();
    for (const st of source.statements) {
      if (ts.isImportDeclaration(st) && st.importClause && !st.importClause.isTypeOnly) {
        if (st.importClause.name) {
          named.add(st.importClause.name.text);
          aliases.set(st.importClause.name.text, st.importClause.name.text);
        }
        const nb = st.importClause.namedBindings;
        if (nb && ts.isNamespaceImport(nb)) {
          namespaces.add(nb.name.text);
          named.add(nb.name.text);
        } else if (nb && ts.isNamedImports(nb)) {
          for (const el of nb.elements) {
            if (el.isTypeOnly) continue;
            const orig = (el.propertyName ?? el.name).text;
            aliases.set(el.name.text, orig);
            named.add(orig);
            named.add(el.name.text);
          }
        }
      }
    }

    const resolveName = (id) => aliases.get(id) ?? id;
    const visit = (node) => {
      if (ts.isImportDeclaration(node) || ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
      if (ts.isClassLike(node) && node.name) {
        const clsName = node.name.text;
        for (const clause of node.heritageClauses ?? []) {
          if (clause.token === ts.SyntaxKind.ExtendsKeyword && clause.types.length > 0) {
            const ext = clause.types[0].expression;
            const baseName = ts.isIdentifier(ext)
              ? resolveName(ext.text)
              : ts.isPropertyAccessExpression(ext) && ts.isIdentifier(ext.name)
                ? ext.name.text
                : undefined;
            if (baseName) classBase.set(clsName, baseName);
          }
        }
        if (node.members.some(ts.isConstructorDeclaration)) hasOwnCtor.add(clsName);
      }
      if (ts.isIdentifier(node)) {
        named.add(node.text);
        named.add(resolveName(node.text));
      } else if (ts.isNewExpression(node)) {
        let clsName;
        if (ts.isIdentifier(node.expression)) clsName = resolveName(node.expression.text);
        else if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.name)) {
          clsName = node.expression.name.text;
        }
        if (clsName) {
          constructed.add(clsName);
          if (!isManifest) {
            recordCallArgs(`ctor:${clsName}`, node.arguments ?? []);
            addCallSite(`ctor:${clsName}`, node.arguments ?? []);
          }
        }
      } else if (ts.isCallExpression(node)) {
        if (node.expression.kind === ts.SyntaxKind.SuperKeyword) {
          const sub = enclosingClassLikeName(node);
          const base = sub ? classBase.get(sub) : undefined;
          if (base) {
            constructed.add(base);
            if (!isManifest) {
              recordCallArgs(`ctor:${base}`, node.arguments ?? []);
              addCallSite(`ctor:${base}`, node.arguments ?? []);
            }
          }
        } else if (ts.isIdentifier(node.expression)) {
          const resolvedFn = resolveName(node.expression.text);
          bareCalls.add(node.expression.text);
          bareCalls.add(resolvedFn);
          if (!isManifest) {
            recordCallArgs(`fn:${node.expression.text}`, node.arguments);
            addCallSite(`fn:${node.expression.text}`, node.arguments);
            if (resolvedFn !== node.expression.text) {
              recordCallArgs(`fn:${resolvedFn}`, node.arguments);
              addCallSite(`fn:${resolvedFn}`, node.arguments);
            }
          }
        } else if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.name)) {
          const prop = node.expression.name.text;
          methodCalls.add(prop);
          if (ts.isIdentifier(node.expression.expression) && namespaces.has(node.expression.expression.text)) {
            nsCalls.add(prop);
            if (!isManifest) addCallSite(`fn:${prop}`, node.arguments);
          }
          if (!isManifest) {
            recordCallArgs(`method:${prop}`, node.arguments);
            addCallSite(`method:${prop}`, node.arguments);
          }
        }
        for (const arg of node.arguments) {
          if (ts.isIdentifier(arg) && aliases.has(arg.text)) {
            const resolvedArg = resolveName(arg.text);
            bareCalls.add(resolvedArg);
            bareCallbackRefs.add(resolvedArg);
          }
        }
      } else if (ts.isObjectLiteralExpression(node)) {
        if (!isManifest) {
          for (const p of node.properties) {
            if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
              noteOptionValue(p.name.text, isStaticBoolOrUndefinedLiteral(p.initializer));
            } else if (ts.isShorthandPropertyAssignment(p)) {
              noteOptionValue(p.name.text, "dynamic");
            }
          }
        }
      } else if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(node.left) &&
        ts.isIdentifier(node.left.name)
      ) {
        const prop = node.left.name.text;
        assignedProps.add(prop);
        if (!isManifest) noteOptionValue(prop, isStaticBoolOrUndefinedLiteral(node.right));
      } else if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name)) {
        readProps.add(node.name.text);
        const isDirectCallee = Boolean(
          (ts.isCallExpression(node.parent) || ts.isNewExpression(node.parent)) && node.parent.expression === node,
        );
        if (!isDirectCallee) nonCallPropReads.add(node.name.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  // Forward inherited `new Sub(...)` calls to superclass constructors when Sub omits its own ctor.
  for (const sub of classBase.keys()) {
    if (!constructed.has(sub) || hasOwnCtor.has(sub)) continue;
    const subSites = callSites.get(`ctor:${sub}`) ?? [];
    const seenCls = new Set([sub]);
    let cur = sub;
    while (!hasOwnCtor.has(cur) && classBase.has(cur)) {
      const base = classBase.get(cur);
      if (seenCls.has(base)) break;
      seenCls.add(base);
      constructed.add(base);
      for (const site of subSites) {
        recordCallArgs(`ctor:${base}`, site);
        addCallSite(`ctor:${base}`, site);
      }
      cur = base;
    }
  }

  const contextAliases = {
    KitContext: ["ctx", "context", "KitContext"],
    KitRenderer: ["renderer", "KitRenderer"],
    RawRenderer: ["renderer", "RawRenderer"],
  };
  const hasNamed = (name) => named.has(name) || (contextAliases[name]?.some((a) => named.has(a)) ?? false);

  return {
    named,
    bareCalls,
    bareCallbackRefs,
    methodCalls,
    nsCalls,
    constructed,
    optionKeys,
    optionValues,
    callArgLiterals,
    callSites,
    fileAliases,
    assignedProps,
    readProps,
    nonCallPropReads,
    hasNamed,
    hasOptionKey: (k) => optionKeys.has(k),
  };
}

function resolveVarDecl(name, fromNode, stopAtFn) {
  const findBinding = (pattern) => {
    if (!ts.isObjectBindingPattern(pattern)) return undefined;
    for (const el of pattern.elements) {
      if (ts.isIdentifier(el.name) && el.name.text === name) {
        return el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text;
      }
    }
    return undefined;
  };
  for (let at = fromNode.parent; at; at = at.parent) {
    if (ts.isBlock(at) || at === stopAtFn || ts.isSourceFile(at)) {
      let found;
      const scan = (n) => {
        if (found !== undefined) return;
        if (ts.isVariableDeclaration(n)) {
          if (ts.isIdentifier(n.name) && n.name.text === name) {
            found = { kind: "decl", decl: n };
            return;
          }
          const prop = findBinding(n.name);
          if (prop) {
            found = { kind: "destructured", prop, init: n.initializer };
            return;
          }
        }
        if (n !== stopAtFn && ts.isFunctionLike(n)) return;
        ts.forEachChild(n, scan);
      };
      scan(at.body ?? at);
      if (found) return found;
      if (ts.isFunctionLike(at)) {
        for (let idx = 0; idx < at.parameters.length; idx++) {
          const p = at.parameters[idx];
          if (ts.isIdentifier(p.name) && p.name.text === name) return { kind: "param", name, index: idx };
          const prop = findBinding(p.name);
          if (prop) return { kind: "destructured", prop, paramIndex: idx };
        }
      }
    }
    if (at === stopAtFn) break;
  }
  return undefined;
}

const DERIVING_METHODS = new Set([
  "at",
  "find",
  "findLast",
  "filter",
  "slice",
  "map",
  "flat",
  "flatMap",
  "concat",
  "toSorted",
  "toReversed",
  "trim",
  "toLowerCase",
  "toUpperCase",
  "split",
]);

function traceOptionProp(node, fromNode, stopAtFn, depth = 0) {
  if (!node || depth > 5) return undefined;
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node)) {
    return traceOptionProp(node.expression, fromNode, stopAtFn, depth + 1);
  }
  if (ts.isElementAccessExpression(node)) {
    const opt = traceOptionProp(node.expression, fromNode, stopAtFn, depth + 1);
    return opt ? { ...opt, derived: true } : undefined;
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.name)) {
    if (DERIVING_METHODS.has(node.expression.name.text)) {
      const opt = traceOptionProp(node.expression.expression, fromNode, stopAtFn, depth + 1);
      return opt ? { ...opt, derived: true } : undefined;
    }
    if (node.arguments.length === 0) {
      const parentOpt = traceOptionProp(node.expression, fromNode, stopAtFn, depth + 1);
      if (parentOpt) return { ...parentOpt, derived: true };
    }
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
    const opt = traceOptionProp(node.left, fromNode, stopAtFn, depth + 1);
    if (!opt) return undefined;
    const defLit = ts.isStringLiteralLike(node.right) ? node.right.text : isStaticBoolOrUndefinedLiteral(node.right);
    const defaultEmptyArray = ts.isArrayLiteralExpression(node.right) && node.right.elements.length === 0;
    return { ...opt, defaultVal: defLit, defaultEmptyArray: opt.defaultEmptyArray || defaultEmptyArray };
  }
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name)) {
    const prop = node.name.text;
    const root = node.expression;
    if (root.kind === ts.SyntaxKind.ThisKeyword) return { prop };
    if (ts.isPropertyAccessExpression(root) && root.expression.kind === ts.SyntaxKind.ThisKeyword) {
      if (prop === "length") return { prop: root.name.text, derived: true };
      return { prop };
    }
    if (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root) || ts.isCallExpression(root)) {
      const parentOpt = traceOptionProp(root, fromNode, stopAtFn, depth + 1);
      if (parentOpt) return { ...parentOpt, derived: true };
    }
    if (ts.isIdentifier(root)) {
      const resolved = resolveVarDecl(root.text, fromNode, stopAtFn);
      if (!resolved) return { prop };
      if (resolved.kind === "param") return { prop, paramIndex: resolved.index };
      if (resolved.kind === "destructured") return { prop: resolved.prop, derived: true, paramIndex: resolved.paramIndex };
      if (resolved.kind === "decl" && resolved.decl.initializer) {
        const init = resolved.decl.initializer;
        if (ts.isIdentifier(init)) {
          const initRes = resolveVarDecl(init.text, resolved.decl, stopAtFn);
          if (!initRes) return { prop };
          if (initRes.kind === "param") return { prop, paramIndex: initRes.index };
          const parentOpt = traceOptionProp(init, resolved.decl, stopAtFn, depth + 1);
          if (parentOpt) return { ...parentOpt, derived: true };
          return { prop };
        }
        if (ts.isPropertyAccessExpression(init) && init.expression.kind === ts.SyntaxKind.ThisKeyword) {
          return { prop };
        }
        const parentOpt = traceOptionProp(init, resolved.decl, stopAtFn, depth + 1);
        if (parentOpt) return { ...parentOpt, derived: true };
      }
    }
  }
  if (ts.isIdentifier(node)) {
    const resolved = resolveVarDecl(node.text, fromNode, stopAtFn);
    if (resolved?.kind === "destructured") return { prop: resolved.prop, paramIndex: resolved.paramIndex };
    if (resolved?.kind === "decl" && resolved.decl.initializer) {
      return traceOptionProp(resolved.decl.initializer, resolved.decl, stopAtFn, depth + 1);
    }
  }
  return undefined;
}

function optionLookup(opt, gameIndex, entityScope) {
  const scopedMap = opt.paramIndex !== undefined ? entityScope?.[opt.paramIndex] : undefined;
  if (scopedMap instanceof Map) {
    return {
      hasKey: (p) => scopedMap.has(p),
      getVals: (p) => scopedMap.get(p),
    };
  }
  return {
    hasKey: (p) => gameIndex.hasOptionKey(p),
    getVals: (p) => gameIndex.optionValues.get(p),
  };
}

const combineAnd = (a, b) => {
  if (a === "unreachable" || b === "unreachable") return "unreachable";
  if (a === "true" && b === "true") return "true";
  return "conditional";
};

const combineOr = (a, b) => {
  if (a === "true" || b === "true") return "true";
  if (a === "unreachable" && b === "unreachable") return "unreachable";
  return "conditional";
};

function arrayGuardState(arrayName, stopAtFn, gameIndex, paramBindings, entityScope) {
  let sawPush = false;
  let allPushesUnreachable = true;
  let init;
  const scan = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === arrayName && n.initializer && !init) {
      init = n.initializer;
    }
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      ts.isIdentifier(n.expression.expression) &&
      n.expression.expression.text === arrayName &&
      n.expression.name.text === "push"
    ) {
      sawPush = true;
      const pushRes = evaluateGuardChain(collectGuardChain(n, stopAtFn), stopAtFn, gameIndex, paramBindings, entityScope);
      if (pushRes !== "unreachable") allPushesUnreachable = false;
    }
    if (n !== stopAtFn && ts.isFunctionLike(n) && !isIIFE(n)) return;
    ts.forEachChild(n, scan);
  };
  scan(stopAtFn.body ?? stopAtFn);
  if (sawPush && allPushesUnreachable && !init) return "unreachable";
  if (init) {
    let base = init;
    while (
      ts.isCallExpression(base) &&
      ts.isPropertyAccessExpression(base.expression) &&
      base.expression.name.text === "filter"
    ) {
      base = base.expression.expression;
    }
    if (ts.isArrayLiteralExpression(base)) {
      if (base.elements.length === 0) return sawPush && allPushesUnreachable ? "unreachable" : "conditional";
      let allElementsEmpty = true;
      for (const el of base.elements) {
        if (ts.isConditionalExpression(el)) {
          const falseEmpty = ["falsy", "nil"].includes(isStaticBoolOrUndefinedLiteral(el.whenFalse));
          if (!falseEmpty || evaluateExprGuard(el.condition, false, el, stopAtFn, gameIndex, 0, paramBindings, entityScope) !== "unreachable") {
            allElementsEmpty = false;
            break;
          }
        } else {
          allElementsEmpty = false;
          break;
        }
      }
      if (allElementsEmpty && (!sawPush || allPushesUnreachable)) return "unreachable";
    }
  }
  return "conditional";
}

const SYNTHETIC_NIL = Object.freeze({ __syntheticNil: true });

function resolveConstVarInit(name, fromNode, stopAtFn) {
  for (let at = fromNode?.parent; at; at = at.parent) {
    if (ts.isBlock(at) || at === stopAtFn || ts.isSourceFile(at)) {
      let found;
      const scan = (n) => {
        if (found !== undefined) return;
        if (ts.isVariableDeclarationList(n) && (n.flags & ts.NodeFlags.Const) !== 0) {
          for (const d of n.declarations) {
            if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) {
              found = d.initializer;
              return;
            }
          }
        }
        if (n !== at && ts.isFunctionLike(n)) return;
        ts.forEachChild(n, scan);
      };
      scan(at);
      if (found) return found;
    }
    if (at === stopAtFn) break;
  }
  return undefined;
}

function truthyStateOf(res) {
  if (!res) return "dynamic";
  if (res.kind === "str") return res.val.length > 0 ? "truthy" : "falsy";
  if (res.kind === "num") return res.val !== 0 && !Number.isNaN(res.val) ? "truthy" : "falsy";
  if (res.kind === "bool") return res.val ? "truthy" : "falsy";
  if (res.kind === "nil") return "falsy";
  if (res.kind === "obj") return "truthy";
  return "dynamic";
}

function eqStateOf(l, r, strict) {
  if (!l || !r || l.kind === "dynamic" || r.kind === "dynamic") return undefined;
  if (l.kind === "nil") {
    if (r.kind !== "nil") return false;
    if (!strict) return true;
    return l.exact && r.exact ? l.exact === r.exact : undefined;
  }
  if (r.kind === "nil") return false;
  if (l.kind === r.kind && (l.kind === "str" || l.kind === "num" || l.kind === "bool")) {
    return l.val === r.val;
  }
  if (strict && l.kind !== r.kind && l.kind !== "nonnil" && r.kind !== "nonnil") return false;
  return undefined;
}

function resolveValue(node, paramEnv, shimIndex, gameIndex, depth = 0) {
  if (!node || depth > 10) return { kind: "dynamic" };
  if (node === SYNTHETIC_NIL) return { kind: "nil", exact: "undef", bound: true };
  let cur = node;
  while (cur && (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isNonNullExpression(cur))) {
    cur = cur.expression;
  }
  if (!cur) return { kind: "dynamic" };
  const K = ts.SyntaxKind;
  if (cur.kind === K.TrueKeyword) return { kind: "bool", val: true };
  if (cur.kind === K.FalseKeyword) return { kind: "bool", val: false };
  if (cur.kind === K.NullKeyword) return { kind: "nil", exact: "null" };
  if (ts.isStringLiteralLike(cur)) return { kind: "str", val: cur.text };
  if (ts.isNumericLiteral(cur)) return { kind: "num", val: Number(cur.text) };
  if (ts.isObjectLiteralExpression(cur) || ts.isArrayLiteralExpression(cur)) {
    return { kind: "obj", node: cur, env: paramEnv };
  }
  if (ts.isNewExpression(cur)) return { kind: "obj", node: cur, env: paramEnv };
  if (ts.isIdentifier(cur)) {
    if (paramEnv?.map?.has(cur.text)) {
      const bound = paramEnv.map.get(cur.text);
      const inner = resolveValue(bound.node, bound.env, shimIndex, gameIndex, depth + 1);
      return { ...inner, bound: true };
    }
    if (cur.text === "undefined") return { kind: "nil", exact: "undef" };
    const init = resolveConstVarInit(cur.text, cur, paramEnv?.fn);
    if (init) return resolveValue(init, paramEnv, shimIndex, gameIndex, depth + 1);
    return { kind: "dynamic" };
  }
  if (ts.isPropertyAccessExpression(cur) && ts.isIdentifier(cur.name)) {
    if (ts.isIdentifier(cur.expression)) {
      const sf = cur.getSourceFile?.();
      const origCls = (sf && gameIndex?.fileAliases?.get(sf)?.get(cur.expression.text)) ?? cur.expression.text;
      const staticInit = shimIndex?.staticConsts?.get(`${origCls}.${cur.name.text}`);
      if (staticInit) return resolveValue(staticInit, undefined, shimIndex, gameIndex, depth + 1);
    }
    const base = resolveValue(cur.expression, paramEnv, shimIndex, gameIndex, depth + 1);
    if (base.kind === "nil" && cur.questionDotToken) return { kind: "nil", exact: "undef", bound: true };
    if (base.kind === "obj" && base.node && ts.isObjectLiteralExpression(base.node)) {
      for (const p of base.node.properties) {
        if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === cur.name.text) {
          const propVal = resolveValue(p.initializer, base.env, shimIndex, gameIndex, depth + 1);
          return { ...propVal, bound: true };
        }
        if (ts.isShorthandPropertyAssignment(p) && p.name.text === cur.name.text) {
          const propVal = resolveValue(p.name, base.env, shimIndex, gameIndex, depth + 1);
          return { ...propVal, bound: true };
        }
      }
      if (!base.node.properties.some(ts.isSpreadAssignment)) return { kind: "nil", exact: "undef", bound: true };
    }
    return { kind: "dynamic" };
  }
  if (ts.isConditionalExpression(cur)) {
    const cond = evaluateExprGuard(cur.condition, false, cur, paramEnv?.fn, gameIndex, depth + 1, paramEnv, undefined, shimIndex);
    if (cond === "true") return resolveValue(cur.whenTrue, paramEnv, shimIndex, gameIndex, depth + 1);
    if (cond === "unreachable") return resolveValue(cur.whenFalse, paramEnv, shimIndex, gameIndex, depth + 1);
    return { kind: "dynamic" };
  }
  if (ts.isCallExpression(cur)) {
    const callee = ts.isIdentifier(cur.expression)
      ? cur.expression.text
      : ts.isPropertyAccessExpression(cur.expression) && ts.isIdentifier(cur.expression.name)
        ? cur.expression.name.text
        : undefined;
    if (callee && shimIndex?.nonNullishFns?.has(callee)) return { kind: "nonnil", bound: true };
  }
  return { kind: "dynamic" };
}

function evaluateExprGuard(expr, inElse, atNode, stopAtFn, gameIndex, depth = 0, paramEnv = undefined, entityScope = undefined, shimIndex = undefined) {
  if (!expr || depth > 8) return "conditional";
  const K = ts.SyntaxKind;
  if (ts.isParenthesizedExpression(expr)) {
    return evaluateExprGuard(expr.expression, inElse, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex);
  }
  if (ts.isPrefixUnaryExpression(expr) && expr.operator === K.ExclamationToken) {
    return evaluateExprGuard(expr.operand, !inElse, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex);
  }
  const lit = isStaticBoolOrUndefinedLiteral(expr);
  if (lit !== "dynamic") {
    const holds = (lit === "truthy") !== inElse;
    return holds ? "true" : "unreachable";
  }
  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind;
    if (op === K.AmpersandAmpersandToken) {
      return inElse
        ? combineOr(
            evaluateExprGuard(expr.left, true, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
            evaluateExprGuard(expr.right, true, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
          )
        : combineAnd(
            evaluateExprGuard(expr.left, false, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
            evaluateExprGuard(expr.right, false, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
          );
    }
    if (op === K.BarBarToken) {
      return inElse
        ? combineAnd(
            evaluateExprGuard(expr.left, true, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
            evaluateExprGuard(expr.right, true, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
          )
        : combineOr(
            evaluateExprGuard(expr.left, false, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
            evaluateExprGuard(expr.right, false, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
          );
    }
    const isEq = op === K.EqualsEqualsEqualsToken || op === K.EqualsEqualsToken;
    const isNeq = op === K.ExclamationEqualsEqualsToken || op === K.ExclamationEqualsToken;
    if (isEq || isNeq) {
      const strict = op === K.EqualsEqualsEqualsToken || op === K.ExclamationEqualsEqualsToken;
      const resL = resolveValue(expr.left, paramEnv, shimIndex, gameIndex, depth + 1);
      const resR = resolveValue(expr.right, paramEnv, shimIndex, gameIndex, depth + 1);
      const eq = eqStateOf(resL, resR, strict);
      if (eq !== undefined) {
        const holds = (isEq ? eq : !eq) !== inElse;
        return holds ? "true" : "unreachable";
      }
      const checkNil = (n) => n.kind === K.NullKeyword || (ts.isIdentifier(n) && n.text === "undefined");
      const targetNode = checkNil(expr.right) ? expr.left : checkNil(expr.left) ? expr.right : undefined;
      if (targetNode) {
        const wantAbsence = inElse ? isNeq : isEq;
        const opt = traceOptionProp(targetNode, atNode, stopAtFn);
        if (opt) {
          const lookup = optionLookup(opt, gameIndex, entityScope);
          const passed = lookup.hasKey(opt.prop);
          if (!wantAbsence) return opt.derived ? (passed ? "conditional" : "unreachable") : (passed ? "true" : "unreachable");
          if (!passed) return "true";
          if (opt.derived) return "conditional";
          const vals = lookup.getVals(opt.prop);
          if (vals && ![...vals].some((v) => v === "nil" || v === "dynamic")) return "unreachable";
          return "conditional";
        }
        return "conditional";
      }
      // Value comparison (e.g. `aaMode === "fxaa"` or `skipped.length > 0`)
      const litR = resR.kind === "str" ? resR.val : isStaticBoolOrUndefinedLiteral(expr.right);
      const litL = resL.kind === "str" ? resL.val : isStaticBoolOrUndefinedLiteral(expr.left);
      const optL = traceOptionProp(expr.left, atNode, stopAtFn);
      const optR = traceOptionProp(expr.right, atNode, stopAtFn);
      const opt = optL ?? optR;
      const cmpVal = optL ? litR : litL;
      if (opt) {
        const lookup = optionLookup(opt, gameIndex, entityScope);
        if (!lookup.hasKey(opt.prop)) {
          if (isEq && !inElse && opt.defaultVal !== undefined && cmpVal !== "dynamic") {
            return opt.defaultVal === cmpVal ? "true" : "unreachable";
          }
          if (isEq && !inElse && opt.defaultVal === undefined) return "unreachable";
        }
        return "conditional";
      }
    }
    if (
      (op === K.GreaterThanToken || op === K.GreaterThanEqualsToken) &&
      ts.isPropertyAccessExpression(expr.left) &&
      expr.left.name.text === "length" &&
      ts.isNumericLiteral(expr.right) &&
      Number(expr.right.text) >= (op === K.GreaterThanEqualsToken ? 1 : 0)
    ) {
      if (!inElse) {
        if (ts.isIdentifier(expr.left.expression)) {
          const arrState = arrayGuardState(expr.left.expression.text, stopAtFn, gameIndex, paramEnv, entityScope);
          if (arrState === "unreachable") return "unreachable";
          const opt = traceOptionProp(expr.left.expression, atNode, stopAtFn);
          if (opt?.defaultEmptyArray && !optionLookup(opt, gameIndex, entityScope).hasKey(opt.prop)) return "unreachable";
        }
        const opt = traceOptionProp(expr.left, atNode, stopAtFn);
        if (opt?.defaultEmptyArray && !optionLookup(opt, gameIndex, entityScope).hasKey(opt.prop)) return "unreachable";
      }
    }
    return "conditional";
  }
  if (paramEnv && (ts.isIdentifier(expr) || ts.isPropertyAccessExpression(expr))) {
    const resolved = resolveValue(expr, paramEnv, shimIndex, gameIndex, depth + 1);
    const t = truthyStateOf(resolved);
    if (t !== "dynamic") {
      const holds = (t === "truthy") !== inElse;
      return holds ? "true" : "unreachable";
    }
  }
  const opt = traceOptionProp(expr, atNode, stopAtFn);
  if (opt) {
    const lookup = optionLookup(opt, gameIndex, entityScope);
    const passed = lookup.hasKey(opt.prop);
    if (!inElse) {
      if (!passed) return "unreachable";
      if (opt.derived) return "conditional";
      const vals = lookup.getVals(opt.prop);
      if (vals && ![...vals].some((v) => v === "truthy" || v === "dynamic")) return "unreachable";
      return "true";
    }
    if (!passed) return "true";
    if (opt.derived) return "conditional";
    const vals = lookup.getVals(opt.prop);
    if (vals && ![...vals].some((v) => v === "falsy" || v === "nil" || v === "dynamic")) return "unreachable";
    return "conditional";
  }
  if (ts.isPropertyAccessExpression(expr) && expr.name.text === "length" && ts.isIdentifier(expr.expression) && !inElse) {
    return arrayGuardState(expr.expression.text, stopAtFn, gameIndex, paramEnv, entityScope);
  }
  return "conditional";
}

function evaluateGuardChain(chain, stopAtFn, gameIndex, paramEnv = undefined, entityScope = undefined, shimIndex = undefined) {
  let state = "true";
  for (const link of chain) {
    state = combineAnd(state, evaluateExprGuard(link.ifStmt.expression, link.inElse, link.ifStmt, stopAtFn, gameIndex, 0, paramEnv, entityScope, shimIndex));
    if (state === "unreachable") return "unreachable";
  }
  return state;
}

function evaluateExprGuards(exprGuards, stopAtFn, gameIndex, paramEnv, entityScope, shimIndex) {
  let state = "true";
  for (const g of exprGuards ?? []) {
    if (g.kind === "nil") {
      const resolved = resolveValue(g.expr, paramEnv, shimIndex, gameIndex);
      let nilState = "conditional";
      if (resolved.kind === "nil") nilState = "true";
      else if (resolved.kind !== "dynamic") nilState = "unreachable";
      state = combineAnd(state, nilState);
    } else {
      state = combineAnd(state, evaluateExprGuard(g.expr, g.kind === "falsy", g.atNode, stopAtFn, gameIndex, 0, paramEnv, entityScope, shimIndex));
    }
    if (state === "unreachable") return "unreachable";
  }
  return state;
}

function scopedOptionsForEntity(entity, gameIndex) {
  if (entity.kind === "ctor" && entity.cls) return gameIndex.callArgLiterals.get(`ctor:${entity.cls}`);
  if (entity.kind === "method" && entity.method) return gameIndex.callArgLiterals.get(`method:${entity.method}`);
  if (entity.fnName) return gameIndex.callArgLiterals.get(`fn:${entity.fnName}`);
  return undefined;
}

function directCallSitesForEntity(entity, gameIndex) {
  if (entity.kind === "ctor" && entity.cls) {
    return { sites: gameIndex.callSites.get(`ctor:${entity.cls}`), exact: true };
  }
  if (entity.kind === "method" && entity.method) {
    return {
      sites: gameIndex.callSites.get(`method:${entity.method}`),
      exact: !gameIndex.nonCallPropReads.has(entity.method),
    };
  }
  if (entity.fnName) {
    return {
      sites: gameIndex.callSites.get(`fn:${entity.fnName}`),
      exact: !gameIndex.bareCallbackRefs.has(entity.fnName) && !gameIndex.nonCallPropReads.has(entity.fnName),
    };
  }
  return { sites: undefined, exact: false };
}

function directEntityReach(entity, gameIndex) {
  if (entity.kind === "ctor") return Boolean(entity.cls && gameIndex.constructed.has(entity.cls));
  if (entity.kind === "setter") {
    return Boolean(entity.cls && gameIndex.hasNamed(entity.cls) && (gameIndex.assignedProps.has(entity.method) || gameIndex.optionKeys.has(entity.method)));
  }
  if (entity.kind === "getter") {
    return Boolean(entity.cls && gameIndex.hasNamed(entity.cls) && gameIndex.readProps.has(entity.method));
  }
  if (entity.kind === "method" && entity.cls) {
    return gameIndex.hasNamed(entity.cls) && (gameIndex.methodCalls.has(entity.method) || gameIndex.nsCalls.has(entity.method));
  }
  if (entity.fnName) {
    return gameIndex.bareCalls.has(entity.fnName) || gameIndex.nsCalls.has(entity.fnName);
  }
  return false;
}

function bindParamEnv(fn, argNodes, parentEnv = undefined) {
  if (!fn?.parameters?.length) return undefined;
  const map = new Map();
  for (let i = 0; i < fn.parameters.length; i++) {
    const p = fn.parameters[i];
    if (!ts.isIdentifier(p.name)) continue;
    if (argNodes && i < argNodes.length) {
      const raw = argNodes[i];
      const explicitUndef = Boolean(raw && ts.isIdentifier(raw) && raw.text === "undefined");
      map.set(p.name.text, { node: explicitUndef && p.initializer ? p.initializer : raw, env: parentEnv });
    } else if (p.initializer) {
      map.set(p.name.text, { node: p.initializer, env: undefined });
    } else {
      map.set(p.name.text, { node: SYNTHETIC_NIL, env: undefined });
    }
  }
  return map.size ? { fn, map, parent: parentEnv } : undefined;
}

function evaluatePath(startEnv, pathEdges, fault, shimIndex, gameIndex, startScope = undefined) {
  let state = "true";
  let env = startEnv;
  let scope = startScope;
  for (const edge of pathEdges) {
    state = combineAnd(state, evaluateGuardChain(edge.guardChain, edge.caller.fn, gameIndex, env, scope, shimIndex));
    if (state === "unreachable") return "unreachable";
    state = combineAnd(state, evaluateExprGuards(edge.exprGuards, edge.caller.fn, gameIndex, env, scope, shimIndex));
    if (state === "unreachable") return "unreachable";
    env = bindParamEnv(edge.target.fn, edge.argNodes, env);
    scope = undefined;
  }
  state = combineAnd(state, evaluateGuardChain(fault.guardChain, fault.entity.fn, gameIndex, env, scope, shimIndex));
  if (state === "unreachable") return "unreachable";
  return combineAnd(state, evaluateExprGuards(fault.exprGuards, fault.entity.fn, gameIndex, env, scope, shimIndex));
}

function evaluateDirectEntry(entryEntity, pathEdges, fault, shimIndex, gameIndex) {
  const scope = scopedOptionsForEntity(entryEntity, gameIndex);
  const { sites, exact } = directCallSitesForEntity(entryEntity, gameIndex);
  if (exact && sites && sites.length > 0) {
    let worst = "unreachable";
    for (const siteArgs of sites) {
      const startEnv = bindParamEnv(entryEntity.fn, siteArgs, undefined);
      const outcome = evaluatePath(startEnv, pathEdges, fault, shimIndex, gameIndex, scope);
      if (outcome === "true") return "true";
      if (outcome === "conditional") worst = "conditional";
    }
    return worst;
  }
  return evaluatePath(undefined, pathEdges, fault, shimIndex, gameIndex, scope);
}

function evaluateFaultReachability(fault, shimIndex, gameIndex) {
  if (directEntityReach(fault.entity, gameIndex)) {
    const directState = evaluateDirectEntry(fault.entity, [], fault, shimIndex, gameIndex);
    if (directState !== "unreachable") return directState === "conditional" ? "conditional" : true;
  }

  // Intra-shim BFS backward along incoming calls, evaluating concrete call-chain environments.
  const queue = [{ entity: fault.entity, pathEdges: [], pathIds: new Set([fault.entity.id]), depth: 0 }];
  let result = false;
  let steps = 0;
  while (queue.length > 0 && steps < 256) {
    const cur = queue.shift();
    steps++;
    if (cur.depth >= 8) continue;
    for (const edge of shimIndex.incoming.get(cur.entity.id) ?? []) {
      if (cur.pathIds.has(edge.caller.id)) continue;
      const newPath = [edge, ...cur.pathEdges];
      const callerDirect = directEntityReach(edge.caller, gameIndex);
      if (callerDirect) {
        const directState = evaluateDirectEntry(edge.caller, newPath, fault, shimIndex, gameIndex);
        if (directState === "true") return true;
        if (directState === "conditional") result = "conditional";
      }
      const openState = evaluatePath(undefined, newPath, fault, shimIndex, gameIndex, undefined);
      if (openState === "unreachable") continue;
      const nextIds = new Set(cur.pathIds);
      nextIds.add(edge.caller.id);
      queue.push({ entity: edge.caller, pathEdges: newPath, pathIds: nextIds, depth: cur.depth + 1 });
    }
  }
  return result;
}

const ENGINE_SUBCLASS_TYPES = new Set([
  "Mesh",
  "SkinnedMesh",
  "InstancedMesh",
  "BatchedMesh",
  "Group",
  "Bone",
  "LOD",
  "Line",
  "LineLoop",
  "LineSegments",
  "Points",
  "Sprite",
  "Scene",
  "Camera",
  "PerspectiveCamera",
  "OrthographicCamera",
  "Light",
  "AmbientLight",
  "DirectionalLight",
  "PointLight",
  "SpotLight",
  "HemisphereLight",
  "MeshStandardMaterial",
  "MeshPhysicalMaterial",
  "MeshBasicMaterial",
  "MeshLambertMaterial",
  "MeshPhongMaterial",
  "MeshDepthMaterial",
  "ShaderMaterial",
  "SpriteMaterial",
  "LineBasicMaterial",
  "PointsMaterial",
  "NodeMaterial",
  "MeshStandardNodeMaterial",
  "MeshPhysicalNodeMaterial",
  "MeshBasicNodeMaterial",
  "SpriteNodeMaterial",
  "DataTexture",
  "Data3DTexture",
  "CanvasTexture",
  "CompressedTexture",
  "BufferGeometry",
  "InstancedBufferGeometry",
]);

function extractTargetSubclassName(typeNode) {
  if (!typeNode) return undefined;
  if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName) && ENGINE_SUBCLASS_TYPES.has(typeNode.typeName.text)) {
    return typeNode.typeName.text;
  }
  if (ts.isUnionTypeNode(typeNode)) {
    const subs = typeNode.types
      .filter((t) => t.kind !== ts.SyntaxKind.NullKeyword && t.kind !== ts.SyntaxKind.UndefinedKeyword)
      .map(extractTargetSubclassName)
      .filter(Boolean);
    return subs.length === 1 ? subs[0] : undefined;
  }
  return undefined;
}

const unwrapExpr = (node) => {
  let cur = node;
  while (cur && (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur))) cur = cur.expression;
  return cur;
};

function matchesInstanceof(expr, varName, className, negated) {
  const K = ts.SyntaxKind;
  if (!expr) return false;
  if (ts.isParenthesizedExpression(expr)) return matchesInstanceof(expr.expression, varName, className, negated);
  if (ts.isPrefixUnaryExpression(expr) && expr.operator === K.ExclamationToken) {
    return matchesInstanceof(expr.operand, varName, className, !negated);
  }
  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind;
    if (!negated && op === K.InstanceOfKeyword) {
      return ts.isIdentifier(expr.left) && expr.left.text === varName && ts.isIdentifier(expr.right) && expr.right.text === className;
    }
    if (!negated && op === K.AmpersandAmpersandToken) {
      return matchesInstanceof(expr.left, varName, className, false) || matchesInstanceof(expr.right, varName, className, false);
    }
    if (negated && op === K.BarBarToken) {
      return matchesInstanceof(expr.left, varName, className, true) || matchesInstanceof(expr.right, varName, className, true);
    }
  }
  return false;
}

function stmtAlwaysExits(stmt) {
  if (!stmt) return false;
  if (ts.isReturnStatement(stmt) || ts.isThrowStatement(stmt) || ts.isContinueStatement(stmt) || ts.isBreakStatement(stmt)) return true;
  if (ts.isBlock(stmt) && stmt.statements.length > 0) return stmtAlwaysExits(stmt.statements[stmt.statements.length - 1]);
  return false;
}

function hasDominatingInstanceof(node, varName, className) {
  let child = node;
  for (let at = node.parent; at; child = at, at = at.parent) {
    if (ts.isIfStatement(at)) {
      if (child === at.thenStatement && matchesInstanceof(at.expression, varName, className, false)) return true;
      if (child === at.elseStatement && matchesInstanceof(at.expression, varName, className, true)) return true;
    } else if (ts.isConditionalExpression(at) && child === at.whenTrue && matchesInstanceof(at.condition, varName, className, false)) {
      return true;
    } else if (
      ts.isBinaryExpression(at) &&
      child === at.right &&
      ((at.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && matchesInstanceof(at.left, varName, className, false)) ||
        (at.operatorToken.kind === ts.SyntaxKind.BarBarToken && matchesInstanceof(at.left, varName, className, true)))
    ) {
      return true;
    } else if (ts.isBlock(at)) {
      for (const st of at.statements) {
        if (st === child || st.getEnd() > node.getStart()) break;
        if (ts.isIfStatement(st) && !st.elseStatement && stmtAlwaysExits(st.thenStatement) && matchesInstanceof(st.expression, varName, className, true)) {
          return true;
        }
      }
    }
  }
  return false;
}

function traverseCallbackParam(node) {
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isFunctionLike(at) && at.parent && ts.isCallExpression(at.parent) && ts.isPropertyAccessExpression(at.parent.expression)) {
      const m = at.parent.expression.name.text;
      if ((m === "traverse" || m === "traverseVisible" || m === "traverseAncestors") && at.parameters[0] && ts.isIdentifier(at.parameters[0].name)) {
        return { fn: at, param: at.parameters[0].name.text };
      }
    }
  }
  return undefined;
}

/** Static unchecked handle downcasts (`as Mesh`, `as SkinnedMesh`) that trap in Scriptw runtime. */
export function crashHoles(gameFiles) {
  const holes = [];
  const seen = new Set();
  const isTagProbe = (expr, aliasName) => {
    const checkProp = (pa) => ts.isIdentifier(pa.name) && (/^is[A-Z]/u.test(pa.name.text) || pa.name.text === "type");
    let p = expr.parent;
    while (p && ts.isParenthesizedExpression(p)) p = p.parent;
    if (p && ts.isPropertyAccessExpression(p) && checkProp(p)) return p.name.text;
    if (!aliasName) return undefined;
    // Scan enclosing block for `aliasName.is*` or `aliasName.type` after the declaration.
    let block = expr.parent;
    while (block && !ts.isBlock(block)) block = block.parent;
    if (!block) return undefined;
    let found;
    const scan = (n) => {
      if (found) return;
      if (n.getStart() > expr.getEnd() && ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === aliasName && checkProp(n)) {
        found = n.name.text;
        return;
      }
      if (n !== block && ts.isFunctionLike(n)) return;
      ts.forEachChild(n, scan);
    };
    scan(block);
    return found;
  };

  for (const { file, text } of gameFiles) {
    const source = parseTs(file, text);
    const visit = (node) => {
      if (ts.isAsExpression(node)) {
        const cls = extractTargetSubclassName(node.type);
        const base = unwrapExpr(node.expression);
        if (cls && ts.isIdentifier(base) && !hasDominatingInstanceof(node, base.text, cls)) {
          let aliasName;
          let p = node.parent;
          while (p && ts.isParenthesizedExpression(p)) p = p.parent;
          if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) aliasName = p.name.text;
          const probe = isTagProbe(node, aliasName);
          const trav = traverseCallbackParam(node);
          const reason = probe
            ? `checked via .${probe} without instanceof ${cls}`
            : trav && trav.param === base.text
              ? `inside traverse without instanceof ${cls}`
              : undefined;
          if (reason) {
            const pos = node.getStart();
            const line = source.getLineAndCharacterOfPosition(pos).line + 1;
            const key = `${local(file)}:${line}:${pos}`;
            if (!seen.has(key)) {
              seen.add(key);
              holes.push({
                stage: "crash",
                code: "TN_SCRIPTW_UNSAFE_DOWNCAST",
                where: `${local(file)}:${line}`,
                detail: `${base.text} as ${cls} (${reason})`,
              });
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return holes;
}

function createLlvmIrScanner() {
  const holes = [];
  const missingProtoSeen = new Set();
  const publishRefuseSeen = new Set();
  let currentFn = null;
  let classPropName = null;
  let sawNewObj = false;
  let sawPrototype = false;

  const pushMissingProto = () => {
    if (!classPropName || !sawNewObj || sawPrototype || missingProtoSeen.has(classPropName)) return;
    missingProtoSeen.add(classPropName);
    holes.push({
      stage: "crash",
      code: "TN_SCRIPTW_MISSING_PROTOTYPE",
      where: "entry.ll",
      detail: `${classPropName}: dynamic property bag has no prototype (inherited methods will throw TypeError)`,
    });
  };

  return {
    feed(line) {
      const def = /^define\b[^@]*@([^\s(]+)/u.exec(line);
      if (def) {
        pushMissingProto();
        currentFn = def[1];
        sawNewObj = false;
        sawPrototype = false;
        const propMatch = /^sc_b?f__x25_class_properties_x3a_([A-Za-z0-9_]+)$/u.exec(currentFn);
        if (propMatch) {
          const readable = /;\s*%class\.properties:([^\s;]+)/u.exec(line)?.[1];
          classPropName = readable ?? propMatch[1];
        } else {
          classPropName = null;
        }
        return;
      }
      if (!currentFn) return;
      if (line.includes("@scr_dyn_new_obj")) sawNewObj = true;
      if (line.includes("@scr_dyn_obj_create") || line.includes("@scr_dyn_set_prototype")) sawPrototype = true;
      if (/\bcall\s+void\s+@scr_publish_refuse\b/u.test(line) && !publishRefuseSeen.has(currentFn)) {
        publishRefuseSeen.add(currentFn);
        holes.push({
          stage: "crash",
          code: "TN_SCRIPTW_PUBLISH_REFUSED",
          where: "entry.ll",
          detail: `${currentFn}: emits @scr_publish_refuse runtime trap`,
        });
      }
      if (line === "}") {
        pushMissingProto();
        currentFn = null;
        classPropName = null;
        sawNewObj = false;
        sawPrototype = false;
      }
    },
    finish() {
      pushMissingProto();
      return holes;
    },
  };
}

/** Static LLVM IR scan for runtime traps and prototype-less dynamic class bags (pure text form). */
export function llvmIrHolesFromText(text) {
  const scanner = createLlvmIrScanner();
  for (const line of `${text ?? ""}`.split("\n")) scanner.feed(line);
  return scanner.finish();
}

/** Stream-scan emitted LLVM IR (`entry.ll`) in O(1) memory for static crash vectors. */
export async function llvmIrHoles(filePath) {
  const scanner = createLlvmIrScanner();
  const rl = createInterface({ input: createReadStream(filePath, { encoding: "utf8" }), crlfDelay: Infinity });
  for await (const line of rl) scanner.feed(line);
  return scanner.finish();
}

const RESOLVE_EXTS = [".ts", ".tsx", ".jsx", ".js", ".mjs", "/index.ts", "/index.tsx", "/index.js"];

/** The staged/authored files reachable from `entry` through relative imports. */
export function reachableGameFiles(entry) {
  const seen = new Set();
  const files = [];
  const visit = (file) => {
    if (seen.has(file) || !existsSync(file)) return;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    files.push({ file, text });
    for (const ref of ts.preProcessFile(text, true, true).importedFiles) {
      if (!ref.fileName.startsWith(".")) continue;
      const base = join(dirname(file), ref.fileName.replace(/\.(?:js|jsx|mjs|cjs|ts|tsx)$/u, ""));
      const found = RESOLVE_EXTS.map((ext) => base + ext).find((f) => existsSync(f));
      if (found) visit(found);
    }
  };
  visit(entry);
  return files;
}

/**
 * The game text a runtime throw is matched against: the files `entry` reaches through relative
 * imports (type-only ones included), not every staged file. A stage rewrite that drops an import
 * leaves its file staged but unreachable, and its calls are not the game's.
 */
export function reachableGame(entry) {
  return reachableGameFiles(entry).map((f) => f.text).join("\n");
}
