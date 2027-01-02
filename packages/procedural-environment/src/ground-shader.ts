// Runs a GroundsJS material on the CPU. The donor keeps every look in GLSL and ships a closed parser
// for it (`nodes/recipe.js`); this file turns that syntax tree into plain scalar JavaScript, so a bake
// evaluates the donor's own statements per texel or vertex with no browser, GPU or second copy of a look.
import type { IRecipe, IRecipeNode } from "../vendor/groundsjs/bake-api.js";

/** A texture as the evaluator reads it: linear float RGBA levels, row 0 at v = 0. */
export interface IGroundSampler {
  readonly levels: readonly {
    readonly data: Float32Array;
    readonly width: number;
    readonly height: number;
  }[];
  readonly repeat: boolean;
}

/** Texel grids difference with the previous texel and row; a triangle records its corners, then replays. */
export const GROUND_SCAN = 0;
export const GROUND_RECORD = 1;
export const GROUND_REPLAY = 2;

export interface IGroundProgram {
  /** Runs the shader. `input` and `output` follow the flattened layouts given to `compileGround`. */
  run(input: Float64Array, output: Float64Array): void;
  /** Where the next `run` stands, for derivatives. */
  at(mode: number, column: number, row: number, scaleX: number, scaleY: number): void;
  readonly derivatives: boolean;
}

export interface IGroundPort {
  readonly name: string;
  readonly type: string;
}

interface IValue {
  readonly type: string;
  /** One JavaScript expression per component; a struct's fields are laid end to end. */
  readonly c: readonly string[];
  readonly count?: number;
}
type Scope = Map<string, IValue>;

const SIZE: Readonly<Record<string, number>> = {
  bool: 1,
  float: 1,
  int: 1,
  uint: 1,
  vec2: 2,
  vec3: 3,
  vec4: 4,
  ivec2: 2,
  uvec2: 2,
  mat2: 4,
  mat3: 9,
  mat4: 16,
  sampler2D: 1,
};
const SWIZZLE: Readonly<Record<string, number>> = {
  x: 0,
  y: 1,
  z: 2,
  w: 3,
  r: 0,
  g: 1,
  b: 2,
  a: 3,
};
const COMPARE = new Set(["<", ">", "<=", ">=", "==", "!="]);
const base = (type: string) =>
  type.startsWith("i") ? "int" : type.startsWith("u") ? "uint" : type === "bool" ? "bool" : "float";
const vector = (kind: string, n: number) =>
  n === 1 ? kind : `${kind === "int" ? "i" : kind === "uint" ? "u" : ""}vec${n}`;

// Shared by every compiled shader. Descending smoothstep edges follow the donor's node entry.
const RUNTIME = `
const {min,max,abs,floor,sqrt,pow,sin,cos,exp,log,log2,atan2,atan,tanh,sign,hypot,imul,trunc} = Math;
const cl=(v,a,b)=>v<a?a:v>b?b:v, fract=v=>v-floor(v), mod=(a,b)=>a-b*floor(a/b);
const smooth=(a,b,v)=>{ if(a===b) return v<a?0:1; const t=cl((v-a)/(b-a),0,1); return t*t*(3-2*t); };
let t0=0,t1=0,t2=0,t3=0;
function level(s,l,u,v,k){
  const {data,width,height}=l; let x=u*width-.5, y=v*height-.5, i=floor(x), j=floor(y);
  const a=x-i, b=y-j; let i1=i+1, j1=j+1;
  if(s.repeat){ i=((i%width)+width)%width; i1=((i1%width)+width)%width; j=((j%height)+height)%height; j1=((j1%height)+height)%height; }
  else { i=cl(i,0,width-1); i1=cl(i1,0,width-1); j=cl(j,0,height-1); j1=cl(j1,0,height-1); }
  const p=4*(j*width+i), q=4*(j*width+i1), r=4*(j1*width+i), o=4*(j1*width+i1);
  const wp=(1-a)*(1-b)*k, wq=a*(1-b)*k, wr=(1-a)*b*k, wo=a*b*k;
  t0+=data[p]*wp+data[q]*wq+data[r]*wr+data[o]*wo; t1+=data[p+1]*wp+data[q+1]*wq+data[r+1]*wr+data[o+1]*wo;
  t2+=data[p+2]*wp+data[q+2]*wq+data[r+2]*wr+data[o+2]*wo; t3+=data[p+3]*wp+data[q+3]*wq+data[r+3]*wr+data[o+3]*wo;
}
function lod(s,u,v,l){
  t0=t1=t2=t3=0; const last=s.levels.length-1; l=l>0?min(l,last):0;
  const i=floor(l), f=l-i; level(s,s.levels[i],u,v,1-f); if(f>0) level(s,s.levels[i+1],u,v,f);
}
function grad(s,u,v,ax,ay,bx,by){
  const {width,height}=s.levels[0];
  lod(s,u,v,s.levels.length>1?.5*log2(max((ax*width)**2+(ay*height)**2,(bx*width)**2+(by*height)**2)):0);
}
function fetch(s,x,y){ const l=s.levels[0], p=4*(cl(y,0,l.height-1)*l.width+cl(x,0,l.width-1)); t0=l.data[p]; t1=l.data[p+1]; t2=l.data[p+2]; t3=l.data[p+3]; }
let mode=0, column=0, row=0, kx=1, ky=1;
const SLOTS=SITES*8, seen=new Uint8Array(SITES), above=new Float64Array(SLOTS*WIDTH), aboveAt=new Int32Array(SLOTS*WIDTH).fill(-9);
const left=new Float64Array(SLOTS), leftAt=new Int32Array(SLOTS).fill(-9), rec=[0,1,2].map(()=>new Float64Array(SLOTS));
const slot=site=>site*8+(seen[site]++&7);
function ddx(v,site){ const i=slot(site);
  if(mode===1){ rec[column][i]=v; return 0; } if(mode===2) return (rec[1][i]-rec[0][i])*kx;
  const known=leftAt[i]===column-1, d=known?v-left[i]:0; left[i]=v; leftAt[i]=column; return d; }
function ddy(v,site){ const i=slot(site);
  if(mode===1){ rec[column][i]=v; return 0; } if(mode===2) return (rec[2][i]-rec[0][i])*ky;
  const k=i*WIDTH+column, d=aboveAt[k]===row-1?v-above[k]:0; above[k]=v; aboveAt[k]=row; return d; }
`;

class Compiler {
  private readonly emitted = new Map<string, string>();
  private readonly globals: Scope = new Map();
  private readonly fields: { name: string; type: string; at: number }[] = [];
  private readonly setup: string[] = [];
  private readonly reset: string[] = [];
  private lines: string[] = [];
  private returns: { type: string; out: readonly string[] } = { type: "void", out: [] };
  private id = 0;
  sites = 0;

  constructor(
    private readonly recipe: IRecipe,
    private readonly known: ReadonlyMap<string, readonly number[]>,
    private readonly samplers: ReadonlySet<string>,
  ) {
    let at = 0;
    for (const [name, type] of recipe.fields) {
      this.fields.push({ name, type, at });
      at += this.size(type);
    }
  }

  private fail(message: string): never {
    throw new Error(`GroundsJS shader: ${message}`);
  }

  private size(type: string): number {
    if (type === "Surface") return this.fields.reduce((sum, f) => sum + this.size(f.type), 0);
    return SIZE[type] ?? this.fail(`unsupported type ${type}`);
  }

  private temp(expression: string): string {
    // A name or a literal needs no copy, unless a later assignment could change the name.
    if (/^(?:\(?-?[\d.]+(?:e-?\d+)?\)?|t\$\d+)$/u.test(expression)) return expression;
    const name = `t$${this.id++}`;
    this.lines.push(`const ${name}=${expression};`);
    return name;
  }

  private value(type: string, c: readonly string[]): IValue {
    return { type, c: c.map((x) => this.temp(x)) };
  }

  private declare(scope: Scope, name: string, type: string, count?: number): IValue {
    const id = this.id++;
    const v: IValue = {
      type,
      c: Array.from({ length: this.size(type) }, (_, i) => `${name}$${id}_${i}`),
      ...(count ? { count } : {}),
    };
    scope.set(name, v);
    return v;
  }

  private convert(x: string, from: string, to: string): string {
    if (from === to) return x;
    if (to === "int") return `(trunc(${x})|0)`;
    if (to === "uint") return `(trunc(${x})>>>0)`;
    if (to === "bool") return `(${x}!==0)`;
    return from === "bool" ? `(+${x})` : x;
  }

  private arithmetic(op: string, kind: string, a: string, b: string): string {
    if (COMPARE.has(op)) return `(${a}${op === "==" ? "===" : op === "!=" ? "!==" : op}${b})`;
    if (kind === "float") return `(${a}${op}${b})`;
    const wrap = (x: string) => (kind === "uint" ? `((${x})>>>0)` : `((${x})|0)`);
    if (op === "*") return wrap(`imul(${a},${b})`);
    if (op === ">>") return kind === "uint" ? `(${a}>>>${b})` : `(${a}>>${b})`;
    return wrap(`${a}${op}${b}`);
  }

  private binary(op: string, a: IValue, b: IValue): IValue {
    const matrix = (v: IValue) => (v.type.startsWith("mat") ? Number(v.type[3]) : 0);
    const [m, n] = [matrix(a), matrix(b)];
    const sum = (terms: string[]) => `(${terms.join("+")})`;
    const range = (k: number) => Array.from({ length: k }, (_, i) => i);
    if (op === "*" && m && n)
      return this.value(
        a.type,
        range(m * m).map((i) =>
          sum(range(m).map((k) => `${a.c[k * m + (i % m)]}*${b.c[Math.floor(i / m) * m + k]}`)),
        ),
      );
    if (op === "*" && m && b.c.length === m)
      return this.value(
        b.type,
        range(m).map((i) => sum(range(m).map((k) => `${a.c[k * m + i]}*${b.c[k]}`))),
      );
    if (op === "*" && n && a.c.length === n)
      return this.value(
        a.type,
        range(n).map((i) => sum(range(n).map((k) => `${a.c[k]}*${b.c[i * n + k]}`))),
      );
    if (COMPARE.has(op) && Math.max(a.c.length, b.c.length) > 1) this.fail(`vector ${op}`);
    const wide = a.c.length >= b.c.length ? a : b;
    // `h >> 13` mixes an unsigned value with a plain literal and stays unsigned.
    const kinds = [base(a.type), base(b.type)];
    const kind = ["float", "uint", "int"].find((k) => kinds.includes(k)) ?? "bool";
    return this.value(
      COMPARE.has(op) ? "bool" : wide.type,
      wide.c.map((_, i) =>
        this.arithmetic(
          op,
          kind,
          a.c[a.c.length === 1 ? 0 : i] as string,
          b.c[b.c.length === 1 ? 0 : i] as string,
        ),
      ),
    );
  }

  /** Both arms are emitted in their own block, so a skipped arm costs nothing. */
  private choose(test: string, yes: () => IValue, no: () => IValue): IValue {
    const outer = this.lines;
    this.lines = [];
    const a = yes();
    const first = this.lines;
    this.lines = [];
    const b = no();
    const second = this.lines;
    this.lines = outer;
    const names = a.c.map(() => `t$${this.id++}`);
    this.lines.push(
      `let ${names.join(",")};if(${test}){${first.join("")}${names.map((x, i) => `${x}=${a.c[i]};`).join("")}}else{${second.join("")}${names.map((x, i) => `${x}=${b.c[i]};`).join("")}}`,
    );
    return { type: a.type, c: names };
  }

  /** The storage a name, member, swizzle or index refers to. */
  private place(node: IRecipeNode, scope: Scope): IValue {
    if (node.op === "name") {
      const name = node.name as string;
      const found = scope.get(name) ?? this.globals.get(name);
      return found ?? this.fail(`unknown name ${name}`);
    }
    if (node.op === "member") {
      const from = this.place(node.a as IRecipeNode, scope);
      const field = node.field as string;
      if (from.type === "Surface") {
        const f = this.fields.find((x) => x.name === field) ?? this.fail(`unknown field ${field}`);
        return { type: f.type, c: from.c.slice(f.at, f.at + this.size(f.type)) };
      }
      const c = [...field].map((k) => from.c[SWIZZLE[k] ?? -1] ?? this.fail(`swizzle .${field}`));
      return { type: vector(base(from.type), c.length), c };
    }
    if (node.op === "index") {
      const from = this.place(node.a as IRecipeNode, scope);
      const index = node.index as IRecipeNode;
      if (from.count) {
        const i = this.expression(index, scope).c[0];
        return { type: from.type, c: from.c.map((x) => `${x}[${i}]`) };
      }
      if (index.op !== "number") this.fail("a vector index must be a constant");
      const i = Number(index.value);
      if (!from.type.startsWith("mat"))
        return { type: base(from.type), c: [from.c[i] ?? this.fail("index out of range")] };
      const n = Number(from.type[3]);
      return { type: `vec${n}`, c: from.c.slice(i * n, (i + 1) * n) };
    }
    return this.expression(node, scope);
  }

  /** A literal or sampler stays as it is; storage is copied, because a later write must not show. */
  private read(node: IRecipeNode, scope: Scope): IValue {
    const v = this.place(node, scope);
    return v.type === "sampler2D" ? v : this.value(v.type, v.c);
  }

  private expression(node: IRecipeNode, scope: Scope): IValue {
    switch (node.op) {
      case "number": {
        const text = String(node.value);
        if (text.endsWith("u")) return { type: "uint", c: [text.slice(0, -1)] };
        return /[.eE]/u.test(text)
          ? { type: "float", c: [String(Number(text))] }
          : { type: "int", c: [text] };
      }
      case "name":
        if (node.name === "true" || node.name === "false") return { type: "bool", c: [node.name] };
        return this.read(node, scope);
      case "member":
      case "index":
        return this.read(node, scope);
      case "unary": {
        const a = this.expression(node.a as IRecipeNode, scope);
        return node.sign === "+"
          ? a
          : this.value(
              a.type,
              a.c.map((x) =>
                node.sign === "!" ? `(!${x})` : base(a.type) === "int" ? `(-${x}|0)` : `(-${x})`,
              ),
            );
      }
      case "select":
        return this.choose(
          this.expression(node.a as IRecipeNode, scope).c[0] as string,
          () => this.expression(node.yes as IRecipeNode, scope),
          () => this.expression(node.no as IRecipeNode, scope),
        );
      case "&&":
      case "||": {
        const a = this.expression(node.a as IRecipeNode, scope);
        const rest = () => this.expression(node.b as IRecipeNode, scope);
        const fixed = (c: string) => () => ({ type: "bool", c: [c] });
        return node.op === "&&"
          ? this.choose(a.c[0] as string, rest, fixed("false"))
          : this.choose(a.c[0] as string, fixed("true"), rest);
      }
      case "call":
        return this.call(node, scope);
      default:
        return this.binary(
          node.op,
          this.expression(node.a as IRecipeNode, scope),
          this.expression(node.b as IRecipeNode, scope),
        );
    }
  }

  private call(node: IRecipeNode, scope: Scope): IValue {
    const name = node.name as string;
    const nodes = node.args as IRecipeNode[];
    if (this.recipe.functions.has(name)) return this.invoke(name, nodes, scope);
    const a = nodes.map((x) => this.expression(x, scope));
    const flat = a.flatMap((v) => v.c.map((x) => ({ x, kind: base(v.type) })));
    const [x, y, z] = a as [IValue, IValue, IValue];
    if (name === "Surface") return { type: "Surface", c: flat.map((v) => v.x) };
    if (Object.hasOwn(SIZE, name)) {
      const n = SIZE[name] as number;
      const kind = name.startsWith("mat") ? "float" : base(name);
      if (name.startsWith("mat") && x.type.startsWith("mat")) {
        const [to, from] = [Number(name[3]), Number(x.type[3])];
        return this.value(
          name,
          Array.from({ length: n }, (_, i) => x.c[Math.floor(i / to) * from + (i % to)] as string),
        );
      }
      if (flat.length < n && flat.length !== 1) this.fail(`${name} needs ${n} components`);
      return this.value(
        name,
        Array.from({ length: n }, (_, i) => {
          const v = flat[flat.length === 1 ? 0 : i] as { x: string; kind: string };
          return this.convert(v.x, v.kind, kind);
        }),
      );
    }
    // Component-wise calls; a scalar argument serves every component.
    const each = (write: (...c: string[]) => string) => {
      const wide = a.reduce((w, v) => (v.c.length > w.c.length ? v : w));
      return this.value(
        base(wide.type) === "float" ? wide.type : vector("float", wide.c.length),
        wide.c.map((_, i) => write(...a.map((v) => v.c[v.c.length === 1 ? 0 : i] as string))),
      );
    };
    const dot = (p: IValue, q: IValue) => p.c.map((v, i) => `${v}*${q.c[i]}`).join("+");
    const sample = (write: string): IValue => {
      this.lines.push(write);
      return this.value("vec4", ["t0", "t1", "t2", "t3"]);
    };
    const slope = (v: IValue, fn: string) => {
      const site = this.sites;
      this.sites += v.c.length;
      return this.value(
        v.type,
        v.c.map((c, i) => `${fn}(${c},${site + i})`),
      );
    };
    switch (name) {
      case "abs":
      case "floor":
      case "fract":
      case "sin":
      case "cos":
      case "exp":
      case "log":
      case "log2":
      case "sqrt":
      case "tanh":
      case "sign":
        return each((v) => `${name}(${v})`);
      case "min":
      case "max":
      case "pow":
      case "mod":
        return each((v, w) => `${name}(${v},${w})`);
      case "atan":
        return each((v, w) => (w === undefined ? `atan(${v})` : `atan2(${v},${w})`));
      case "inversesqrt":
        return each((v) => `(1/sqrt(${v}))`);
      case "clamp":
        return each((v, lo, hi) => `cl(${v},${lo},${hi})`);
      case "mix":
        return each((v, w, k) => `(${v}+(${w}-${v})*${k})`);
      case "step":
        return each((edge, v) => `(${v}<${edge}?0:1)`);
      case "smoothstep":
        return each((lo, hi, v) => `smooth(${lo},${hi},${v})`);
      case "dot":
        return this.value("float", [dot(x, y)]);
      case "length":
        return this.value("float", [`sqrt(${dot(x, x)})`]);
      case "distance": {
        const d = this.binary("-", x, y);
        return this.value("float", [`sqrt(${dot(d, d)})`]);
      }
      case "normalize": {
        const n = this.temp(`1/(sqrt(${dot(x, x)})||1)`);
        return this.value(
          x.type,
          x.c.map((v) => `${v}*${n}`),
        );
      }
      case "cross":
        return this.value(
          "vec3",
          [0, 1, 2].map((i) => {
            const [j, k] = [(i + 1) % 3, (i + 2) % 3];
            return `(${x.c[j]}*${y.c[k]}-${x.c[k]}*${y.c[j]})`;
          }),
        );
      case "reflect": {
        const d = this.temp(`2*(${dot(y, x)})`);
        return this.value(
          x.type,
          x.c.map((v, i) => `(${v}-${d}*${y.c[i]})`),
        );
      }
      case "refract": {
        const d = this.temp(dot(y, x));
        const k = this.temp(`1-${z.c[0]}*${z.c[0]}*(1-${d}*${d})`);
        return this.value(
          x.type,
          x.c.map((v, i) => `(${k}<0?0:${z.c[0]}*${v}-(${z.c[0]}*${d}+sqrt(${k}))*${y.c[i]})`),
        );
      }
      // The bake looks straight down with an identity view matrix, so view space is world space.
      case "inverseTransformDirection":
        return x;
      case "dFdx":
        return slope(x, "ddx");
      case "dFdy":
        return slope(x, "ddy");
      case "fwidth": {
        const [u, v] = [slope(x, "ddx"), slope(x, "ddy")];
        return this.value(
          x.type,
          u.c.map((c, i) => `abs(${c})+abs(${v.c[i]})`),
        );
      }
      case "texture2D":
        // Picks its mip from the coordinate's own derivatives, as a fragment stage does. A vertex
        // stage has none and reads level 0.
        return sample(
          `grad(${x.c[0]},${y.c.join()},${slope(y, "ddx").c.join()},${slope(y, "ddy").c.join()});`,
        );
      case "textureLod":
        return sample(`lod(${x.c[0]},${y.c.join()},${z.c[0]});`);
      case "textureGrad":
        return sample(`grad(${x.c[0]},${y.c.join()},${z.c.join()},${(a[3] as IValue).c.join()});`);
      case "texelFetch":
        return sample(`fetch(${x.c[0]},${y.c.join()});`);
      case "textureSize":
        return this.value("ivec2", [`${x.c[0]}.levels[0].width`, `${x.c[0]}.levels[0].height`]);
      default:
        return this.fail(`unsupported function ${name}`);
    }
  }

  private invoke(name: string, nodes: readonly IRecipeNode[], scope: Scope): IValue {
    const fn = this.recipe.functions.get(name) as NonNullable<
      ReturnType<IRecipe["functions"]["get"]>
    >;
    this.compile(name);
    const passed: string[] = [];
    const back: string[] = [];
    fn.parameters.forEach((p, i) => {
      const node = nodes[i] ?? this.fail(`${name} needs ${fn.parameters.length} arguments`);
      const v = p.mode === "in" ? this.expression(node, scope) : this.place(node, scope);
      const wide = v.c.length === this.size(p.type) ? v.c : this.fail(`argument ${i} of ${name}`);
      passed.push(...wide);
      if (p.mode !== "in") back.push(...v.c.map((c, k) => `${c}=${name}$${i}_${k};`));
    });
    const scalar = fn.type !== "void" && this.size(fn.type) === 1 && back.length === 0;
    if (scalar) return this.value(fn.type, [`${name}$(${passed.join()})`]);
    this.lines.push(`${name}$(${passed.join()});${back.join("")}`);
    return fn.type === "void"
      ? { type: "void", c: [] }
      : this.value(
          fn.type,
          Array.from({ length: this.size(fn.type) }, (_, k) => `${name}$r_${k}`),
        );
  }

  private compile(name: string): void {
    if (this.emitted.has(name)) return;
    this.emitted.set(name, "");
    const fn = this.recipe.functions.get(name) as NonNullable<
      ReturnType<IRecipe["functions"]["get"]>
    >;
    const outer = { lines: this.lines, returns: this.returns };
    const scope: Scope = new Map();
    const params = fn.parameters.map((p) => this.declare(scope, p.name, p.type));
    const back = fn.parameters.flatMap((p, i) =>
      p.mode === "in"
        ? []
        : (params[i] as IValue).c.map((c, k) => ({ to: `${name}$${i}_${k}`, c })),
    );
    const wide = fn.type === "void" ? 0 : this.size(fn.type);
    const registers = Array.from({ length: wide }, (_, k) => `${name}$r_${k}`);
    const scalar = wide === 1 && back.length === 0;
    this.lines = [];
    this.returns = { type: fn.type, out: scalar ? [] : registers };
    const epilogue = back.map(({ to, c }) => `${to}=${c};`).join("");
    this.block(fn.body, scope, epilogue);
    const names = scalar ? [] : [...registers, ...back.map(({ to }) => to)];
    this.emitted.set(
      name,
      `${names.length ? `let ${names.map((x) => `${x}=0`).join()};` : ""}function ${name}$(${params.flatMap((p) => p.c).join()}){${this.lines.join("\n")}${epilogue}}`,
    );
    this.lines = outer.lines;
    this.returns = outer.returns;
  }

  private block(body: readonly IRecipeNode[], outer: Scope, epilogue: string): void {
    const scope: Scope = new Map(outer);
    for (const s of body) this.statement(s, scope, epilogue);
  }

  private nested(body: readonly IRecipeNode[], scope: Scope, epilogue: string): string {
    const lines = this.lines;
    this.lines = [];
    this.block(body, scope, epilogue);
    const text = this.lines.join("\n");
    this.lines = lines;
    return text;
  }

  private statement(s: IRecipeNode, scope: Scope, epilogue: string): void {
    switch (s.op) {
      case "empty":
        return;
      case "block":
        this.lines.push(`{${this.nested(s.body as IRecipeNode[], scope, epilogue)}}`);
        return;
      case "declare":
        for (const d of s.names as IRecipeNode[]) {
          const init = d.value ? this.expression(d.value as IRecipeNode, scope) : undefined;
          const v = this.declare(scope, d.name as string, d.type as string, d.count as number);
          this.lines.push(
            `let ${v.c.map((c, i) => `${c}=${v.count ? `new Float64Array(${v.count})` : (init?.c[i] ?? 0)}`).join()};`,
          );
        }
        return;
      case "execute": {
        const target = s.target as IRecipeNode;
        // `j++` cannot appear here: the donor's loops carry their own step.
        this.expression(target, scope);
        return;
      }
      case "assign": {
        const op = (s.assign as string).slice(0, -1);
        const right = this.expression(s.value as IRecipeNode, scope);
        const to = this.place(s.target as IRecipeNode, scope);
        const v = op ? this.binary(op, this.value(to.type, to.c), right) : right;
        this.lines.push(to.c.map((c, i) => `${c}=${v.c[v.c.length === 1 ? 0 : i]};`).join(""));
        return;
      }
      case "if": {
        const test = this.expression(s.test as IRecipeNode, scope).c[0];
        const no = s.no as IRecipeNode[];
        this.lines.push(
          `if(${test}){${this.nested(s.yes as IRecipeNode[], scope, epilogue)}}${no.length ? `else{${this.nested(no, scope, epilogue)}}` : ""}`,
        );
        return;
      }
      case "for": {
        const inner: Scope = new Map(scope);
        const start = this.expression(s.start as IRecipeNode, scope).c[0];
        const end = this.expression(s.end as IRecipeNode, scope).c[0];
        const i = this.declare(inner, s.name as string, "int").c[0];
        this.lines.push(
          `for(let ${i}=${start};${i}${s.condition}${end};${i}++){${this.nested(s.body as IRecipeNode[], inner, epilogue)}}`,
        );
        return;
      }
      case "break":
      case "continue":
        this.lines.push(`${s.op};`);
        return;
      case "return": {
        const v = s.value ? this.expression(s.value as IRecipeNode, scope) : undefined;
        const { out } = this.returns;
        this.lines.push(
          `${epilogue}${out.map((r, i) => `${r}=${v?.c[i]};`).join("")}return${out.length || !v ? "" : ` ${v.c[0]}`};`,
        );
        return;
      }
      default:
        this.fail(`unsupported statement ${s.op}`);
    }
  }

  program(
    main: readonly IRecipeNode[],
    inputs: readonly IGroundPort[],
    outputs: readonly IGroundPort[],
  ) {
    const given = new Set(inputs.map(({ name }) => name));
    const bind = (name: string, type: string, c: readonly string[]) =>
      this.globals.set(name, { type, c });
    const load: string[] = [];
    let at = 0;
    for (const { name, type } of inputs) {
      const v = this.declare(this.globals, name, type);
      this.setup.push(`let ${v.c.map((c) => `${c}=0`).join()};`);
      for (const c of v.c) load.push(`${c}=input[${at++}];`);
    }
    for (const g of this.recipe.globals) {
      if (given.has(g.name)) continue;
      if (g.type === "sampler2D") {
        // An unbound sampler is only an error where it is read.
        bind(g.name, g.type, [`S[${JSON.stringify(g.name)}]`]);
        continue;
      }
      const fixed = this.known.get(g.name);
      const wide = this.size(g.type);
      if (fixed && fixed.length !== wide * (g.count ?? 1))
        this.fail(`uniform ${g.name} has ${fixed.length} numbers`);
      if (fixed && g.count) {
        const v = this.declare(this.globals, g.name, g.type, g.count);
        v.c.forEach((c, i) => {
          const own = fixed.filter((_, k) => k % wide === i);
          this.setup.push(`const ${c}=[${own.join()}];`);
        });
        continue;
      }
      if (fixed) {
        bind(
          g.name,
          g.type,
          fixed.map((v) => `(${v})`),
        );
        continue;
      }
      const lines = this.lines;
      this.lines = [];
      const init = g.value ? this.expression(g.value, this.globals) : undefined;
      const v = this.declare(this.globals, g.name, g.type, g.count);
      this.setup.push(
        `let ${v.c.map((c) => `${c}=${v.count ? `new Float64Array(${v.count})` : 0}`).join()};`,
      );
      if (!v.count)
        this.reset.push(...this.lines, v.c.map((c, i) => `${c}=${init?.c[i] ?? 0};`).join(""));
      this.lines = lines;
    }
    for (const name of this.samplers)
      if (!this.globals.has(name)) bind(name, "sampler2D", [`S[${JSON.stringify(name)}]`]);
    this.lines = [];
    const scope: Scope = new Map();
    for (const s of main) this.statement(s, scope, "");
    const store: string[] = [];
    at = 0;
    for (const { name, type } of outputs) {
      const v = scope.get(name) ?? this.globals.get(name);
      for (let i = 0; i < this.size(type); i++) store.push(`output[${at++}]=${v?.c[i] ?? "NaN"};`);
    }
    return `${RUNTIME}${this.setup.join("")}
${[...this.emitted.values()].join("\n")}
return { derivatives:${this.sites > 0}, at(m,c,r,x,y){ mode=m; column=c; row=r; kx=x; ky=y; },
run(input,output){ seen.fill(0);  ${load.join("")}{${this.reset.join("\n")}}
${this.lines.join("\n")}
${store.join("")} } };`;
  }
}

/**
 * Compiles `main` of a donor stage. `inputs` are the names the caller sets per run (varyings, and the
 * three.js names a chunk would have declared); `outputs` are read back after it.
 * `width` is the widest row a scan visits. An unknown name, type or function throws while compiling.
 */
export function compileGround(
  recipe: IRecipe,
  main: readonly IRecipeNode[],
  inputs: readonly IGroundPort[],
  outputs: readonly IGroundPort[],
  uniforms: ReadonlyMap<string, readonly number[]>,
  samplers: Readonly<Record<string, IGroundSampler>>,
  width: number,
): IGroundProgram {
  const compiler = new Compiler(recipe, uniforms, new Set(Object.keys(samplers)));
  const body = compiler.program(main, inputs, outputs);
  // The source is generated above from the vendored, pinned donor shaders. No option reaches it as text.
  return new Function("S", "SITES", "WIDTH", body)(
    samplers,
    Math.max(1, compiler.sites),
    Math.max(3, width),
  ) as IGroundProgram;
}
