/**
 * Reads the GLSL ES subset that the vendored spell effects are written in: a preprocessor, a
 * tokenizer and a recursive-descent parser. `lower.ts` turns the tree into TSL nodes. Anything
 * outside the subset throws, so an effect cannot draw a wrong picture in silence.
 */

export type Expr =
  | { readonly k: "num"; readonly v: number; readonly int: boolean }
  | { readonly k: "bool"; readonly v: boolean }
  | { readonly k: "id"; readonly name: string }
  | {
      readonly k: "call";
      readonly name: string;
      readonly args: readonly Expr[];
      readonly array: boolean;
    }
  | { readonly k: "field"; readonly of: Expr; readonly name: string }
  | { readonly k: "index"; readonly of: Expr; readonly at: Expr }
  | { readonly k: "un"; readonly op: string; readonly a: Expr }
  | { readonly k: "bin"; readonly op: string; readonly a: Expr; readonly b: Expr }
  | { readonly k: "sel"; readonly c: Expr; readonly a: Expr; readonly b: Expr }
  | { readonly k: "set"; readonly op: string; readonly to: Expr; readonly v: Expr }
  | { readonly k: "step"; readonly op: "++" | "--"; readonly to: Expr; readonly post: boolean }
  | { readonly k: "seq"; readonly list: readonly Expr[] };

export interface IDecl {
  readonly type: string;
  readonly name: string;
  /** Array length, or 0 for a plain variable. `-1` takes the length of the initializer. */
  readonly length: number;
  readonly init: Expr | undefined;
  readonly constant: boolean;
}

export type Stmt =
  | { readonly k: "decl"; readonly list: readonly IDecl[] }
  | { readonly k: "expr"; readonly e: Expr }
  | { readonly k: "block"; readonly body: readonly Stmt[] }
  | {
      readonly k: "if";
      readonly c: Expr;
      readonly a: readonly Stmt[];
      readonly b: readonly Stmt[];
    }
  | {
      readonly k: "for";
      readonly init: Stmt | undefined;
      readonly test: Expr | undefined;
      readonly next: Expr | undefined;
      readonly body: readonly Stmt[];
    }
  | { readonly k: "return"; readonly e: Expr | undefined }
  | { readonly k: "break" | "continue" | "discard" | "encode" };

export interface IParam {
  readonly type: string;
  readonly name: string;
  readonly out: boolean;
  readonly length: number;
}

export interface IFunction {
  readonly name: string;
  readonly type: string;
  readonly params: readonly IParam[];
  readonly body: readonly Stmt[];
}

export interface IUnit {
  readonly uniforms: readonly IDecl[];
  readonly varyings: readonly IDecl[];
  readonly attributes: readonly IDecl[];
  readonly globals: readonly IDecl[];
  readonly structs: ReadonlyMap<string, readonly IDecl[]>;
  readonly functions: ReadonlyMap<string, readonly IFunction[]>;
}

const TOKEN =
  /\s*(?:(0x[0-9a-f]+u?|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[fu]?)|([a-z_]\w*)|(\+\+|--|<<|>>|&&|\|\||\^\^|[+\-*/%<>=!]=|[-+*/%<>=!?:;,.(){}[\]&|^~]))/iy;

const TYPES = new Set(
  "void float int uint bool vec2 vec3 vec4 ivec2 ivec3 ivec4 bvec2 bvec3 bvec4 mat2 mat3 mat4 sampler2D".split(
    " ",
  ),
);
const LEVELS = [
  ["||"],
  ["^^"],
  ["&&"],
  ["==", "!="],
  ["<", ">", "<=", ">="],
  ["+", "-"],
  ["*", "/", "%"],
];

function fail(what: string, near: string): never {
  throw new Error(`TN_VFX_GLSL: ${what} near "${near.slice(0, 80)}"`);
}

/** The one function of three's `<packing>` chunk that an effect calls. */
const DEPTH_TO_VIEW =
  "float perspectiveDepthToViewZ(float d,float n,float f){return (n*f)/((f-n)*d-f);}";

/** Comments out, conditionals resolved, object-like macros expanded. */
export function preprocess(source: string, defines: Readonly<Record<string, unknown>>): string {
  const macros = new Map<string, string>();
  for (const [name, value] of Object.entries(defines)) {
    if (value !== false) macros.set(name, value === true ? "1" : String(value ?? ""));
  }
  const expand = (text: string, depth = 0): string => {
    if (macros.size === 0 || depth > 8) return text;
    const next = text.replace(/\b[A-Za-z_]\w*\b/g, (name, at: number) =>
      text[at - 1] === "." ? name : (macros.get(name) ?? name),
    );
    return next === text ? text : expand(next, depth + 1);
  };
  const test = (text: string): boolean => {
    const known = text.replace(/\bdefined\s*(?:\(\s*(\w+)\s*\)|(\w+))/g, (_, a, b) =>
      macros.has(a ?? b) ? "1" : "0",
    );
    return constant(new Parser(expand(known)).expression()) !== 0;
  };
  const out: string[] = [];
  // Each entry: is this branch taken, and was one of its siblings taken already.
  const stack: { on: boolean; done: boolean }[] = [];
  const live = () => stack.every((level) => level.on);
  const text = source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, "");
  for (const line of text.replace(/\\\r?\n/g, " ").split("\n")) {
    const directive = /^\s*#\s*(\w+)\s*(.*?)\s*$/.exec(line);
    if (directive === null) {
      if (live()) out.push(expand(line));
      continue;
    }
    const [, name = "", rest = ""] = directive;
    const top = stack[stack.length - 1];
    if (name === "if" || name === "ifdef" || name === "ifndef") {
      const on =
        live() && (name === "if" ? test(rest) : macros.has(rest.trim()) === (name === "ifdef"));
      stack.push({ on, done: on });
    } else if (name === "elif" || name === "else") {
      if (top === undefined) fail(`#${name} without #if`, line);
      top.on = false;
      top.on = !top.done && live0(stack) && (name === "else" || test(rest));
      top.done ||= top.on;
    } else if (name === "endif") {
      stack.pop();
    } else if (!live()) {
      // A directive in a branch that is not taken.
    } else if (name === "define") {
      const macro = /^(\w+)(\()?\s*(.*)$/.exec(rest);
      if (macro === null || macro[2] !== undefined) fail("function-like #define", line);
      macros.set(macro[1] ?? "", macro[3] ?? "");
    } else if (name === "undef") {
      macros.delete(rest);
    } else if (name === "include") {
      // The renderer owns tone mapping. The colour conversion becomes a statement: see `encode`.
      const [, chunk, tail = ""] = /^<(\w+)>(.*)$/.exec(rest) ?? [];
      if (chunk === "colorspace_fragment") out.push("tn_encode;");
      else if (chunk === "packing") out.push(DEPTH_TO_VIEW);
      else if (chunk !== "tonemapping_fragment" && chunk !== "common")
        fail("unknown #include", line);
      out.push(expand(tail));
    } else if (name !== "extension" && name !== "version") fail(`unknown directive #${name}`, line);
  }
  return out.join("\n");
}

const live0 = (stack: readonly { on: boolean }[]): boolean =>
  stack.slice(0, -1).every((level) => level.on);

/** The value of an integer constant expression, as `#if` and array lengths use it. */
export function constant(e: Expr): number {
  if (e.k === "num") return e.v;
  if (e.k === "bool") return Number(e.v);
  if (e.k === "id") return 0; // C's rule for a name that no macro defines.
  if (e.k === "un") {
    const a = constant(e.a);
    return e.op === "-" ? -a : e.op === "!" ? Number(a === 0) : a;
  }
  if (e.k === "sel") return constant(constant(e.c) !== 0 ? e.a : e.b);
  if (e.k === "bin") return fold(e.op, constant(e.a), constant(e.b), true);
  return fail("not a constant expression", e.k);
}

export function fold(op: string, a: number, b: number, int: boolean): number {
  if (op === "+") return a + b;
  if (op === "-") return a - b;
  if (op === "*") return a * b;
  if (op === "/") return int ? Math.trunc(a / b) : a / b;
  if (op === "%") return a % b;
  if (op === "<") return Number(a < b);
  if (op === ">") return Number(a > b);
  if (op === "<=") return Number(a <= b);
  if (op === ">=") return Number(a >= b);
  if (op === "==") return Number(a === b);
  if (op === "!=") return Number(a !== b);
  if (op === "&&") return Number(a !== 0 && b !== 0);
  if (op === "||") return Number(a !== 0 || b !== 0);
  return fail("unknown operator", op);
}

class Parser {
  readonly #tokens: string[] = [];
  readonly structs = new Map<string, IDecl[]>();
  #at = 0;

  constructor(source: string) {
    TOKEN.lastIndex = 0;
    let end = 0;
    for (;;) {
      const match = TOKEN.exec(source);
      if (match === null) break;
      end = TOKEN.lastIndex;
      this.#tokens.push(match[1] ?? match[2] ?? match[3] ?? "");
    }
    if (source.slice(end).trim() !== "") fail("unreadable text", source.slice(end).trim());
  }

  #peek(ahead = 0): string {
    return this.#tokens[this.#at + ahead] ?? "";
  }
  #next(): string {
    return this.#tokens[this.#at++] ?? "";
  }
  #accept(token: string): boolean {
    if (this.#peek() !== token) return false;
    this.#at++;
    return true;
  }
  #expect(token: string): void {
    if (!this.#accept(token))
      fail(`expected "${token}"`, this.#tokens.slice(this.#at, this.#at + 12).join(" "));
  }
  #isType(name: string): boolean {
    return TYPES.has(name) || this.structs.has(name);
  }

  expression(): Expr {
    const first = this.#assignment();
    if (this.#peek() !== ",") return first;
    const list = [first];
    while (this.#accept(",")) list.push(this.#assignment());
    return { k: "seq", list };
  }

  #assignment(): Expr {
    const to = this.#ternary();
    const op = this.#peek();
    if (!/^[-+*/%]?=$/.test(op)) return to;
    this.#next();
    return { k: "set", op: op.slice(0, -1), to, v: this.#assignment() };
  }

  #ternary(): Expr {
    const c = this.#binary(0);
    if (!this.#accept("?")) return c;
    const a = this.#assignment();
    this.#expect(":");
    return { k: "sel", c, a, b: this.#assignment() };
  }

  #binary(level: number): Expr {
    const ops = LEVELS[level];
    if (ops === undefined) return this.#unary();
    let a = this.#binary(level + 1);
    while (ops.includes(this.#peek())) {
      const op = this.#next();
      a = { k: "bin", op, a, b: this.#binary(level + 1) };
    }
    return a;
  }

  #unary(): Expr {
    const op = this.#peek();
    if (op === "++" || op === "--") {
      this.#next();
      return { k: "step", op, to: this.#unary(), post: false };
    }
    if (op === "-" || op === "+" || op === "!") {
      this.#next();
      const a = this.#unary();
      if (op === "+") return a;
      return op === "-" && a.k === "num" ? { ...a, v: -a.v } : { k: "un", op, a };
    }
    return this.#postfix();
  }

  #postfix(): Expr {
    let e = this.#primary();
    for (;;) {
      if (this.#accept(".")) e = { k: "field", of: e, name: this.#next() };
      else if (this.#accept("[")) {
        const at = this.expression();
        this.#expect("]");
        e = { k: "index", of: e, at };
      } else if (this.#peek() === "++" || this.#peek() === "--") {
        e = { k: "step", op: this.#next() as "++" | "--", to: e, post: true };
      } else return e;
    }
  }

  #primary(): Expr {
    const token = this.#next();
    if (token === "(") {
      const e = this.expression();
      this.#expect(")");
      return e;
    }
    if (/^[\d.]/.test(token)) {
      const int = /^(0x[0-9a-f]+|\d+)u?$/i.test(token);
      return { k: "num", v: Number(token.replace(/^(?!0x)(.*)[fu]$/i, "$1")), int };
    }
    if (token === "true" || token === "false") return { k: "bool", v: token === "true" };
    if (!/^[a-z_]/i.test(token)) fail("unexpected token", token);
    // `float[3](a, b, c)`
    let array = false;
    if (this.#isType(token) && this.#peek() === "[") {
      while (this.#next() !== "]");
      array = true;
    }
    if (!this.#accept("(")) return { k: "id", name: token };
    const args: Expr[] = [];
    if (this.#peek() === "void") this.#next();
    if (!this.#accept(")")) {
      do args.push(this.#assignment());
      while (this.#accept(","));
      this.#expect(")");
    }
    return { k: "call", name: token, args, array };
  }

  #length(): number {
    if (!this.#accept("[")) return 0;
    if (this.#accept("]")) return -1;
    const length = constant(this.expression());
    this.#expect("]");
    return length;
  }

  /** The names after a type, up to the semicolon. */
  #declarators(type: string, constantValue: boolean, typeLength = 0): IDecl[] {
    const list: IDecl[] = [];
    do {
      const name = this.#next();
      const length = this.#length() || typeLength;
      const init = this.#accept("=") ? this.#assignment() : undefined;
      list.push({ type, name, length, init, constant: constantValue });
    } while (this.#accept(","));
    this.#expect(";");
    return list;
  }

  #skipQualifiers(): void {
    while (/^(highp|mediump|lowp|flat|smooth|in|invariant)$/.test(this.#peek())) this.#next();
  }

  #body(): Stmt[] {
    if (!this.#accept("{")) return [this.#statement()];
    const body: Stmt[] = [];
    while (!this.#accept("}")) body.push(this.#statement());
    return body;
  }

  #statement(): Stmt {
    const token = this.#peek();
    if (token === "{") return { k: "block", body: this.#body() };
    if (this.#accept(";")) return { k: "block", body: [] };
    if (this.#accept("if")) {
      this.#expect("(");
      const c = this.expression();
      this.#expect(")");
      const a = this.#body();
      return { k: "if", c, a, b: this.#accept("else") ? this.#body() : [] };
    }
    if (this.#accept("for")) {
      this.#expect("(");
      const init = this.#accept(";") ? undefined : this.#statement();
      const test = this.#peek() === ";" ? undefined : this.expression();
      this.#expect(";");
      const next = this.#peek() === ")" ? undefined : this.expression();
      this.#expect(")");
      return { k: "for", init, test, next, body: this.#body() };
    }
    if (this.#accept("return")) {
      const e = this.#peek() === ";" ? undefined : this.expression();
      this.#expect(";");
      return { k: "return", e };
    }
    if (token === "break" || token === "continue" || token === "discard" || token === "tn_encode") {
      this.#next();
      this.#expect(";");
      return { k: token === "tn_encode" ? "encode" : token };
    }
    const constantValue = this.#accept("const");
    this.#skipQualifiers();
    if (this.#isType(this.#peek()) && this.#peek(1) !== "(" && this.#peek(1) !== ".") {
      const type = this.#next();
      return { k: "decl", list: this.#declarators(type, constantValue, this.#length()) };
    }
    const e = this.expression();
    this.#expect(";");
    return { k: "expr", e };
  }

  unit(): IUnit {
    const uniforms: IDecl[] = [];
    const varyings: IDecl[] = [];
    const attributes: IDecl[] = [];
    const globals: IDecl[] = [];
    const functions = new Map<string, IFunction[]>();
    while (this.#peek() !== "") {
      if (this.#accept(";")) continue;
      if (this.#accept("precision")) {
        while (this.#next() !== ";");
        continue;
      }
      if (this.#accept("struct")) {
        const name = this.#next();
        const fields: IDecl[] = [];
        this.#expect("{");
        while (!this.#accept("}")) {
          this.#skipQualifiers();
          const type = this.#next();
          fields.push(...this.#declarators(type, false));
        }
        this.#expect(";");
        this.structs.set(name, fields);
        continue;
      }
      this.#skipQualifiers();
      const word = this.#peek();
      const storage = { uniform: uniforms, varying: varyings, attribute: attributes }[word];
      const constantValue = word === "const";
      if (storage !== undefined || constantValue) this.#next();
      this.#skipQualifiers();
      const type = this.#next();
      if (!this.#isType(type)) fail("unknown type", type);
      if (storage !== undefined) {
        storage.push(...this.#declarators(type, false));
        continue;
      }
      const typeLength = this.#length();
      if (this.#peek(1) !== "(") {
        globals.push(...this.#declarators(type, constantValue, typeLength));
        continue;
      }
      const name = this.#next();
      this.#expect("(");
      const params: IParam[] = [];
      if (this.#peek() === "void") this.#next();
      while (!this.#accept(")")) {
        let out = false;
        while (/^(const|in|out|inout|highp|mediump|lowp)$/.test(this.#peek()))
          out = this.#next().endsWith("out") || out;
        const paramType = this.#next();
        const paramName = /^\w/.test(this.#peek()) ? this.#next() : "";
        params.push({ type: paramType, name: paramName, out, length: this.#length() });
        this.#accept(",");
      }
      if (this.#accept(";")) continue; // A prototype.
      const made: IFunction = { name, type, params, body: this.#body() };
      functions.set(name, [...(functions.get(name) ?? []), made]);
    }
    return { uniforms, varyings, attributes, globals, structs: this.structs, functions };
  }
}

export function parseGlsl(source: string, defines: Readonly<Record<string, unknown>>): IUnit {
  return new Parser(preprocess(source, defines)).unit();
}
