// PRD-1003: `run.mjs --census` runs every static Scriptw stage report-only and prints one table,
// so a new game finds all its holes in one run instead of one stage at a time.
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import ts from "typescript";
import { SHIM_HOLE_SCAN_RE, local, parseTs, runtimeHoles } from "./census-runtime.mjs";
export { SHIM_HOLE_SCAN_RE, runtimeHoles };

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
  /** Forget rows from `stage` recorded at or after insertion index `sinceCount`. */
  dropSince(stage, sinceCount) {
    let dropped = 0;
    let index = 0;
    for (const [key, row] of [...this.#holes]) {
      if (index++ >= sinceCount && row.stage === stage && this.#holes.delete(key)) dropped++;
    }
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
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === "require")) &&
        node.arguments[0] &&
        ts.isStringLiteralLike(node.arguments[0])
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

/**
 * Print conditional holes as notes, not holes. Their guards read runtime data (loaded geometry,
 * game-set renderer values) a static pass cannot decide; a live run (--census-frames N) settles them.
 */
export function applyConditionalHoles(conditionalHoles, log = console.log) {
  for (const h of conditionalHoles) log(`TN_SCRIPTW_CENSUS_CONDITIONAL ${h.code} ${h.where} ${h.detail}`);
}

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
  /^(?:\[[^\]]+\]\s*)*(?:Unhandled(?:PromiseRejection:| promise rejection: )\s*|Uncaught (?:exception: )?|(?:(?:Type|Range|Reference|Syntax|URI|Eval|Aggregate|Internal|Assertion|WebAssembly\.Runtime)?Error|DOMException)(?:\s*\[[^\]]+\])?:\s*)(.*)$/u;
const RUN_SCRIPTC = /^(?:\[[^\]]+\]\s*)*scriptc:\s*(.*)$/iu;
const RUN_RUST_PANIC = /(?:thread '[^']+' panicked at|\bpanicked at\b)/u;
const RUN_SANITIZER_OR_FATAL =
  /(?:==\d+==\s*(?:ERROR|WARNING):\s*(?:AddressSanitizer|LeakSanitizer|ThreadSanitizer)|(?:AddressSanitizer|LeakSanitizer|UndefinedBehaviorSanitizer):|\bWARNING:\s*ThreadSanitizer:|\bruntime error:\s|\bSegmentation fault\b|\bBus error\b|\bterminate called after throwing\b|\bdouble free or corruption\b|Assertion\s+[`'"][^`'"]+[`'"]\s+failed|^(?:FATAL|Fatal error)\b)/u;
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
  // A startup hold is a wall-clock budget: on a CPU adapter its expiry times the driver, not the port.
  const software = /^TN_GPU_CLASS:\{"class":"software"/mu.test(`${output ?? ""}`);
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
        const hole = { stage: "run", code, where: "player", detail: line.slice(0, 160) };
        holes.push(software && code === "TN_STARTUP_HOLD_EXPIRED" ? { ...hole, conditional: true } : hole);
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
  while (cur && (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isTypeAssertionExpression(cur)))
    cur = cur.expression;
  return cur;
};

function exprPath(node) {
  const cur = unwrapExpr(node);
  if (!cur) return undefined;
  if (ts.isIdentifier(cur)) return cur.text;
  if (ts.isPropertyAccessExpression(cur)) {
    const base = exprPath(cur.expression);
    return base ? `${base}.${cur.name.text}` : undefined;
  }
  return undefined;
}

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
      return exprPath(expr.left) === varName && ts.isIdentifier(expr.right) && expr.right.text === className;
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
      if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
        const cls = extractTargetSubclassName(node.type);
        const basePath = exprPath(node.expression);
        if (cls && basePath && !hasDominatingInstanceof(node, basePath, cls)) {
          let aliasName;
          let p = node.parent;
          while (p && ts.isParenthesizedExpression(p)) p = p.parent;
          if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) aliasName = p.name.text;
          const probe = isTagProbe(node, aliasName);
          const trav = traverseCallbackParam(node);
          const reason = probe
            ? `checked via .${probe} without instanceof ${cls}`
            : trav && trav.param === basePath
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
                detail: `${basePath} as ${cls} (${reason})`,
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
  const rl = createInterface({ input: createReadStream(filePath, { encoding: "utf8" }), crlfDelay: Number.POSITIVE_INFINITY });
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
