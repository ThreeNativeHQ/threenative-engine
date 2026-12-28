/**
 * Lowers a parsed GLSL shader pair to the two TSL nodes a node material takes. Calls are inlined.
 * Every local becomes a TSL variable, because a TSL expression is evaluated where it is read, not
 * where it is written. The owned engine has no `Return(value)`, so an early return becomes the
 * `else` branch of what follows it.
 */
import * as tsl from "three/tsl";
import { type Expr, type IDecl, type IFunction, type IUnit, type Stmt, fold } from "./parse.js";

/** The part of a TSL node that this file calls. */
interface INode {
  readonly [swizzle: string]: unknown;
  assign(value: unknown): unknown;
  toVar(): INode;
}
type Build = (...args: readonly unknown[]) => INode;
// quality-allow: three types each TSL function by operand type; this file picks operands at run time.
const T = tsl as unknown as Record<string, Build>;
// quality-allow: the same table also holds the nodes that are not functions, and `Fn`.
const table = tsl as unknown as Record<string, INode> & { Fn(body: () => unknown): Build };
/** `named` finds a TSL constant such as `screenSize`. */
const named = (name: string): INode => table[name] as INode;
const fn = (body: () => unknown): Build => table.Fn(body);

interface IValue {
  readonly t: string;
  readonly n?: INode;
  /** A scalar known now. */
  readonly c?: number;
  /** Array elements, or struct fields in order. */
  readonly parts?: readonly IValue[];
  /** Reads the same at any later point of the shader. */
  readonly fixed?: boolean;
  readonly texture?: (uv: INode, level: INode | undefined) => INode;
}

export type UniformSource = (name: string, type: string, length: number) => IValue;

const SIZE: Readonly<Record<string, number>> = { mat2: 2, mat3: 3, mat4: 4 };
const lanesOf = (t: string): number => (/^[ib]?vec[234]$/.test(t) ? Number(t.slice(-1)) : 1);
const scalarOf = (t: string): string =>
  t.startsWith("ivec") ? "int" : t.startsWith("bvec") ? "bool" : t.startsWith("vec") ? "float" : t;
const vecOf = (scalar: string, lanes: number): string =>
  lanes === 1
    ? scalar
    : `${scalar === "int" || scalar === "uint" ? "i" : scalar === "bool" ? "b" : ""}vec${lanes}`;
const LANES = "xyzw";
const letters = (name: string): string =>
  name.replace(/[rgbastpq]/g, (c) => LANES["rgba".indexOf(c)] ?? LANES["stpq".indexOf(c)] ?? c);

function unsupported(what: string): never {
  throw new Error(`TN_VFX_GLSL: ${what} is not supported`);
}

function read(node: INode, member: string): INode {
  return node[member] as INode;
}
function method(node: INode, name: string, ...args: readonly unknown[]): INode {
  return (node[name] as Build).call(node, ...args);
}

export const constantValue = (c: number, t = "float"): IValue => ({ t, c, fixed: true });
export const nodeValue = (t: string, n: unknown, fixed = true): IValue => ({
  t,
  n: n as INode,
  fixed,
});

/** The node of a value, with a constant made into one. */
function nodeOf(value: IValue): INode {
  if (value.n !== undefined) return value.n;
  if (value.c === undefined) return unsupported(`${value.t} as a value`);
  if (value.t === "bool") return (T.equal as Build)((T.int as Build)(value.c), (T.int as Build)(1));
  return (T[value.t] as Build)(value.c);
}

function zero(t: string): IValue {
  if (t === "float" || t === "int" || t === "uint" || t === "bool") return constantValue(0, t);
  const size = SIZE[t];
  if (size === undefined) return nodeValue(t, (T[t] as Build)((T[scalarOf(t)] as Build)(0)));
  const column = (T[`vec${size}`] as Build)(0);
  return nodeValue(t, (T[t] as Build)(...Array.from({ length: size }, () => column)));
}

/** One slot of a scope. `node` holds a variable, `value` a name that nothing assigns. */
interface ISlot {
  readonly t: string;
  value: IValue;
  readonly mutable: boolean;
}

/** Every name that a list of statements assigns, so the others need no variable. */
function assigned(body: readonly Stmt[], unit: IUnit, into = new Set<string>()): Set<string> {
  const root = (e: Expr): void => {
    if (e.k === "id") into.add(e.name);
    else if (e.k === "field" || e.k === "index") root(e.of);
  };
  const visit = (e: Expr | undefined): void => {
    if (e === undefined) return;
    if (e.k === "set") {
      root(e.to);
      visit(e.v);
    } else if (e.k === "step") root(e.to);
    else if (e.k === "call") {
      const outs = unit.functions.get(e.name)?.some((f) => f.params.some((p) => p.out));
      for (const arg of e.args) {
        if (outs) root(arg);
        visit(arg);
      }
    } else if (e.k === "seq") e.list.forEach(visit);
    else if (e.k === "un" || e.k === "bin" || e.k === "sel") {
      visit(e.a);
      if (e.k !== "un") visit(e.b);
      if (e.k === "sel") visit(e.c);
    } else if (e.k === "field" || e.k === "index") visit(e.of);
  };
  for (const s of body) {
    if (s.k === "expr") visit(s.e);
    else if (s.k === "decl") for (const d of s.list) visit(d.init);
    else if (s.k === "block") assigned(s.body, unit, into);
    else if (s.k === "return") visit(s.e);
    else if (s.k === "if") {
      visit(s.c);
      assigned(s.a, unit, into);
      assigned(s.b, unit, into);
    } else if (s.k === "for") {
      if (s.init !== undefined) assigned([s.init], unit, into);
      visit(s.next);
      assigned(s.body, unit, into);
    }
  }
  return into;
}

const returns = (body: readonly Stmt[]): boolean =>
  body.some(
    (s) =>
      s.k === "return" ||
      ((s.k === "block" || s.k === "for") && returns(s.body)) ||
      (s.k === "if" && (returns(s.a) || returns(s.b))),
  );
/** True when no path runs past the end of the list. */
const ends = (body: readonly Stmt[]): boolean =>
  body.some(
    (s) =>
      s.k === "return" ||
      (s.k === "block" && ends(s.body)) ||
      (s.k === "if" && s.b.length > 0 && ends(s.a) && ends(s.b)),
  );

interface IFrame {
  readonly type: string;
  /** Where an early return leaves its value. */
  result: IValue | undefined;
  /** Raised by a return inside a loop. */
  flag: INode | undefined;
  final: IValue | undefined;
}

class Lowering {
  readonly #unit: IUnit;
  readonly #scopes: Map<string, ISlot>[] = [new Map()];
  readonly #assigned: Set<string>[] = [];
  readonly #vertex: boolean;
  /** The result goes to a linear target. */
  light = false;
  #depth = 0;

  constructor(unit: IUnit, vertex: boolean) {
    this.#unit = unit;
    this.#vertex = vertex;
  }

  declare(name: string, value: IValue, mutable: boolean): void {
    (this.#scopes[this.#scopes.length - 1] as Map<string, ISlot>).set(name, {
      t: value.t,
      value,
      mutable,
    });
  }

  #find(name: string): ISlot {
    for (let i = this.#scopes.length - 1; i >= 0; i--) {
      const slot = this.#scopes[i]?.get(name);
      if (slot !== undefined) return slot;
    }
    return unsupported(`the name "${name}"`);
  }

  #scoped<R>(run: () => R): R {
    this.#scopes.push(new Map());
    try {
      return run();
    } finally {
      this.#scopes.pop();
    }
  }

  /** The value in a variable of its own. */
  variable(value: IValue): IValue {
    if (value.parts !== undefined)
      return { ...value, fixed: false, parts: value.parts.map((p) => this.variable(p)) };
    if (value.texture !== undefined) return value;
    return { t: value.t, n: nodeOf(value).toVar(), fixed: false };
  }

  initial(d: IDecl): IValue {
    if (d.length !== 0) {
      if (d.init !== undefined) return this.expr(d.init);
      const one = this.#blank(d.type);
      return { t: `${d.type}[]`, parts: Array.from({ length: d.length }, () => one), fixed: true };
    }
    return d.init === undefined ? this.#blank(d.type) : this.expr(d.init);
  }

  #blank(type: string): IValue {
    const fields = this.#unit.structs.get(type);
    if (fields === undefined) return zero(type);
    return { t: type, parts: fields.map((f) => this.initial(f)), fixed: true };
  }

  main(): void {
    const main = this.#unit.functions.get("main")?.[0];
    if (main === undefined) unsupported("a shader without main()");
    const touched = new Set<string>();
    for (const list of this.#unit.functions.values())
      for (const f of list) assigned(f.body, this.#unit, touched);
    for (const d of this.#unit.globals) {
      const value = this.initial(d);
      const mutable = touched.has(d.name);
      this.declare(d.name, mutable || !value.fixed ? this.variable(value) : value, mutable);
    }
    this.#invoke(main, []);
  }

  #invoke(f: IFunction, args: readonly IValue[]): IValue {
    if (++this.#depth > 32) unsupported(`recursion in ${f.name}`);
    const touched = assigned(f.body, this.#unit);
    this.#assigned.push(touched);
    // A callee sees the globals and its own names, not the names of its caller.
    const callers = this.#scopes.splice(1);
    this.#scopes.push(new Map());
    f.params.forEach((p, i) => {
      const value = args[i] as IValue;
      // An `out` argument is the variable of the caller. Another one is copied when it can change.
      const shared = p.out || (value.fixed && !touched.has(p.name));
      this.declare(p.name, shared ? value : this.variable(value), !shared || p.out);
    });
    const frame: IFrame = { type: f.type, result: undefined, flag: undefined, final: undefined };
    const early = returns(f.body.slice(0, -1)) || f.body[f.body.length - 1]?.k !== "return";
    if (early && f.type !== "void" && returns(f.body)) {
      frame.result = this.variable(this.#blank(f.type));
    }
    this.#block(f.body, frame);
    this.#scopes.splice(1);
    this.#scopes.push(...callers);
    this.#assigned.pop();
    this.#depth--;
    if (frame.result !== undefined) return this.#frozen(frame.result);
    return frame.final ?? { t: "void" };
  }

  #block(body: readonly Stmt[], frame: IFrame): void {
    for (let i = 0; i < body.length; i++) {
      const s = body[i] as Stmt;
      const rest = body.slice(i + 1);
      if (s.k === "return") {
        this.#return(s.e, frame);
        return;
      }
      if (s.k === "block" && returns(s.body)) {
        this.#scoped(() => this.#block(s.body, frame));
        if (ends(s.body)) return;
        if (rest.length > 0) unsupported("a return inside a bare block");
        return;
      }
      if (s.k === "if" && (returns(s.a) || returns(s.b))) {
        const c = this.expr(s.c);
        // What follows runs only on the paths that did not return.
        const then = ends(s.a) ? s.a : [...s.a, ...rest];
        const other = s.b.length > 0 && ends(s.b) ? s.b : [...s.b, ...rest];
        if (c.c !== undefined) {
          this.#scoped(() => this.#block(c.c !== 0 ? then : other, frame));
          return;
        }
        this.#branch(c, then, other, frame);
        return;
      }
      if (s.k === "for" && returns(s.body)) {
        frame.flag ??= (T.float as Build)(0).toVar();
        this.#statement(s, frame);
        const flag = frame.flag;
        if (rest.length > 0)
          (T.If as Build)(
            (T.lessThan as Build)(flag, 0.5),
            this.#later(() => this.#block(rest, frame)),
          );
        return;
      }
      this.#statement(s, frame);
    }
  }

  #return(e: Expr | undefined, frame: IFrame): void {
    if (e !== undefined) {
      const value = this.expr(e);
      if (frame.result !== undefined) store(frame.result, value);
      // The value is read after later statements of the caller, so it needs its own variable.
      else frame.final = value.fixed ? value : this.#local(value, false);
    }
    frame.flag?.assign(1);
  }

  #branch(c: IValue, a: readonly Stmt[], b: readonly Stmt[], frame: IFrame): void {
    const body = (list: readonly Stmt[]) => this.#later(() => this.#block(list, frame));
    const made = (T.If as Build)(nodeOf(c), body(a));
    if (b.length > 0) method(made, "Else", body(b));
  }

  #statement(s: Stmt, frame: IFrame): void {
    if (s.k === "expr") this.expr(s.e);
    else if (s.k === "block") this.#scoped(() => this.#block(s.body, frame));
    else if (s.k === "decl") {
      for (const d of s.list) {
        const value = this.initial(d);
        const mutable = this.#assigned[this.#assigned.length - 1]?.has(d.name) ?? true;
        this.declare(
          d.name,
          mutable || (value.c === undefined && value.parts === undefined) || !value.fixed
            ? this.#local(value, mutable)
            : value,
          mutable,
        );
      }
    } else if (s.k === "if") {
      const c = this.expr(s.c);
      if (c.c !== undefined) this.#scoped(() => this.#block(c.c !== 0 ? s.a : s.b, frame));
      else this.#branch(c, s.a, s.b, frame);
    } else if (s.k === "for") this.#loop(s, frame);
    else if (s.k === "break") (T.Break as Build)();
    else if (s.k === "continue") (T.Continue as Build)();
    else if (s.k === "discard") (T.Discard as Build)();
    else if (s.k === "encode") {
      // A linear target takes the linear colour: there the conversion of three does nothing.
      if (this.light) return;
      const slot = this.#find("gl_FragColor");
      const node = nodeOf(slot.value);
      node.assign((T.vec4 as Build)(encode(read(node, "xyz")), read(node, "w")));
    } else unsupported(s.k);
  }

  /** A variable that nothing assigns after this, so it reads the same from here on. */
  #frozen(value: IValue): IValue {
    const { parts } = value;
    if (parts === undefined) return { ...value, fixed: true };
    return { ...value, fixed: true, parts: parts.map((p) => this.#frozen(p)) };
  }

  #local(value: IValue, mutable: boolean): IValue {
    const made = this.variable(value);
    return mutable ? made : this.#frozen(made);
  }

  #loop(s: Extract<Stmt, { k: "for" }>, frame: IFrame): void {
    const d = s.init?.k === "decl" && s.init.list.length === 1 ? s.init.list[0] : undefined;
    const { test, next } = s;
    if (
      d?.init === undefined ||
      test?.k !== "bin" ||
      !/^<=?$/.test(test.op) ||
      test.a.k !== "id" ||
      test.a.name !== d.name ||
      assigned(s.body, this.#unit).has(d.name)
    )
      unsupported("this form of for loop");
    const start = this.expr(d.init);
    const end = this.expr(test.b);
    const step =
      next?.k === "step" && next.op === "++"
        ? 1
        : next?.k === "set" && next.op === "+"
          ? this.expr(next.v).c
          : undefined;
    if (step === undefined || start.c === undefined) unsupported("this for loop step");
    const from = start.c;
    const inclusive = test.op === "<=";
    // The engine counts in whole numbers, so a float index is computed from the count.
    const whole = d.type !== "float" || (Number.isInteger(from) && Number.isInteger(step));
    let count: unknown;
    if (end.c !== undefined) {
      const span = (end.c - from) / step;
      count = Math.max(0, inclusive ? Math.floor(span + 1e-6) + 1 : Math.ceil(span - 1e-6));
    } else {
      if (step !== 1 || !whole) unsupported("a for loop with this end");
      const limit =
        d.type === "float" ? method(nodeOf(end), inclusive ? "floor" : "ceil") : nodeOf(end);
      const n = method(
        (T.int as Build)(limit),
        "sub",
        (T.int as Build)(from - (inclusive ? 1 : 0)),
      );
      count = method(n, "max", (T.int as Build)(0));
    }
    const body = this.#later((i: INode) => {
      let index = d.type === "float" ? (T.float as Build)(i) : i;
      const as = T[d.type === "float" ? "float" : "int"] as Build;
      if (step !== 1) index = method(index, "mul", as(step));
      if (from !== 0) index = method(index, "add", as(from));
      this.declare(d.name, { t: d.type, n: index, fixed: true }, false);
      this.#block(s.body, frame);
      if (frame.flag !== undefined && returns(s.body))
        (T.If as Build)((T.greaterThan as Build)(frame.flag, 0.5), () => {
          (T.Break as Build)();
        });
    });
    (T.Loop as Build)(
      { start: 0, end: count, type: "int", condition: "<" },
      ({ i }: { i: INode }) => body(i),
    );
  }

  /**
   * The body of an `If` or a `Loop`, in a scope of its own. The owned engine runs it at once, stock
   * three when it builds the shader: by then the names have gone, so the body keeps them.
   */
  #later<A extends readonly unknown[]>(body: (...args: A) => void): (...args: A) => void {
    const scopes = this.#scopes.map((scope) => new Map(scope));
    const assigns = [...this.#assigned];
    return (...args) => {
      const all = Number.POSITIVE_INFINITY;
      const outer = this.#scopes.splice(0, all, ...scopes, new Map());
      const outerAssigns = this.#assigned.splice(0, all, ...assigns);
      body(...args);
      this.#scopes.splice(0, all, ...outer);
      this.#assigned.splice(0, all, ...outerAssigns);
    };
  }

  expr(e: Expr): IValue {
    switch (e.k) {
      case "num":
        return constantValue(e.v, e.int ? "int" : "float");
      case "bool":
        return constantValue(Number(e.v), "bool");
      case "id":
        return this.#find(e.name).value;
      case "seq":
        return e.list.map((item) => this.expr(item)).pop() as IValue;
      case "un": {
        const a = this.expr(e.a);
        if (e.op === "!")
          return a.c === undefined
            ? derived("bool", (T.not as Build)(nodeOf(a)), a)
            : constantValue(Number(a.c === 0), "bool");
        return a.c === undefined
          ? derived(a.t, method(nodeOf(a), "negate"), a)
          : constantValue(-a.c, a.t);
      }
      case "bin":
        return binary(e.op, this.expr(e.a), this.expr(e.b));
      case "sel": {
        const c = this.expr(e.c);
        if (c.c !== undefined) return this.expr(c.c !== 0 ? e.a : e.b);
        const a = this.expr(e.a);
        const b = this.expr(e.b);
        return derived(a.t, (T.select as Build)(nodeOf(c), nodeOf(a), nodeOf(b)), a, b, c);
      }
      case "field":
        return this.#field(this.expr(e.of), e.name);
      case "index":
        return element(this.expr(e.of), this.expr(e.at));
      case "set": {
        const v = this.expr(e.v);
        const value = e.op === "" ? v : binary(e.op, this.expr(e.to), v);
        this.#assign(e.to, value);
        return this.expr(e.to);
      }
      case "step": {
        const old = this.expr(e.to);
        const kept = e.post ? this.variable(old) : old;
        this.#assign(e.to, binary(e.op === "++" ? "+" : "-", kept, constantValue(1, old.t)));
        return e.post ? kept : this.expr(e.to);
      }
      case "call":
        return this.#call(e);
    }
  }

  #field(of: IValue, name: string): IValue {
    if (of.parts !== undefined) {
      if (name === "length") return constantValue(of.parts.length, "int");
      const at = this.#unit.structs.get(of.t)?.findIndex((f) => f.name === name) ?? -1;
      return of.parts[at] ?? unsupported(`the field ${name}`);
    }
    const lanes = letters(name);
    return {
      t: vecOf(scalarOf(of.t), lanes.length),
      n: read(nodeOf(of), lanes),
      fixed: of.fixed ?? false,
    };
  }

  #assign(to: Expr, value: IValue): void {
    if (to.k === "id") {
      const slot = this.#find(to.name);
      if (!slot.mutable) unsupported(`an assignment to ${to.name}`);
      store(slot.value, value);
      return;
    }
    if (to.k === "field") {
      const of = this.expr(to.of);
      if (of.parts !== undefined) {
        store(this.#field(of, to.name), value);
        return;
      }
      const lanes = letters(to.name);
      if (to.of.k === "field" && /^[xyzwrgbastpq]+$/.test(to.of.name)) {
        // `p.xyz.y = v` is `p.y = v`.
        const base = this.expr(to.of.of);
        if (base.parts === undefined) {
          const outer = letters(to.of.name);
          const name = [...lanes].map((c) => outer[LANES.indexOf(c)]).join("");
          this.#assign({ k: "field", of: to.of.of, name }, value);
          return;
        }
      }
      if (lanes.length === 1) read(nodeOf(of), lanes).assign(nodeOf(value));
      else {
        // One statement per lane: a swizzle such as `p.zx` is not a writable reference in WGSL.
        const kept = nodeOf(value).toVar();
        [...lanes].forEach((lane, i) =>
          read(nodeOf(of), lane).assign(read(kept, LANES[i] as string)),
        );
      }
      return;
    }
    if (to.k !== "index") unsupported("this assignment");
    const of = this.expr(to.of);
    const at = this.expr(to.at);
    if (SIZE[of.t] !== undefined) unsupported("an assignment to a matrix column");
    const cells =
      of.parts ??
      Array.from({ length: lanesOf(of.t) }, (_, i) => ({
        t: scalarOf(of.t),
        n: read(nodeOf(of), LANES[i] as string),
      }));
    if (at.c !== undefined) {
      store(cells[at.c] ?? unsupported("an index out of range"), value);
      return;
    }
    cells.forEach((cell, i) => {
      (T.If as Build)(method(nodeOf(at), "equal", (T.int as Build)(i)), () => store(cell, value));
    });
  }

  #call(e: Extract<Expr, { k: "call" }>): IValue {
    const overloads = this.#unit.functions.get(e.name);
    if (overloads !== undefined) {
      const args = e.args.map((arg) => this.expr(arg));
      const f = overloads.find(
        (o) =>
          o.params.length === args.length &&
          o.params.every((p, i) => (p.length === 0 ? p.type : `${p.type}[]`) === args[i]?.t),
      );
      if (f === undefined) return unsupported(`${e.name}(${args.map((a) => a.t).join(", ")})`);
      return this.#invoke(f, args);
    }
    const args = e.args.map((arg) => this.expr(arg));
    if (e.array)
      return { t: `${e.name}[]`, parts: args, fixed: args.every((a) => a.fixed === true) };
    if (this.#unit.structs.has(e.name))
      return { t: e.name, parts: args, fixed: args.every((a) => a.fixed === true) };
    return builtin(e.name, args, this.#vertex);
  }
}

function store(to: IValue, value: IValue): void {
  if (to.parts === undefined) {
    nodeOf(to).assign(nodeOf(value));
    return;
  }
  // The right side can read the left side, so all of it is read first.
  const kept = value.parts?.map((p) =>
    p.fixed || p.n === undefined ? p : { ...p, n: p.n.toVar() },
  );
  to.parts.forEach((part, i) => store(part, kept?.[i] ?? unsupported("this aggregate assignment")));
}

const derived = (t: string, n: INode, ...from: readonly IValue[]): IValue => ({
  t,
  n,
  fixed: from.every((v) => v.fixed === true),
});

/** The operand widened to `lanes`, since the owned engine wants equal operand types in a call. */
function wide(value: IValue, lanes: number): INode {
  if (lanes === 1 || lanesOf(value.t) !== 1) return nodeOf(value);
  return (T[vecOf(value.t, lanes)] as Build)(nodeOf(value));
}

function binary(op: string, a: IValue, b: IValue): IValue {
  const compare = /^([<>]=?|[=!]=)$/.test(op);
  if (a.c !== undefined && b.c !== undefined)
    return constantValue(
      fold(op, a.c, b.c, a.t !== "float"),
      compare || op === "&&" || op === "||" ? "bool" : a.t,
    );
  const x = nodeOf(a);
  const y = nodeOf(b);
  if (op === "&&" || op === "||" || op === "^^") {
    const name = op === "&&" ? "and" : op === "||" ? "or" : "notEqual";
    // A constant side decides the answer or falls away.
    const [known, other] = a.c !== undefined ? [a.c, b] : b.c !== undefined ? [b.c, a] : [];
    if (known !== undefined && other !== undefined && op !== "^^")
      return (known !== 0) === (op === "&&") ? other : constantValue(known, "bool");
    return derived("bool", (T[name] as Build)(x, y), a, b);
  }
  if (compare) {
    const name = {
      "<": "lessThan",
      ">": "greaterThan",
      "<=": "lessThanEqual",
      ">=": "greaterThanEqual",
      "==": "equal",
      "!=": "notEqual",
    }[op] as string;
    if (lanesOf(a.t) > 1) {
      const same = (T.all as Build)((T.equal as Build)(x, y));
      return derived("bool", op === "==" ? same : (T.not as Build)(same), a, b);
    }
    return derived("bool", (T[name] as Build)(x, y), a, b);
  }
  if (op === "%") {
    const whole = method(method(x, "div", y), "mul", y);
    return derived(a.t, method(x, "sub", whole), a, b);
  }
  const name = { "+": "add", "-": "sub", "*": "mul", "/": "div" }[op];
  if (name === undefined) return unsupported(`the operator ${op}`);
  const matrix = SIZE[a.t] !== undefined || SIZE[b.t] !== undefined;
  if (matrix) {
    // matrix * vector is a vector; matrix * scalar and matrix * matrix stay matrices.
    const t = lanesOf(a.t) > 1 ? a.t : lanesOf(b.t) > 1 ? b.t : SIZE[a.t] !== undefined ? a.t : b.t;
    return derived(t, method(x, name, y), a, b);
  }
  const lanes = Math.max(lanesOf(a.t), lanesOf(b.t));
  return derived(
    lanesOf(a.t) >= lanesOf(b.t) ? a.t : b.t,
    method(wide(a, lanes), name, wide(b, lanes)),
    a,
    b,
  );
}

function element(of: IValue, at: IValue): IValue {
  const size = SIZE[of.t];
  if (size !== undefined) {
    if (at.c === undefined) return unsupported("a matrix column at a computed index");
    // A column as `m * unit`, because the owned engine indexes no small matrix.
    const unit = (T[`vec${size}`] as Build)(
      ...Array.from({ length: size }, (_, i) => +(i === at.c)),
    );
    return derived(`vec${size}`, method(nodeOf(of), "mul", unit), of);
  }
  const cells =
    of.parts ??
    Array.from({ length: lanesOf(of.t) }, (_, i) => ({
      t: scalarOf(of.t),
      n: read(nodeOf(of), LANES[i] as string),
      fixed: of.fixed ?? false,
    }));
  if (at.c !== undefined) return cells[at.c] ?? unsupported("an index out of range");
  const pick = (list: readonly IValue[]): IValue => {
    const last = list[list.length - 1] as IValue;
    if (last.parts !== undefined)
      return {
        ...last,
        parts: last.parts.map((_, f) => pick(list.map((v) => v.parts?.[f] as IValue))),
      };
    let node = nodeOf(last);
    for (let i = list.length - 2; i >= 0; i--)
      node = (T.select as Build)(
        (T.equal as Build)(nodeOf(at), (T.int as Build)(i)),
        nodeOf(list[i] as IValue),
        node,
      );
    return derived(last.t, node, at, ...list);
  };
  return pick(cells);
}

function construct(t: string, args: readonly IValue[]): IValue {
  const make = T[t] as Build;
  const [first] = args;
  if (first === undefined) return unsupported(`${t}()`);
  const size = SIZE[t];
  if (size === undefined) {
    if (t === "float" || t === "int" || t === "uint" || t === "bool") {
      if (first.c !== undefined)
        return constantValue(
          t === "bool" ? Number(first.c !== 0) : t === "float" ? first.c : Math.trunc(first.c),
          t,
        );
      const node = lanesOf(first.t) > 1 ? read(nodeOf(first), "x") : nodeOf(first);
      if (first.t === t) return { ...first, n: node };
      if (scalarOf(first.t) === "bool")
        return derived(t, (T.select as Build)(node, make(1), make(0)), first);
      if (t === "bool")
        return derived(t, method(node, "notEqual", (T[scalarOf(first.t)] as Build)(0)), first);
      return derived(t, make(node), first);
    }
    const lanes = lanesOf(t);
    const scalar = scalarOf(t);
    const cast = (v: IValue): INode =>
      scalarOf(v.t) === scalar || lanesOf(v.t) > 1 ? nodeOf(v) : nodeOf(construct(scalar, [v]));
    const total = args.reduce((n, a) => n + lanesOf(a.t), 0);
    if (args.length === 1 && lanesOf(first.t) > lanes)
      return derived(t, read(nodeOf(first), LANES.slice(0, lanes)), first);
    if (args.length === 1 && scalarOf(first.t) === scalar && first.t === t) return first;
    if (total > lanes && args.length > 1) {
      // The last argument gives only the lanes that are still missing.
      const last = args[args.length - 1] as IValue;
      const need = lanes - (total - lanesOf(last.t));
      const cut = derived(vecOf(scalar, need), read(nodeOf(last), LANES.slice(0, need)), last);
      return derived(t, make(...args.slice(0, -1).map(cast), nodeOf(cut)), ...args);
    }
    return derived(t, make(...args.map(cast)), ...args);
  }
  const column = T[`vec${size}`] as Build;
  if (args.length === size * size)
    return derived(
      t,
      make(
        ...Array.from({ length: size }, (_, c) =>
          column(...args.slice(c * size, c * size + size).map(nodeOf)),
        ),
      ),
      ...args,
    );
  if (args.length === size) return derived(t, make(...args.map(nodeOf)), ...args);
  if (args.length === 1 && lanesOf(first.t) === 1 && SIZE[first.t] === undefined)
    return derived(
      t,
      make(
        ...Array.from({ length: size }, (_, c) =>
          column(...Array.from({ length: size }, (_, r) => (r === c ? nodeOf(first) : 0))),
        ),
      ),
      first,
    );
  if (args.length === 1 && (SIZE[first.t] ?? 0) > size) {
    const lanes = LANES.slice(0, size);
    return derived(
      t,
      make(
        ...Array.from({ length: size }, (_, c) =>
          read(nodeOf(element(first, constantValue(c, "int"))), lanes),
        ),
      ),
      first,
    );
  }
  return args.length === 1 && first.t === t ? first : unsupported(`${t} from these arguments`);
}

/** GLSL name to TSL name, where every operand has the type of the result. */
const SAME: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    (
      "sin cos tan asin acos exp log exp2 log2 sqrt abs sign floor ceil fract min max pow mod " +
      "clamp step normalize reflect dFdx dFdy fwidth radians degrees sinh cosh tanh round trunc"
    )
      .split(" ")
      .map((name) => [name, name]),
  ),
  inversesqrt: "inverseSqrt",
  faceforward: "faceForward",
};
const FOLDS: Readonly<Record<string, (...args: number[]) => number>> = {
  ...Object.fromEntries(
    "sin cos tan asin acos atan exp log log2 sqrt abs sign floor ceil min max pow"
      .split(" ")
      .map((name) => [name, Math[name as "sin"]]),
  ),
  fract: (x) => x - Math.floor(x),
  mod: (x, y = 1) => x - y * Math.floor(x / y),
  clamp: (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
};

function builtin(name: string, args: readonly IValue[], vertex: boolean): IValue {
  if (
    T[name] !== undefined &&
    (SIZE[name] !== undefined || /^([ib]?vec[234]|float|int|uint|bool)$/.test(name))
  )
    return construct(name, args);
  const [a, b, c] = args;
  if (a === undefined) return unsupported(`${name}()`);
  if (/^texture(2D)?(Lod(EXT)?)?$/.test(name)) {
    const level = name.includes("Lod")
      ? nodeOf(c as IValue)
      : vertex
        ? (T.float as Build)(0)
        : undefined;
    const uv = b as IValue;
    return derived("vec4", (a.texture ?? unsupported("this sampler"))(nodeOf(uv), level), uv);
  }
  const known = args.map((v) => v.c);
  const folded = name === "atan" && b !== undefined ? Math.atan2 : FOLDS[name];
  if (folded !== undefined && a.t === "float" && known.every((v) => v !== undefined)) {
    const value = folded(...(known as number[]));
    if (Number.isFinite(value)) return constantValue(value);
  }
  const lanes = Math.max(...args.map((v) => lanesOf(v.t)));
  const t = args.find((v) => lanesOf(v.t) === lanes)?.t ?? a.t;
  const all = args.map((v) => wide(v, lanes));
  const same = SAME[name];
  if (same !== undefined) return derived(t, (T[same] as Build)(...all), ...args);
  if (name === "atan")
    return derived(
      t,
      b === undefined ? method(all[0] as INode, "atan") : (T.atan as Build)(...all),
      ...args,
    );
  if (name === "mix") {
    if (scalarOf((c as IValue).t) === "bool")
      return derived(
        t,
        (T.select as Build)(nodeOf(c as IValue), nodeOf(b as IValue), nodeOf(a)),
        ...args,
      );
    return derived(t, (T.mix as Build)(...all), ...args);
  }
  if (name === "smoothstep") {
    // GLSL shaders also call it with falling edges, which WGSL rejects when both are constants.
    if (a.c !== undefined && b?.c !== undefined && a.c < b.c)
      return derived(t, (T.smoothstep as Build)(...all), ...args);
    const [low, high, x] = all as [INode, INode, INode];
    const span = method(high, "sub", low);
    const u = method(method(method(x, "sub", low), "div", span), "clamp", 0, 1).toVar();
    const curve = method((T.float as Build)(3), "sub", method(u, "mul", 2));
    return derived(
      t,
      method(
        method(u, "mul", u),
        "mul",
        lanes === 1 ? curve : method((T[t] as Build)(3), "sub", method(u, "mul", 2)),
      ),
      ...args,
    );
  }
  if (name === "length" || name === "distance" || name === "dot") {
    if (lanes === 1 && name === "dot")
      return derived("float", method(nodeOf(a), "mul", nodeOf(b as IValue)), ...args);
    if (lanes === 1) {
      const d = name === "length" ? nodeOf(a) : method(nodeOf(a), "sub", nodeOf(b as IValue));
      return derived("float", method(d, "abs"), ...args);
    }
    return derived("float", (T[name] as Build)(...all), ...args);
  }
  if (name === "cross") return derived("vec3", (T.cross as Build)(...all), ...args);
  if (name === "refract")
    return derived(t, (T.refract as Build)(all[0], all[1], nodeOf(c as IValue)), ...args);
  if (name === "transpose" || name === "inverse")
    return derived(a.t, (T[name] as Build)(nodeOf(a)), a);
  if (name === "any" || name === "all") return derived("bool", (T[name] as Build)(nodeOf(a)), a);
  if (name === "not") return derived(a.t, (T.not as Build)(nodeOf(a)), a);
  if (/^(lessThan|greaterThan)(Equal)?$|^(notE|e)qual$/.test(name))
    return derived(`bvec${lanes}`, (T[name] as Build)(...all), ...args);
  return unsupported(`the function ${name}`);
}

const encode = (rgb: INode): INode =>
  (T.mix as Build)(
    method(rgb, "mul", 12.92),
    method(
      method(
        (T.pow as Build)(method(rgb, "max", (T.vec3 as Build)(0)), (T.vec3 as Build)(0.41666)),
        "mul",
        1.055,
      ),
      "sub",
      0.055,
    ),
    (T.step as Build)((T.vec3 as Build)(0.0031308), rgb),
  );
const decode = (rgb: INode): INode =>
  (T.mix as Build)(
    method(rgb, "div", 12.92),
    (T.pow as Build)(method(method(rgb, "add", 0.055), "div", 1.055), (T.vec3 as Build)(2.4)),
    (T.step as Build)((T.vec3 as Build)(0.04045), rgb),
  );

/** The display value that `added` takes for the picture behind a layer. */
const BEHIND = 0.25;

/**
 * The donor sums light in display values, where equal steps look equal. The same sum in linear light
 * loses the faint layers, so a stack of them goes dark. This is the linear light that takes a mid-dark
 * picture, of which the layer keeps the share `kept`, to the sum that the donor shows.
 */
const added = (rgb: INode, kept: INode | 1): INode => {
  const behind = (T.vec3 as Build)(BEHIND);
  const share = (n: INode): INode => (kept === 1 ? n : method(n, "mul", kept));
  const sum = decode(method(rgb, "add", share(behind)));
  return method(method(sum, "sub", share(decode(behind))), "max", 0);
};

/**
 * A layer that covers the picture by its alpha stays such a layer, with the alpha that gives the donor's
 * result on the mid-dark picture. So a stack of thin layers still ends at their own colour. A layer of
 * half alpha or more is seldom in a stack: it gives the exact donor colour on that picture.
 */
const covered = (shown: INode, alpha: INode): INode => {
  // The share is 0 / 0 for a layer as bright as the picture, so the two stay a little apart.
  const gap = method(shown, "sub", BEHIND);
  const apart = (T.mix as Build)(
    method(gap, "min", -0.02),
    method(gap, "max", 0.02),
    (T.step as Build)((T.vec3 as Build)(0), gap),
  );
  const dark = decode((T.vec3 as Build)(BEHIND));
  const rise = (share: INode | number): INode =>
    method(decode(method(method(apart, "mul", share), "add", BEHIND)), "sub", dark);
  const mean = method(method(rise(alpha), "div", rise(1)), "dot", (T.vec3 as Build)(1 / 3));
  const share = method(mean, "clamp", 0, 1);
  const color = (T.mix as Build)(
    method(decode(shown), "mul", share),
    method(method(rise(alpha), "add", method(dark, "mul", share)), "max", 0),
    method(method(alpha, "mul", 2), "clamp", 0, 1),
  );
  return (T.vec4 as Build)(color, share);
};

const LAST_ENCODE: Stmt = { k: "encode" };

/** Drops a colour conversion that ends `main()`: the caller then keeps the linear colour as it is. */
function withoutLastEncode(unit: IUnit): { readonly unit: IUnit; readonly linear: boolean } {
  const main = unit.functions.get("main")?.[0];
  if (main === undefined || main.body[main.body.length - 1]?.k !== LAST_ENCODE.k)
    return { unit, linear: false };
  // An early `return` or a call of another function with a conversion would leave an encoded colour.
  if (returns(main.body)) return { unit, linear: false };
  const body = main.body.slice(0, -1);
  const functions = new Map(unit.functions).set("main", [{ ...main, body }]);
  return { unit: { ...unit, functions }, linear: true };
}

export interface IShaderInput {
  readonly vertex: IUnit;
  readonly fragment: IUnit;
  readonly uniform: UniformSource;
  /** The mesh is a quad per point, and the shader sets `gl_PointSize`. */
  readonly points: boolean;
  /** Reads a geometry attribute. */
  readonly attribute: (name: string, type: string) => unknown;
  readonly instance: (() => unknown) | undefined;
  readonly blend: ShaderBlend;
}

/**
 * How a layer meets the picture: `add` and `add-alpha` add the colour, the second one scaled by its
 * alpha. In `over` the shader has multiplied its colour by alpha already, in `cover` it has not. `mix`
 * writes the colour and the alpha as they are. `light` does so with no display values at all, and keeps
 * a colour above 1 for the bloom of the game.
 */
export type ShaderBlend = "add" | "add-alpha" | "over" | "cover" | "mix" | "light";

function bind(lowering: Lowering, unit: IUnit, input: IShaderInput): void {
  for (const d of unit.uniforms)
    lowering.declare(d.name, input.uniform(d.name, d.type, d.length), false);
  const model = named("modelWorldMatrix");
  const view = named("cameraViewMatrix");
  const builtins: Record<string, IValue> = {
    cameraPosition: nodeValue("vec3", T.cameraPosition),
    projectionMatrix: nodeValue("mat4", T.cameraProjectionMatrix),
    viewMatrix: nodeValue("mat4", view),
    modelMatrix: nodeValue("mat4", model),
    isOrthographic: constantValue(0, "bool"),
  };
  for (const [name, value] of Object.entries(builtins)) lowering.declare(name, value, false);
}

/** The vertex and colour nodes of one material. */
export function lowerPair(input: IShaderInput): {
  readonly vertex: unknown;
  readonly color: unknown;
} {
  const { unit: fragment, linear } = withoutLastEncode(input.fragment);
  const varyings = input.vertex.varyings.filter((v) =>
    fragment.varyings.some((f) => f.name === v.name && f.type === v.type),
  );
  const carried = new Map(
    varyings.map((v) => [v.name, (T.varyingProperty as Build)(v.type, `v_${v.name}`)]),
  );
  const pointCoord = (T.varyingProperty as Build)("vec2", "v_pointCoord");
  const vertex = fn(() => {
    const lowering = new Lowering(input.vertex, true);
    bind(lowering, input.vertex, input);
    const model = named("modelWorldMatrix");
    const view = named("cameraViewMatrix");
    const modelView = method(view, "mul", model);
    lowering.declare("modelViewMatrix", nodeValue("mat4", modelView), false);
    const text = JSON.stringify([...input.vertex.functions.values()]);
    if (text.includes('"normalMatrix"')) {
      const small = construct("mat3", [nodeValue("mat4", modelView)]);
      const normal = (T.transpose as Build)((T.inverse as Build)(nodeOf(small)));
      lowering.declare("normalMatrix", nodeValue("mat3", normal), false);
    }
    const attributes = new Map<string, string>([
      ["position", "vec3"],
      ["normal", "vec3"],
      ["uv", "vec2"],
      ...input.vertex.attributes.map((d): [string, string] => [d.name, d.type]),
    ]);
    for (const [name, type] of attributes) {
      if (name === "instanceMatrix") continue;
      const from = input.points && name === "position" ? "pointPosition" : name;
      if (text.includes(`"${name}"`))
        lowering.declare(name, nodeValue(type, input.attribute(from, type)), false);
    }
    if (text.includes('"instanceMatrix"')) {
      if (input.instance === undefined)
        return unsupported("instanceMatrix without an InstancedMesh");
      lowering.declare("instanceMatrix", nodeValue("mat4", input.instance()), false);
    }
    if (text.includes('"gl_InstanceID"'))
      lowering.declare("gl_InstanceID", nodeValue("int", (T.int as Build)(T.instanceIndex)), false);
    const position = lowering.variable(zero("vec4"));
    lowering.declare("gl_Position", position, true);
    const size = input.points ? lowering.variable(constantValue(1)) : undefined;
    if (size !== undefined) lowering.declare("gl_PointSize", size, true);
    const locals = input.vertex.varyings.map((v): [string, IValue] => {
      const local = lowering.variable(zero(v.type));
      lowering.declare(v.name, local, true);
      return [v.name, local];
    });
    lowering.main();
    for (const [name, local] of locals) carried.get(name)?.assign(nodeOf(local));
    if (size !== undefined) {
      const corner = read(input.attribute("position", "vec3") as INode, "xy");
      pointCoord.assign(method(method(corner, "mul", (T.vec2 as Build)(0.5, -0.5)), "add", 0.5));
      const pixels = method(method(corner, "mul", nodeOf(size)), "div", T.screenSize);
      const node = nodeOf(position);
      const moved = method(read(node, "xy"), "add", method(pixels, "mul", read(node, "w")));
      return (T.vec4 as Build)(moved, read(node, "zw"));
    }
    return nodeOf(position);
  })();
  const color = fn(() => {
    const lowering = new Lowering(fragment, false);
    lowering.light = input.blend === "light";
    bind(lowering, fragment, input);
    for (const v of fragment.varyings) {
      const node = carried.get(v.name);
      lowering.declare(v.name, node === undefined ? zero(v.type) : nodeValue(v.type, node), false);
    }
    if (input.points) lowering.declare("gl_PointCoord", nodeValue("vec2", pointCoord), false);
    lowering.declare("gl_FrontFacing", nodeValue("bool", T.frontFacing), false);
    const text = JSON.stringify([...fragment.functions.values()]);
    if (text.includes('"gl_FragCoord"')) {
      // WebGL counts pixel rows from the bottom.
      const at = named("screenCoordinate");
      const height = read(named("screenSize"), "y");
      lowering.declare(
        "gl_FragCoord",
        nodeValue(
          "vec4",
          (T.vec4 as Build)(read(at, "x"), method(height, "sub", read(at, "y")), 0, 1),
        ),
        false,
      );
    }
    const out = lowering.variable(nodeValue("vec4", (T.vec4 as Build)(0, 0, 0, 1)));
    lowering.declare("gl_FragColor", out, true);
    lowering.main();
    const node = nodeOf(out);
    if (input.blend === "light")
      return (T.vec4 as Build)(
        method(read(node, "xyz"), "max", 0),
        method(read(node, "w"), "clamp", 0, 1),
      );
    // The donor canvas holds 0 to 1 per layer, and blends there. Keep that ceiling in linear light.
    const rgb = method(read(node, "xyz"), "clamp", 0, 1);
    const alpha = method(read(node, "w"), "clamp", 0, 1);
    const { blend } = input;
    const shown = linear ? encode(rgb) : rgb;
    if (blend === "cover") return covered(shown, alpha);
    if (blend !== "mix") {
      if (blend === "over")
        return (T.vec4 as Build)(added(shown, (T.oneMinus as Build)(alpha)), alpha);
      return (T.vec4 as Build)(
        added(blend === "add" ? shown : method(shown, "mul", alpha), 1),
        blend === "add" ? alpha : 1,
      );
    }
    return (T.vec4 as Build)(linear ? rgb : decode(rgb), alpha);
  })();
  return { vertex, color };
}
