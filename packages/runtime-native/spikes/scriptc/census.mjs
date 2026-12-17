// PRD-1003: `run.mjs --census` runs every static Scriptw stage report-only and prints one table,
// so a new game finds all its holes in one run instead of one stage at a time.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
    for (const stage of ["bindings", "hud", "types", "runtime", "run"]) {
      const group = rows.filter((row) => row.stage === stage);
      if (!group.length) continue;
      lines.push(`\n## ${stage} (${group.length})`);
      for (const row of group) lines.push(`${row.code}  ${row.where}  ${row.detail}`);
    }
    return lines.join("\n");
  }
}

export const census = new Census();

/** Paths print relative to the staged player so one table reads the same on every machine. */
const local = (path) => path.replace(/^.*?\/player\//u, "");

/** The bindings generator prints every unbound export it meets, then exits 1. */
export function bindingHoles(stderr) {
  const holes = [];
  for (const line of stderr.split("\n")) {
    const match = /^(TN_[A-Z0-9_]+) (\S+) \((.+):(\d+)\): /u.exec(line);
    if (match) holes.push({ stage: "bindings", code: match[1], where: `${local(match[3])}:${match[4]}`, detail: match[2] });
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

const UNSUPPORTED = /^TN_NATIVE_[A-Z0-9_]*UNSUPPORTED[A-Z0-9_]*$/u;

/**
 * A shim `throw "TN_NATIVE_*_UNSUPPORTED"` the game can reach. A guarded throw counts when the game
 * writes a name its guard reads (`options.rootMotion` and a `rootMotion:` key); an unguarded throw
 * counts when the game names its enclosing function, method or class.
 */
// What a census run of the built player counts: an uncaught error is a hole; so is a TN_ fault that
// names an unported or refused path, and a stage native drops that web draws (a parity gap). Notes
// both targets print, such as TN_POST_NORMAL_SKIPPED, are not holes.
const RUN_FAULT = /\bTN_[A-Z0-9_]*(?:UNSUPPORTED|REFUSED|FAILED|MISSING|STAGE_SKIPPED|EXPIRED)[A-Z0-9_]*/u;
const RUN_UNCAUGHT = /^(?:Unhandled promise rejection: |Uncaught (?:exception: )?|(?:Type|Range|Reference)Error: )(.*)$/u;

/** Holes in one census run of the built player: its output, exit status and frames reached. */
export function runHoles(output, { status, expected, reached }) {
  const holes = [];
  const seen = new Set();
  for (const raw of output.split("\n")) {
    const line = raw.trim();
    const uncaught = RUN_UNCAUGHT.exec(line);
    const code = uncaught ? (/\bTN_[A-Z0-9_]+/u.exec(line)?.[0] ?? "TN_SCRIPTW_UNCAUGHT") : RUN_FAULT.exec(line)?.[0];
    // One row per code: a per-frame fault would otherwise print thousands of times.
    if (code && !seen.has(code)) {
      seen.add(code);
      holes.push({ stage: "run", code, where: "player", detail: line.slice(0, 160) });
    }
  }
  if (status !== 0) holes.push({ stage: "run", code: "TN_PLAYER_EXIT", where: "player", detail: `exit ${status}` });
  else if (reached < expected) holes.push({ stage: "run", code: "TN_PLAYER_INCOMPLETE", where: "player", detail: `frame ${reached} of ${expected}` });
  return holes;
}

export function runtimeHoles(files, gameText) {
  const seen = new Set();
  const holes = [];
  for (const { file, text } of files) {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      if (ts.isThrowStatement(node)) {
        const literal = node.expression && findLiteral(node.expression);
        // Generated glue repeats a shim body (gen/support.ts beside support.ts): one row per throw.
        const key = literal && `${literal}\u0000${owner(node)}`;
        const reach = literal && UNSUPPORTED.test(literal) && !seen.has(key) && reachable(node, gameText);
        if (reach) {
          seen.add(key);
          const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
          const hole = { stage: "runtime", code: literal, where: `${local(file)}:${line}`, detail: owner(node) ?? "" };
          holes.push(reach === "conditional" ? { ...hole, conditional: true } : hole);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return holes;
}

function findLiteral(node) {
  if (ts.isStringLiteralLike(node)) return node.text.split(/[\s:]/u)[0];
  let found;
  ts.forEachChild(node, (child) => {
    found ??= findLiteral(child);
  });
  return found;
}

function owner(node) {
  for (let at = node.parent; at; at = at.parent) {
    if ((ts.isFunctionDeclaration(at) || ts.isClassDeclaration(at) || ts.isMethodDeclaration(at)) && at.name)
      return at.name.getText();
  }
  return undefined;
}

const regexSafe = (name) => name.replace(/[$]/gu, "\\$");
const calls = (text, pattern) => new RegExp(pattern, "u").test(text);

/** The game names the class or function that owns the throw. */
function named(node, gameText) {
  for (let at = node.parent; at; at = at.parent)
    if ((ts.isClassLike(at) || ts.isFunctionDeclaration(at)) && at.name && calls(gameText, `\\b${regexSafe(at.name.text)}\\b`))
      return true;
  return false;
}

/** A parameter, or a local bound to one (`const o = this.options`); not a value the shim computed (`authored[0]`). */
function optionLike(identifier, from) {
  for (let at = from; at; at = at.parent) {
    if (!ts.isFunctionLike(at) && !ts.isBlock(at) && !ts.isSourceFile(at)) continue;
    let bound;
    ts.forEachChild(at.body ?? at, function find(n) {
      if (bound === undefined && ts.isVariableDeclaration(n) && n.name.getText() === identifier.text) bound = n;
      else if (!ts.isFunctionLike(n)) ts.forEachChild(n, find);
    });
    if (bound) {
      const init = bound.initializer;
      return !!init && (ts.isIdentifier(init) || (ts.isPropertyAccessExpression(init) && init.expression.kind === ts.SyntaxKind.ThisKeyword));
    }
    if (ts.isFunctionLike(at) && at.parameters.some((p) => p.name.getText() === identifier.text)) return true;
  }
  return true;
}

function reachable(node, gameText) {
  // A guarded throw (`if (options.rootMotion !== undefined)`) needs the game to pass that option.
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isIfStatement(at)) {
      const read = new Set();
      // Only names read off an identifier (`options.layers`), never `.length` on the value.
      const collect = (n) => {
        if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && optionLike(n.expression, at))
          read.add(n.name.text);
        ts.forEachChild(n, collect);
      };
      collect(at.expression);
      const passed = [...read].some((name) => calls(gameText, `\\b${regexSafe(name)}\\s*:`));
      if (!passed || !named(node, gameText)) return false;
      // Passing the option is enough when the guard only asks whether it is there. A guard that also
      // checks values (`authored.length > 1`, `scope !== COLOR`) is decided by the run stage.
      return presenceOnly(at.expression, at) ? true : "conditional";
    }
    if (ts.isFunctionLike(at)) break;
  }
  // An unguarded throw needs a call: `name(`, `new Class(`, or `.method(` on a class the game names.
  let fn;
  for (let at = node.parent; at && !fn; at = at.parent) if (ts.isFunctionLike(at)) fn = at;
  const cls = fn && ts.isClassLike(fn.parent) ? fn.parent.name?.text : undefined;
  if (fn && ts.isConstructorDeclaration(fn)) return !!cls && calls(gameText, `\\bnew\\s+${regexSafe(cls)}\\b`);
  const name = fn?.name && ts.isIdentifier(fn.name) ? fn.name.text : undefined;
  if (!name) return false;
  if (cls) return calls(gameText, `\\b${regexSafe(cls)}\\b`) && calls(gameText, `\\.${regexSafe(name)}\\s*\\(`);
  // The text match is a cheap filter; a game's own `get velocity()` or method of that name is not a call.
  return calls(gameText, `(?<![.\\w$])${regexSafe(name)}\\s*\\(`) && callsBare(gameText, name);
}

function presenceOnly(expr, at) {
  const K = ts.SyntaxKind;
  const option = (n) => ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && optionLike(n.expression, at);
  const nil = (n) => n.kind === K.NullKeyword || (ts.isIdentifier(n) && n.text === "undefined");
  if (ts.isParenthesizedExpression(expr)) return presenceOnly(expr.expression, at);
  if (ts.isPrefixUnaryExpression(expr) && expr.operator === K.ExclamationToken) return presenceOnly(expr.operand, at);
  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind;
    if (op === K.AmpersandAmpersandToken || op === K.BarBarToken)
      return presenceOnly(expr.left, at) && presenceOnly(expr.right, at);
    if ([K.EqualsEqualsEqualsToken, K.ExclamationEqualsEqualsToken, K.EqualsEqualsToken, K.ExclamationEqualsToken].includes(op))
      return (nil(expr.right) && option(expr.left)) || (nil(expr.left) && option(expr.right));
    return false;
  }
  return option(expr);
}

let parsed;
function callsBare(gameText, name) {
  if (parsed?.text !== gameText)
    parsed = { text: gameText, source: ts.createSourceFile("game.ts", gameText, ts.ScriptTarget.Latest, true) };
  let found = false;
  const visit = (n) => {
    if (found) return;
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name) found = true;
    else ts.forEachChild(n, visit);
  };
  visit(parsed.source);
  return found;
}

/**
 * The game text a runtime throw is matched against: the files `entry` reaches through relative
 * imports (type-only ones included), not every staged file. A stage rewrite that drops an import
 * leaves its file staged but unreachable, and its calls are not the game's.
 */
export function reachableGame(entry) {
  const seen = new Set();
  const texts = [];
  const visit = (file) => {
    if (seen.has(file) || !existsSync(file)) return;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    texts.push(text);
    for (const ref of ts.preProcessFile(text, true, true).importedFiles)
      if (ref.fileName.startsWith(".")) {
        const base = join(dirname(file), ref.fileName.replace(/\.(?:js|jsx|ts|tsx)$/u, ""));
        const found = [".ts", ".tsx", "/index.ts"].map((ext) => base + ext).find((f) => existsSync(f));
        if (found) visit(found);
      }
  };
  visit(entry);
  return texts.join("\n");
}
