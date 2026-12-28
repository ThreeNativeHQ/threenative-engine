#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { tsImport } from "tsx/esm/api";
import { finishCatalog, scriptwCatalog } from "./catalog.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const runtimeNative = resolve(here, "../..");
const repo = resolve(runtimeNative, "../..");
const nativeRegistryPath = join(repo, "packages/three-native/api/native-registry.json");
const baseCatalogPath = join(repo, "packages/three-native/api/catalog.json");
const threeDir = join(repo, "packages/core/node_modules/three");
const defaultScriptwSrc = process.env.SCRIPTW_SRC ?? join(homedir(), ".cache/scriptw-spike/src");
const defaultDumpBin =
  process.env.TN_NATIVE_REGISTRY_DUMP ?? join(runtimeNative, "build/tn-engine-ui/tn-native-engine-registry-dump");
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function parseArgs(argv) {
  const args = new Set(argv);
  return {
    json: args.has("--json"),
    strict: args.has("--strict"),
    noNativeDump: args.has("--no-native-dump"),
    noLayer5: args.has("--no-layer5"),
  };
}

function loadCppRegistry(noNativeDump) {
  if (!noNativeDump && existsSync(defaultDumpBin)) {
    const raw = execFileSync(defaultDumpBin, [], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return { source: defaultDumpBin, data: JSON.parse(raw) };
  }
  const raw = readFileSync(nativeRegistryPath, "utf8");
  return { source: nativeRegistryPath, data: JSON.parse(raw) };
}

function balancedCallArgs(source, openParenIndex) {
  const args = [];
  let depth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let argStart = openParenIndex + 1;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = openParenIndex; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "(") {
      if (depth === 0) argStart = i + 1;
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth === 0) {
        const tail = source.slice(argStart, i).trim();
        if (tail) args.push(tail);
        return { args, end: i };
      }
    } else if (ch === "{") {
      braceDepth++;
    } else if (ch === "}") {
      braceDepth--;
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]") {
      bracketDepth--;
    } else if (ch === "," && depth === 1 && braceDepth === 0 && bracketDepth === 0) {
      args.push(source.slice(argStart, i).trim());
      argStart = i + 1;
    }
  }
  return { args, end: source.length };
}

export function parseCanvasCpp(canvasCppPath = join(here, "canvas.cpp")) {
  const src = readFileSync(canvasCppPath, "utf8");
  const classes = {};
  const ensure = (name) => {
    if (!classes[name]) classes[name] = { constructor: false, getters: new Set(), setters: new Set(), methods: new Set() };
    return classes[name];
  };
  let activeClasses = [];
  const varToClasses = new Map();
  // Walk bindCanvas statements sequentially
  for (const rawLine of src.split("\n")) {
    const line = rawLine.trim();
    const loopMatch = /^for\s*\(\s*const\s+char\s*\*\s*(\w+)\s*:\s*\{([^}]+)\}/.exec(line);
    if (loopMatch) {
      activeClasses = [...loopMatch[2].matchAll(/"([^"]+)"/g)].map((m) => ensure(m[1]));
      continue;
    }
    const aliasMatch = /(?:auto&\s+)?(\w+)\s*=\s*classes(?:\[([^\]]+)\]|\.at\(([^)]+)\))/.exec(line);
    if (aliasMatch) {
      const v = aliasMatch[1];
      const key = (aliasMatch[2] ?? aliasMatch[3] ?? "").trim();
      if (key.startsWith('"') && key.endsWith('"')) {
        const cls = ensure(key.slice(1, -1));
        varToClasses.set(v, [cls]);
        activeClasses = [];
      } else if (activeClasses.length > 0) {
        varToClasses.set(v, [...activeClasses]);
      }
      continue;
    }
    const ctorMatch = /(\w+)\.ctor\s*=/.exec(line);
    if (ctorMatch) {
      for (const cls of varToClasses.get(ctorMatch[1]) ?? []) cls.constructor = true;
    }
    for (const slotMatch of line.matchAll(
      /(?:classes(?:\["([^"]+)"\]|\.at\("([^"]+)"\))|(\w+))\.(getters|setters|methods)\["([^"]+)"\]\s*=/g,
    )) {
      const className = slotMatch[1] ?? slotMatch[2];
      const targets = className ? [ensure(className)] : varToClasses.get(slotMatch[3]) ?? [];
      const kind = slotMatch[4];
      const name = slotMatch[5];
      for (const cls of targets) cls[kind].add(name);
    }
    const propMatch = /\bproperty\(\s*(\w+)\s*,\s*"([^"]+)"/.exec(line);
    if (propMatch) {
      const targets = varToClasses.get(propMatch[1]) ?? [];
      for (const cls of targets) {
        cls.getters.add(propMatch[2]);
        // property() without readonly binds setter and getter; propertyReadonly is separate if used
        if (!/Readonly/.test(line)) cls.setters.add(propMatch[2]);
      }
    }
    const readonlyMatch = /\bpropertyReadonly\(\s*(\w+)\s*,\s*"([^"]+)"/.exec(line);
    if (readonlyMatch) {
      const targets = varToClasses.get(readonlyMatch[1]) ?? [];
      for (const cls of targets) cls.getters.add(readonlyMatch[2]);
    }
  }
  return classes;
}

async function parseCanvasMjs(scriptwSrc) {
  const file = join(scriptwSrc, "scripts/bindings/canvas.mjs");
  if (!existsSync(file)) return null;
  const mod = await import(pathToFileURL(file).href);
  const rawEntries = typeof mod.canvasEntries === "function" ? mod.canvasEntries("engine") : mod.canvasEntries;
  const entries = Array.isArray(rawEntries) ? rawEntries : [];
  const classes = {};
  for (const entry of entries) {
    const getters = new Set();
    const setters = new Set();
    const methods = new Set();
    for (const f of entry.fields ?? []) {
      getters.add(f.name);
      if (f.mutable) setters.add(f.name);
    }
    for (const m of entry.methods ?? []) methods.add(m.name);
    classes[entry.name] = {
      constructor: Boolean((entry.constructors ?? []).length),
      getters,
      setters,
      methods,
    };
  }
  return classes;
}

function buildPatchedCatalogSummary(baseCatalog) {
  const out = mkdtempSync(join(tmpdir(), "tn-audit-cat-"));
  try {
    const patchedPath = scriptwCatalog(out, threeDir);
    const patched = JSON.parse(readFileSync(patchedPath, "utf8"));
    return {
      entries: Array.isArray(patched) ? patched : (patched.entries ?? []),
      baseEntries: Array.isArray(baseCatalog) ? baseCatalog : (baseCatalog.entries ?? []),
    };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

function resolveNameTables(source) {
  const tables = new Map();
  const sf = ts.createSourceFile("bindings.ts", source, ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "names" &&
      node.arguments.length >= 1 &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      const list = node.arguments[0].text.split("\0");
      if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
        tables.set(node.parent.name.text, list);
      } else {
        tables.set("__default", list);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return tables;
}

export function parseGeneratedBindings(bindingsSource, globalsSource) {
  const result = { classes: {}, filesParsed: 1 };
  for (const [label, src] of [
    ["bindings.ts", bindingsSource],
    ...(globalsSource ? [["globals.ts", globalsSource]] : []),
  ]) {
    if (label !== "bindings.ts") result.filesParsed++;
    const sf = ts.createSourceFile(label, src, ts.ScriptTarget.Latest, true);
    const tables = resolveNameTables(src);
    const ensure = (name) => {
      if (!result.classes[name]) {
        result.classes[name] = {
          extends: null,
          constructs: [],
          gets: [],
          sets: [],
          invokes: [],
        };
      }
      return result.classes[name];
    };

    const resolveKeyExpr = (expr) => {
      if (!expr) return null;
      if (ts.isStringLiteralLike(expr)) return expr.text;
      if (ts.isNumericLiteral(expr)) {
        const tbl = tables.size === 1 ? [...tables.values()][0] : tables.get("__default");
        if (tbl) return tbl[Number(expr.text)] ?? `#${expr.text}`;
        return `#${expr.text}`;
      }
      if (ts.isElementAccessExpression(expr) && ts.isIdentifier(expr.expression) && expr.argumentExpression) {
        const tbl = tables.get(expr.expression.text);
        if (tbl && ts.isNumericLiteral(expr.argumentExpression)) {
          return tbl[Number(expr.argumentExpression.text)] ?? null;
        }
      }
      if (ts.isIdentifier(expr)) {
        const tbl = tables.get(expr.text);
        if (tbl && tbl.length === 1) return tbl[0];
        return expr.text;
      }
      return null;
    };

    function walkClassMember(clsInfo, node, memberCtx) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const fn = node.expression.text;
        const args = node.arguments;
        if (fn === "construct" && args.length >= 1) {
          const key = resolveKeyExpr(args[0]);
          if (key) clsInfo.constructs.push({ key, at: memberCtx });
        } else if ((fn === "get" || fn === "getNumber") && args.length >= 2) {
          const target = args[0].getText(sf);
          if (target === "this.handle") {
            const key = resolveKeyExpr(args[1]);
            if (key && !key.startsWith("#")) clsInfo.gets.push({ key, at: memberCtx, numeric: fn === "getNumber" });
          }
        } else if ((fn === "set" || fn === "setNumber") && args.length >= 2) {
          const target = args[0].getText(sf);
          if (target === "this.handle") {
            const key = resolveKeyExpr(args[1]);
            if (key && !key.startsWith("#")) clsInfo.sets.push({ key, at: memberCtx, numeric: fn === "setNumber" });
          }
        } else if (fn === "invoke" && args.length >= 2) {
          const target = args[0].getText(sf);
          if (target === "this.handle") {
            const key = resolveKeyExpr(args[1]);
            if (key && !key.startsWith("#")) clsInfo.invokes.push({ key, at: memberCtx });
          }
        } else if (
          fn === "memberNumbers" &&
          args.length >= 3 &&
          args[0].getText(sf) === "this.handle" &&
          ts.isNumericLiteral(args[1]) &&
          ts.isNumericLiteral(args[2])
        ) {
          const tbl = tables.size === 1 ? [...tables.values()][0] : tables.get("__default");
          if (tbl) {
            const start = Number(args[1].text);
            const count = Number(args[2].text);
            for (let i = 0; i < count; i++) {
              const key = tbl[start + i];
              if (key === undefined) continue;
              clsInfo.gets.push({ key, at: memberCtx, numeric: true });
              clsInfo.sets.push({ key, at: memberCtx, numeric: true });
            }
            const startKey = tbl[start];
            if (typeof startKey === "string") {
              const dot = startKey.indexOf(".");
              if (dot >= 0) {
                const prefix = startKey.slice(0, dot + 1);
                const orderKey = tbl[start + count];
                if (orderKey === `${prefix}order`) {
                  clsInfo.gets.push({ key: orderKey, at: memberCtx, numeric: false });
                  clsInfo.sets.push({ key: orderKey, at: memberCtx, numeric: false });
                }
              }
            }
          }
        } else if (fn === "arrayNumbers" && args.length >= 2 && args[0].getText(sf) === "this.handle") {
          const key = resolveKeyExpr(args[1]);
          if (key && !key.startsWith("#")) {
            clsInfo.gets.push({ key, at: memberCtx, numeric: true });
            clsInfo.sets.push({ key, at: memberCtx, numeric: true });
          }
        }
      }
      ts.forEachChild(node, (child) => walkClassMember(clsInfo, child, memberCtx));
    }

    for (const stmt of sf.statements) {
      if (ts.isClassDeclaration(stmt) && stmt.name) {
        const clsName = stmt.name.text;
        const info = ensure(clsName);
        if (stmt.heritageClauses) {
          for (const h of stmt.heritageClauses) {
            if (h.token === ts.SyntaxKind.ExtendsKeyword && h.types[0]) {
              info.extends = h.types[0].expression.getText(sf);
            }
          }
        }
        for (const member of stmt.members) {
          const mName =
            ts.isConstructorDeclaration(member)
              ? "constructor"
              : member.name
                ? member.name.getText(sf)
                : "<computed>";
          walkClassMember(info, member, `${clsName}.${mName}`);
        }
      } else if (ts.isFunctionDeclaration(stmt) && stmt.name?.text.startsWith("make")) {
        const clsName = stmt.name.text.slice(4);
        const info = ensure(clsName);
        walkClassMember(info, stmt, stmt.name.text);
      }
    }
  }
  return result;
}

async function generateFullScriptwBindings(scriptwSrc, patchedEntries) {
  const generatePath = join(scriptwSrc, "scripts/bindings/generate.mjs");
  if (!existsSync(generatePath)) return null;
  const out = mkdtempSync(join(tmpdir(), "tn-audit-gen-"));
  try {
    const threeMod = await import(pathToFileURL(join(threeDir, "build/three.module.js")).href);
    const runtimeThreeExports = new Set(Object.keys(threeMod));
    const webgpuMod = await import(pathToFileURL(join(threeDir, "build/three.webgpu.js")).href);
    const runtimeWebgpuExports = new Set(Object.keys(webgpuMod));
    const pascalEntries = patchedEntries.filter((e) => {
      if (e.status && e.status.kind !== "supported") return false;
      if (e.kind === "enum" || e.kind === "type" || e.kind === "interface") return false;
      return /^[A-Z][A-Za-z0-9_]*$/.test(e.name);
    });
    const threeNames = new Set();
    for (const e of pascalEntries) {
      if (
        (!e.specifier || e.specifier === "three") &&
        (runtimeThreeExports.has(e.name) || e.name === "RoundedBoxGeometry" || e.name === "SkeletonUtils")
      ) {
        threeNames.add(e.name);
      }
    }
    const webgpuNames = new Set();
    for (const e of pascalEntries) {
      if (
        (!e.specifier || e.specifier === "three/webgpu") &&
        runtimeWebgpuExports.has(e.name) &&
        !threeNames.has(e.name)
      ) {
        webgpuNames.add(e.name);
      }
    }
    const threeList = [...threeNames];
    const webgpuList = [...webgpuNames];
    const allNames = [...threeList, ...webgpuList];

    const entry = join(out, "probe-entry.ts");
    const lines = [
      ...(threeList.length ? [`import { ${threeList.join(", ")} } from "three";`] : []),
      ...(webgpuList.length ? [`import { ${webgpuList.join(", ")} } from "three/webgpu";`] : []),
      `export function _touch(): unknown[] {`,
      `  const c = document.createElement("canvas");`,
      `  const o = new OffscreenCanvas(4, 4);`,
      `  const p = new Path();`,
      `  const sh = new Shape();`,
      `  const sc = new SplineCurve([]);`,
      `  const lg = new LatheGeometry([]);`,
      `  const cr = new CatmullRomCurve3([]);`,
      `  const eg = new ExtrudeGeometry(sh);`,
      `  const rt = new RenderTarget(4, 4);`,
      `  const dt = new DataTexture(new Uint8Array(4), 1, 1);`,
      `  const m1 = new MeshBasicMaterial();`,
      `  const m2 = new MeshStandardMaterial();`,
      `  const m3 = new MeshPhysicalMaterial();`,
      `  const iba = new InstancedBufferAttribute(new Float32Array(4), 1);`,
      `  const mesh = new Mesh(new BoxGeometry(), m2);`,
      `  return [c.getContext("2d"), o.getContext("2d"), p, sh, sc, lg, cr, eg, rt, dt, m1, m2, m3, iba, mesh, mesh.geometry.groups, new DirectionalLight().shadow, new PointLight().shadow, new SpotLight().shadow, ${allNames.join(", ")}];`,
      `}`,
    ];
    writeFileSync(entry, lines.join("\n"));
    const supportPath = join(out, "support.ts");
    const threeMathPath = join(scriptwSrc, "scripts/bindings/three-math.mjs");
    if (existsSync(threeMathPath)) {
      execFileSync(process.execPath, [threeMathPath, threeDir, supportPath], { stdio: "pipe" });
    } else {
      writeFileSync(supportPath, readFileSync(join(here, "catalog-support.ts"), "utf8"));
    }
    const catPath = scriptwCatalog(out, threeDir);
    const { addTsl } = await tsImport("./tsl.mjs", import.meta.url);
    const ffiObj = { functions: [] };
    addTsl(out, ffiObj, entry);
    const tslParts = readFileSync(join(out, "tsl-parts.ts"), "utf8");
    const mipSetters = Array.from(
      { length: 16 },
      (_, i) => `if (level === ${i}) set(this.handle, "mipmaps." + ${i} + ".data");`,
    ).join("\n        else ");
    writeFileSync(join(out, "parts.ts"), tslParts.replace("/* mip level setters */", mipSetters));
    const cfg = JSON.parse(readFileSync(join(here, "bindings.json"), "utf8"));
    cfg.catalog = catPath;
    cfg.engine.header = join(runtimeNative, "include/threenative/abi/tn_abi.h");
    cfg.engine.numbered = true;
    cfg.parts = join(out, "parts.ts");
    cfg.support = supportPath;
    cfg.ffi = join(out, "engine.ffi.json");
    const typesDir = existsSync(join(repo, "packages/core/node_modules/@types/three"))
      ? join(repo, "packages/core/node_modules/@types/three")
      : join(repo, "node_modules/@types/three");
    cfg.declarations = typesDir;
    writeFileSync(cfg.ffi, JSON.stringify(ffiObj));
    writeFileSync(join(out, "bindings.json"), JSON.stringify(cfg));
    execFileSync(process.execPath, [generatePath, join(out, "bindings.json"), "--entry", entry, "--out", join(out, "gen")], {
      encoding: "utf8",
      stdio: "pipe",
    });
    const genDir = join(out, "gen");
    finishCatalog(genDir);
    return {
      probedClasses: threeNames.size + webgpuNames.size,
      bindings: readFileSync(join(genDir, "bindings.ts"), "utf8"),
      globals: existsSync(join(genDir, "globals.ts")) ? readFileSync(join(genDir, "globals.ts"), "utf8") : "",
      threeDts: existsSync(join(genDir, "three.d.ts")) ? readFileSync(join(genDir, "three.d.ts"), "utf8") : "",
      partsText: readFileSync(cfg.parts, "utf8"),
      supportText: readFileSync(supportPath, "utf8"),
    };
  } catch (err) {
    return { error: err instanceof Error ? (err.stderr ? `${err.message}\n${err.stderr}` : err.message) : String(err) };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

function parsePartsTsCalls(input = join(here, "parts.ts")) {
  const src = typeof input === "string" ? readFileSync(input, "utf8") : input.source;
  const sf = ts.createSourceFile("parts.ts", src, ts.ScriptTarget.Latest, true);
  const perClass = {};
  const ensure = (cls) => {
    if (!perClass[cls]) perClass[cls] = { gets: [], sets: [], invokes: [] };
    return perClass[cls];
  };
  for (const stmt of sf.statements) {
    if (!ts.isClassDeclaration(stmt) || !stmt.name) continue;
    const cls = stmt.name.text;
    const rec = ensure(cls);
    for (const member of stmt.members) {
      const mName = member.name ? member.name.getText(sf) : "constructor";
      const visit = (n) => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.arguments.length >= 2) {
          const fn = n.expression.text;
          const arg0 = n.arguments[0].getText(sf);
          const arg1 = n.arguments[1];
          // Only attribute calls on `this.handle` (not child handles like Bone/KeyframeTrack handles)
          if (arg0 === "this.handle" && ts.isStringLiteralLike(arg1)) {
            if (fn === "get" || fn === "getNumber") rec.gets.push({ key: arg1.text, at: `${cls}.${mName}` });
            else if (fn === "set" || fn === "setNumber") rec.sets.push({ key: arg1.text, at: `${cls}.${mName}` });
            else if (fn === "invoke") rec.invokes.push({ key: arg1.text, at: `${cls}.${mName}` });
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(member);
    }
  }
  return perClass;
}

async function auditLayer1(cppReg, scriptwSrc) {
  const cppClasses = structuredClone(cppReg.classes ?? {});
  const cppConstants = new Set(cppReg.constants ?? []);
  const baseCatalog = JSON.parse(readFileSync(baseCatalogPath, "utf8"));
  const { entries: patchedEntries, baseEntries } = buildPatchedCatalogSummary(baseCatalog);
  const canvasCpp = parseCanvasCpp();
  // Merge canvas.cpp additions onto existing C++ engine classes (e.g. Texture.image.data, Data3DTexture)
  for (const [clsName, bound] of Object.entries(canvasCpp)) {
    const target = cppClasses[clsName];
    if (!target) continue;
    target.getters = [...new Set([...(target.getters ?? []), ...bound.getters])];
    target.setters = [...new Set([...(target.setters ?? []), ...bound.setters])];
    target.methods = [...new Set([...(target.methods ?? []), ...bound.methods])];
  }
  const canvasMjs = await parseCanvasMjs(scriptwSrc);

  const byName = new Map(patchedEntries.map((e) => [e.name, e]));
  const baseMap = new Map(baseEntries.map((e) => [e.name, e]));
  const inheritsChain = (clsName) => {
    const chain = [];
    const seen = new Set();
    let cur = clsName;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      chain.push(cur);
      cur = byName.get(cur)?.extends ?? baseMap.get(cur)?.extends ?? null;
    }
    return chain;
  };
  const isObject3DSubclass = (clsName) => inheritsChain(clsName).includes("Object3D");
  const isMaterialSubclass = (clsName) => inheritsChain(clsName).includes("Material");

  const runtimeCrashTraps = []; // 1A
  const downcastAndNullTraps = []; // 1C

  const concreteSubclassesOf = (clsName) => {
    const subs = [];
    for (const candidate of Object.keys(cppClasses)) {
      if (candidate !== clsName && inheritsChain(candidate).includes(clsName)) {
        subs.push(candidate);
      }
    }
    return subs;
  };

  // Canvas2D check: canvas.mjs vs canvas.cpp
  if (canvasMjs) {
    for (const [clsName, spec] of Object.entries(canvasMjs)) {
      const bound = canvasCpp[clsName];
      if (!bound) {
        runtimeCrashTraps.push({ kind: "canvas_class_missing", class: clsName, source: "canvas.mjs -> canvas.cpp" });
        continue;
      }
      if (spec.constructor && !bound.constructor) {
        runtimeCrashTraps.push({ kind: "canvas_ctor_missing", class: clsName, source: "canvas.mjs -> canvas.cpp" });
      }
      for (const g of spec.getters) {
        if (!bound.getters.has(g)) {
          runtimeCrashTraps.push({ kind: "canvas_getter_missing", class: clsName, member: g, source: "canvas.mjs -> canvas.cpp" });
        }
      }
      for (const s of spec.setters) {
        if (!bound.setters.has(s)) {
          runtimeCrashTraps.push({ kind: "canvas_setter_missing", class: clsName, member: s, source: "canvas.mjs -> canvas.cpp" });
        }
      }
      for (const m of spec.methods) {
        if (!bound.methods.has(m)) {
          runtimeCrashTraps.push({ kind: "canvas_method_missing", class: clsName, member: m, source: "canvas.mjs -> canvas.cpp" });
        }
      }
    }
  } else {
    const ctxCpp = canvasCpp.CanvasRenderingContext2D;
    for (const p of ["shadowColor", "shadowBlur", "shadowOffsetX", "shadowOffsetY"]) {
      if (!ctxCpp?.getters.has(p) || !ctxCpp?.setters.has(p)) {
        runtimeCrashTraps.push({ kind: "canvas_prop_missing", class: "CanvasRenderingContext2D", member: p, source: "offline-known -> canvas.cpp" });
      }
    }
    if (!ctxCpp?.methods.has("drawImage")) {
      runtimeCrashTraps.push({ kind: "canvas_method_missing", class: "CanvasRenderingContext2D", member: "drawImage", source: "offline-known -> canvas.cpp" });
    }
  }

  const generated = await generateFullScriptwBindings(scriptwSrc, patchedEntries);
  const parsedBindings = generated && !generated.error ? parseGeneratedBindings(generated.bindings, generated.globals) : null;
  const partsCalls = parsePartsTsCalls(generated?.partsText ? { source: generated.partsText } : undefined);

  // Check parts.ts `this.handle` ABI calls against C++ registry
  for (const [cls, calls] of Object.entries(partsCalls)) {
    const cpp = cppClasses[cls] ?? canvasCpp[cls];
    const subs = concreteSubclassesOf(cls);
    const listFor = (target, kind) =>
      kind === "get"
        ? [...(target.getters ?? []), ...(target.members ?? [])]
        : kind === "set"
          ? [...(target.setters ?? []), ...(target.members ?? [])]
          : [...(target.methods ?? [])];
    const checkCall = (kind, call) => {
      if (call.key === "mipLevel" || /^\d+$/.test(call.key)) return;
      if (cpp) {
        const list = listFor(cpp, kind);
        if (!list.includes(call.key)) {
          runtimeCrashTraps.push({ kind: `parts_${kind}_missing`, class: cls, member: call.key, at: call.at });
        }
      } else if (subs.length > 0) {
        const missingSubs = subs.filter((s) => !listFor(cppClasses[s], kind).includes(call.key));
        if (missingSubs.length > 0) {
          runtimeCrashTraps.push({ kind: `parts_inherited_${kind}_missing`, class: cls, member: call.key, at: call.at, missingOnSubclasses: missingSubs });
        }
      }
    };
    for (const g of calls.gets) checkCall("get", g);
    for (const s of calls.sets) checkCall("set", s);
    for (const inv of calls.invokes) checkCall("invoke", inv);
  }

  // Check generated bindings.ts (when available) AND catalog.mjs Material field patches (always)
  const extractTypes = (expr) => [...expr.matchAll(/type\s*===\s*["']([^"']+)["']/g)].map((x) => x[1]);
  const parseMatAllowlists = (bindingsText) => {
    const allow = {};
    const mapBody = /function __matSupportsMap\([^)]*\)\s*:\s*boolean\s*\{([\s\S]*?)\n\}/.exec(bindingsText)?.[1];
    if (mapBody) {
      for (const slot of ["map", "normalMap"]) {
        const m = new RegExp(`if\\s*\\(slot\\s*===\\s*["']${slot}["']\\)\\s*return\\s+([^;]+);`).exec(mapBody);
        if (m) allow[slot] = extractTypes(m[1]);
      }
      const retElse = /\n\s*return\s+([^;\n]+);\s*$/m.exec(mapBody);
      const restTypes = retElse ? extractTypes(retElse[1]) : [];
      for (const slot of ["roughnessMap", "metalnessMap", "aoMap", "emissiveMap"]) allow[slot] = restTypes;
    }
    const propBody = /function __matSupportsProp\([^)]*\)\s*:\s*boolean\s*\{([\s\S]*?)\n\}/.exec(bindingsText)?.[1];
    if (propBody) {
      for (const line of propBody.split("\n")) {
        const ifMatch = /^\s*if\s*\(([^)]+)\)\s*return\s+([^;]+);/.exec(line);
        if (ifMatch) {
          const types = extractTypes(ifMatch[2]);
          for (const pm of ifMatch[1].matchAll(/prop\s*===\s*["']([^"']+)["']/g)) {
            allow[pm[1]] = types;
          }
        }
      }
      const retElse = /\n\s*return\s+([^;\n]+);\s*$/m.exec(propBody);
      const restTypes = retElse ? extractTypes(retElse[1]) : [];
      for (const prop of ["metalness", "roughness", "envMap", "envMapIntensity"]) {
        if (!allow[prop]) allow[prop] = restTypes;
      }
    }
    return Object.keys(allow).length > 0 ? allow : null;
  };
  const matSlotAllowlists = generated?.bindings ? parseMatAllowlists(generated.bindings) : null;
  const bindingsMaterialBody = generated?.bindings
    ? /export class Material extends [\s\S]*?\n\}\n/.exec(generated.bindings)?.[0] ?? ""
    : "";

  if (parsedBindings) {
    for (const [cls, info] of Object.entries(parsedBindings.classes)) {
      const targetCpp = cppClasses[cls] ?? canvasCpp[cls];
      const subs = targetCpp ? [] : concreteSubclassesOf(cls);
      const isCanvas = Boolean(canvasCpp[cls]);
      const checkGenerated = (kind, entry) => {
        const k = entry.key;
        if (!k || k === "mipLevel") return;
        if (kind === "construct") {
          const ctorTarget = cppClasses[k] ?? canvasCpp[k];
          if (!ctorTarget || !ctorTarget.constructor) {
            runtimeCrashTraps.push({
              kind: canvasCpp[k] ? "canvas_generated_construct_missing" : "cpp_generated_construct_missing",
              class: k,
              member: "(constructor)",
              at: entry.at,
            });
          }
          return;
        }
        const baseProp = k.includes(".") ? k.slice(0, k.indexOf(".")) : k;
        if (
          cls === "Material" &&
          (kind === "get" || kind === "set") &&
          matSlotAllowlists?.[baseProp] &&
          new RegExp(`__matSupports(?:Map|Prop)\\(this\\.type,\\s*["']${escapeRe(baseProp)}["']\\)`).test(bindingsMaterialBody)
        ) {
          const allowed = matSlotAllowlists[baseProp].filter((t) => cppClasses[t]);
          const missingAllowed = allowed.filter((s) => {
            const sc = cppClasses[s];
            const list =
              kind === "get"
                ? [...(sc.getters ?? []), ...(sc.members ?? [])]
                : [...(sc.setters ?? []), ...(sc.members ?? [])];
            return !list.includes(k);
          });
          if (missingAllowed.length > 0) {
            runtimeCrashTraps.push({
              kind: `cpp_generated_inherited_${kind}_missing`,
              class: cls,
              member: k,
              at: entry.at,
              missingOnSubclasses: missingAllowed,
            });
          }
          return;
        }
        if (targetCpp) {
          const has =
            kind === "get"
              ? (targetCpp.getters instanceof Set ? targetCpp.getters.has(k) : (targetCpp.getters ?? []).includes(k) || (targetCpp.members ?? []).includes(k))
              : kind === "set"
                ? (targetCpp.setters instanceof Set ? targetCpp.setters.has(k) : (targetCpp.setters ?? []).includes(k) || (targetCpp.members ?? []).includes(k))
                : (targetCpp.methods instanceof Set ? targetCpp.methods.has(k) : (targetCpp.methods ?? []).includes(k));
          if (!has) {
            runtimeCrashTraps.push({
              kind: isCanvas ? `canvas_generated_${kind}_missing` : `cpp_generated_${kind}_missing`,
              class: cls,
              member: k,
              at: entry.at,
            });
          }
        } else if (subs.length > 0) {
          const missingSubs = subs.filter((s) => {
            const sc = cppClasses[s];
            const list =
              kind === "get"
                ? [...(sc.getters ?? []), ...(sc.members ?? [])]
                : kind === "set"
                  ? [...(sc.setters ?? []), ...(sc.members ?? [])]
                  : (sc.methods ?? []);
            return !list.includes(k);
          });
          if (missingSubs.length > 0) {
            runtimeCrashTraps.push({
              kind: `cpp_generated_inherited_${kind}_missing`,
              class: cls,
              member: k,
              at: entry.at,
              missingOnSubclasses: missingSubs,
            });
          }
        }
      };
      for (const c of info.constructs) checkGenerated("construct", c);
      for (const g of info.gets) checkGenerated("get", g);
      for (const s of info.sets) checkGenerated("set", s);
      for (const inv of info.invokes) checkGenerated("invoke", inv);
    }
  }

  // Check catalog.mjs Material field additions against C++ Material subclasses unless explicitly guarded in parts/finishCatalog.
  // The per-type guards live in the generated bindings, so without a scriptw checkout a gap here is undecidable, not a trap
  // (`layer1_generatedOk` is false then). A checkout whose generator fails still reports every gap.
  const matEntry = byName.get("Material");
  const baseMat = baseMap.get("Material");
  const matSubs = concreteSubclassesOf("Material");
  const catalogSrc = readFileSync(join(here, "catalog.mjs"), "utf8");
  const partsSrc = readFileSync(join(here, "parts.ts"), "utf8");
  for (const f of matEntry?.fields ?? []) {
    const inBase = (baseMat?.fields ?? []).some((bf) => bf.name === f.name);
    if (inBase) continue;
    // Check if field has an explicit runtime type guard in parts.ts or finishCatalog (or is JS-backed in Material)
    if (generated === null) break;
    const guardedInFinish =
      new RegExp(`["']${f.name}["']\\s*,\\s*\\{\\s*get`).test(catalogSrc) ||
      new RegExp(`case\\s+["']${f.name}["']`).test(partsSrc) ||
      (Boolean(matSlotAllowlists?.[f.name]) &&
        new RegExp(`__matSupports(?:Map|Prop)\\(this\\.type,\\s*["']${f.name}["']\\)`).test(bindingsMaterialBody)) ||
      new RegExp(`private _${f.name}(?:\\s*[:=]|\\b)`).test(bindingsMaterialBody);
    if (guardedInFinish) continue;
    const missingSubs = matSubs.filter((s) => {
      const sc = cppClasses[s];
      return !new Set([...(sc.getters ?? []), ...(sc.members ?? [])]).has(f.name);
    });
    if (missingSubs.length > 0 && missingSubs.length < matSubs.length) {
      runtimeCrashTraps.push({
        kind: "catalog_patch_subclass_gap",
        class: "Material",
        member: f.name,
        missingOnSubclasses: missingSubs,
        source: "catalog.mjs Material patch vs Material subclasses",
      });
    }
  }

  const unique1A = [];
  const seen1A = new Set();
  for (const item of runtimeCrashTraps) {
    const key = `${item.kind}:${item.class}:${item.member ?? ""}:${item.at ?? ""}`;
    if (!seen1A.has(key)) {
      seen1A.add(key);
      unique1A.push(item);
    }
  }

  // 1B: Unexposed C++ classes, constants, methods, properties
  const supportText = generated?.supportText ?? readFileSync(join(here, "catalog-support.ts"), "utf8");
  const supportClasses = [
    ...[...supportText.matchAll(/export class (\w+)/g)].map((m) => m[1]),
    "MathUtils",
  ];
  const emittedClasses = parsedBindings
    ? new Set([...Object.keys(parsedBindings.classes), ...supportClasses])
    : new Set([...byName.keys(), ...supportClasses]);
  const unexposedClasses = [];
  const unexposedMembers = [];
  for (const [cls, cpp] of Object.entries(cppClasses)) {
    if (!emittedClasses.has(cls)) {
      unexposedClasses.push(cls);
      continue;
    }
    const genCls = parsedBindings?.classes[cls];
    const catCls = byName.get(cls);
    const knownGets = new Set([
      ...(genCls?.gets.map((x) => x.key) ?? []),
      ...(catCls?.fields?.map((f) => f.name) ?? []),
      ...(partsCalls[cls]?.gets.map((x) => x.key) ?? []),
    ]);
    const knownMethods = new Set([
      ...(genCls?.invokes.map((x) => x.key) ?? []),
      ...(catCls?.methods?.map((m) => m.name) ?? []),
      ...(partsCalls[cls]?.invokes.map((x) => x.key) ?? []),
    ]);
    for (const m of cpp.methods ?? []) {
      if (m.startsWith("__") || knownMethods.has(m)) continue;
      unexposedMembers.push({ class: cls, kind: "method", member: m });
    }
    for (const g of cpp.getters ?? []) {
      if (g.startsWith("__") || g.includes(".") || knownGets.has(g)) continue;
      unexposedMembers.push({ class: cls, kind: "getter", member: g });
    }
  }
  const unexposedConstants = [];
  for (const c of cppConstants) {
    const inGen = parsedBindings && generated?.threeDts ? new RegExp(`\\b${c}\\b`).test(generated.threeDts) : false;
    const inCatalog = byName.has(c) || catalogSrc.includes(c) || partsSrc.includes(c);
    if (!inGen && !inCatalog) unexposedConstants.push(c);
  }

  // 1C: Downcast & Nullability Traps
  const adoptMatSource = generated?.bindings ?? catalogSrc;
  const adoptMatSection = /function adoptMaterial\([\s\S]*?\n\}/m.exec(adoptMatSource)?.[0] ?? adoptMatSource;
  for (const matCls of Object.keys(cppClasses).filter((c) => isMaterialSubclass(c))) {
    if (generated === null) break;  // adoptMaterial is generated: nothing to read without a scriptw checkout
    if (!new RegExp(`"${matCls}"`).test(adoptMatSection) && !new RegExp(`new ${matCls}\\b`).test(adoptMatSection)) {
      downcastAndNullTraps.push({ kind: "adoptMaterial_missing_subclass", class: matCls, file: "spikes/scriptc/catalog.mjs" });
    }
  }
  const readChildrenSource = generated?.bindings ?? partsSrc;
  const readChildrenSection = /readModelChildren\(\):[\s\S]*?\n {2}\}/m.exec(readChildrenSource)?.[0] ?? "";
  const catalogObjClassesSrc = /const objClasses\s*=\s*\[([\s\S]*?)\]/.exec(catalogSrc)?.[1] ?? "";
  const catalogObjClasses = new Set([...catalogObjClassesSrc.matchAll(/"([^"]+)"/g)].map((m) => m[1]));
  const object3DSubclasses = Object.keys(cppClasses).filter((c) => isObject3DSubclass(c));
  const sectionCoversObjectClass = (section, objCls) =>
    new RegExp(`"${objCls}"`).test(section) || (objCls === "Object3D" && /new Object3D\(/.test(section));
  for (const objCls of object3DSubclasses) {
    const covered = generated?.bindings
      ? sectionCoversObjectClass(readChildrenSection, objCls)
      : catalogObjClasses.has(objCls) || (objCls === "Object3D" && /new Object3D\(/.test(catalogSrc));
    if (!covered) {
      downcastAndNullTraps.push({ kind: "readModelChildren_missing_subclass", class: objCls, file: "spikes/scriptc/parts.ts" });
    }
  }
  const adoptObjSection = generated?.bindings
    ? /function adoptObject3D\([\s\S]*?\n\}/m.exec(generated.bindings)?.[0] ?? ""
    : null;
  for (const objCls of object3DSubclasses) {
    const covered =
      adoptObjSection !== null
        ? sectionCoversObjectClass(adoptObjSection, objCls)
        : catalogObjClasses.has(objCls) || (objCls === "Object3D" && /new Object3D\(/.test(catalogSrc));
    if (!covered) {
      downcastAndNullTraps.push({ kind: "adoptObject3D_missing_subclass", class: objCls, file: "spikes/scriptc/catalog.mjs" });
    }
  }
  const runSrc = readFileSync(join(here, "run.mjs"), "utf8");
  if (/throw new Error\("BufferGeometry\.getAttribute/.test(runSrc)) {
    downcastAndNullTraps.push({ kind: "forced_non_null_throw", member: "BufferGeometry.getAttribute", file: "spikes/scriptc/run.mjs" });
  }
  const partsGuardSrc = readFileSync(join(here, "parts.ts"), "utf8");
  if (!/computeTangents\([\s\S]*?!this\.hasAttribute\("uv"\)/.test(partsGuardSrc)) {
    downcastAndNullTraps.push({ kind: "forced_non_null_throw", member: "BufferGeometry.computeTangents", file: "spikes/scriptc/parts.ts" });
  }

  return {
    cppSource: cppReg.source,
    generatedOk: Boolean(parsedBindings),
    generatedProbedClasses: generated?.probedClasses ?? 0,
    generatedError: generated?.error ?? null,
    crashTraps_1A: unique1A,
    unexposed_1B: {
      classes: unexposedClasses,
      constants: unexposedConstants,
      membersCount: unexposedMembers.length,
      membersSample: unexposedMembers.slice(0, 120),
    },
    downcastAndNullTraps_1C: downcastAndNullTraps,
    _internal: {
      patchedEntries,
      threeDts: generated?.threeDts ?? "",
    },
  };
}

export function parseCppTslSurface() {
  const tslCallPath = join(runtimeNative, "src/engine/abi/tsl_call.cpp");
  const irHPath = join(runtimeNative, "src/engine/shader/ir.h");
  const src = readFileSync(tslCallPath, "utf8");
  const irH = readFileSync(irHPath, "utf8");

  const constants = new Set();
  const functions = new Set();
  const methods = new Set();
  const postEffects = new Set(["ao", "ssr", "smaa", "denoise", "bloom", "traa", "film", "lut3D", "reflector"]);

  // 1) tslConstants(): vector pairs + loops + emplace_back
  const tslConstsFn = /tslConstants\(\)\s*\{([\s\S]*?)\n\}/.exec(src)?.[1] ?? "";
  for (const m of tslConstsFn.matchAll(/\{"([A-Za-z0-9_]+)"\s*,/g)) constants.add(m[1]);
  for (const m of tslConstsFn.matchAll(/constants\.emplace_back\("([A-Za-z0-9_]+)"/g)) constants.add(m[1]);
  for (const arrMatch of tslConstsFn.matchAll(/for\s*\(const char\*\s+\w+\s*:\s*\{([^}]+)\}\)/g)) {
    for (const s of arrMatch[1].matchAll(/"([A-Za-z0-9_]+)"/g)) constants.add(s[1]);
  }

  // 2) kAtomicFunctions
  const atomicBlock = /kAtomicFunctions\s*\{([^}]+)\}/.exec(irH)?.[1] ?? "";
  for (const m of atomicBlock.matchAll(/"([A-Za-z0-9_]+)"/g)) functions.add(m[1]);

  // 3) tslCall(...) and TslScopes::call(...) — strip #define blocks first!
  const effectIdx = src.indexOf("double tslEffectParameter(");
  const callSrc = effectIdx >= 0 ? src.slice(0, effectIdx) : src;
  const scopesIdx = src.indexOf("bool TslScopes::call(");
  const scopesSrc = scopesIdx >= 0 ? src.slice(scopesIdx) : "";
  const combinedCallSrc = `${callSrc}\n${scopesSrc}`.replace(/^#define[^\n]*(?:\\\n[^\n]*)*/gm, "");

  for (const m of combinedCallSrc.matchAll(/\b(?:BINARY|UNARY|TERNARY)\(([A-Za-z0-9_]+)\)/g)) {
    functions.add(m[1]);
    methods.add(m[1]);
  }
  for (const arr of combinedCallSrc.matchAll(/for\s*\(const char\*\s+op\s*:\s*\{([^}]+)\}\)/g)) {
    for (const s of arr[1].matchAll(/"([A-Za-z0-9_]+)"/g)) {
      functions.add(s[1]);
      methods.add(s[1]);
    }
  }

  const internalHooks = new Set(["__rtt", "invoke", "scope:open", "scope:close", "Loop:index", "storage:object", "storage:atomic", "storage:element", "struct:new", "struct:get", "newStruct", "dispose", "wgslFunction"]);
  const methodOnlyOps = new Set([
    "toVar",
    "assign",
    "addAssign",
    "subAssign",
    "mulAssign",
    "divAssign",
    "Else",
    "ElseIf",
    "setInterpolation",
    "setSampler",
    "textureValue",
    "sample",
    "setGroup",
    "setName",
    "dispose",
    "compute",
    "bias",
    "level",
    "toFloat",
    "toInt",
    "toUint",
    "toReadOnly",
    "toWriteOnly",
    "toReadWrite",
    "flipX",
    "flipY",
    "flipZ",
    "flipW",
  ]);
  const functionOnlyOps = new Set([
    "ao",
    "ssr",
    "smaa",
    "denoise",
    "bloom",
    "traa",
    "film",
    "lut3D",
    "reflector",
    "cubeTexture",
    "rtt",
    "texture",
    "texture3D",
    "textureLoad",
    "textureSize",
    "viewportDepthTexture",
    "uniform",
    "attribute",
    "varying",
    "pipelineOutput",
    "logarithmicDepthToViewZ",
    "luminance",
    "viewZToOrthographicDepth",
    "viewZToPerspectiveDepth",
    "mat2",
    "mat3",
    "mat4",
    "vec2",
    "vec3",
    "vec4",
    "ivec2",
    "ivec3",
    "ivec4",
    "uvec2",
    "uvec3",
    "uvec4",
    "float",
    "int",
    "uint",
    "bool",
    "color",
    "nodeObject",
    "convertToTexture",
    "uv",
    "Break",
    "Continue",
    "Return",
    "Discard",
    "If",
    "Loop",
    "atomicStore",
    "textureStore",
    "workgroupBarrier",
    "storageBarrier",
    "textureBarrier",
    "property",
    "triplanarTexture",
    "bumpMap",
    "normalMap",
    "saturation",
    "hash",
    "screenUV",
    "instanceMatrix",
    "workgroupArray",
  ]);
  for (const rawLine of combinedCallSrc.split("\n")) {
    const line = rawLine.trim();
    if (!line.startsWith("if (")) continue;
    const isMethodOnly = /(?:^|[^!])\bmethod\s*&&|\b&&\s*method\b|if\s*\(\s*receiver\s*\)/.test(line);
    const isFuncOnly = /!method/.test(line);
    for (const nm of line.matchAll(/name\s*==\s*"([A-Za-z0-9_:]+)"/g)) {
      const op = nm[1];
      if (internalHooks.has(op) || op.includes(":") || ["ivec", "uvec", "vec"].includes(op)) continue;
      if (constants.has(op) && !isMethodOnly) {
        continue;
      }
      if (methodOnlyOps.has(op) || isMethodOnly) {
        methods.add(op);
      } else if (functionOnlyOps.has(op) || isFuncOnly) {
        functions.add(op);
      } else {
        functions.add(op);
        methods.add(op);
      }
    }
  }
  for (const d of [2, 3, 4]) {
    functions.add(`ivec${d}`);
    functions.add(`uvec${d}`);
    functions.add(`vec${d}`);
  }
  for (const mat of ["mat2", "mat3", "mat4"]) functions.add(mat);
  for (const f of ["flipX", "flipY", "flipZ", "flipW"]) methods.add(f);

  return { constants, functions, methods, postEffects };
}

function parseV8TslSurface() {
  const coreTsl = readFileSync(join(runtimeNative, "src/engine/player/core-tsl.mjs"), "utf8");
  const coreAddons = readFileSync(join(runtimeNative, "src/engine/player/core-addons.mjs"), "utf8");
  const supported = new Set();
  const refused = new Set();
  for (const src of [coreTsl, coreAddons]) {
    for (const m of src.matchAll(/export const (\w+)\s*=\s*unsupportedExport\(/g)) refused.add(m[1]);
    for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|const|class)\s+(\w+)/g)) {
      if (!refused.has(m[1])) supported.add(m[1]);
    }
    for (const m of src.matchAll(/export\s*\{([^}]+)\}/g)) {
      for (const part of m[1].split(",")) {
        const clean = part.trim().split(/\s+as\s+/).pop()?.trim();
        if (clean && !refused.has(clean)) supported.add(clean);
      }
    }
  }
  return { supported, refused };
}

function parseScriptwTslSurface() {
  const tslMjs = readFileSync(join(here, "tsl.mjs"), "utf8");
  const tslSupport = readFileSync(join(here, "tsl-support.ts"), "utf8");
  const listOf = (name) => {
    const m = new RegExp(`const ${name}\\s*=\\s*"([^"]+)"`).exec(tslMjs);
    return new Set(m ? m[1].trim().split(/\s+/) : []);
  };
  const constants = listOf("constants");
  const functions = listOf("functions");
  const methods = listOf("methods");
  const swizzles = listOf("swizzles");

  const exported = new Set([...constants, ...functions]);
  for (const src of [tslMjs, tslSupport]) {
    for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|const|class|let)\s+(\w+)/g)) exported.add(m[1]);
    for (const m of src.matchAll(/export\s*\{([^}]+)\}/g)) {
      for (const part of m[1].split(",")) {
        const clean = part.trim().split(/\s+as\s+/).pop()?.trim();
        if (clean) exported.add(clean);
      }
    }
  }
  // Methods defined on TslNode that call tslCall(op, this.id, ...)
  const methodCalls = new Set(methods);
  const tslNodeBlock = /class TslNode \{([\s\S]*?)\n\}/.exec(tslMjs)?.[1] ?? "";
  for (const m of tslNodeBlock.matchAll(/tslCall\("([A-Za-z0-9_]+)",\s*this\.id/g)) methodCalls.add(m[1]);
  for (const m of tslNodeBlock.matchAll(/^\s{2}([a-zA-Z_][A-Za-z0-9_]*)\s*\(/gm)) {
    if (!["constructor", "setup", "updateBefore", "dispose"].includes(m[1])) methodCalls.add(m[1]);
  }

  return { constants, functions, methods: methodCalls, swizzles, exported };
}

function scanStubbedScriptwExports() {
  const tslMjs = readFileSync(join(here, "tsl.mjs"), "utf8");
  const refused = new Set();
  const extractBalancedFunction = (startIndex) => {
    let i = tslMjs.indexOf("(", startIndex);
    if (i < 0) return null;
    let parenDepth = 0;
    for (; i < tslMjs.length; i++) {
      const ch = tslMjs[i];
      if (ch === "(") parenDepth++;
      else if (ch === ")" && --parenDepth === 0) {
        i++;
        break;
      }
    }
    const bodyStart = tslMjs.indexOf("{", i);
    if (bodyStart < 0) return null;
    let braceDepth = 0;
    let quote = null;
    for (let j = bodyStart; j < tslMjs.length; j++) {
      const ch = tslMjs[j];
      if (quote) {
        if (ch === "\\") {
          j++;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === "{") braceDepth++;
      else if (ch === "}" && --braceDepth === 0) return tslMjs.slice(startIndex, j + 1);
    }
    return null;
  };
  for (const m of tslMjs.matchAll(/export\s+(?:async\s+)?function\s+(\w+)\s*\(/g)) {
    const fnName = m[1];
    if (fnName === "addTsl") continue;
    const snippet = extractBalancedFunction(m.index);
    if (!snippet) continue;
    const sf = ts.createSourceFile("tsl-snippet.ts", snippet, ts.ScriptTarget.Latest, true);
    const decl = sf.statements.find((st) => ts.isFunctionDeclaration(st) && st.body);
    if (!decl || !ts.isFunctionDeclaration(decl) || !decl.body) continue;
    const hasTopLevelUnsupportedThrow = decl.body.statements.some(
      (st) => ts.isThrowStatement(st) && /\bTN_NATIVE_UNSUPPORTED/.test(st.getText(sf)),
    );
    if (hasTopLevelUnsupportedThrow) refused.add(fnName);
  }
  const noop = ["godrays", "sharpen", "setPBO"].filter((name) => new RegExp(`\\b${name}\\b`).test(tslMjs)).sort();
  return { refused: [...refused].sort(), noop };
}

export function auditLayer2() {
  const cpp = parseCppTslSurface();
  const v8 = parseV8TslSurface();
  const sw = parseScriptwTslSurface();

  const invalidScriptwOps2a = [];
  for (const c of sw.constants) if (!cpp.constants.has(c) && !cpp.functions.has(c)) invalidScriptwOps2a.push({ kind: "constant", name: c });
  for (const f of sw.functions) if (!cpp.functions.has(f) && !cpp.postEffects.has(f)) invalidScriptwOps2a.push({ kind: "function", name: f });
  for (const m of sw.methods) {
    if (!cpp.methods.has(m)) invalidScriptwOps2a.push({ kind: "method", name: m });
  }

  const missingCppConstants = [...cpp.constants].filter((c) => !sw.exported.has(c) && !v8.refused.has(c));
  const missingCppFunctions = [...new Set([...cpp.functions, ...cpp.postEffects])].filter((f) => !sw.exported.has(f) && !v8.refused.has(f));
  const missingCppMethods = [...cpp.methods].filter((m) => !sw.methods.has(m));
  const missingV8Supported = [...v8.supported].filter((s) => !sw.exported.has(s) && !s.startsWith("tsl") && !["syncUniforms", "updateSecondaryPasses", "setGlobalUniforms", "depthTexture", "viewportDepthTexture"].includes(s) || false);

  return {
    invalidScriptwOps_2A: invalidScriptwOps2a,
    missingFromScriptw_2B: {
      cppConstants: missingCppConstants.sort(),
      cppFunctionsAndEffects: missingCppFunctions.sort(),
      cppMethods: missingCppMethods.sort(),
      v8SupportedExports: missingV8Supported.sort(),
    },
    v8Refused: [...v8.refused].sort(),
    stubbedScriptwExports: scanStubbedScriptwExports(),
  };
}

function collectModuleExports(filePath) {
  if (!existsSync(filePath)) return { exports: [], refused: [] };
  const src = readFileSync(filePath, "utf8");
  const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true);
  const exports = new Set();
  const refused = new Set();
  for (const stmt of sf.statements) {
    const hasExport = stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (ts.isVariableStatement(stmt) && hasExport) {
      for (const decl of stmt.declarationList.declarations) {
        const initText = decl.initializer?.getText(sf) ?? "";
        const isRefused = initText.includes("unsupportedExport(");
        const addNames = (binding) => {
          if (ts.isIdentifier(binding)) (isRefused ? refused : exports).add(binding.text);
          else if (ts.isObjectBindingPattern(binding)) for (const el of binding.elements) addNames(el.name);
        };
        addNames(decl.name);
      }
    } else if ((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt)) && hasExport && stmt.name) {
      exports.add(stmt.name.text);
    } else if (ts.isExportDeclaration(stmt) && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      for (const el of stmt.exportClause.elements) exports.add(el.name.text);
    }
  }
  return { exports: [...exports].sort(), refused: [...refused].sort() };
}

function buildScriptwThreeExportSet(patchedEntries = [], threeDts = "") {
  const catalogSrc = readFileSync(join(here, "catalog.mjs"), "utf8");
  const supportExports = collectModuleExports(join(here, "catalog-support.ts")).exports;
  const dataUtilsPath = join(repo, "packages/three-native/src/addons/data-utils.ts");
  const edgesSrc = existsSync(join(here, "edges.mjs")) ? readFileSync(join(here, "edges.mjs"), "utf8") : "";
  const sceneExtraSrc = existsSync(join(here, "scene-extra.mjs")) ? readFileSync(join(here, "scene-extra.mjs"), "utf8") : "";
  const set = new Set([
    ...supportExports,
    "Vector2",
    "Vector3",
    "Vector4",
    "Quaternion",
    "Euler",
    "Color",
    "Matrix3",
    "Matrix4",
    "MathUtils",
    ...(existsSync(dataUtilsPath) && catalogSrc.includes("data-utils") ? ["DataUtils"] : []),
    ...(edgesSrc.includes("EdgesGeometry") ? ["EdgesGeometry"] : []),
  ]);
  if (sceneExtraSrc.includes("BufferAttribute")) {
    for (const m of sceneExtraSrc.matchAll(/\b((?:Float16|Int8|Int16|Int32|Uint8|Uint8Clamped|Uint16|Uint32)BufferAttribute)\b/g)) {
      set.add(m[1]);
    }
  }
  for (const e of patchedEntries) {
    if ((!e.specifier || e.specifier === "three" || e.specifier === "three/webgpu") && e.status?.kind !== "unsupported") {
      set.add(e.name);
    }
  }
  for (const m of threeDts.matchAll(/export (?:declare )?(?:class|const|function|enum) ([A-Za-z0-9_$]+)/g)) {
    set.add(m[1]);
  }
  return set;
}

function auditLayer3(cppReg, patchedEntries = [], threeDts = "") {
  const playerDir = join(runtimeNative, "src/engine/player");
  const coreThree = collectModuleExports(join(playerDir, "core-three.mjs"));
  const coreWebgpu = collectModuleExports(join(playerDir, "core-webgpu.mjs"));
  const coreAddons = collectModuleExports(join(playerDir, "core-addons.mjs"));

  const partsExports = collectModuleExports(join(here, "parts.ts")).exports;
  const catalogSrc = readFileSync(join(here, "catalog.mjs"), "utf8");
  const playerSrc = readFileSync(join(here, "player.mjs"), "utf8");
  const kitSrc = readFileSync(join(here, "kit.mjs"), "utf8");
  const runSrc = readFileSync(join(here, "run.mjs"), "utf8");
  const browserSrc = readFileSync(join(here, "browser.ts"), "utf8");
  const scriptwThree = buildScriptwThreeExportSet(patchedEntries, threeDts);

  const addonPaths = [];
  for (const m of playerSrc.matchAll(/"(three\/addons\/[^"]+)"\s*:/g)) addonPaths.push(m[1]);
  for (const m of kitSrc.matchAll(/three\/addons\/[A-Za-z0-9_/.-]+/g)) addonPaths.push(m[0]);

  const cppClasses = new Set(Object.keys(cppReg.classes ?? {}));
  const cppConstants = new Set(cppReg.constants ?? []);
  const missingV8ThreeInScriptw = [];
  for (const name of coreThree.exports) {
    const known =
      cppClasses.has(name) ||
      cppConstants.has(name) ||
      scriptwThree.has(name) ||
      partsExports.includes(name) ||
      new RegExp(`\\b${name}\\b`).test(playerSrc) ||
      new RegExp(`\\b${name}\\b`).test(kitSrc) ||
      new RegExp(`\\b${name}\\b`).test(catalogSrc);
    if (!known) missingV8ThreeInScriptw.push(name);
  }

  const canvasCpp = parseCanvasCpp();
  const partsSrc = readFileSync(join(here, "parts.ts"), "utf8");
  const canvas2dMethods = [
    ...(canvasCpp.CanvasRenderingContext2D?.methods ?? []),
    ...(partsSrc.includes("createImageData(") ? ["createImageData"] : []),
  ];
  const canvas2dProps = [...(canvasCpp.CanvasRenderingContext2D?.getters ?? [])];
  const skiaBindingsPath = join(runtimeNative, "src/canvas/canvas2d_bindings.cpp");
  const skiaSupportedMissingInScriptw = [];
  if (existsSync(skiaBindingsPath)) {
    const skiaSrc = readFileSync(skiaBindingsPath, "utf8");
    const methodSet = new Set(canvas2dMethods);
    for (const m of skiaSrc.matchAll(/setProperty\(\s*jsCtx\s*,\s*"([A-Za-z0-9_]+)"/g)) {
      const k = m[1];
      const ctx = canvasCpp.CanvasRenderingContext2D;
      if (
        k !== "canvas" &&
        k !== "width" &&
        !k.includes("Bounding") &&
        !/^__(?:native|tnGradient)|^_set|^_contextType$/.test(k) &&
        !methodSet.has(k) &&
        !ctx?.getters.has(k)
      ) {
        skiaSupportedMissingInScriptw.push(k);
      }
    }
  }

  return {
    v8CoreThreeMissingInScriptw: [...new Set(missingV8ThreeInScriptw)].sort(),
    v8CoreThreeRefused: coreThree.refused,
    v8CoreWebgpuExports: coreWebgpu.exports,
    v8CoreAddonsExports: coreAddons.exports,
    scriptwAddonPaths: [...new Set(addonPaths)].sort(),
    canvas2dCpp: { methods: canvas2dMethods.sort(), properties: canvas2dProps.sort() },
    skiaCanvasSupportedMissingInScriptw: [...new Set(skiaSupportedMissingInScriptw)].sort(),
    domGlobalsCheckedInBrowserTs: ["window", "document", "localStorage", "performance", "navigator", "location", "BroadcastChannel", "Blob", "Worker", "OffscreenCanvas", "requestAnimationFrame"].filter((g) => browserSrc.includes(g) || runSrc.includes(g)),
  };
}

function getTsModuleExports(filePath) {
  if (!existsSync(filePath)) return [];
  const compilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, allowJs: true, skipLibCheck: true };
  const host = ts.createCompilerHost(compilerOptions);
  const program = ts.createProgram([filePath], compilerOptions, host);
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(filePath);
  if (!sf) return [];
  const sym = checker.getSymbolAtLocation(sf);
  if (!sym) return [];
  return checker.getExportsOfModule(sym).map((s) => s.name).sort();
}

function stripReplaceFirstArgs(text) {
  return text.replace(
    /\.replace(?:All)?\(\s*(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\\n])+\/[a-z]*)/g,
    (match) => match.slice(0, match.indexOf("(") + 1),
  );
}

function stripTsComments(text) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, text);
  let out = "";
  let cursor = 0;
  let braceDepth = 0;
  const templateDepths = [];
  while (true) {
    let kind = scanner.scan();
    if (
      kind === ts.SyntaxKind.CloseBraceToken &&
      templateDepths.length > 0 &&
      braceDepth === templateDepths[templateDepths.length - 1]
    ) {
      kind = scanner.reScanTemplateToken(false);
      if (kind === ts.SyntaxKind.TemplateTail) templateDepths.pop();
    } else if (kind === ts.SyntaxKind.TemplateHead) {
      templateDepths.push(braceDepth);
    } else if (kind === ts.SyntaxKind.OpenBraceToken) {
      braceDepth++;
    } else if (kind === ts.SyntaxKind.CloseBraceToken) {
      braceDepth--;
    }
    const start = scanner.getTokenPos();
    const end = scanner.getTextPos();
    if (kind === ts.SyntaxKind.SingleLineCommentTrivia || kind === ts.SyntaxKind.MultiLineCommentTrivia) {
      out += text.slice(cursor, start);
      cursor = end;
    }
    if (kind === ts.SyntaxKind.EndOfFileToken) break;
  }
  out += text.slice(cursor);
  return out;
}

export function readStagedBridgeText() {
  const excluded = new Set([
    "audit-api-surface.mjs",
    "census.mjs",
    "check-compile.mjs",
    "benchmark.mjs",
    "comparison.mjs",
    "desktop.mjs",
    "stress.mjs",
    "cold.mjs",
    "timed-v8.mjs",
    "timing.mjs",
    "web-kit.mjs",
    "web-host.mjs",
    "lockstep-suite.mjs",
    "game.ts",
    "churn.ts",
  ]);
  const clean = (text) => stripTsComments(stripReplaceFirstArgs(text));
  const scriptcFiles = readdirSync(here)
    .filter(
      (f) =>
        /\.(?:mjs|ts)$/.test(f) &&
        !excluded.has(f) &&
        !/^census.*\.mjs$/.test(f) &&
        !/^replay.*\.mjs$/.test(f) &&
        !/^api-surface-smoke.*\.ts$/.test(f),
    )
    .map((f) => clean(readFileSync(join(here, f), "utf8")));
  const extraFiles = [
    join(repo, "packages/physics/src/native/scriptw.ts"),
    join(repo, "packages/physics/src/static-colliders.ts"),
    join(repo, "packages/physics/src/CollisionShape3D.ts"),
    join(repo, "packages/physics/src/RigidBody3D.ts"),
    join(repo, "packages/physics/src/CharacterBody3D.ts"),
    join(repo, "packages/physics/src/VehicleBody3D.ts"),
    join(repo, "packages/physics/src/Area3D.ts"),
    join(repo, "packages/physics/src/Buoyancy3D.ts"),
    join(repo, "packages/physics/src/simulation.ts"),
    join(repo, "packages/core/src/look/quality.ts"),
    join(repo, "packages/core/src/grounding.ts"),
    join(repo, "packages/core/src/path-follow.ts"),
    join(repo, "packages/core/src/camera-shake.ts"),
    join(repo, "packages/core/src/animation-blend.ts"),
    join(repo, "packages/core/src/world-warm.ts"),
    join(repo, "packages/core/src/world-collar.ts"),
    join(repo, "packages/core/src/render/environment/gate.ts"),
    join(repo, "packages/core/src/render/environment/environmentSnapshot.ts"),
    join(repo, "packages/core/src/render/environment/environmentContribution.ts"),
  ]
    .filter((p) => existsSync(p))
    .map((p) => clean(readFileSync(p, "utf8")));
  return [...scriptcFiles, ...extraFiles].join("\n");
}

function auditLayer4() {
  const corePkg = JSON.parse(readFileSync(join(repo, "packages/core/package.json"), "utf8"));
  const physicsPkg = JSON.parse(readFileSync(join(repo, "packages/physics/package.json"), "utf8"));
  const backendPkg = JSON.parse(readFileSync(join(repo, "packages/backend/package.json"), "utf8"));
  const capabilities = JSON.parse(readFileSync(join(repo, "packages/core/capabilities.json"), "utf8"));

  const allBridgeText = readStagedBridgeText();

  const checkSubpaths = (pkgName, pkgJson, distRoot) => {
    const entries = {};
    for (const [sub, target] of Object.entries(pkgJson.exports ?? {})) {
      if (sub === "./package.json") continue;
      const spec = sub === "." ? pkgName : `${pkgName}${sub.slice(1)}`;
      const dtsRel = typeof target === "string" ? target : (target.types ?? target.import);
      let dtsPath = dtsRel ? join(distRoot, dtsRel) : null;
      let declarationFallback = false;
      let declarationMissing = false;
      if (dtsPath && !existsSync(dtsPath)) {
        const srcRel = dtsRel.replace(/^\.?\/?dist\//, "src/").replace(/\.d\.ts$/, ".ts");
        const tsPath = join(distRoot, srcRel);
        const tsxPath = tsPath.replace(/\.ts$/, ".tsx");
        if (existsSync(tsPath)) {
          dtsPath = tsPath;
          declarationFallback = true;
        } else if (existsSync(tsxPath)) {
          dtsPath = tsxPath;
          declarationFallback = true;
        } else {
          dtsPath = null;
          declarationMissing = true;
        }
      }
      const exportsList = dtsPath ? getTsModuleExports(dtsPath) : [];
      const mapped = new RegExp(`["']${spec.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`).test(allBridgeText);
      const missingExports = exportsList.filter((name) => !new RegExp(`\\b${name}\\b`).test(allBridgeText));
      entries[spec] = {
        subpathMappedInScriptw: mapped,
        ...(declarationFallback ? { declarationFallback: true } : {}),
        ...(declarationMissing ? { declarationMissing: true } : {}),
        totalExports: exportsList.length,
        missingExportsCount: missingExports.length,
        missingExports: missingExports.slice(0, 60),
      };
    }
    return entries;
  };

  return {
    capabilitiesCount: (capabilities.entries ?? []).length,
    "@threenative/core": checkSubpaths("@threenative/core", corePkg, join(repo, "packages/core")),
    "@threenative/physics": checkSubpaths("@threenative/physics", physicsPkg, join(repo, "packages/physics")),
    "@threenative/backend": checkSubpaths("@threenative/backend", backendPkg, join(repo, "packages/backend")),
  };
}

function collectTsFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".git", "dist", "dist-native", "build", "playtests", ".worktrees", ".packages"].includes(ent.name)) continue;
    const full = join(dir, ent.name);
    if (ent.isDirectory()) collectTsFiles(full, out);
    else if (/\.(?:ts|tsx|mts)$/.test(ent.name) && !ent.name.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

const CANVAS2D_MEMBERS = new Set([
  "fillStyle", "strokeStyle", "font", "textAlign", "textBaseline", "lineWidth", "lineCap", "lineJoin", "miterLimit",
  "globalAlpha", "globalCompositeOperation", "shadowColor", "shadowBlur", "shadowOffsetX", "shadowOffsetY",
  "clearRect", "fillRect", "strokeRect", "rect", "roundRect", "fillText", "strokeText", "measureText",
  "beginPath", "closePath", "fill", "stroke", "clip", "save", "restore", "moveTo", "lineTo",
  "translate", "scale", "rotate", "transform", "setTransform", "resetTransform",
  "arc", "arcTo", "ellipse", "quadraticCurveTo", "bezierCurveTo",
  "createLinearGradient", "createRadialGradient", "createPattern", "setLineDash", "getLineDash",
  "getImageData", "putImageData", "createImageData", "drawImage", "isPointInPath",
]);

function auditLayer5(cppReg, layer2, layer4, patchedEntries = [], threeDts = "") {
  const templatesDir = join(repo, "packages/create-threenative/templates");
  const sandboxRoot = resolve(repo, "../../threenative-sandbox");
  const examplesDir = join(repo, "examples");
  const gameDir = process.env.TN_AUDIT_GAME; // one more game, outside the sandbox

  const projects = [];
  if (existsSync(templatesDir)) {
    for (const ent of readdirSync(templatesDir, { withFileTypes: true })) {
      if (ent.isDirectory()) projects.push({ group: "kit", name: ent.name, root: join(templatesDir, ent.name) });
    }
  }
  if (existsSync(sandboxRoot)) {
    for (const ent of readdirSync(sandboxRoot, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith(".")) continue;
      if (["stress-lab-godot", "stress-lab-unreal", "stress-lab-vanilla", "fps-vanilla"].includes(ent.name)) continue;
      const pkgFile = join(sandboxRoot, ent.name, "package.json");
      if (!existsSync(pkgFile)) continue;
      const pkgText = readFileSync(pkgFile, "utf8");
      if (pkgText.includes("@threenative/core") || pkgText.includes('"three"')) {
        projects.push({ group: "sandbox", name: ent.name, root: join(sandboxRoot, ent.name) });
      }
    }
  }
  if (gameDir && existsSync(gameDir)) projects.push({ group: "sandbox", name: basename(gameDir), root: gameDir });
  if (existsSync(examplesDir)) {
    for (const ent of readdirSync(examplesDir, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name === "abyss-vanilla" || ent.name === "integrations") continue;
      if (existsSync(join(examplesDir, ent.name, "src"))) {
        projects.push({ group: "example", name: ent.name, root: join(examplesDir, ent.name) });
      }
    }
  }

  const baseCatalog = JSON.parse(readFileSync(baseCatalogPath, "utf8"));
  const catalogNames = new Set((Array.isArray(baseCatalog) ? baseCatalog : baseCatalog.entries ?? []).map((e) => e.name));
  const scriptwThreeExports = buildScriptwThreeExportSet(patchedEntries, threeDts);
  const cppConstants = new Set(cppReg.constants ?? []);
  const swTsl = parseScriptwTslSurface();
  const playerSrc = readFileSync(join(here, "player.mjs"), "utf8");
  const kitSrc = readFileSync(join(here, "kit.mjs"), "utf8");
  const kitRuntimeSrc = readFileSync(join(here, "kit-runtime.ts"), "utf8");
  const hudSrc = readFileSync(join(here, "hud.mjs"), "utf8");
  const runSrc = readFileSync(join(here, "run.mjs"), "utf8");
  const browserSrc = readFileSync(join(here, "browser.ts"), "utf8");
  const partsSrc = readFileSync(join(here, "parts.ts"), "utf8");
  const canvasCpp = parseCanvasCpp();
  const canvasAll = new Set([
    ...(canvasCpp.CanvasRenderingContext2D?.methods ?? []),
    ...(canvasCpp.CanvasRenderingContext2D?.getters ?? []),
  ]);

  const specifierFreq = new Map();
  const symbolFreq = new Map();
  const domFreq = new Map();
  const bump = (map, key, projName) => {
    let rec = map.get(key);
    if (!rec) {
      rec = { count: 0, projects: new Set() };
      map.set(key, rec);
    }
    rec.count++;
    rec.projects.add(projName);
  };

  for (const proj of projects) {
    const files = collectTsFiles(join(proj.root, "src"));
    for (const file of files) {
      const isUiFile = /\/(?:ui|ui-css)\//.test(file);
      const code = readFileSync(file, "utf8");
      const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, false);
      const tslNamespaces = new Set();
      const threeNamespaces = new Set();
      const canvas2dVars = new Set();
      for (const stmt of sf.statements) {
        if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
        const spec = stmt.moduleSpecifier.text;
        if (!spec.startsWith("three") && !spec.startsWith("@threenative/")) continue;
        // @threenative/ui inside ui/ or ui-css/ is lowered directly by hud.mjs CSS-UI
        if (spec === "@threenative/ui" && isUiFile && hudSrc.includes("@threenative/ui")) continue;
        bump(specifierFreq, spec, `${proj.group}:${proj.name}`);
        const clause = stmt.importClause;
        if (!clause?.namedBindings) continue;
        if (ts.isNamespaceImport(clause.namedBindings)) {
          if (spec === "three/tsl") tslNamespaces.add(clause.namedBindings.name.text);
          if (spec === "three" || spec === "three/webgpu") threeNamespaces.add(clause.namedBindings.name.text);
        } else if (ts.isNamedImports(clause.namedBindings)) {
          for (const el of clause.namedBindings.elements) {
            const sym = (el.propertyName ?? el.name).text;
            bump(symbolFreq, `${spec}::${sym}`, `${proj.group}:${proj.name}`);
          }
        }
      }
      const visit = (node) => {
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
          const typeText = node.type?.getText(sf) ?? "";
          const initText = node.initializer?.getText(sf) ?? "";
          if (typeText.includes("CanvasRenderingContext2D") || /\.getContext\(\s*["']2d["']\s*\)/.test(initText)) {
            canvas2dVars.add(node.name.text);
          }
        }
        if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
          const recv = node.expression.text;
          const prop = node.name.text;
          if (threeNamespaces.has(recv)) bump(symbolFreq, `three::${prop}`, `${proj.group}:${proj.name}`);
          if (tslNamespaces.has(recv)) bump(symbolFreq, `three/tsl::${prop}`, `${proj.group}:${proj.name}`);
          if (recv === "document" || recv === "window" || recv === "performance" || recv === "navigator" || recv === "location") {
            bump(domFreq, `${recv}.${prop}`, `${proj.group}:${proj.name}`);
          }
          if (canvas2dVars.has(recv) && CANVAS2D_MEMBERS.has(prop)) {
            bump(domFreq, `ctx2d.${prop}`, `${proj.group}:${proj.name}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
  }

  const coreExportedAll = new Set();
  for (const pkg of Object.keys(layer4).filter((key) => key.startsWith("@threenative/"))) {
    for (const [spec, info] of Object.entries(layer4[pkg] ?? {})) {
      for (const m of info.missingExports ?? []) coreExportedAll.add(`${spec}::${m}`);
    }
  }
  const stagedAll = readStagedBridgeText();
  const missingSymbolsRanked = [];
  const allBridge = stagedAll;
  for (const [full, rec] of symbolFreq.entries()) {
    const [spec, sym] = full.split("::");
    let supported = false;
    if (spec === "three") {
      supported = scriptwThreeExports.has(sym) || catalogNames.has(sym) || cppConstants.has(sym) || partsSrc.includes(`class ${sym}`) || partsSrc.includes(`export const ${sym}`) || playerSrc.includes(sym) || kitSrc.includes(sym);
    } else if (spec === "three/webgpu") {
      supported = scriptwThreeExports.has(sym) || catalogNames.has(sym) || cppConstants.has(sym) || playerSrc.includes(sym) || kitSrc.includes(sym) || partsSrc.includes(`class ${sym}`) || sym === "TSL" || sym === "Node";
    } else if (spec === "three/tsl") {
      supported = swTsl.exported.has(sym);
    } else if (spec.startsWith("three/addons/")) {
      supported = allBridge.includes(sym);
    } else if (spec.startsWith("@threenative/")) {
      supported = !coreExportedAll.has(full) && new RegExp(`\\b${sym}\\b`).test(allBridge);
    }
    if (!supported) {
      missingSymbolsRanked.push({ symbol: full, occurrences: rec.count, projectCount: rec.projects.size, projects: [...rec.projects].slice(0, 8) });
    }
  }
  missingSymbolsRanked.sort((a, b) => b.projectCount - a.projectCount || b.occurrences - a.occurrences);

  const missingSpecifiersRanked = [];
  for (const [spec, rec] of specifierFreq.entries()) {
    const mapped =
      spec === "three" ||
      spec === "three/webgpu" ||
      spec === "three/tsl" ||
      new RegExp(`["']${spec.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`).test(allBridge);
    if (!mapped) {
      missingSpecifiersRanked.push({ specifier: spec, occurrences: rec.count, projectCount: rec.projects.size, projects: [...rec.projects].slice(0, 8) });
    }
  }
  missingSpecifiersRanked.sort((a, b) => b.projectCount - a.projectCount || b.occurrences - a.occurrences);

  const missingDomRanked = [];
  const domSupported = `${browserSrc}\n${runSrc}\n${partsSrc}\n${kitRuntimeSrc}`;
  for (const [call, rec] of domFreq.entries()) {
    const [recv, prop] = call.split(".");
    const ok = recv === "ctx2d" ? canvasAll.has(prop) : new RegExp(`\\b${prop}\\b`).test(domSupported);
    if (!ok) missingDomRanked.push({ call, occurrences: rec.count, projectCount: rec.projects.size, projects: [...rec.projects].slice(0, 8) });
  }
  missingDomRanked.sort((a, b) => b.projectCount - a.projectCount || b.occurrences - a.occurrences);

  return {
    projectsScanned: {
      total: projects.length,
      kits: projects.filter((p) => p.group === "kit").length,
      sandboxes: projects.filter((p) => p.group === "sandbox").length,
      examples: projects.filter((p) => p.group === "example").length,
    },
    missingSpecifiers: missingSpecifiersRanked,
    missingSymbols: missingSymbolsRanked.slice(0, 80),
    missingDomAndCanvas: missingDomRanked.slice(0, 60),
  };
}

export async function runAudit(opts = {}) {
  const cppReg = loadCppRegistry(Boolean(opts.noNativeDump));
  const layer1 = await auditLayer1(cppReg.data, defaultScriptwSrc);
  const { patchedEntries, threeDts } = layer1._internal ?? {};
  delete layer1._internal;
  const layer2 = auditLayer2();
  const layer3 = auditLayer3(cppReg.data, patchedEntries, threeDts);
  const layer4 = auditLayer4();
  const layer5 = opts.noLayer5 ? { skipped: true } : auditLayer5(cppReg.data, layer2, layer4, patchedEntries, threeDts);

  const strictFailures = [
    ...layer1.crashTraps_1A.map((x) => ({ layer: "1A", ...x })),
    ...layer1.downcastAndNullTraps_1C.map((x) => ({ layer: "1C", ...x })),
    ...layer2.invalidScriptwOps_2A.map((x) => ({ layer: "2A", ...x })),
  ];

  return {
    timestamp: new Date().toISOString(),
    summary: {
      layer1_generatedOk: layer1.generatedOk,
      // Both read the generated bindings: without a scriptw checkout their zero counts prove nothing.
      layer1C_skippedChecks: layer1.generatedOk ? [] : ["catalog_patch_subclass_gap", "adoptMaterial_missing_subclass"],
      layer1A_crashTraps: layer1.crashTraps_1A.length,
      layer1B_unexposedClasses: layer1.unexposed_1B.classes.length,
      layer1B_unexposedConstants: layer1.unexposed_1B.constants.length,
      layer1B_unexposedMembers: layer1.unexposed_1B.membersCount,
      layer1C_downcastAndNullTraps: layer1.downcastAndNullTraps_1C.length,
      layer2A_invalidTslOps: layer2.invalidScriptwOps_2A.length,
      layer2B_missingCppConstants: layer2.missingFromScriptw_2B.cppConstants.length,
      layer2B_missingCppFunctions: layer2.missingFromScriptw_2B.cppFunctionsAndEffects.length,
      layer2B_missingCppMethods: layer2.missingFromScriptw_2B.cppMethods.length,
      layer2B_missingV8Supported: layer2.missingFromScriptw_2B.v8SupportedExports.length,
      layer3_v8CoreThreeMissing: layer3.v8CoreThreeMissingInScriptw.length,
      layer3_skiaCanvasMissing: layer3.skiaCanvasSupportedMissingInScriptw.length,
      layer5_missingSpecifiers: layer5.skipped ? 0 : layer5.missingSpecifiers.length,
      layer5_missingSymbolsCount: layer5.skipped ? 0 : layer5.missingSymbols.length,
      layer5_missingDomAndCanvas: layer5.skipped ? 0 : layer5.missingDomAndCanvas.length,
      strictFailuresCount: strictFailures.length,
    },
    layer1,
    layer2,
    layer3,
    layer4,
    layer5,
    strictFailures,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  const report = await runAudit(opts);
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("=== Scriptw Native API Parity Audit ===");
    console.log(JSON.stringify(report.summary, null, 2));
    if (report.strictFailures.length > 0) {
      console.log("\n--- Strict Failures (1A / 1C / 2A) ---");
      for (const f of report.strictFailures.slice(0, 60)) {
        console.log(` [${f.layer}] ${f.kind}: ${f.class ?? f.member ?? f.name}${f.member && f.class ? `.${f.member}` : ""}${f.at ? ` (${f.at})` : ""}${f.missingOnSubclasses ? ` (missing on ${f.missingOnSubclasses.length} subclasses: ${f.missingOnSubclasses.slice(0, 5).join(", ")})` : ""}`);
      }
    }
    if (!report.layer5.skipped) {
      console.log("\n--- Layer 5 Top Missing Specifiers ---");
      for (const s of report.layer5.missingSpecifiers.slice(0, 15)) {
        console.log(`  ${s.specifier} (${s.projectCount} projects, ${s.occurrences} hits)`);
      }
      console.log("\n--- Layer 5 Top Missing Symbols ---");
      for (const s of report.layer5.missingSymbols.slice(0, 25)) {
        console.log(`  ${s.symbol} (${s.projectCount} projects, ${s.occurrences} hits)`);
      }
      console.log("\n--- Layer 5 Top Missing DOM/Canvas2D Calls ---");
      for (const s of report.layer5.missingDomAndCanvas.slice(0, 15)) {
        console.log(`  ${s.call} (${s.projectCount} projects, ${s.occurrences} hits)`);
      }
    }
  }
  if (opts.strict && !report.summary.layer1_generatedOk)
    console.error("TN_SCRIPTW_AUDIT_NO_BINDINGS: --strict needs the generated bindings; point SCRIPTW_SRC at a built scriptw checkout.");
  if (opts.strict && (report.strictFailures.length > 0 || !report.summary.layer1_generatedOk)) {
    process.exit(1);
  }
}
