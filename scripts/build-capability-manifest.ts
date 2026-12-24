import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";

import { RELEVANCE_FLOOR, capabilitySituationTokens } from "../packages/engine-mcp/src/index.js";
import { CAPABILITY_PACKAGE_ALLOWLIST, isPublicClassOrFunction } from "./check-capability-docs.js";
import { CTX_MANIFEST_ENTRIES } from "./ctx-capabilities.js";
import { type INotOwnedCapability, NOT_OWNED_CAPABILITIES } from "./not-owned-capabilities.js";
import {
  REALISM_EFFECTS_COVERAGE,
  REALISM_EFFECTS_MANIFEST_ENTRIES,
  validateRealismEffectsCoverage,
} from "./realism-effects-coverage.js";
import { RENDER_CHAIN_MANIFEST_ENTRIES } from "./render-chain-capabilities.js";
import { TOOLING_MANIFEST_ENTRIES } from "./tooling-capabilities.js";
import { publicWorkspacePackagesWithExports } from "./workspace-packages.js";

/** The one committed manifest. `create-threenative` reads this copy; it keeps none of its own. */
export const CAPABILITY_MANIFEST_RELATIVE_PATH = "packages/core/capabilities.json";
// `@threenative/core` ships the same manifest so the capability MCP server still answers in a
// project that was not scaffolded and therefore has no committed copy of its own.
/** Where the copy sat before PRD-836; kept so a stale one is reported rather than silently used. */
export const CAPABILITY_MANIFEST_LEGACY_PATH = "packages/create-threenative/capabilities.json";

const MANIFEST_VERSION = 2 as const;

export type CapabilityKind = "class" | "function";

export interface ICapabilityManifestEntry {
  readonly symbol: string;
  readonly package: string;
  readonly importPath: string;
  readonly kind: CapabilityKind;
  readonly signature: string;
  /**
   * The type surface behind `signature`: an option bag's fields, and a class's public members, one
   * line each. Absent when the declaration has none an author can write. Only detail answers carry
   * it; a search row keeps its size (Studio PRD-136 owns that).
   */
  readonly members?: readonly string[];
  readonly summary: string;
  readonly situations: readonly string[];
  readonly aliases?: readonly string[];
  readonly example: string;
  readonly constraints: readonly string[];
  readonly overrides: readonly string[];
  readonly requires?: readonly string[];
  readonly supersedes: readonly string[];
  readonly deprecated?: readonly string[];
  /** The shipped TypeScript that implements it; present only for a package that publishes `src`. */
  readonly source?: string;
}

export interface IStarterKit {
  readonly name: string;
  readonly title: string;
  readonly blurb: string;
  /** The kit's genre plus its kit.json aliases, lowercase: the words that route a request to it. */
  readonly words: readonly string[];
}

export interface ICapabilityManifest {
  readonly version: typeof MANIFEST_VERSION;
  readonly entries: readonly ICapabilityManifestEntry[];
  readonly notOwned: readonly INotOwnedCapability[];
  /** Kits from `create-threenative/templates/<name>/kit.json`, so search needs no template files. */
  readonly starterKits?: readonly IStarterKit[];
}

export interface ICapabilityAllowlistEntry {
  readonly package: string;
  readonly symbol: string;
  readonly reason: string;
}

interface IParsedDocumentation {
  readonly summary: string;
  readonly situations: readonly string[];
  readonly aliases: readonly string[];
  readonly example: string;
  readonly constraints: readonly string[];
  readonly overrides: readonly string[];
  readonly requires: readonly string[];
  readonly supersedes: readonly string[];
  readonly deprecated: readonly string[];
}

interface IRawExport {
  readonly symbol: string;
  readonly declaration: ts.Declaration;
  readonly documentation: IParsedDocumentation;
}

interface ICapabilityCandidate extends IRawExport {
  readonly packageName: string;
  readonly importPath: string;
  readonly kind: CapabilityKind;
  readonly members?: readonly string[];
  readonly source?: string;
}

const EMPTY_DOCUMENTATION: IParsedDocumentation = {
  aliases: [],
  constraints: [],
  deprecated: [],
  example: "",
  overrides: [],
  requires: [],
  situations: [],
  summary: "",
  supersedes: [],
};

/**
 * Exports intentionally excluded from this manifest must be named here with a reason. Every other
 * exported class and function is a discoverable engine capability.
 */
export const CAPABILITY_ALLOWLIST: readonly ICapabilityAllowlistEntry[] = [
  {
    package: "@threenative/backend",
    symbol: "BackendRoom",
    reason:
      "Durable Object class a host binds and lists in its migrations; a game reaches a room through the client, never by importing this.",
  },
];

export function validateCapabilityAllowlist(allowlist: readonly ICapabilityAllowlistEntry[]): void {
  const invalid = allowlist.filter(
    (entry) =>
      entry.reason.trim().length === 0 ||
      entry.package.trim().length === 0 ||
      entry.symbol.trim().length === 0,
  );
  if (invalid.length === 0) return;
  throw new Error(
    `Capability allowlist entries require non-empty package, symbol, and reason: ${invalid
      .map((entry) => `${entry.package}:${entry.symbol}`)
      .join(", ")}`,
  );
}

function packageName(packageDirectory: string): string {
  const packageFile = path.join(packageDirectory, "package.json");
  const manifest = JSON.parse(readFileSync(packageFile)) as { name?: unknown };
  if (typeof manifest.name !== "string" || manifest.name.trim().length === 0) {
    throw new Error(`Capability package manifest has no name: ${packageFile}`);
  }
  return manifest.name;
}

function readFileSync(file: string): string {
  // The package manifests are tiny and this keeps export-map discovery synchronous while the AST
  // walk remains deterministic. All generated output is still written asynchronously below.
  return ts.sys.readFile(file) ?? "";
}

function conditionTarget(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const target = conditionTarget(item);
      if (target !== undefined) return target;
    }
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  for (const key of ["types", "import", "default", "require"]) {
    const target = conditionTarget(record[key]);
    if (target !== undefined) return target;
  }
  for (const item of Object.values(record)) {
    const target = conditionTarget(item);
    if (target !== undefined) return target;
  }
  return undefined;
}

function exportMapEntries(value: unknown): Array<[string, string]> {
  if (typeof value === "string" || Array.isArray(value)) {
    const target = conditionTarget(value);
    return target === undefined ? [] : [[".", target]];
  }
  if (typeof value !== "object" || value === null) return [];
  const record = value as Record<string, unknown>;
  const subpaths = Object.keys(record).filter((key) => key.startsWith("."));
  if (subpaths.length === 0) {
    const target = conditionTarget(value);
    return target === undefined ? [] : [[".", target]];
  }
  return subpaths.flatMap((subpath) => {
    const target = conditionTarget(record[subpath]);
    return target === undefined ? [] : [[subpath, target]];
  });
}

function sourceCandidates(packageDirectory: string, target: string): string[] {
  const relative = target
    .replace(/^\.\/dist\//u, "src/")
    .replace(/^\.\/src\//u, "src/")
    .replace(/^dist\//u, "src/")
    .replace(/^src\//u, "src/");
  const withoutDeclaration = relative.endsWith(".d.ts")
    ? relative.slice(0, -5)
    : relative.replace(/\.tsx?$/u, "");
  const candidates = [
    path.join(packageDirectory, `${withoutDeclaration}.ts`),
    path.join(packageDirectory, `${withoutDeclaration}.tsx`),
    path.join(packageDirectory, withoutDeclaration, "index.ts"),
    path.join(packageDirectory, withoutDeclaration, "index.tsx"),
  ];
  return [...new Set(candidates)];
}

function sourceFileForTarget(packageDirectory: string, target: string): string {
  const source = sourceCandidates(packageDirectory, target).find((file) => existsSync(file));
  if (source === undefined) {
    throw new Error(
      `Capability export target has no source file: ${path.join(packageDirectory, "package.json")} -> ${target}`,
    );
  }
  return source;
}

function parseSource(file: string): ts.SourceFile {
  const source = ts.sys.readFile(file);
  if (source === undefined) throw new Error(`Capability source file is unreadable: ${file}`);
  // A `.ts` file parsed as TSX reads `<T>(…) =>` as JSX and drops every export after it.
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
}

function resolveRelativeModule(from: string, specifier: string): string | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const withoutExtension = specifier.replace(/\.(?:[cm]?js|jsx|tsx?)$/u, "");
  const base = path.resolve(path.dirname(from), withoutExtension);
  const candidates = [
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.mts`,
    `${base}.cts`,
    // A vendored `.js` module ships its types as a `.d.ts` sidecar.
    `${base}.d.ts`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ];
  return candidates.find((file) => existsSync(file));
}

function documentationComment(source: ts.SourceFile, node: ts.Node): string | undefined {
  const prefix = source.text.slice(node.getFullStart(), node.getStart(source));
  const comments = [...prefix.matchAll(/\/\*\*([\s\S]*?)\*\//gu)];
  const comment = comments.at(-1)?.[1];
  return comment;
}

function parseDocumentation(comment: string | undefined): IParsedDocumentation {
  if (comment === undefined) return EMPTY_DOCUMENTATION;
  const lines = comment.split(/\r?\n/u).map((line) => line.replace(/^\s*\* ?/u, "").trimEnd());
  const situations: string[] = [];
  const aliases: string[] = [];
  const constraints: string[] = [];
  const overrides: string[] = [];
  const requires: string[] = [];
  const supersedes: string[] = [];
  const deprecated: string[] = [];
  const exampleLines: string[] = [];
  const summaryLines: string[] = [];
  let inExample = false;
  for (const line of lines) {
    const tag =
      /^@(situation|alias|constraint|example|override|requires|supersedes|deprecatedOption)\b(?:\s+(.*))?$/u.exec(
        line,
      );
    if (tag !== null) {
      inExample = tag[1] === "example";
      const value = tag[2]?.trim() ?? "";
      if (tag[1] === "situation" && value.length > 0) situations.push(value);
      if (tag[1] === "alias" && value.length > 0) aliases.push(value);
      if (tag[1] === "constraint" && value.length > 0) constraints.push(value);
      if (tag[1] === "override" && value.length > 0) overrides.push(value);
      if (tag[1] === "requires" && value.length > 0) requires.push(value);
      if (tag[1] === "supersedes" && value.length > 0) supersedes.push(value);
      if (tag[1] === "deprecatedOption" && value.length > 0) deprecated.push(value);
      if (tag[1] === "example" && value.length > 0) exampleLines.push(value);
      continue;
    }
    if (inExample) {
      if (line.length > 0) exampleLines.push(line);
      continue;
    }
    if (line.length > 0) summaryLines.push(line);
  }
  const example = exampleLines
    .filter((line) => !/^```/u.test(line))
    .join("\n")
    .trim();
  return {
    aliases: [...new Set(aliases)],
    constraints: [...new Set(constraints)],
    deprecated: [...new Set(deprecated)],
    example,
    overrides: [...new Set(overrides)],
    requires: [...new Set(requires)],
    situations: [...new Set(situations)],
    summary: summaryLines.join(" ").trim(),
    supersedes: [...new Set(supersedes)],
  };
}

function mergeDocumentation(
  primary: IParsedDocumentation,
  fallback: IParsedDocumentation,
): IParsedDocumentation {
  return {
    aliases: [...new Set([...primary.aliases, ...fallback.aliases])],
    constraints: [...new Set([...primary.constraints, ...fallback.constraints])],
    deprecated: [...new Set([...primary.deprecated, ...fallback.deprecated])],
    example: primary.example || fallback.example,
    overrides: [...new Set([...primary.overrides, ...fallback.overrides])],
    requires: [...new Set([...primary.requires, ...fallback.requires])],
    situations: [...new Set([...primary.situations, ...fallback.situations])],
    summary: primary.summary || fallback.summary,
    supersedes: [...new Set([...primary.supersedes, ...fallback.supersedes])],
  };
}

function declarationName(node: ts.Node): string | undefined {
  if (
    ts.isClassDeclaration(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) ||
    ts.isEnumDeclaration(node)
  ) {
    return node.name?.text;
  }
  if (ts.isVariableStatement(node)) return undefined;
  if (ts.isVariableDeclaration(node)) {
    return ts.isIdentifier(node.name) ? node.name.text : undefined;
  }
  return undefined;
}

function localDeclaration(source: ts.SourceFile, name: string): ts.Declaration | undefined {
  for (const statement of source.statements) {
    const directName = declarationName(statement);
    if (directName === name) return statement as unknown as ts.Declaration;
    if (ts.isVariableStatement(statement)) {
      const variable = statement.declarationList.declarations.find(
        (declaration) => declarationName(declaration) === name,
      );
      if (variable !== undefined) return variable;
    }
  }
  return undefined;
}

function classifyDeclaration(node: ts.Declaration): CapabilityKind | undefined {
  if (ts.isClassDeclaration(node)) return "class";
  if (ts.isFunctionDeclaration(node)) return "function";
  if (ts.isVariableDeclaration(node)) {
    const initializer = node.initializer;
    if (
      initializer !== undefined &&
      (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
    ) {
      return "function";
    }
  }
  return undefined;
}

function declarationDocumentation(node: ts.Declaration): IParsedDocumentation {
  return parseDocumentation(documentationComment(node.getSourceFile(), node));
}

function exportedName(specifier: ts.ExportSpecifier): string {
  return specifier.name.text;
}

function collectModuleExports(file: string, seen: Set<string> = new Set()): IRawExport[] {
  if (seen.has(file)) return [];
  seen.add(file);
  const source = parseSource(file);
  const result: IRawExport[] = [];
  const byName = new Map<string, IRawExport>();
  const add = (entry: IRawExport): void => {
    if (!byName.has(entry.symbol)) {
      byName.set(entry.symbol, entry);
      result.push(entry);
    }
  };
  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement)) {
      const moduleSpecifier = statement.moduleSpecifier;
      if (moduleSpecifier === undefined || !ts.isStringLiteral(moduleSpecifier)) continue;
      const target = resolveRelativeModule(file, moduleSpecifier.text);
      if (target === undefined) continue;
      const targetExports = collectModuleExports(target, new Set(seen));
      const statementDocumentation = parseDocumentation(documentationComment(source, statement));
      if (statement.exportClause === undefined) {
        for (const entry of targetExports) {
          add({
            ...entry,
            documentation: mergeDocumentation(statementDocumentation, entry.documentation),
          });
        }
        continue;
      }
      if (!ts.isNamedExports(statement.exportClause)) continue;
      for (const specifier of statement.exportClause.elements) {
        if (specifier.isTypeOnly) continue;
        const original = (specifier.propertyName ?? specifier.name).text;
        const targetEntry = targetExports.find((entry) => entry.symbol === original);
        if (targetEntry === undefined) continue;
        const specifierDocumentation = parseDocumentation(documentationComment(source, specifier));
        add({
          ...targetEntry,
          documentation: mergeDocumentation(
            mergeDocumentation(statementDocumentation, specifierDocumentation),
            targetEntry.documentation,
          ),
          symbol: exportedName(specifier),
        });
      }
      continue;
    }

    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
    if (modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) !== true)
      continue;
    if (ts.isClassDeclaration(statement) || ts.isFunctionDeclaration(statement)) {
      const name = statement.name?.text;
      if (name === undefined) continue;
      add({
        declaration: statement,
        documentation: declarationDocumentation(statement),
        symbol: name,
      });
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      const statementDocumentation = parseDocumentation(documentationComment(source, statement));
      for (const variable of statement.declarationList.declarations) {
        const name = declarationName(variable);
        if (name === undefined) continue;
        add({
          declaration: variable,
          documentation: mergeDocumentation(
            statementDocumentation,
            declarationDocumentation(variable),
          ),
          symbol: name,
        });
      }
    }
  }
  return result;
}

function signature(node: ts.Declaration): string {
  const text = node.getText(node.getSourceFile()).replace(/\s+/gu, " ").trim();
  const brace = text.indexOf("{");
  const header = brace === -1 ? text : `${text.slice(0, brace).trim()} { … }`;
  return header.length > 500 ? `${header.slice(0, 497)}...` : header;
}

/**
 * A member list is a screen's worth at most: 40 lines and 3,000 characters, then a pointer to the
 * `.d.ts` that holds the rest. Agents read 579 of those files in the traced loop; this is the size
 * at which the answer stops being cheaper than the file.
 */
export const MAX_CAPABILITY_MEMBER_LINES = 40;
export const MAX_CAPABILITY_MEMBER_CHARS = 3000;

const CAPABILITY_PROGRAM_OPTIONS: ts.CompilerOptions = {
  exactOptionalPropertyTypes: true,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  noEmit: true,
  skipLibCheck: true,
  strict: true,
  target: ts.ScriptTarget.ES2022,
};

/**
 * Every workspace import resolves to its source, not its `dist` typings, so a member list is the
 * same whether or not the packages were built first. `pnpm build` writes the manifest before it
 * builds any package, and a release from a fresh checkout otherwise collapsed `ctx` to one line.
 */
function workspaceSourcePaths(root: string): ts.MapLike<string[]> {
  const paths: Record<string, string[]> = {};
  for (const { directory } of publicWorkspacePackagesWithExports(root, { requireVersion: false })) {
    const manifest = JSON.parse(readFileSync(path.join(directory, "package.json"))) as {
      exports?: unknown;
    };
    for (const [subpath, target] of exportMapEntries(manifest.exports)) {
      const source = sourceCandidates(directory, target).find((file) => existsSync(file));
      if (source !== undefined) paths[importPath(packageName(directory), subpath)] = [source];
    }
  }
  return paths;
}

function capabilityProgram(sources: readonly string[], root: string): ts.Program {
  return ts.createProgram({
    options: { ...CAPABILITY_PROGRAM_OPTIONS, paths: workspaceSourcePaths(root) },
    rootNames: [...sources],
  });
}

function oneLine(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

/** A method's header only: its body is not part of the signature an author writes. */
function declarationHeader(declaration: ts.Declaration): string {
  const source = declaration.getSourceFile();
  const body = (declaration as { readonly body?: ts.Node }).body;
  const end = body === undefined ? declaration.end : body.getStart(source);
  return oneLine(source.text.slice(declaration.getStart(source), end))
    .replace(/[;{]$/u, "")
    .replace(/^(?:(?:public|override|declare|abstract)\s+)+/u, "")
    .trim();
}

/** The type as the declaration writes it, so a named alias stays the name an author can search. */
function declaredType(declaration: ts.Declaration): string | undefined {
  const node = (declaration as { readonly type?: ts.Node }).type;
  return node === undefined ? undefined : oneLine(node.getText());
}

function isPrivateModifier(declaration: ts.Node): boolean {
  const modifiers = ts.canHaveModifiers(declaration) ? ts.getModifiers(declaration) : undefined;
  return (
    modifiers?.some(
      (modifier) =>
        modifier.kind === ts.SyntaxKind.PrivateKeyword ||
        modifier.kind === ts.SyntaxKind.ProtectedKeyword,
    ) === true
  );
}

/**
 * One public member, as an author writes it: `brake: number` for a property or an accessor pair,
 * `setWheelFrictionSlip(index: number, frictionSlip: number): void` for a method. The leading
 * `readonly` a caller cannot influence is dropped; the type may still carry its own.
 */
function memberLine(symbol: ts.Symbol, checker: ts.TypeChecker, host: ts.Node): string | undefined {
  const name = symbol.getName();
  // A private field and a well-known symbol member are not surface an author writes; the symbol
  // form (`__@toStringTag@1227`) also carries a program-global id, which would make the committed
  // manifest depend on how many programs the build made before this one.
  if (name.startsWith("#") || name.includes("__@")) return undefined;
  const declarations = symbol.declarations ?? [];
  const declaration =
    declarations.find(
      (candidate) => ts.isMethodDeclaration(candidate) || ts.isMethodSignature(candidate),
    ) ??
    declarations.find(
      (candidate) => ts.isPropertyDeclaration(candidate) || ts.isPropertySignature(candidate),
    ) ??
    // A get/set pair is one member to an author: `brake: number`, not `get brake` and `set brake`.
    declarations.find(
      (candidate) =>
        ts.isGetAccessorDeclaration(candidate) || ts.isSetAccessorDeclaration(candidate),
    );
  if (declaration !== undefined && isPrivateModifier(declaration)) return undefined;
  const line =
    declaration === undefined
      ? undefined
      : ts.isMethodDeclaration(declaration) || ts.isMethodSignature(declaration)
        ? declarationHeader(declaration)
        : `${name}${symbol.flags & ts.SymbolFlags.Optional ? "?" : ""}: ${declaredType(declaration) ?? checker.typeToString(checker.getBaseTypeOfLiteralType(checker.getTypeOfSymbolAtLocation(symbol, host)), host)}`;
  return line === undefined || line.length === 0 ? undefined : line;
}

/**
 * The fields of a parameter that names a declared interface or type alias: `options.mass?: number`.
 * A class instance (`geometry: BufferGeometry`) keeps its one-line type instead, because its own
 * members are that class's entry and expanding it here would bury the option the caller sets.
 */
function parameterLines(parameter: ts.ParameterDeclaration, checker: ts.TypeChecker): string[] {
  const name = ts.isIdentifier(parameter.name) ? parameter.name.text : "options";
  const typeNode = parameter.type;
  const type = checker.getTypeAtLocation(parameter);
  const properties =
    typeNode !== undefined &&
    ts.isTypeReferenceNode(typeNode) &&
    declaresOptionsInterface(checker, typeNode)
      ? checker.getPropertiesOfType(type)
      : [];
  if (properties.length > 0) {
    const fields = properties
      // Only the fields this repository declares: an inherited DOM or dependency member is not
      // something the caller of this option sets.
      .filter(
        (property) =>
          property.declarations?.some(
            (declaration) =>
              !declaration
                .getSourceFile()
                .fileName.replaceAll("\\", "/")
                .includes("/node_modules/"),
          ) === true,
      )
      .map((property) => memberLine(property, checker, parameter))
      .filter((line): line is string => line !== undefined)
      .map((line) => `${name}.${line}`);
    if (fields.length > 0) return fields;
  }
  return [
    `${name}${parameter.questionToken === undefined ? "" : "?"}: ${(typeNode === undefined ? undefined : oneLine(typeNode.getText())) ?? checker.typeToString(type, parameter)}`,
  ];
}

/**
 * True when the type reference names an options bag: an interface, or a type alias that resolves to
 * one. A class (`Object3D`) and a value alias (`PbrPresetName = "paint" | …`) are not bags — their
 * own members are the class's entry, or the string methods a primitive carries, and expanding
 * either would bury the option the caller sets.
 */
function declaresOptionsInterface(
  checker: ts.TypeChecker,
  reference: ts.TypeReferenceNode,
  depth = 0,
): boolean {
  if (depth > 4) return false;
  let symbol = checker.getSymbolAtLocation(reference.typeName);
  if (symbol === undefined) return false;
  if (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  const declarations = symbol.declarations ?? [];
  // A class that merges with an interface (`Object3D` in `@types/three`) is still a class.
  if (declarations.some((declaration) => ts.isClassDeclaration(declaration))) return false;
  // A type from an installed dependency (`Page` in Playwright) is not this repository's surface:
  // its fields belong to that package's own typings, and expanding them buries the call.
  const authored = declarations.filter(
    (declaration) =>
      !declaration.getSourceFile().fileName.replaceAll("\\", "/").includes("/node_modules/"),
  );
  for (const declaration of authored) {
    if (ts.isInterfaceDeclaration(declaration)) return true;
    if (!ts.isTypeAliasDeclaration(declaration)) continue;
    if (ts.isTypeLiteralNode(declaration.type)) return true;
    // `IVehicleWheel3D = IPhysicsVehicleWheelOptions`: follow one alias to the bag it names.
    if (
      ts.isTypeReferenceNode(declaration.type) &&
      declaresOptionsInterface(checker, declaration.type, depth + 1)
    )
      return true;
  }
  return false;
}

function classMemberLines(declaration: ts.ClassDeclaration, checker: ts.TypeChecker): string[] {
  const lines: string[] = [];
  const initializer = declaration.members.find(
    (member): member is ts.ConstructorDeclaration =>
      ts.isConstructorDeclaration(member) && member.body !== undefined,
  );
  for (const parameter of initializer?.parameters ?? [])
    lines.push(...parameterLines(parameter, checker));
  const instance = checker.getTypeAtLocation(declaration);
  const properties = checker.getPropertiesOfType(instance);
  const own = properties.filter((property) =>
    property.declarations?.some((candidate) => candidate.parent === declaration),
  );
  // Own members first; a subclass that declares nothing still answers with what it inherits.
  for (const property of own.length > 0 ? own : properties) {
    const line = memberLine(property, checker, declaration);
    if (line !== undefined) lines.push(line);
  }
  return lines;
}

function functionMemberLines(declaration: ts.Declaration, checker: ts.TypeChecker): string[] {
  const parameters = ts.isFunctionDeclaration(declaration)
    ? declaration.parameters
    : ts.isVariableDeclaration(declaration) &&
        declaration.initializer !== undefined &&
        (ts.isArrowFunction(declaration.initializer) ||
          ts.isFunctionExpression(declaration.initializer))
      ? declaration.initializer.parameters
      : [];
  return parameters.flatMap((parameter) => parameterLines(parameter, checker));
}

/** The `.d.ts` an agent opens when the capped list runs out, as a path inside a game project. */
function typingsPointer(declaration: ts.Declaration, packageName: string): string {
  const file = declaration.getSourceFile().fileName.replaceAll("\\", "/");
  const marker = "/src/";
  const at = file.lastIndexOf(marker);
  if (at !== -1 && packageName.startsWith("@threenative/")) {
    const relative = file.slice(at + marker.length).replace(/\.tsx?$/u, ".d.ts");
    return `node_modules/${packageName}/dist/${relative}`;
  }
  const installed = file.lastIndexOf("/node_modules/");
  return installed === -1 ? file : file.slice(installed + 1);
}

function capMemberLines(lines: readonly string[], typings: string): readonly string[] {
  if (
    lines.length <= MAX_CAPABILITY_MEMBER_LINES &&
    lines.join("\n").length <= MAX_CAPABILITY_MEMBER_CHARS
  )
    return lines;
  const kept: string[] = [];
  let chars = 0;
  for (const line of lines) {
    // One line of the cap is kept free for the pointer: a cut list must name where the rest is.
    const pointer = `+${lines.length - kept.length} more in ${typings}`;
    if (
      kept.length + 2 > MAX_CAPABILITY_MEMBER_LINES ||
      chars + line.length + pointer.length + 2 > MAX_CAPABILITY_MEMBER_CHARS
    )
      break;
    kept.push(line);
    chars += line.length + 1;
  }
  const pointer = `+${lines.length - kept.length} more in ${typings}`;
  return [...kept, pointer];
}

/**
 * The type surface of one exported symbol, read from the program's own declaration: the candidate
 * nodes `collectModuleExports` returns are parsed outside the program, and a checker cannot answer
 * for an AST it does not own, so the symbol is looked up through the module instead.
 */
function capabilityMembers(
  program: ts.Program,
  exported: { readonly source: string; readonly symbol: string; readonly packageName: string },
): readonly string[] | undefined {
  const checker = program.getTypeChecker();
  const file = program.getSourceFile(exported.source);
  const module = file === undefined ? undefined : checker.getSymbolAtLocation(file);
  let symbol = (module === undefined ? [] : checker.getExportsOfModule(module)).find(
    (candidate) => candidate.getName() === exported.symbol,
  );
  if (symbol === undefined) return undefined;
  if (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  const declaration = symbol.declarations?.find(
    (candidate) =>
      ts.isClassDeclaration(candidate) ||
      ts.isFunctionDeclaration(candidate) ||
      ts.isVariableDeclaration(candidate),
  );
  if (declaration === undefined) return undefined;
  const lines = ts.isClassDeclaration(declaration)
    ? classMemberLines(declaration, checker)
    : functionMemberLines(declaration, checker);
  if (lines.length === 0) return undefined;
  return capMemberLines(
    lines.map((line) => (line.length > 400 ? `${line.slice(0, 397)}...` : line)),
    typingsPointer(declaration, exported.packageName),
  );
}

function importPath(packageNameValue: string, subpath: string): string {
  return subpath === "." ? packageNameValue : `${packageNameValue}${subpath.slice(1)}`;
}

/** Derive the walked package directories from public workspace export maps. */
function capabilityPackageDirectories(root: string): readonly string[] {
  return publicWorkspacePackagesWithExports(root, { requireVersion: false })
    .filter(({ name }) => CAPABILITY_PACKAGE_ALLOWLIST[name] === undefined)
    .map(({ directory }) => directory);
}

interface IPackageEntrySource {
  readonly packageName: string;
  readonly subpath: string;
  readonly source: string;
}

function packageEntrySources(packageDirectory: string): IPackageEntrySource[] {
  const packageFile = path.join(packageDirectory, "package.json");
  if (!existsSync(packageFile)) return [];
  const manifest = JSON.parse(readFileSync(packageFile)) as { exports?: unknown };
  if (manifest.exports === undefined) return [];
  const name = packageName(packageDirectory);
  return exportMapEntries(manifest.exports)
    .filter(([subpath]) => subpath !== "./package.json")
    .map(([subpath, target]) => ({
      packageName: name,
      source: sourceFileForTarget(packageDirectory, target),
      subpath,
    }));
}

/**
 * The export names the type checker sees as callable or constructible, per entry source. The
 * syntactic classifier alone let `export const alias = other` and `export const f = upstream.f`
 * ship without a manifest entry; this is the same predicate the docs gate uses, so the two agree.
 */
function callableExportNames(
  program: ts.Program,
  sources: readonly string[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const checker = program.getTypeChecker();
  const result = new Map<string, ReadonlySet<string>>();
  for (const source of sources) {
    const file = program.getSourceFile(source);
    const module = file === undefined ? undefined : checker.getSymbolAtLocation(file);
    const names = new Set<string>();
    for (const symbol of module === undefined ? [] : checker.getExportsOfModule(module)) {
      if (isPublicClassOrFunction(checker, symbol)) names.add(symbol.getName());
    }
    result.set(source, names);
  }
  return result;
}

/**
 * The published TypeScript behind an export, as a path inside a game project. A game's debugger and
 * stack traces name bundled `dist` chunks, so this is how an agent reads the implementation. Only a
 * package whose `files` publish `src` gets one: any other path would not exist after an install.
 */
function shippedSource(root: string, declaration: ts.Declaration): string | undefined {
  const file = path
    .relative(root, path.resolve(declaration.getSourceFile().fileName))
    .replaceAll("\\", "/");
  const match = /^(packages\/[^/]+)\/(src\/.+\.ts)$/u.exec(file);
  if (match === null) return undefined;
  const manifest = JSON.parse(
    readFileSync(path.join(root, match[1] as string, "package.json")),
  ) as { files?: readonly string[]; name?: string };
  return manifest.files?.includes("src/**/*.ts") === true
    ? `node_modules/${manifest.name}/${match[2]}`
    : undefined;
}

function packageExportCandidates(root: string): ICapabilityCandidate[] {
  const entries = capabilityPackageDirectories(root).flatMap(packageEntrySources);
  const sources = entries.map(({ source }) => source);
  const program = capabilityProgram(sources, root);
  const checker = program.getTypeChecker();
  const callable = callableExportNames(program, sources);
  return entries.flatMap(({ packageName: name, source, subpath }) =>
    collectModuleExports(source).flatMap((entry): ICapabilityCandidate[] => {
      const kind =
        classifyDeclaration(entry.declaration) ??
        (callable.get(source)?.has(entry.symbol) === true ? "function" : undefined);
      if (kind === undefined) return [];
      const members = capabilityMembers(program, {
        packageName: name,
        source,
        symbol: entry.symbol,
      });
      const shipped = shippedSource(root, entry.declaration);
      return [
        {
          ...entry,
          importPath: importPath(name, subpath),
          kind,
          ...(members === undefined ? {} : { members }),
          ...(shipped === undefined ? {} : { source: shipped }),
          packageName: name,
        },
      ];
    }),
  );
}

/**
 * An authored entry points at a module this repository does not own (`three/webgpu`), so its
 * surface is read from that module's typings the same way a workspace class's is. A class entry
 * with no declaration at all would answer a detail lookup with no members, which is the gap this
 * PRD closes, so the resolution is attempted rather than the entry left bare.
 */
function upstreamMembers(
  entry: Pick<ICapabilityManifestEntry, "importPath" | "kind" | "package" | "symbol">,
  root: string,
): readonly string[] | undefined {
  if (entry.kind !== "class") return undefined;
  for (const directory of capabilityPackageDirectories(root)) {
    const resolved = ts.resolveModuleName(
      entry.importPath,
      path.join(directory, "package.json"),
      CAPABILITY_PROGRAM_OPTIONS,
      ts.sys,
    ).resolvedModule?.resolvedFileName;
    if (resolved === undefined) continue;
    const program = capabilityProgram([resolved], root);
    const members = capabilityMembers(program, {
      packageName: entry.package,
      source: resolved,
      symbol: entry.symbol,
    });
    return members;
  }
  return undefined;
}

function validateDocumentation(candidates: readonly ICapabilityCandidate[]): void {
  const missing = candidates.filter((candidate) => candidate.documentation.situations.length === 0);
  const oversized = candidates.filter(
    (candidate) =>
      candidate.documentation.example.split("\n").filter((line) => line.length > 0).length > 10,
  );
  const errors: string[] = [];
  if (missing.length > 0) {
    errors.push(
      `public exports without @situation tags: ${missing
        .map(
          (candidate) => `${candidate.packageName}:${candidate.symbol} (${candidate.importPath})`,
        )
        .join(", ")}`,
    );
  }
  if (oversized.length > 0) {
    errors.push(
      `examples must be at most 10 lines: ${oversized
        .map((candidate) => `${candidate.packageName}:${candidate.symbol}`)
        .join(", ")}`,
    );
  }
  if (errors.length > 0)
    throw new Error(`Capability manifest generation failed:\n${errors.join("\n")}`);
}

function notOwnedOverlap(
  situation: string,
  entry: ICapabilityManifestEntry,
):
  | { readonly matchedSituation: string; readonly overlap: number; readonly score: number }
  | undefined {
  const query = capabilitySituationTokens(situation);
  if (query.length === 0) return undefined;
  const queryText = query.join(" ");
  let best:
    | { readonly matchedSituation: string; readonly overlap: number; readonly score: number }
    | undefined;
  for (const ownedSituation of [...entry.situations, ...(entry.aliases ?? [])]) {
    const phrase = capabilitySituationTokens(ownedSituation);
    const overlap = new Set(phrase.filter((token) => query.includes(token))).size;
    const baseScore = overlap / Math.max(query.length, phrase.length);
    const phraseBonus =
      phrase.join(" ").includes(queryText) || queryText.includes(phrase.join(" ")) ? 1 : 0;
    if (overlap < (query.length >= 4 ? 2 : 1) && phraseBonus === 0) continue;
    const score = baseScore + phraseBonus;
    if (best === undefined || score > best.score) {
      best = { matchedSituation: ownedSituation, overlap, score };
    }
  }
  return best;
}

export const MAX_ALIAS_FANOUT = 2;

function validateAliasFanout(entries: readonly ICapabilityManifestEntry[]): void {
  const fanout = new Map<
    string,
    {
      readonly display: string;
      readonly owners: Array<{ readonly importPath: string; readonly symbol: string }>;
    }
  >();
  for (const entry of entries) {
    const normalizedAliases = new Map(
      (entry.aliases ?? [])
        .map((alias) => [capabilitySituationTokens(alias).join("\u0000"), alias] as const)
        .filter(([alias]) => alias.length > 0),
    );
    for (const [alias, authoredAlias] of normalizedAliases) {
      const group = fanout.get(alias) ?? {
        display: authoredAlias
          .toLocaleLowerCase()
          .replace(/[^a-z0-9]+/gu, " ")
          .trim(),
        owners: [],
      };
      group.owners.push({ importPath: entry.importPath, symbol: entry.symbol });
      fanout.set(alias, group);
    }
  }
  const violations = [...fanout.entries()]
    .filter(([, group]) => group.owners.length > MAX_ALIAS_FANOUT)
    .map(
      ([, group]) =>
        `alias '${group.display}' appears in ${group.owners.length} entries (maximum ${MAX_ALIAS_FANOUT}): ${group.owners
          .map((owner) => `${owner.symbol} (${owner.importPath})`)
          .join(", ")}`,
    );
  if (violations.length > 0) {
    throw new Error(
      `Capability manifest generation failed; alias fanout exceeded:\n${violations.join("\n")}`,
    );
  }
}

export function validateNotOwned(
  entries: readonly ICapabilityManifestEntry[],
  notOwned: readonly INotOwnedCapability[],
): void {
  const conflicts: string[] = [];
  for (const notOwnedEntry of notOwned) {
    for (const entry of entries) {
      const overlap = notOwnedEntry.situations
        .map((situation) => ({ situation, result: notOwnedOverlap(situation, entry) }))
        .find(
          (
            candidate,
          ): candidate is {
            readonly situation: string;
            readonly result: {
              readonly matchedSituation: string;
              readonly overlap: number;
              readonly score: number;
            };
          } =>
            candidate.result !== undefined &&
            candidate.result.score >= RELEVANCE_FLOOR &&
            (candidate.result.overlap >= 2 ||
              capabilitySituationTokens(candidate.result.matchedSituation)
                .join(" ")
                .includes(capabilitySituationTokens(candidate.situation).join(" ")) ||
              capabilitySituationTokens(candidate.situation)
                .join(" ")
                .includes(capabilitySituationTokens(candidate.result.matchedSituation).join(" "))),
        );
      if (overlap !== undefined) {
        conflicts.push(
          `notOwned '${notOwnedEntry.id}' situation '${overlap.situation}' overlaps owned capability '${entry.symbol}' situation '${overlap.result.matchedSituation}' at score ${overlap.result.score.toFixed(6)}`,
        );
      }
    }
  }
  if (conflicts.length > 0) {
    throw new Error(
      `Capability manifest generation failed; a mechanic cannot be both owned and not owned:\n${conflicts.join("\n")}`,
    );
  }
}

const TEMPLATES_RELATIVE_PATH = "packages/create-threenative/templates";

/** Source of truth is each kit's own kit.json; templates that are not kits (`kit: false`) are skipped. */
function readStarterKits(root: string): readonly IStarterKit[] {
  const directory = path.join(root, TEMPLATES_RELATIVE_PATH);
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && existsSync(path.join(directory, entry.name, "kit.json")),
    )
    .map((entry) => {
      const kit = JSON.parse(readFileSync(path.join(directory, entry.name, "kit.json"))) as {
        aliases?: string[];
        blurb: string;
        genre: string;
        kit: boolean;
        name: string;
        title: string;
      };
      return {
        ...kit,
        words: [kit.genre, ...(kit.aliases ?? [])].map((word) => word.toLowerCase()),
      };
    })
    .filter(({ kit }) => kit)
    .map(({ blurb, name, title, words }) => ({ blurb, name, title, words: [...new Set(words)] }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

export function buildCapabilityManifest(
  root: string,
  allowlist: readonly ICapabilityAllowlistEntry[] = CAPABILITY_ALLOWLIST,
  notOwned: readonly INotOwnedCapability[] = NOT_OWNED_CAPABILITIES,
): ICapabilityManifest {
  validateCapabilityAllowlist(allowlist);
  const candidates = packageExportCandidates(root);
  const allowlisted = new Set(allowlist.map((entry) => `${entry.package}:${entry.symbol}`));
  const documentedCandidates = candidates.filter(
    (candidate) => !allowlisted.has(`${candidate.packageName}:${candidate.symbol}`),
  );
  validateDocumentation(documentedCandidates);
  const upstream = (entry: ICapabilityManifestEntry): { readonly members?: readonly string[] } => {
    const members = upstreamMembers(entry, root);
    return members === undefined ? {} : { members };
  };
  const entries: ICapabilityManifestEntry[] = [
    ...documentedCandidates.map((candidate) => ({
      aliases: candidate.documentation.aliases,
      constraints: candidate.documentation.constraints,
      // Optional and omitted when untagged: a capability with nothing deprecated must not answer
      // a detail lookup with a key, or every reader learns to check for an empty list.
      ...(candidate.documentation.deprecated.length > 0
        ? { deprecated: candidate.documentation.deprecated }
        : {}),
      example: candidate.documentation.example,
      importPath: candidate.importPath,
      kind: candidate.kind,
      overrides: candidate.documentation.overrides,
      package: candidate.packageName,
      ...(candidate.documentation.requires.length > 0
        ? { requires: candidate.documentation.requires }
        : {}),
      ...(candidate.members === undefined ? {} : { members: candidate.members }),
      signature: signature(candidate.declaration),
      situations: candidate.documentation.situations,
      ...(candidate.source === undefined ? {} : { source: candidate.source }),
      summary: candidate.documentation.summary || candidate.symbol,
      supersedes: candidate.documentation.supersedes,
      symbol: candidate.symbol,
    })),
    ...REALISM_EFFECTS_MANIFEST_ENTRIES.map((entry) => ({
      ...entry,
      aliases: [],
      ...upstream(entry),
    })),
    ...CTX_MANIFEST_ENTRIES.map((entry) => ({ ...entry, aliases: entry.aliases ?? [] })),
    ...RENDER_CHAIN_MANIFEST_ENTRIES.map((entry) => ({
      ...entry,
      aliases: entry.aliases ?? [],
    })),
    ...TOOLING_MANIFEST_ENTRIES,
  ].sort((left, right) =>
    `${left.importPath}:${left.symbol}`.localeCompare(`${right.importPath}:${right.symbol}`),
  );
  validateAliasFanout(entries);
  validateNotOwned(entries, notOwned);
  // Fixture roots used by the manifest unit tests intentionally contain only synthetic package
  // sources. The checked-in realism-effects mapping is validated when the repository has its PRD
  // record; requiring those unrelated fixture trees to copy Three and every template would make
  // the generic manifest builder impossible to exercise in isolation.
  if (existsSync(path.join(root, "docs", "PRDs", "realism-effects"))) {
    const coverageErrors = validateRealismEffectsCoverage({
      coverage: REALISM_EFFECTS_COVERAGE,
      manifest: entries,
      root,
    });
    if (coverageErrors.length > 0) {
      throw new Error(`Realism-effects coverage validation failed:\n${coverageErrors.join("\n")}`);
    }
  }
  const starterKits = readStarterKits(root);
  return {
    entries,
    notOwned,
    ...(starterKits.length > 0 ? { starterKits } : {}),
    version: MANIFEST_VERSION,
  };
}

function manifestPath(root: string): string {
  return path.join(root, CAPABILITY_MANIFEST_RELATIVE_PATH);
}

function manifestPaths(root: string): readonly string[] {
  return [manifestPath(root)];
}

export interface IScaffoldDependencyClosure {
  readonly packages: readonly string[];
  readonly sourceImports: readonly string[];
  readonly template: string;
}

export interface ICapabilityScaffoldImportProblem {
  readonly importPath: string;
  readonly packageName: string;
  readonly reason: string;
  readonly symbol: string;
  readonly template: string;
}

export interface ICapabilityScaffoldImportReport {
  readonly checkedEntries: number;
  readonly problems: readonly ICapabilityScaffoldImportProblem[];
  readonly requiredEntries: number;
  readonly resolvedEntries: number;
  readonly templates: readonly IScaffoldDependencyClosure[];
}

const TEMPLATE_SOURCE_EXTENSIONS = new Set([".js", ".jsx", ".ts", ".tsx"]);
const TEMPLATE_SOURCE_EXCLUSIONS = new Set(["dist", "node_modules"]);
const TEMPLATE_PACKAGE_FIELDS = ["dependencies", "devDependencies"] as const;

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function manifestImportPackageName(importPathValue: string): string | undefined {
  if (
    importPathValue.startsWith("src/") ||
    importPathValue.startsWith("@threenative/template/") ||
    importPathValue.startsWith(".") ||
    importPathValue.startsWith("node:")
  )
    return undefined;
  const parts = importPathValue.split("/");
  const count = importPathValue.startsWith("@") ? 2 : 1;
  const name = parts.slice(0, count).join("/");
  return name.length === 0 ? undefined : name;
}

function templatePackageNames(manifest: Record<string, unknown>): readonly string[] {
  const packages = new Set<string>();
  for (const field of TEMPLATE_PACKAGE_FIELDS) {
    const block = manifest[field];
    if (!isObjectRecord(block)) continue;
    for (const name of Object.keys(block)) packages.add(name);
  }
  return [...packages].sort((left, right) => left.localeCompare(right));
}

async function templateFilesUnder(directory: string): Promise<readonly string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];
  for (const entry of entries) {
    if (TEMPLATE_SOURCE_EXCLUSIONS.has(entry.name)) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await templateFilesUnder(absolute)));
    } else if (entry.isFile() && TEMPLATE_SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(absolute);
    }
  }
  return files;
}

function sourceKind(file: string): ts.ScriptKind {
  const extension = path.extname(file);
  if (extension === ".tsx" || extension === ".jsx") return ts.ScriptKind.TSX;
  if (extension === ".js") return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function importedPackageName(specifier: string): string | undefined {
  if (
    specifier.startsWith(".") ||
    specifier.startsWith("/") ||
    specifier.startsWith("#") ||
    specifier.startsWith("node:")
  )
    return undefined;
  const parts = specifier.split("/");
  const count = specifier.startsWith("@") ? 2 : 1;
  const name = parts.slice(0, count).join("/");
  return name.length === 0 ? undefined : name;
}

async function templateSourceImportPackages(directory: string): Promise<readonly string[]> {
  const packages = new Set<string>();
  for (const file of await templateFilesUnder(directory)) {
    const source = ts.createSourceFile(
      file,
      await readFile(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      sourceKind(file),
    );
    const visit = (node: ts.Node): void => {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier !== undefined &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        const name = importedPackageName(node.moduleSpecifier.text);
        if (name !== undefined) packages.add(name);
      }
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const argument = node.arguments[0];
        if (node.arguments.length === 1 && argument !== undefined && ts.isStringLiteral(argument)) {
          const name = importedPackageName(argument.text);
          if (name !== undefined) packages.add(name);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return [...packages].sort((left, right) => left.localeCompare(right));
}

export async function scaffoldDependencyClosures(
  root: string,
): Promise<readonly IScaffoldDependencyClosure[]> {
  const templatesRoot = path.join(root, "packages", "create-threenative", "templates");
  if (!existsSync(templatesRoot)) {
    throw new Error(`capability scaffold imports: templates root is missing at ${templatesRoot}`);
  }
  const templates: IScaffoldDependencyClosure[] = [];
  const entries = await readdir(templatesRoot, { withFileTypes: true }).catch((error: unknown) => {
    throw new Error(
      `capability scaffold imports: templates root is unreadable at ${templatesRoot}: ${error instanceof Error ? error.message : String(error)}`,
    );
  });
  const templateDirectories = entries
    .filter((candidate) => candidate.isDirectory() && !candidate.name.startsWith("."))
    .sort((left, right) => left.name.localeCompare(right.name));
  if (templateDirectories.length === 0) {
    throw new Error(
      `capability scaffold imports: no template closures discovered under ${templatesRoot}`,
    );
  }
  for (const entry of templateDirectories) {
    const directory = path.join(templatesRoot, entry.name);
    const packageFile = path.join(directory, "package.json");
    if (!existsSync(packageFile)) {
      throw new Error(
        `capability scaffold imports: template ${entry.name} package.json is missing at ${packageFile}`,
      );
    }
    let rawManifest: string;
    try {
      rawManifest = await readFile(packageFile, "utf8");
    } catch (error) {
      throw new Error(
        `capability scaffold imports: template ${entry.name} package.json is unreadable at ${packageFile}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    let manifest: unknown;
    try {
      manifest = JSON.parse(rawManifest);
    } catch (error) {
      throw new Error(
        `capability scaffold imports: template ${entry.name} package.json is invalid at ${packageFile}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!isObjectRecord(manifest)) {
      throw new Error(
        `capability scaffold imports: template ${entry.name} package.json is invalid at ${packageFile}: expected an object`,
      );
    }
    templates.push({
      packages: templatePackageNames(manifest),
      sourceImports: await templateSourceImportPackages(directory),
      template: entry.name,
    });
  }
  return templates;
}

function entryRequires(entry: ICapabilityManifestEntry): readonly string[] {
  return entry.requires ?? [];
}

export async function capabilityScaffoldImportReport(
  root: string,
  manifest: ICapabilityManifest,
): Promise<ICapabilityScaffoldImportReport> {
  const templates = await scaffoldDependencyClosures(root);
  if (templates.length === 0) {
    return {
      checkedEntries: 0,
      problems: [],
      requiredEntries: 0,
      resolvedEntries: 0,
      templates,
    };
  }

  const entriesByPackage = new Map<string, ICapabilityManifestEntry[]>();
  let checkedEntries = 0;
  let requiredEntries = 0;
  for (const entry of manifest.entries) {
    const packageNameValue = manifestImportPackageName(entry.importPath);
    if (packageNameValue === undefined) continue;
    checkedEntries += 1;
    if (entryRequires(entry).length > 0) requiredEntries += 1;
    const group = entriesByPackage.get(packageNameValue) ?? [];
    group.push(entry);
    entriesByPackage.set(packageNameValue, group);
  }

  // Every template is a project an agent can be working in, so each closure is checked on its
  // own: a package another template installs does not resolve in this one.
  const problems: ICapabilityScaffoldImportProblem[] = [];
  for (const template of templates) {
    const installed = new Set(template.packages);
    const imported = new Set(template.sourceImports);
    for (const [packageNameValue, entries] of entriesByPackage) {
      if (installed.has(packageNameValue)) continue;
      const sourceImported = imported.has(packageNameValue);
      for (const entry of entries) {
        if (!sourceImported && entryRequires(entry).length > 0) continue;
        problems.push({
          importPath: entry.importPath,
          packageName: packageNameValue,
          reason: sourceImported
            ? "template source imports this package but the generated package.json dependency closure omits it"
            : "this template's dependency closure does not install this package and the capability has no @requires install instruction",
          symbol: entry.symbol,
          template: template.template,
        });
      }
    }
  }
  const unresolved = new Set(problems.map((problem) => `${problem.importPath}#${problem.symbol}`));
  const unresolvedUndocumented = [...entriesByPackage.values()]
    .flat()
    .filter(
      (entry) =>
        entryRequires(entry).length === 0 && unresolved.has(`${entry.importPath}#${entry.symbol}`),
    ).length;

  return {
    checkedEntries,
    problems,
    requiredEntries,
    resolvedEntries: checkedEntries - requiredEntries - unresolvedUndocumented,
    templates,
  };
}

export function formatCapabilityScaffoldImportReport(
  report: ICapabilityScaffoldImportReport,
): string {
  return `capability scaffold imports: ${report.resolvedEntries + report.requiredEntries} of ${report.checkedEntries} package-backed entries resolvable or documented across ${report.templates.length} template closures (${report.requiredEntries} require install instructions, ${report.problems.length} unresolved template imports)`;
}

function formatCapabilityScaffoldImportErrors(report: ICapabilityScaffoldImportReport): string {
  return [
    `CAPABILITY_SCAFFOLD_IMPORT_UNRESOLVED: ${report.problems.length} manifest imports are unusable from scaffolded projects`,
    ...report.problems.map(
      (problem) =>
        `- ${problem.template}: ${problem.symbol} -> ${problem.importPath} (${problem.packageName}); ${problem.reason}`,
    ),
  ].join("\n");
}

export async function checkCapabilityScaffoldImports(
  root: string,
  manifest: ICapabilityManifest,
): Promise<ICapabilityScaffoldImportReport> {
  const report = await capabilityScaffoldImportReport(root, manifest);
  if (report.problems.length === 0) return report;
  throw new Error(formatCapabilityScaffoldImportErrors(report));
}

const JSON_LINE_WIDTH = 100;

function jsonIndent(level: number): string {
  return " ".repeat(level * 2);
}

function serialiseJson(value: unknown, level: number, propertyPrefix = ""): string {
  if (Array.isArray(value)) {
    const compact = `[${value.map((item) => JSON.stringify(item) ?? "null").join(", ")}]`;
    if ((jsonIndent(level) + propertyPrefix + compact).length < JSON_LINE_WIDTH) return compact;
    return `[
${value.map((item) => `${jsonIndent(level + 1)}${serialiseJson(item, level + 1)}`).join(",\n")}
${jsonIndent(level)}]`;
  }
  if (typeof value !== "object" || value === null) return JSON.stringify(value) ?? "null";
  const entries = Object.entries(value);
  return `{
${entries
  .map(([key, item], index) => {
    const prefix = `${JSON.stringify(key)}: `;
    const comma = index === entries.length - 1 ? "" : ",";
    return `${jsonIndent(level + 1)}${prefix}${serialiseJson(item, level + 1, prefix)}${comma}`;
  })
  .join("\n")}
${jsonIndent(level)}}`;
}

function serialiseManifest(manifest: ICapabilityManifest): string {
  return `${serialiseJson(manifest, 0)}\n`;
}

export async function writeCapabilityManifest(root: string): Promise<ICapabilityManifest> {
  const manifest = buildCapabilityManifest(root);
  const serialised = serialiseManifest(manifest);
  for (const file of manifestPaths(root)) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, serialised);
  }
  return manifest;
}

export async function checkCapabilityManifest(root: string): Promise<ICapabilityManifest> {
  const expectedManifest = buildCapabilityManifest(root);
  const expected = serialiseManifest(expectedManifest);
  const errors: string[] = [];
  const scaffoldReport = await capabilityScaffoldImportReport(root, expectedManifest);
  if (scaffoldReport.problems.length > 0) {
    errors.push(formatCapabilityScaffoldImportErrors(scaffoldReport));
  }
  let parsed: ICapabilityManifest | undefined;
  for (const file of manifestPaths(root)) {
    let actual: string;
    try {
      actual = await readFile(file, "utf8");
    } catch (error) {
      throw new Error(`Capability manifest is missing or unreadable at ${file}: ${String(error)}`);
    }
    try {
      parsed = JSON.parse(actual) as ICapabilityManifest;
    } catch (error) {
      throw new Error(`Capability manifest is unparseable at ${file}: ${String(error)}`);
    }
    if (actual !== expected) {
      errors.push(`Capability manifest is stale at ${file}; run pnpm build to regenerate it.`);
    }
  }
  if (parsed === undefined) throw new Error("Capability manifest has no destination to check.");
  if (errors.length > 0) throw new Error(errors.join("\n"));
  return parsed;
}

async function main(): Promise<void> {
  const root = process.cwd();
  const check = process.argv.includes("--check");
  const manifest = check
    ? await checkCapabilityManifest(root)
    : await writeCapabilityManifest(root);
  const scaffoldReport = await checkCapabilityScaffoldImports(root, manifest);
  process.stdout.write(
    `${check ? "capability manifest fresh" : "capability manifest generated"}: ${manifest.entries.length} entries and ${manifest.notOwned.length} notOwned rows at ${manifestPath(root)}\n`,
  );
  process.stdout.write(`${formatCapabilityScaffoldImportReport(scaffoldReport)}\n`);
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)
) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
