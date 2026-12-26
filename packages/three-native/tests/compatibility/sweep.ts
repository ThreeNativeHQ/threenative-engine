/**
 * Three.js API parity sweep. Run generated shapes against pinned three and each game facade.
 * A single-target run can expose gaps. Only paired passes can close them.
 *
 *   tsx tests/compatibility/sweep.ts <module.js> --native <tn-native-engine-tsl-js> --out pair.json
 *   tsx tests/compatibility/sweep.ts <tn-native-engine-abi-module.js> [--out report.json]
 *   tsx tests/compatibility/sweep.ts <module.js> --check tests/compatibility/sweep-baseline.json
 *   tsx tests/compatibility/sweep.ts <module.js> --native <driver> --write-baseline tests/compatibility/sweep-baseline.json
 *                               (also rewrites src/unsupported-field-table.ts, the table of ignored renderer fields)
 *
 * A gap is a case upstream answers and the engine does not: the member is missing, it throws, or a
 * plain number, boolean or string answer differs. A case upstream itself throws on is not a gap.
 * The method list comes from upstream's prototype chain, the argument types from the catalog
 * overloads along the class's `extends` chain; a method with no typed overload is counted, not
 * guessed. `--check` fails on a gap the baseline does not list (a ratchet: the list only shrinks)
 * and names every listed gap that now passes, so the fix removes it from the baseline.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  ArcCurve,
  CatmullRomCurve3,
  CubicBezierCurve,
  CubicBezierCurve3,
  Curve,
  CurvePath,
  EllipseCurve,
  LineBasicMaterial,
  LineCurve,
  LineCurve3,
  MeshBasicMaterial,
  MeshBasicNodeMaterial,
  MeshLambertMaterial,
  MeshLambertNodeMaterial,
  MeshPhongMaterial,
  MeshPhongNodeMaterial,
  MeshPhysicalMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
  NodeMaterial,
  Path,
  PointsMaterial,
  QuadraticBezierCurve,
  QuadraticBezierCurve3,
  Raycaster,
  RectAreaLight,
  Shape,
  SplineCurve,
  SpriteMaterial,
  SpriteNodeMaterial,
} from "three/webgpu";

import type { TnAbiModule } from "../../src/browser-backend.js";
import { bindWebEngine } from "../../src/browser-entry.js";

import { type ICatalogClass, type Ns, groupKey, runSweep } from "./sweep-cases.js";
export { argumentLists, buildCases, groupKey, runCases, type IGap } from "./sweep-cases.js";
type Outcomes = ReturnType<typeof runSweep>["outcomes"];
const PACKAGE_ROOT = path.join(import.meta.dirname, "..", "..");
/**
 * The fields the renderer ignores (PRD-961), as `{ Class: { field: upstream default } }`: every
 * `Class.field (read)` gap on a material, texture or render target that three/webgpu reads (a field
 * its renderer never mentions is ignored there too). The engine warns once when a game writes one
 * (`src/unsupported-fields.ts`); `--check` fails when the committed file drifts from the live gaps.
 */
export function unsupportedFieldTable(
  gaps: readonly { id: string; detail: string }[],
  reads: (field: string) => boolean,
): Record<string, Record<string, boolean | number | string | null>> {
  const table: Record<string, Record<string, boolean | number | string | null>> = {};
  for (const gap of [...gaps].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const match = /^(\w+)\.(\w+) \(read\)$/.exec(gap.id);
    const [, name, field] = match ?? [];
    if (name === undefined || field === undefined || !/Material|Texture|RenderTarget/.test(name))
      continue;
    if (/^is[A-Z]/.test(field) || !reads(field)) continue;
    const fields = table[name] ?? {};
    fields[field] = upstreamDefault(gap.detail);
    table[name] = fields;
  }
  return table;
}

/** The value in "three <value>, engine undefined": a boolean, number or string; else null. */
function upstreamDefault(detail: string): boolean | number | string | null {
  const value = /^three (.*), engine undefined$/.exec(detail)?.[1];
  if (value === undefined || value === "null" || value === "object") return null;
  if (value === "true" || value === "false") return value === "true";
  const number = Number(value);
  return value !== "" && Number.isFinite(number) ? number : value === "Infinity" ? null : value;
}

/** Whether three/webgpu's renderer or node system mentions the field at all. */
function upstreamReads(): (field: string) => boolean {
  // three/webgpu resolves to <three>/build/three.webgpu.js.
  const entry = createRequire(path.join(PACKAGE_ROOT, "..", "core", "package.json")).resolve(
    "three/webgpu",
  );
  const root = path.join(path.dirname(path.dirname(entry)), "src");
  let text = "";
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".js")) text += readFileSync(full, "utf8");
    }
  };
  for (const dir of ["renderers/common", "renderers/webgpu", "nodes"]) walk(path.join(root, dir));
  return (field) => new RegExp(`\\b${field}\\b`).test(text);
}

const FIELD_TABLE = path.join(PACKAGE_ROOT, "src", "unsupported-field-table.ts");
const BASELINE = path.join(import.meta.dirname, "sweep-baseline.json");
/** The table as a TypeScript module, so the published package and the native bundler carry it as source. */
const tableText = (gaps: readonly { id: string; detail: string }[]) =>
  `// Generated by tests/compatibility/sweep.ts --write-baseline from the sweep gaps: do not edit.
// The renderer fields three/webgpu reads and the engine does not port, with upstream's default.
// quality-allow: the sweep writes this table as JSON; formatting it splits every default across lines and hides the diff.
// biome-ignore format: generated
export const UNSUPPORTED_FIELDS = ${JSON.stringify(Object.entries(unsupportedFieldTable(gaps, upstreamReads())), null, 2)} as const;
`;

/**
 * The ratchet: a gap the baseline does not list is new; a listed gap whose case ran and passed is
 * fixed. A listed gap whose case no longer runs (a catalog type the generator cannot build) is
 * neither: it is reported as unrun, so a case that vanished cannot pass as a fix.
 */
export function compareBaseline(
  known: readonly string[],
  gaps: readonly { id: string; detail: string }[],
  outcomes: Outcomes,
  peer?: Outcomes,
): { fresh: { id: string; detail: string }[]; fixed: string[]; unrun: string[] } {
  const listed = new Set(known);
  const found = new Set(gaps.map((gap) => gap.id));
  const passed = (id: string) => outcomes[id] === "pass" && peer?.[id] === "pass";
  const cleared = known.filter((id) => !found.has(id));
  return {
    fresh: gaps.filter((gap) => !listed.has(gap.id)),
    fixed: cleared.filter((id) => passed(id)),
    unrun: cleared.filter((id) => !passed(id)),
  };
}

async function wasmSweep(modulePath: string) {
  const upstream = (await import(
    pathToFileURL(
      createRequire(path.join(PACKAGE_ROOT, "..", "core", "package.json")).resolve("three/webgpu"),
    ).href
  )) as Ns;
  type SweepAbi = TnAbiModule & { _tnw_sweep_trace: (start: number) => number };
  const createTnAbi = createRequire(import.meta.url)(
    path.resolve(modulePath),
  ) as () => Promise<SweepAbi>;
  const names = Object.keys(upstream);
  const make = async () => {
    const abi = await createTnAbi();
    if (typeof abi._tnw_sweep_trace !== "function")
      throw Error("Rebuild the Wasm sweep module for tracing");
    return { abi, ns: await bindWebEngine(async () => abi, names) };
  };
  const instances = [await make(), await make()];
  let current = instances[0];
  const engine = () => {
    current = instances.shift();
    if (!current) throw Error("No fresh Wasm instance after repeated traps");
    return current.ns;
  };
  const trace = (start: boolean) => {
    if (!current) throw Error("Missing Wasm instance");
    return current.abi.UTF8ToString(current.abi._tnw_sweep_trace(Number(start)));
  };
  const catalog = JSON.parse(
    readFileSync(path.join(PACKAGE_ROOT, "api", "catalog.json"), "utf8"),
  ) as { entries: ICatalogClass[] };
  return { upstream, wasm: runSweep(upstream, catalog.entries, engine, trace) };
}

function nativeSweep(driver: string): ReturnType<typeof runSweep> {
  const requireNative = createRequire(
    path.join(PACKAGE_ROOT, "..", "runtime-native", "package.json"),
  );
  const { buildSync } = requireNative("esbuild");
  const { outputFiles } = buildSync({
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
        import * as upstream from "three/webgpu";
        import catalog from "../../api/catalog.json";
        import * as engine from "../../../runtime-native/src/engine/player/core-webgpu.mjs";
        import { runSweep } from "./sweep-cases.ts";
        if (typeof globalThis.__tnSweepTrace !== "function") throw Error("Missing native trace hook");
        globalThis.sweepResult = JSON.stringify(runSweep(upstream, catalog.entries, () => engine, globalThis.__tnSweepTrace));
      `,
    },
    bundle: true,
    keepNames: true,
    write: false,
    format: "iife",
    define: { "import.meta.env": "undefined" },
    footer: { js: "globalThis.sweepResult;" },
  });
  const result = spawnSync(path.resolve(driver), ["--sweep"], {
    input: outputFiles[0].text,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw Error(`Native sweep failed (${result.signal ?? result.status}): ${result.stderr}`);
  const report = JSON.parse(result.stdout) as ReturnType<typeof runSweep>;
  if (!Object.keys(report.outcomes).length) throw Error("Empty native sweep");
  return report;
}

const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
type Report = ReturnType<typeof runSweep>;

export function validateSweep(report: Omit<Report, "untyped" | "ungenerated">, expected: Outcomes) {
  const ids = Object.keys(report.outcomes);
  if (
    !ids.length ||
    ids.length !== Object.keys(expected).length ||
    ids.some((id) => !Object.hasOwn(expected, id))
  )
    throw Error("Differential case inventory differs");
  const compared = ids.filter((id) =>
    ["pass", "missing", "throws", "mismatch"].includes(report.outcomes[id] ?? ""),
  );
  const refused = ids.filter((id) => report.outcomes[id] === "upstream-refused");
  const skipped = ids.filter((id) =>
    ["class-blocked", "unsupported"].includes(report.outcomes[id] ?? ""),
  );
  if (
    compared.length !== report.compared ||
    refused.length !== report.refused ||
    compared.length + refused.length + skipped.length !== ids.length
  )
    throw Error("Invalid differential counts");
  const failed = new Set(report.gaps.filter((gap) => gap.kind !== "class").map((gap) => gap.id));
  for (const id of compared) {
    if (failed.has(id) !== (report.outcomes[id] !== "pass"))
      throw Error(`Contradictory gap for ${id}`);
    if (
      report.outcomes[id] === "pass" &&
      (!Array.isArray(report.crossings[id]) ||
        !Array.isArray(report.sites[id]) ||
        !Array.isArray(report.bodies[id]) ||
        typeof report.sameReceiver[id] !== "boolean")
    )
      throw Error(`Missing trace for ${id}`);
    if (
      report.bodies[id]?.some(
        (line) =>
          typeof line !== "string" || !/^engine\/[\w/]+\.cpp:[1-9]\d* \w+::\w+$/u.test(line),
      )
    )
      throw Error(`Invalid body trace for ${id}`);
  }
}

// Only unambiguous dispatches. Multiple bindings need a correlated trace.
type Dispatch = Pick<
  Report,
  "outcomes" | "sites" | "bodies" | "crossings" | "sameReceiver" | "dispatches"
>;
const powerWrites = new Set([
  "RectAreaLight.power = 0",
  "RectAreaLight.power = -2",
  "RectAreaLight.power = 11.5",
]);
const areaPower = Object.getOwnPropertyDescriptor(RectAreaLight.prototype, "power");

function operation(upstream: Ns, id: string) {
  if (powerWrites.has(id)) {
    const descriptor = Object.getOwnPropertyDescriptor(RectAreaLight.prototype, "power");
    if (
      upstream.RectAreaLight !== RectAreaLight ||
      RectAreaLight.prototype.constructor !== RectAreaLight ||
      typeof descriptor?.set !== "function" ||
      typeof descriptor.get !== "function" ||
      descriptor.set !== areaPower?.set ||
      descriptor.get !== areaPower?.get
    )
      return;
    return { receiver: "RectAreaLight", owner: "RectAreaLight", method: "power", setter: true };
  }
  const write = /^(\w+)\.(needsUpdate|needsPMREMUpdate) = (?:true|false|1)$/u.exec(id);
  const [, receiver, method] = write ?? /^(\w+)\.(\w+)\(/u.exec(id) ?? [];
  if (!receiver || !method) return;
  const ctor = upstream[receiver] as { prototype?: object; name?: string } | undefined;
  let prototype = ctor?.prototype;
  while (prototype && !Object.hasOwn(prototype, method))
    prototype = Object.getPrototypeOf(prototype);
  if (!prototype) return;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, method);
  const owner = prototype.constructor?.name;
  if (!owner) return;
  if (write) {
    // Resolve the nearest write-only descriptor. A shadow, alias or hidden base is not evidence.
    if (
      ctor?.name !== receiver ||
      ctor.prototype?.constructor !== ctor ||
      typeof descriptor?.set !== "function" ||
      descriptor.get !== undefined ||
      upstream[owner] !== prototype.constructor ||
      prototype.constructor.prototype !== prototype
    )
      return;
  } else if (typeof descriptor?.value !== "function") return;
  return { receiver, owner, method, setter: !!write };
}

// The getter and setter share a public name. Pin both line numbers to the current
// sources so two equally stale reports cannot turn the getter into setter proof.
function traceLine(file: string, marker: RegExp) {
  const source = readFileSync(path.join(PACKAGE_ROOT, "../runtime-native/src", file), "utf8");
  const [match, duplicate] = source.matchAll(marker);
  if (!match || duplicate) return;
  return `${file}:${source.slice(0, match.index).split("\n").length}`;
}

function areaPowerTrace(site: string, body: string) {
  const setter = traceLine(
    "engine/abi/bindings_material.cpp",
    /b\.setters\["power"\]\s*=\s*\[\][^{]*\{\s*as<RectAreaLight>\(\w+\)\s*->\s*setPower\(/gu,
  );
  const trace = traceLine(
    "engine/scene/lights.cpp",
    /(?<=void\s+RectAreaLight::setPower\([^)]*\)\s*\{\s*)TN_TRACE_OPERATION\(\);/gu,
  );
  return (
    setter !== undefined &&
    trace !== undefined &&
    site === setter &&
    body === `${trace} RectAreaLight::setPower`
  );
}

// The web and desktop facades ask for flat hit records. Restrict both spellings
// to the exact Raycaster binding and its receiver-taking C++ implementation.
function rayTrace(method: "intersectObject" | "intersectObjects", helper: string) {
  const binding = (name: string, pack: string) =>
    traceLine(
      "engine/abi/bindings_scene.cpp",
      new RegExp(
        String.raw`b\.methods\["${name}"\]\s*=\s*\[\][^{]*\{[^{}]*return\s+${pack}\(store,\s*as<Raycaster>\(self\)->${method}\(`,
        "gu",
      ),
    );
  const entry = traceLine(
    "engine/scene/raycaster.cpp",
    new RegExp(
      String.raw`(?<=std::vector<Intersection>&\s+Raycaster::${method}\([^)]*std::vector<Intersection>&\s+target\)\s*const\s*\{\s*)TN_TRACE_OPERATION\(\);`,
      "gu",
    ),
  );
  return {
    helper,
    original: Raycaster.prototype[method],
    direct: binding(method, "intersections"),
    flat: binding(helper, "flatIntersections"),
    body: entry && `${entry} Raycaster::${method}`,
  };
}
const rays = {
  intersectObject: rayTrace("intersectObject", "__tnIntersectObject"),
  intersectObjects: rayTrace("intersectObjects", "__tnIntersectObjects"),
};

function raySample(
  upstream: Ns,
  op: NonNullable<ReturnType<typeof operation>>,
  site: string,
  body: string,
  helper?: string,
) {
  const { receiver, owner, method } = op;
  if (
    (receiver !== "Raycaster" && owner !== "Raycaster") ||
    (method !== "intersectObject" && method !== "intersectObjects")
  )
    return helper === undefined;
  const expected = rays[method];
  const descriptor = Object.getOwnPropertyDescriptor(Raycaster.prototype, method);
  return (
    owner === "Raycaster" &&
    receiver === owner &&
    upstream.Raycaster === Raycaster &&
    Raycaster.prototype.constructor === Raycaster &&
    typeof descriptor?.value === "function" &&
    descriptor.value === expected.original &&
    body === expected.body &&
    (helper === undefined
      ? site === expected.direct
      : helper === expected.helper && site === expected.flat)
  );
}

// CurveT implements Curve for both dimensions. The engine's 2D Path also implements
// CurvePath. Bind each inherited operation to the exact typed call and traced overload.
const geometryABI = "engine/abi/bindings_geometry.cpp";
const arcRevisionSite = traceLine(
  geometryABI,
  /b\.getters\["__arcRevision"\]\s*=[^;\n]*as<C>\(self\)->arcRevision\(\)/gu,
);
type PinnedClass = { name: string; prototype: object };
const sharedEntries = new Map<
  string,
  {
    api: "three" | "three/webgpu";
    matches: (ns: Ns, owner: string, site: string, body: string, id: string) => boolean;
  }
>();

function bindSharedEntry(
  ctor: PinnedClass,
  base: PinnedClass,
  method: string,
  binding: string | undefined,
  entry: string | undefined,
  symbol: string,
  api: "three" | "three/webgpu",
) {
  const original = Object.getOwnPropertyDescriptor(base.prototype, method)?.value;
  const declaring = () => {
    let p: object | null = ctor.prototype;
    while (p && !Object.hasOwn(p, method)) p = Object.getPrototypeOf(p);
    return p;
  };
  if (declaring() !== base.prototype) return; // e.g. LineCurve overrides getTangent.
  sharedEntries.set(`${ctor.name}.${method}`, {
    api,
    matches: (ns, owner, site, body, id) =>
      ns[ctor.name] === ctor &&
      ctor.prototype.constructor === ctor &&
      ns[owner] === base &&
      owner === base.name &&
      base.prototype.constructor === base &&
      declaring() === base.prototype &&
      typeof original === "function" &&
      Object.getOwnPropertyDescriptor(base.prototype, method)?.value === original &&
      binding !== undefined &&
      binding === site &&
      entry !== undefined &&
      body === `${entry} ${symbol}::${method}` &&
      (method !== "copy" || materialShape(ns, ctor, id)),
  });
}

for (const [kind, receivers] of [
  ["C", [ArcCurve, CubicBezierCurve, EllipseCurve, LineCurve, QuadraticBezierCurve, SplineCurve]],
  ["CurveType", [CatmullRomCurve3, CubicBezierCurve3, LineCurve3, QuadraticBezierCurve3]],
  ["P", [CurvePath, Path, Shape]],
] as const) {
  for (const method of [
    "getPoint",
    "getPointAt",
    "getTangent",
    "getTangentAt",
    "getPoints",
    "getSpacedPoints",
    "getLengths",
  ]) {
    if (method === "getPoint" && kind !== "P") continue;
    const pathMethod =
      kind === "P" && ["getPoint", "getPoints", "getSpacedPoints"].includes(method);
    const base = pathMethod ? CurvePath : Curve;
    const type = kind === "P" && !pathMethod && method !== "getLengths" ? "C" : kind;
    const indirect = method === "getLengths" || (pathMethod && method === "getSpacedPoints");
    const variable = type === "P" ? "path" : "curve";
    const assign = indirect ? String.raw`const auto\* ${variable} = ` : "";
    const call = indirect ? String.raw`;[^{}]*?\b${variable}` : "";
    const binding = traceLine(
      geometryABI,
      new RegExp(
        String.raw`b\.methods\["${method}"\]\s*=\s*\[\]\(void\* self,[^{]*\{(?:\s*try\s*\{)?[^{}]*?${assign}as<${type}>\(self\)${call}->${method}\(`,
        "gu",
      ),
    );
    const extra =
      !pathMethod || method === "getPoint"
        ? ""
        : method === "getPoints"
          ? ", bool& appendedFirst"
          : String.raw`, std::vector<bool>\* missing`;
    const cpp = pathMethod ? "Path" : "CurveT<V>";
    const entry = traceLine(
      "engine/scene/curves.cpp",
      new RegExp(
        String.raw`(?<=\b${cpp}::${method}\(double \w+${extra}\) const \{\s*)TN_TRACE_OPERATION\(\);`,
        "gu",
      ),
    );
    for (const ctor of receivers)
      bindSharedEntry(ctor, base, method, binding, entry, pathMethod ? "Path" : "CurveT", "three");
  }
}

// Only the observed value/identity and retained-plane cases. Shader wrapper slots
// and userData are also mirrored by the facades and receive no execution credit.
const materialABI = "engine/abi/bindings_material.cpp";
const materialCopy = traceLine(
  materialABI,
  /b\.methods\["copy"\]\s*=\s*\[\][^{]*\{\s*as<Material>\(self\)->copy\(\*store\.shared<Material>\(a\.at\(0\), "Material"\)\);/gu,
);
const copyBody = traceLine(
  "engine/scene/material.cpp",
  /(?<=Material& Material::copy\(const Material& source\) \{\s*)TN_TRACE_OPERATION\(\);(?=(?:(?!\n\}).)*\*this = source;\s*cloneClippingPlanes\(\*this\);)/gsu,
);
const planeSync = traceLine(
  materialABI,
  /b\.setters\["clippingPlanes"\]\s*=\s*\[\][^{]*\{\s*auto& material = \*as<Material>\(self\);/gu,
);

function materialShape(ns: Ns, ctor: PinnedClass, id: string) {
  if (id === `${ctor.name}.copy(${ctor.name}) [retained clipping planes]`)
    return planeSync !== undefined;
  return [MeshBasicMaterial, MeshStandardMaterial, MeshPhysicalMaterial].some(
    (src) =>
      id === `${ctor.name}.copy(${src.name})` &&
      ns[src.name] === src &&
      src.prototype.constructor === src,
  );
}
for (const ctor of [
  LineBasicMaterial,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PointsMaterial,
  SpriteMaterial,
])
  bindSharedEntry(ctor, ctor, "copy", materialCopy, copyBody, "Material", "three");
for (const ctor of [
  NodeMaterial,
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  MeshPhongNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  SpriteNodeMaterial,
])
  bindSharedEntry(ctor, NodeMaterial, "copy", materialCopy, copyBody, "Material", "three/webgpu");

function sharedDispatch(r: Dispatch, id: string, method: string, site: string, body: string) {
  const calls = r.crossings[id];
  const sites = r.sites[id];
  if (method === "copy") {
    if (r.bodies[id]?.length !== 1) return false;
    if (id.endsWith(" [retained clipping planes]"))
      return (
        planeSync !== undefined &&
        sites?.length === 2 &&
        sites[0] === planeSync &&
        sites[1] === site &&
        calls?.length === 2 &&
        calls[0] === "clippingPlanes" &&
        calls[1] === method
      );
  }
  if (sites?.[0] !== site || r.bodies[id]?.filter((b) => b === body).length !== 1) return false;
  // The length cache also reads its revision. Check both arrays in their reported order.
  return method === "getLengths"
    ? arcRevisionSite !== undefined &&
        sites.length === 2 &&
        sites[1] === arcRevisionSite &&
        calls?.length === 2 &&
        calls[0] === "__arcRevision" &&
        calls[1] === method
    : sites.length === 1 && calls?.length === 1 && calls[0] === method;
}

export function pairedImplementations(
  upstream: Ns,
  wasm: Dispatch,
  native: Dispatch,
  mode: "single" | "ordered" = "single",
) {
  const matches: Record<string, { site: string; body: string; setter?: true; helper?: string }> =
    {};
  for (const [id, result] of Object.entries(wasm.outcomes)) {
    if (result !== "pass" || native.outcomes[id] !== "pass") continue;
    const op = operation(upstream, id);
    if (!op || (op.setter && mode !== "ordered")) continue;
    const { owner, method, setter } = op;
    const site = mode === "ordered" ? wasm.dispatches[id]?.site : wasm.sites[id]?.[0];
    const body = wasm.bodies[id]?.[0];
    const shared = sharedEntries.get(`${op.receiver}.${method}`);
    const power = powerWrites.has(id);
    const dispatch = mode === "ordered" ? wasm.dispatches[id]?.method : method;
    if (!dispatch) continue;
    const helper = dispatch === method ? undefined : dispatch;
    if (mode === "ordered" && !raySample(upstream, op, site ?? "", body ?? "", helper)) continue;
    if (
      !body ||
      (power && !areaPowerTrace(site ?? "", body)) ||
      !site ||
      !/^engine\/abi\/[\w/]+\.cpp:[1-9]\d*$/u.test(site) ||
      (setter &&
        !power &&
        !(
          owner === "BundleGroup"
            ? /^engine\/scene\/nodes\.cpp:[1-9]\d* BundleGroup::needsUpdate$/u
            : /^engine\/scene\/material\.cpp:[1-9]\d* \w+::\w+$/u
        ).test(body ?? "")) ||
      (shared
        ? mode !== "ordered" || !shared.matches(upstream, owner, site, body, id)
        : !power && !body.endsWith(` ${owner}::${method}`))
    )
      continue;
    if (
      [wasm, native].every(
        (r) =>
          r.sameReceiver[id] === true &&
          (mode === "ordered"
            ? r.dispatches[id]?.method === dispatch &&
              r.dispatches[id]?.site === site &&
              r.dispatches[id]?.setter === (setter ? true : undefined) &&
              (!setter || (r.crossings[id]?.length === 1 && r.sites[id]?.length === 1)) &&
              r.crossings[id]?.includes(dispatch) &&
              r.sites[id]?.includes(site) &&
              (!helper ||
                (r.crossings[id]?.filter((name) =>
                  /^(?:__tnIntersectObjects?|__tnIntersectionPoints|intersectObjects?)$/u.test(
                    name,
                  ),
                ).length === 1 &&
                  r.sites[id]?.filter((name) => name === site).length === 1 &&
                  r.bodies[id]?.filter((name) => name === body).length === 1))
            : r.crossings[id]?.length === 1 &&
              r.crossings[id]?.[0] === method &&
              r.sites[id]?.length === 1 &&
              r.sites[id]?.[0] === site) &&
          (!shared || sharedDispatch(r, id, method, site, body)) &&
          (!power || r.bodies[id]?.length === 1) &&
          r.bodies[id]?.[0] === body,
      )
    )
      matches[id] = setter
        ? { site, body, setter: true }
        : helper
          ? { site, body, helper }
          : { site, body };
  }
  return matches;
}

function receipt(target: string, report: Report, known: string[], peer?: Outcomes) {
  const { gaps, compared, refused, outcomes, untyped } = report;
  const groups = new Map<string, string[]>();
  for (const gap of gaps) {
    const key = `${gap.kind}: ${groupKey(gap.detail)}`;
    groups.set(key, [...(groups.get(key) ?? []), gap.id]);
  }
  const ranked = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  const summary = {
    cases: Object.keys(outcomes).length,
    pass: Object.values(outcomes).filter((v) => v === "pass").length,
    unsupported: Object.values(outcomes).filter((v) => v === "unsupported").length,
    classBlocked: Object.values(outcomes).filter((v) => v === "class-blocked").length,
    passingWithBindingSite: Object.entries(report.sites).filter(
      ([id, sites]) => outcomes[id] === "pass" && sites.length > 0,
    ).length,
    noCrossing: Object.values(report.crossings).filter((names) => names.length === 0).length,
    compared,
    refusedByThree: refused,
    gaps: gaps.length,
    groups: ranked.length,
    untypedMethods: untyped.length,
    ungenerated: report.ungenerated.length,
  };
  process.stdout.write(`${target} ${JSON.stringify(summary)}\n`);
  for (const [key, ids] of ranked.slice(0, 40))
    process.stdout.write(
      `${String(ids.length).padStart(5)}  ${key}\n         e.g. ${ids.slice(0, 3).join(" | ")}\n`,
    );

  return {
    target,
    summary,
    ...report,
    ...compareBaseline(known, gaps, outcomes, peer),
    groups: ranked.map(([key, ids]) => ({ key, count: ids.length, ids })),
  };
}

/** Join actual ordered method and setter entries to declared owners, retaining the receiver in each case ID.
 * A sampled ID can still have unexercised receivers, overloads and dispatch paths. */
export function methodEvidence(
  ids: readonly string[],
  upstream: Ns,
  cases: readonly string[],
  ordered: ReturnType<typeof pairedImplementations>,
) {
  const inventory = new Set(ids);
  if (
    !ids.length ||
    inventory.size !== ids.length ||
    !Object.keys(upstream).length ||
    !cases.length
  )
    throw Error("Incomplete route evidence input");
  const resolve = (kind: string, key: string) => {
    const core = `three ${kind} ${key}`;
    const web = `three/webgpu ${kind} ${key}`;
    if (inventory.has(core) === inventory.has(web)) return undefined;
    return inventory.has(core) ? core : web;
  };
  const sampled: Record<string, string[]> = {};
  const unproven: string[] = [];
  for (const signature of cases) {
    const op = operation(upstream, signature);
    const sample = ordered[signature];
    if (!op || !sample?.body || !resolve("classes", op.receiver)) {
      unproven.push(signature);
      continue;
    }
    const { owner, method, setter } = op;
    const shared = sharedEntries.get(`${op.receiver}.${method}`);
    const source =
      shared && method === "copy" ? /\.copy\((\w+)\)$/u.exec(signature)?.[1] : undefined;
    const route = resolve(setter ? "accessors" : "methods", `${owner}.${method}`);
    if (
      !route ||
      sample.setter !== (setter ? true : undefined) ||
      !raySample(upstream, op, sample.site, sample.body, sample.helper) ||
      (sample.helper !== undefined &&
        (resolve("classes", op.receiver) !== "three classes Raycaster" ||
          route !== `three methods Raycaster.${method}`)) ||
      (setter && resolve("classes", owner) !== `${route.split(" ")[0]} classes ${owner}`) ||
      (shared
        ? route !== `${shared.api} methods ${owner}.${method}` ||
          resolve("classes", op.receiver) !== `${shared.api} classes ${op.receiver}` ||
          resolve("classes", owner) !== `${shared.api} classes ${owner}` ||
          (source && resolve("classes", source) !== `three classes ${source}`) ||
          !shared.matches(upstream, owner, sample.site, sample.body, signature)
        : powerWrites.has(signature)
          ? route !== "three accessors RectAreaLight.power" ||
            !areaPowerTrace(sample.site, sample.body)
          : !sample.body.endsWith(` ${owner}::${method}`))
    ) {
      unproven.push(signature);
      continue;
    }
    sampled[route] ??= [];
    sampled[route].push(signature);
  }
  return { sampled, withoutSample: ids.filter((id) => !Object.hasOwn(sampled, id)), unproven };
}

function readMethodEvidence(
  file: string,
  upstream: Ns,
  cases: readonly string[],
  ordered: ReturnType<typeof pairedImplementations>,
) {
  const source = readFileSync(file);
  const { covered, missing, revision } = JSON.parse(source.toString());
  if (revision !== "188" || !Array.isArray(covered) || !Array.isArray(missing))
    throw Error("Expected a pinned cpp-coverage inventory");
  const ids = [...covered, ...missing].sort();
  if (
    hash(JSON.stringify(ids)) !== "438ef7d1e2cb41fc290ba81d7dd6ac35f73b0669dbb7540ca0e4a904279a2ce6"
  )
    throw Error("Pinned route inventory differs");
  return { inventoryHash: hash(source), ...methodEvidence(ids, upstream, cases, ordered) };
}

async function main(argv: readonly string[]): Promise<number> {
  const modulePath = argv[0];
  if (modulePath === undefined || modulePath.startsWith("--"))
    throw new Error(
      "usage: sweep.ts <tn-native-engine-abi-module.js> [--out f] [--native driver --inventory details.json] [--check f | --write-baseline f]",
    );
  const flag = (name: string): string | null => {
    const at = argv.indexOf(name);
    if (at === -1) return null;
    const value = argv[at + 1];
    if (!value || value.startsWith("--")) throw Error(`Missing value for ${name}`);
    return value;
  };
  const write = flag("--write-baseline");
  const check = flag("--check");
  const out = flag("--out");
  if (write !== null && check !== null) throw Error("Cannot check and rewrite a baseline together");
  const baseline = check ?? (write && existsSync(write) ? write : BASELINE);
  if (out && path.resolve(out) === path.resolve(baseline))
    throw Error("Report would overwrite baseline");
  const known = JSON.parse(readFileSync(baseline, "utf8")) as string[];
  if (!Array.isArray(known) || !known.length || known.some((id) => typeof id !== "string" || !id))
    throw Error("Invalid or empty sweep baseline");
  const driver = flag("--native");
  const inventory = flag("--inventory");
  if (inventory && (!driver || !out || path.resolve(out) === path.resolve(inventory)))
    throw Error("--inventory needs --native and a separate --out report");
  if (write && !driver) throw Error("Baseline updates require both targets");
  const { upstream, wasm } = await wasmSweep(modulePath);
  const native = driver ? nativeSweep(driver) : undefined;
  validateSweep(wasm, wasm.outcomes);
  if (native) validateSweep(native, wasm.outcomes);
  const provenance = {
    revision: execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: PACKAGE_ROOT,
      encoding: "utf8",
    }).trim(),
    dirty: Boolean(
      execFileSync("git", ["status", "--porcelain"], {
        cwd: PACKAGE_ROOT,
        encoding: "utf8",
      }).trim(),
    ),
    facade: { wasm: "bindWebEngine", native: driver ? "core-webgpu (JS math)" : null },
    reference: JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "api/catalog.json"), "utf8"))
      .reference,
    cases: hash(JSON.stringify(Object.keys(wasm.outcomes).sort())),
    observers: hash(readFileSync(path.join(import.meta.dirname, "sweep-cases.ts"))),
    runner: hash(readFileSync(import.meta.filename)),
    wasm: hash(readFileSync(modulePath.replace(/\.js$/u, ".wasm"))),
    glue: hash(readFileSync(modulePath)),
    native: driver ? hash(readFileSync(driver)) : null,
  };
  const { gaps } = wasm;
  const web = receipt("wasm", wasm, known, native?.outcomes);
  const desktop = native ? receipt("native", native, known, wasm.outcomes) : undefined;
  const implementations = native ? pairedImplementations(upstream, wasm, native) : undefined;
  const orderedImplementations = native
    ? pairedImplementations(upstream, wasm, native, "ordered")
    : undefined;
  const routeEvidence =
    inventory && orderedImplementations
      ? readMethodEvidence(inventory, upstream, Object.keys(wasm.outcomes), orderedImplementations)
      : undefined;
  const { fixed, unrun, fresh } = web;
  if (out)
    writeFileSync(
      out,
      `${JSON.stringify({ ...web, provenance, implementations, orderedImplementations, routeEvidence, native: desktop }, null, 2)}\n`,
    );

  if (write !== null) {
    if (unrun.length || fresh.length || desktop?.unrun.length || desktop?.fresh.length)
      throw Error("Refusing to refresh unrun or new gaps");
    writeFileSync(write, `${JSON.stringify(gaps.map((gap) => gap.id).sort(), null, 2)}\n`);
    // The committed table follows the committed baseline only.
    if (path.resolve(write) === BASELINE) writeFileSync(FIELD_TABLE, tableText(gaps));
  }

  if (check !== null) {
    for (const receipt of desktop ? [web, desktop] : [web]) {
      for (const gap of receipt.fresh)
        process.stderr.write(`TN_SWEEP_NEW_GAP ${receipt.target} ${gap.id}: ${gap.detail}\n`);
      for (const id of receipt.unrun)
        process.stderr.write(`TN_SWEEP_UNRUN ${receipt.target} ${id}: no paired comparison\n`);
    }
    for (const id of fixed)
      process.stderr.write(`TN_SWEEP_FIXED ${id}: remove it from the baseline\n`);

    const stale = readFileSync(FIELD_TABLE, "utf8") !== tableText(gaps);
    if (stale)
      process.stderr.write(
        "TN_SWEEP_FIELD_TABLE_STALE src/unsupported-field-table.ts differs from the baseline: rerun with --write-baseline\n",
      );
    if (
      desktop?.fresh.length ||
      desktop?.unrun.length ||
      desktop?.fixed.length ||
      fresh.length > 0 ||
      fixed.length > 0 ||
      unrun.length > 0 ||
      stale
    )
      return 1;
    process.stdout.write("TN_SWEEP_OK\n");
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exitCode = await main(process.argv.slice(2));
