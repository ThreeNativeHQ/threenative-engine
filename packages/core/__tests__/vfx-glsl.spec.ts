import { readFileSync } from "node:fs";
import {
  BoxGeometry,
  InstancedMesh,
  type Material,
  Mesh,
  type Object3D,
  PerspectiveCamera,
  Scene,
} from "three";
import { WGSLNodeBuilder, WebGPURenderer } from "three/webgpu";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ShaderMaterial, prepareShaders } from "../src/vfx/glsl/material.js";
import { constant, parseGlsl, preprocess } from "../src/vfx/glsl/parse.js";
import * as library from "../src/vfx/library/index.js";

const ledger = JSON.parse(
  readFileSync(
    new URL("../../../scripts/fixtures/vfx-library-107-effects.json", import.meta.url),
    "utf8",
  ),
) as { effects: { factory?: string }[] };
const names = ledger.effects.flatMap((row) => row.factory ?? []);

let renderer: WebGPURenderer;
beforeAll(() => {
  const context: unknown = new Proxy(() => context, {
    get: (_, key) =>
      key === "data" ? new Uint8ClampedArray(4) : key === Symbol.toPrimitive ? () => 0 : context,
    set: () => true,
    apply: () => context,
  });
  vi.stubGlobal("document", {
    createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => context }),
  });
  const canvas = Object.assign(new EventTarget(), { clientHeight: 180, clientWidth: 320 });
  renderer = new WebGPURenderer({ canvas: canvas as unknown as HTMLCanvasElement });
  const capabilities = Reflect.get(renderer.backend, "capabilities");
  vi.spyOn(capabilities, "getUniformBufferLimit").mockReturnValue(65_536);
  // Two effects filter float textures.
  vi.spyOn(renderer, "hasFeature").mockReturnValue(true);
});

/** The WGSL that stock three makes of one mesh. */
function wgsl(mesh: Mesh, material: Material): string {
  // Three's declaration omits what the renderer sets on a builder.
  const builder = Object.assign(new WGSLNodeBuilder(mesh, renderer), {
    material,
    scene: new Scene(),
    camera: new PerspectiveCamera(),
  }) as unknown as { build(): void; vertexShader: string; fragmentShader: string };
  builder.build();
  return `${builder.vertexShader}\n${builder.fragmentShader}`;
}

const VERTEX =
  "void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }";
function shader(fragment: string, vertex = VERTEX, uniforms = {}): string {
  const material = new ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms });
  const mesh = new Mesh(new BoxGeometry(), material);
  prepareShaders(mesh);
  return wgsl(mesh, material);
}

describe("GLSL reader", () => {
  it("resolves conditionals and macros, and leaves a branch that is not taken alone", () => {
    const text = preprocess(
      "#define N 3\n#if N > 2 && defined(A)\nfloat a = N;\n#elif 1\n#nonsense\n#else\nfloat c;\n#endif",
      { A: true },
    );
    expect(text.trim()).toBe("float a = 3;");
  });

  it("keeps the precedence of C", () => {
    const [f] = parseGlsl(
      "float f() { return 1.0; } const int K = 2 + 3 * 4 - 10 / 3;",
      {},
    ).globals;
    expect(f?.init && constant(f.init)).toBe(11);
  });

  it.each([
    ["#define F(x) x\nvoid main() {}", /function-like #define/],
    ["#include <fog_fragment>\nvoid main() {}", /unknown #include/],
    ["void main() { while (true) {} }", /TN_VFX_GLSL/],
  ])("refuses %j", (source, message) => {
    expect(() => parseGlsl(source, {})).toThrow(message);
  });
});

describe("GLSL to nodes", () => {
  it("makes an early return skip the rest", () => {
    const text = shader(
      `float f(float x) { if (x > 0.5) return 7.25; x += 3.5; return x; }
       void main() { gl_FragColor = vec4(f(gl_FragCoord.x), 0.0, 0.0, 1.0); }`,
    );
    // The code after the return sits in a branch of its own.
    expect(text).toMatch(/7\.25[\s\S]*?(else|if \()[\s\S]*?3\.5/);
  });

  it("folds atan with two sides, counts an inclusive float end, and copies a struct", () => {
    const text = shader(
      `struct S { float v; };
       uniform float uN;
       void main() { // a comment with /* in it
         S a; a.v = gl_FragCoord.x; S b = a; a.v = 9.5;
         float sum = atan(1.0, -1.0) + b.v;
         for (float i = 0.0; i <= uN; i++) sum += 0.125;
         gl_FragColor = vec4(sum, 0.0, 0.0, 1.0); /* the end */ }`,
      VERTEX,
      { uN: { value: 2.5 } },
    );
    expect(text).toContain("2.356194");
    expect(text).toContain("floor(");
    expect(text).toContain("0.125");
  });

  it.each([
    ["void main() { mat2 m = mat2(1.0); m[0] = vec2(2.0); gl_FragColor = m[0].xyxy; }", /matrix/],
    ["void main() { gl_FragColor = vec4(nothing, 1.0); }", /the name "nothing"/],
    ["void main() { gl_FragColor = vec4(noSuch(1.0)); }", /noSuch/],
    [
      "float f(float x) { return f(x); } void main() { gl_FragColor = vec4(f(1.0)); }",
      /recursion in f/,
    ],
  ])("refuses %j", (source, message) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => shader(source)).toThrow(message);
    error.mockRestore();
  });

  it("refuses shader data in the instance colour, which a node material multiplies by", () => {
    const material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: "void main() { gl_FragColor = vec4(1.0); }",
    });
    const mesh = new InstancedMesh(new BoxGeometry(), material, 1);
    mesh.setColorAt(0, { toArray: () => [] } as never);
    expect(() => prepareShaders(mesh)).toThrow(/not in instanceColor/);
  });
});

describe("the shaders of the library on stock three", () => {
  it("covers each integrated effect", () => expect(names).toHaveLength(104));

  it.each(names)("%s compiles to WGSL with no error", (name) => {
    const factory = Reflect.get(library, name) as () => library.LibraryEffect;
    const complaints: unknown[] = [];
    const spies = (["error", "warn"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args) => complaints.push(args.join(" "))),
    );
    const effect = factory();
    const seen = new Set<Material>();
    effect.traverse((object: Object3D) => {
      const { material } = object as Partial<Mesh>;
      if (!(material instanceof ShaderMaterial) || seen.has(material)) return;
      seen.add(material);
      const text = wgsl(object as Mesh, material);
      expect(text).toContain("@fragment");
      expect(text).not.toMatch(/undefined|NaN|\[object/);
    });
    effect.dispose();
    for (const spy of spies) spy.mockRestore();
    expect(complaints).toEqual([]);
  });
});
