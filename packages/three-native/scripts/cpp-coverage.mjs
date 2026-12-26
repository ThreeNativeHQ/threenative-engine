import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { parseArgs } from "node:util";
import * as T from "three";
import * as S from "three/tsl";
import * as W from "three/webgpu";
import ts from "typescript";
const { values: flags } = parseArgs({
  options: {
    registry: { type: "string" },
    out: { type: "string" },
    check: { type: "string" },
    strict: { type: "boolean" },
    details: { type: "boolean" },
  },
});
const require = createRequire(import.meta.url);
const tn = path.resolve(import.meta.dirname, "../../..").replaceAll("\\", "/");
const root = `${path.dirname(require.resolve("@types/three/package.json")).replaceAll("\\", "/")}/`;
const js = `${path.resolve(path.dirname(require.resolve("three")), "../examples/jsm").replaceAll("\\", "/")}/`;
const read = (p) => fs.readFileSync(p, "utf8");
const json = (p) => JSON.parse(read(`${tn}/packages/three-native/${p}.json`));
const reg = flags.registry ? JSON.parse(read(flags.registry)) : json("api/native-registry");
const catalog = json("api/catalog");
const cat = catalog.entries;
const installed = JSON.parse(read(`${js}../../package.json`)).version;
const types = JSON.parse(read(`${root}package.json`)).version;
if (installed !== catalog.reference.three || catalog.reference.types !== `@types/three@${types}`)
  throw Error("Three.js or type version differs from catalog");

const base = json("tests/compatibility/sweep-baseline");
const E = "packages/runtime-native/src/engine/";
const cpp = Object.create(null);
for (const f of fs
  .readdirSync(`${tn}/${E}`, { recursive: true })
  .filter((f) => /\.(h|cpp|hpp)$/.test(f))) {
  const lines = read(`${tn}/${E}${f}`).split("\n");
  lines.forEach((l, i) => {
    const m = l.match(/^\s*(?:class|struct)\s+(\w+)\b[^;]*\{/);
    if (m) {
      cpp[m[1]] ??= [];
      cpp[m[1]].push(`${f}:${i + 1}`);
    }
  });
}
// Runtime reflection misses instance fields. Merge the pinned declarations with
// own prototype names, keeping inherited members out of the direct denominator.
const lib = ["src/Three.d.ts", "src/Three.WebGPU.d.ts", "src/Three.TSL.d.ts"];
const mods = ["three", "three/webgpu", "three/tsl"];
const sets = [T, W, S];
const add = fs
  .readdirSync(`${root}examples/jsm`, { recursive: true })
  .filter((f) => f.endsWith(".d.ts") && f !== "Addons.d.ts")
  .map((f) => `examples/jsm/${f}`);
const p = ts.createProgram(
  [...lib, ...add].map((f) => root + f),
  {
    skipLibCheck: true,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ESNext,
  },
);
const c = p.getTypeChecker();
const out = [];
const members = [];
function registryEvidence(r, k, b) {
  const evidence = [];
  if (r && !k.startsWith("static")) {
    if (k === "constructor" && r.constructor === true) evidence.push("constructor");
    for (const a of ["methods", "getters", "setters", "members", "callbacks", "events"])
      if (Array.isArray(r[a]) && r[a].includes(b)) evidence.push(a);
    if (Object.hasOwn(r.fields || {}, b)) evidence.push("fields");
  }
  return evidence;
}
const norm = (s) => s.replace("three/examples/jsm/", "three/addons/");
for (const [i, f] of [...lib, ...add].entries()) {
  const src = p.getSourceFile(root + f);
  const mod = mods[i] || norm(`three/${f.replace(".d.ts", ".js")}`);
  const ns = sets[i];
  if (!src?.symbol && ns) throw Error(`Missing declaration module: ${f}`);
  const syms = new Map(src?.symbol ? c.getExportsOfModule(src.symbol).map((s) => [s.name, s]) : []);
  for (const n of new Set([...Object.keys(ns || {}), ...syms.keys()])) {
    let sym = syms.get(n);
    if (sym?.flags & ts.SymbolFlags.Alias) sym = c.getAliasedSymbol(sym);
    const ds = sym?.declarations || [];
    const d = ds[0];
    const name = n === "default" ? d?.name?.text || n : n;
    const x = ns?.[n];
    const type =
      ns && Object.hasOwn(ns, n)
        ? typeof x === "function"
          ? /^class\b/.test(String(x))
            ? "class"
            : "function"
          : "value"
        : ds.some(ts.isClassDeclaration)
          ? "declared class"
          : ds.some(ts.isInterfaceDeclaration)
            ? "interface"
            : ds.some(ts.isTypeAliasDeclaration)
              ? "type"
              : ds.some(ts.isFunctionDeclaration)
                ? "declared function"
                : "declaration";
    const catEntry =
      cat.find((e) => norm(e.source) === mod && e.name === name) ||
      (i < 2 ? cat.find((e) => mods.slice(0, 2).includes(e.source) && e.name === name) : null);
    const r =
      type === "class" || name === "MathUtils" || (i >= 3 && catEntry) ? reg.classes[name] : null;
    const status = (o) =>
      o?.status
        ? [o.status.kind, ...(o.status.gaps || []), o.status.diagnostic].filter(Boolean).join(" ")
        : "";
    const map = new Map();
    function push(k, b, sig = "", from = "types") {
      if (!b || b.startsWith("_")) return;
      const key = `${k} ${b}`;
      const prev = map.get(key);
      if (prev) {
        if (sig) prev[5] += ` | ${sig}`;
        return;
      }
      const evidence = registryEvidence(r, k, b);
      const ce = [...(catEntry?.methods || []), ...(catEntry?.fields || [])].find(
        (m) => m.name === b,
      );
      map.set(key, [mod, name, k, b, evidence.join(" "), sig, status(ce), from]);
    }
    for (const dec of ds)
      if (ts.isClassDeclaration(dec) || ts.isInterfaceDeclaration(dec))
        for (const m of dec.members) {
          if (
            m.modifiers?.some((v) =>
              [ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.ProtectedKeyword].includes(v.kind),
            ) ||
            (m.name && ts.isPrivateIdentifier(m.name))
          )
            continue;
          const k = ts.isConstructorDeclaration(m)
            ? "constructor"
            : ts.isMethodDeclaration(m) || ts.isMethodSignature(m)
              ? "method"
              : ts.isGetAccessorDeclaration(m) || ts.isSetAccessorDeclaration(m)
                ? "accessor"
                : "field";
          push(
            (m.modifiers?.some((v) => v.kind === ts.SyntaxKind.StaticKeyword) ? "static " : "") + k,
            m.name?.getText() || (k === "constructor" ? k : "[signature]"),
            m.getText().replace(/\s+/g, " "),
          );
        }
    if (type === "class")
      for (const [obj, prefix] of [
        [x.prototype, ""],
        [x, "static "],
      ])
        for (const [b, v] of Object.entries(Object.getOwnPropertyDescriptors(obj))) {
          if (["constructor", "length", "name", "prototype"].includes(b)) continue;
          if (![...map.values()].some((a) => a[3] === b && a[2].startsWith("static") === !!prefix))
            push(
              prefix +
                (typeof v.value === "function" ? "method" : v.get || v.set ? "accessor" : "field"),
              b,
              "",
              "runtime",
            );
        }
    if ((type === "class" || type === "declared class" || type === "interface") && sym && i < 2) {
      const known = new Set(
        [...map.values()].filter((a) => !a[2].startsWith("static")).map((a) => a[3]),
      );
      for (const prop of c.getPropertiesOfType(c.getDeclaredTypeOfSymbol(sym))) {
        const m = prop.declarations?.[0];
        if (
          !m ||
          known.has(prop.name) ||
          prop.name.startsWith("__") ||
          m.modifiers?.some((v) =>
            [ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.ProtectedKeyword].includes(v.kind),
          ) ||
          (m.name && ts.isPrivateIdentifier(m.name))
        )
          continue;
        const kind =
          ts.isMethodDeclaration(m) || ts.isMethodSignature(m)
            ? "method"
            : ts.isGetAccessorDeclaration(m) || ts.isSetAccessorDeclaration(m)
              ? "accessor"
              : "field";
        push(
          kind,
          prop.name,
          prop.declarations.map((q) => q.getText().replace(/\s+/g, " ")).join(" | "),
          `via ${m.parent.name?.getText() || "type"}`,
        );
      }
    }
    const hits = base.filter((a) => a.startsWith(`${name}.`)).length;
    out.push([
      mod,
      n,
      name,
      type,
      r ? "registry" : i < 2 && reg.constants.includes(n) ? "constant" : "",
      cpp[name]?.join(", ") || "",
      status(catEntry),
      map.size,
      [...map.values()].filter((a) => a[4]).length,
      hits,
      d?.getSourceFile().fileName.split("@types/three/").pop() || "",
    ]);
    members.push(...map.values());
  }
}
const adapters = Object.create(null);
for (const dir of [
  "packages/three-native/src",
  `${E}player`,
  "packages/runtime-native/src/adapters/v8",
]) {
  for (const f of fs
    .readdirSync(`${tn}/${dir}`, { recursive: true })
    .filter((f) => /\.(ts|m?js)$/.test(f))) {
    const path = `${dir}/${f}`;
    read(`${tn}/${path}`)
      .split("\n")
      .forEach((l, i) => {
        const m = l.match(
          /^(?!\s*(?:\/|\*|.*declare class))[^/]*?\bclass\s+([A-Z]\w+)\s*(?:extends|\{|<)/,
        );
        if (m) {
          adapters[m[1]] ??= [];
          adapters[m[1]].push(`${path}:${i + 1}`);
        }
      });
  }
}
// Discover addon exports without running browser modules in Node.
const jsfiles = fs.readdirSync(js, { recursive: true }).filter((f) => f.endsWith(".js"));
jsfiles.sort();
const jp = ts.createProgram(
  jsfiles.map((f) => js + f),
  {
    allowJs: true,
    noResolve: true,
    noLib: true,
    target: ts.ScriptTarget.ESNext,
  },
);
const jc = jp.getTypeChecker();
for (const file of jsfiles) {
  const src = jp.getSourceFile(js + file);
  const mod = `three/addons/${file}`;
  if (!src?.symbol) continue;
  for (const s of jc.getExportsOfModule(src.symbol)) {
    const row = out.find((a) => a[0] === mod && a[1] === s.name);
    if (row) {
      row[3] = row[3].startsWith("declared ")
        ? row[3].replace("declared ", "addon ")
        : "addon export";
      continue;
    }
    const d = s.flags & ts.SymbolFlags.Alias ? jc.getAliasedSymbol(s) : s;
    const dec = d.declarations?.[0];
    const name = s.name === "default" ? dec?.name?.text || s.name : s.name;
    out.push([
      mod,
      s.name,
      name,
      dec && ts.isClassDeclaration(dec) ? "addon class" : "addon export",
      "",
      "",
      "",
      0,
      0,
      0,
      "",
    ]);
    if (dec && ts.isClassDeclaration(dec))
      for (const m of dec.members) {
        const n = m.name?.getText();
        if (n && !n.startsWith("_") && !n.startsWith("#")) {
          members.push([
            mod,
            name,
            ts.isMethodDeclaration(m) ? "method" : "field",
            n,
            "",
            "",
            "",
            "JS syntax",
          ]);
          out.at(-1)[7]++;
        }
      }
  }
}
for (const row of out) row.push((adapters[row[2]] || []).join(", "));
// Evidence is a direct binding on the actual receiver. A catalog entry, a JS
// fallback or an identically named C++ type is never sufficient on its own.
const classes = new Map();
const groups = new Map();
const missing = [];
const covered = [];
// Runtime and declaration aliases can resolve to the same public route.
const seen = new Map();
function record(group, id, ok) {
  const route = `${group} ${id}`;
  if (seen.has(route)) {
    if (seen.get(route) !== ok) throw Error(`Conflicting evidence for ${route}`);
    return;
  }
  seen.set(route, ok);
  if (!groups.has(group)) groups.set(group, { covered: 0, total: 0 });
  const row = groups.get(group);
  row.total++;
  if (ok) row.covered++;
  (ok ? covered : missing).push(`${group} ${id}`);
}
for (const [mod, n, name, type, binding] of out) {
  if (type === "class") {
    if (classes.has(name)) continue;
    classes.set(name, mod);
    record(`${mod} classes`, name, binding === "registry");
  } else if (type === "value" || type === "function") {
    if (mod === "three/webgpu" && Object.hasOwn(T, n)) continue;
    record(`${mod} ${type}`, n, binding === "constant" || binding === "registry");
  } else if (type.startsWith("addon ") && mod !== "three/addons/Addons.js") {
    record("addon export paths", `${mod}#${n}`, binding === "registry");
  }
}
for (const [mod, name, kind, key, match, , , origin] of members) {
  if (classes.get(name) !== mod || origin.startsWith("via ")) continue;
  const evidence = match.split(" ");
  const ok =
    kind === "method"
      ? evidence.includes("methods") || evidence.includes("callbacks")
      : kind === "constructor"
        ? evidence.includes("constructor")
        : !!match;
  record(`${mod} ${kind}s`, `${name}.${key}`, ok);
}
if (
  !groups.get("three classes")?.total ||
  !groups.get("three methods")?.total ||
  !Object.keys(reg.classes).length
)
  throw Error("Empty API scan");
const tslNames = new Set(
  [...read(`${tn}/${E}abi/tsl_call.cpp`).matchAll(/\bname\s*==\s*"([\w]+)"/g)].map((m) => m[1]),
);
const tslCandidates = Object.keys(S).filter((k) => tslNames.has(k));
const sourceEvidence = out
  .filter((x) => x[3] === "class" || x[3] === "addon class")
  .map((x) => ({
    module: x[0],
    name: x[2],
    registry: x[4],
    cpp: x[5],
    catalog: x[6],
    adapter: x[11],
  }));
const core = [...groups]
  .filter(([k]) => k.startsWith("three "))
  .reduce(
    (a, [, v]) => ({
      covered: a.covered + v.covered,
      total: a.total + v.total,
    }),
    { covered: 0, total: 0 },
  );
const sweepMembers = new Set(base.map((item) => item.match(/^[\w$]+\.[\w$]+/)?.[0]));
const priorities = missing.filter((id) => sweepMembers.has(id.split(" ").at(-1)));
const report = {
  priorities,
  core,
  sourceEvidence,
  memberColumns: [
    "module",
    "class",
    "kind",
    "member",
    "registry",
    "signature",
    "catalog",
    "origin",
  ],
  members: flags.details ? members : undefined,
  tslCandidates,
  revision: T.REVISION,
  registry: flags.registry || "api/native-registry.json",
  rates: Object.fromEntries(groups),
  missing: missing.sort(),
  covered: covered.sort(),
  baselineCases: base,
};
console.log(`Three.js r${T.REVISION} | direct native registry coverage | ${report.registry}`);
console.log(
  "Core direct bindings",
  `${core.covered}/${core.total}`,
  `${((100 * core.covered) / core.total).toFixed(2)}%`,
);
console.log(
  "TSL literal C++ dispatch candidates (separate from registry)",
  `${tslCandidates.length}/${Object.keys(S).length}`,
);
for (const [k, v] of groups)
  console.log(
    k.padEnd(32),
    String(`${v.covered}/${v.total}`).padStart(11),
    `${((100 * v.covered) / v.total).toFixed(2)}%`,
  );
console.log(
  `Missing core class bindings\n${missing
    .filter((s) => s.startsWith("three classes "))
    .map((s) => s.slice(14))
    .join(", ")}`,
);
console.log(
  `${base.length} saved sweep cases. No live behavior test. Static members have no dedicated registry channel.`,
);

console.log("Missing bindings also listed in the saved sweep:", priorities.length);
for (const id of priorities.slice(0, 10)) console.log("  ", id);
if (flags.check) {
  const previous = JSON.parse(read(flags.check));
  if (
    previous.revision !== T.REVISION ||
    !Array.isArray(previous.missing) ||
    !previous.covered?.length
  )
    throw Error("Invalid or different Three.js revision in baseline");
  // CI runs the same scanner on both registries. Pin the independently recorded
  // 7,084 r188 IDs so a scanner omission cannot erase a route from both reports.
  const inventory = [...previous.covered, ...previous.missing].sort();
  const fingerprint = createHash("sha256").update(JSON.stringify(inventory)).digest("hex");
  if (fingerprint !== "438ef7d1e2cb41fc290ba81d7dd6ac35f73b0669dbb7540ca0e4a904279a2ce6")
    throw Error("Pinned inventory differs from the base report. Review the upstream API delta.");
  const known = new Set(previous.missing);
  const now = new Set(covered);
  const currentMissing = new Set(missing);
  const changes = new Set([
    ...previous.covered.filter((id) => !now.has(id)),
    ...previous.missing
      .filter((id) => !now.has(id) && !currentMissing.has(id))
      .map((id) => `Removed from inventory: ${id}`),
    ...missing.filter((id) => !known.has(id)),
  ]);

  if (changes.size) {
    console.error("Lost bindings or new gaps:", ...changes);
    process.exitCode = 1;
  }
}
if (flags.out) {
  if (flags.check && path.resolve(flags.out) === path.resolve(flags.check))
    throw Error("Choose a different report output from the baseline");
  fs.writeFileSync(flags.out, `${JSON.stringify(report, null, 2)}\n`);
}
if (flags.strict && missing.length) {
  console.error(`Unmapped direct bindings: ${missing.length}`);
  process.exitCode = 1;
}
