import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { PerspectiveCamera, RenderTarget } from "three";
import * as upstreamTsl from "three/tsl";
import { NodeMaterial, QuadMesh } from "three/webgpu";
import { describe, expect, it, vi } from "vitest";
import { defineScreenSpaceGi } from "../src/addons/screen-space.js";
import { TSL_NODE } from "../src/browser-backend.js";
import { REF } from "../src/browser-marshal.js";
import { type ITslRuntime, defineTsl } from "../src/browser-tsl.js";
import { definePass } from "../src/pass-node.js";
import { defineRtt } from "../src/rtt.js";
import { booleanUniforms, liveUniforms } from "../src/tsl-uniforms.js";

interface INode {
  readonly [TSL_NODE]: number;
  mul(value: unknown): INode;
  add(value: unknown): INode;
}

it("the V8 facade preserves live boolean uniforms over numeric lanes", () => {
  const comparison = vi.fn(() => ({}));
  const nativeUniform = vi.fn((value: unknown, _type?: unknown) => {
    if (typeof value === "boolean") throw new TypeError("native uniform needs numeric lanes");
    return { notEqual: comparison };
  });
  const setUniform = vi.fn();
  const live = liveUniforms(nativeUniform, setUniform);
  // Execute the shipped V8 export against its real shared live-uniform wrapper.
  const source = readFileSync(
    new URL("../../runtime-native/src/engine/player/core-tsl.mjs", import.meta.url),
    "utf8",
  );
  const expression = source.slice(
    source.indexOf("export const uniform ="),
    source.indexOf("\nexport const uniformArray"),
  );
  const uniform = new Function(
    "live",
    "booleanUniforms",
    "globalThis",
    expression.replace("export const uniform =", "return"),
  )(live, booleanUniforms, {
    tsl: {
      notEqual: (scalar: { notEqual(value: number): unknown }, value: number) =>
        scalar.notEqual(value),
    },
  });
  const enabled = uniform(false);
  expect(enabled.value).toBe(false);
  expect(nativeUniform).toHaveBeenLastCalledWith(0);
  expect(comparison).toHaveBeenCalledWith(0);
  enabled.value = true;
  expect(enabled.value).toBe(true);
  expect(setUniform).toHaveBeenLastCalledWith(expect.any(Object), [1]);
  expect(() => {
    enabled.value = 1;
  }).toThrow("expected a boolean");
  expect(enabled.value).toBe(true);
  expect(() => uniform(false, "float")).toThrow("requires bool type");
  uniform(7, "uint");
  expect(nativeUniform).toHaveBeenLastCalledWith(7, "uint");
  uniform("gain");
  expect(nativeUniform).toHaveBeenLastCalledWith("gain");
  const vector = { x: 1, y: 2 };
  uniform(vector);
  expect(nativeUniform).toHaveBeenLastCalledWith(vector);
});
it("the V8 SSGI facade uses live camera uniforms when constructing its real graph", () => {
  const rawUniform = (value: unknown) => {
    if (typeof value !== "number") throw new TypeError("native camera uniform needs a number");
    return Object.defineProperty(upstreamTsl.uniform(value), "onRenderUpdate", {
      configurable: true,
      value: undefined,
    });
  };
  const setUniform = vi.fn();
  const live = liveUniforms(rawUniform, setUniform);
  const rawRtt = vi.fn((...args: unknown[]) => {
    if (args.length !== 5) throw new TypeError("TN_TSL rtt: expected 5 arguments");
    return Object.assign(upstreamTsl.vec4(0), { __effect: vi.fn(), __rtt: vi.fn() });
  });
  const rtt = defineRtt(rawRtt, { NodeMaterial, RenderTarget, QuadMesh });
  const source = readFileSync(
    new URL("../../runtime-native/src/engine/player/core-addons.mjs", import.meta.url),
    "utf8",
  );
  const expression = source.slice(
    source.indexOf("export const ssgi ="),
    source.indexOf(";", source.indexOf("export const ssgi =")) + 1,
  );
  const ssgi = new Function(
    "globalThis",
    "defineScreenSpaceGi",
    "uniform",
    "rtt",
    expression.replace("export const ssgi =", "return"),
  )(
    { tsl: { ...upstreamTsl, uniform: rawUniform, rtt: rawRtt } },
    defineScreenSpaceGi,
    live.uniform,
    rtt,
  );
  const camera = new PerspectiveCamera(60, 1, 0.1, 100);
  const input = upstreamTsl.vec4(0);
  const node = ssgi(input, input, input, camera);
  expect(node.getGINode().isNode).toBe(true);
  expect(node.getAONode().isNode).toBe(true);
  expect(rawRtt).toHaveBeenCalledWith(expect.any(Object), 0, 0, 1006, 1006);
  camera.near = 0.25;
  camera.fov = 45;
  camera.updateProjectionMatrix();
  live.sync();
  expect(setUniform).toHaveBeenCalledWith(expect.any(Object), [0.25]);
  expect(setUniform).toHaveBeenCalledWith(expect.any(Object), [
    camera.projectionMatrix.elements[0],
  ]);
});

interface ITslExports {
  Fn(callback: (parameters: never) => INode): (...args: unknown[]) => INode;
  vec2(...args: number[]): INode;
  float(value: number): INode;
}

function setup() {
  let next = 0;
  const runtime: ITslRuntime = {
    call: vi.fn(() => ++next),
    release: vi.fn(),
    set: vi.fn(),
    setUniform: vi.fn(),
    effectParameter: vi.fn(() => 0),
    setPost: vi.fn(),
    compute: vi.fn(),
    readStorage: vi.fn(),
    deleteStorage: vi.fn(),
  };
  return { runtime, tsl: defineTsl(runtime).exports as unknown as ITslExports };
}

it("routes TextureNode.bias with an authored negative float", () => {
  const { tsl, runtime } = setup();
  const methods = tsl as unknown as {
    texture(value: { name: string }): INode & { bias(value: number): INode };
  };
  const source = methods.texture({ name: "map" });
  source.bias(-0.5);
  expect(runtime.call).toHaveBeenLastCalledWith("bias", source[TSL_NODE], [
    { kind: "number", number: -0.5 },
  ]);
});

describe("Wasm TSL workgroup memory (PRD-913)", () => {
  interface IWorkgroupExports {
    Fn(callback: () => void): () => INode;
    workgroupArray(type: string, count: number): INode & { element(index: unknown): INode };
    workgroupBarrier(): INode;
    storageBarrier(): INode;
    textureBarrier(): INode;
  }
  const names = (runtime: ITslRuntime) => vi.mocked(runtime.call).mock.calls.map(([name]) => name);

  it("declares workgroup memory by element type and count, and reads an element through the node", () => {
    const { tsl, runtime } = setup();
    const exports = tsl as unknown as IWorkgroupExports;
    const shared = exports.workgroupArray("float", 64);
    expect(runtime.call).toHaveBeenLastCalledWith("workgroupArray", null, [
      { kind: "string", text: "float" },
      { kind: "number", number: 64 },
    ]);
    shared.element(3);
    expect(runtime.call).toHaveBeenLastCalledWith("element", shared[TSL_NODE], [
      { kind: "number", number: 3 },
    ]);
  });

  it("maps workgroupBarrier and storageBarrier to engine statements inside a Fn", () => {
    const { tsl, runtime } = setup();
    const exports = tsl as unknown as IWorkgroupExports;
    exports.Fn(() => {
      exports.workgroupBarrier();
      exports.storageBarrier();
    })();
    expect(names(runtime)).toEqual(expect.arrayContaining(["workgroupBarrier", "storageBarrier"]));
    expect(() => exports.workgroupBarrier()).toThrow("statement outside Fn");
  });

  it("takes three's one-element array as the workgroup size of a compute node", () => {
    const { tsl, runtime } = setup();
    const exports = tsl as unknown as IWorkgroupExports & {
      float(value: number): INode & { compute(count: number, size?: unknown): INode };
    };
    const body = exports.float(1);
    body.compute(256, [256]);
    expect(runtime.call).toHaveBeenLastCalledWith("compute", body[TSL_NODE], [
      { kind: "number", number: 256 },
      { kind: "number", number: 256 },
    ]);
  });

  it("refuses textureBarrier by name, before any engine call", () => {
    const { tsl, runtime } = setup();
    const exports = tsl as unknown as IWorkgroupExports;
    expect(() => exports.Fn(() => exports.textureBarrier())()).toThrow(
      /TN_TSL_BARRIER_UNSUPPORTED/u,
    );
    expect(names(runtime)).not.toContain("textureBarrier");
  });
});

describe("Wasm modelWorldMatrix", () => {
  it("uses one engine-provided mat4 node for multiplication and column selection", () => {
    const { tsl, runtime } = setup();
    const exports = tsl as unknown as {
      modelWorldMatrix: INode & { element(index: number): INode };
      vec4(...args: number[]): INode;
    };
    const matrix = exports.modelWorldMatrix;
    expect(exports.modelWorldMatrix).toBe(matrix);
    matrix.mul(exports.vec4(0, 0, 0, 1));
    matrix.element(3);
    expect(runtime.call).toHaveBeenCalledWith("constant:modelWorldMatrix", null, []);
    expect(runtime.call).toHaveBeenCalledWith("mul", matrix[TSL_NODE], expect.any(Array));
    expect(runtime.call).toHaveBeenCalledWith("element", matrix[TSL_NODE], expect.any(Array));
    expect(
      vi.mocked(runtime.call).mock.calls.filter(([name]) => name === "constant:modelWorldMatrix"),
    ).toHaveLength(1);
  });
});

it("answers three's free element(node, index) as the node's element method (PRD-858)", () => {
  const { tsl, runtime } = setup();
  const exports = tsl as unknown as {
    cameraProjectionMatrix: INode;
    element(node: INode, index: number): INode;
  };
  const matrix = exports.cameraProjectionMatrix;
  exports.element(matrix, 3);
  expect(runtime.call).toHaveBeenLastCalledWith("element", matrix[TSL_NODE], [
    { kind: "number", number: 3 },
  ]);
});

it("answers three's transformNormal as normalize(mat3(m)^-T * n) (PRD-858)", () => {
  const { tsl, runtime } = setup();
  const exports = tsl as unknown as {
    cameraViewMatrix: INode;
    normalView: INode;
    transformNormal(normal: INode, matrix: INode): INode;
  };
  exports.transformNormal(exports.normalView, exports.cameraViewMatrix);
  const names = vi.mocked(runtime.call).mock.calls.map(([name]) => name);
  expect(names.slice(-5)).toEqual(["mat3", "inverse", "transpose", "mul", "normalize"]);
});

describe("Wasm TSL Fn parameters", () => {
  it("defers the blue-noise style destructuring callback until called", () => {
    const { tsl, runtime } = setup();
    const callback = vi.fn(([uv, scale]: [INode, INode]) => uv.mul(scale));
    const noise = tsl.Fn(callback);
    expect(callback).not.toHaveBeenCalled();
    const uv = tsl.vec2(0.25, 0.75);
    const a = noise(uv, 2);
    const b = noise([uv, 4]);
    const single = tsl.Fn(([value]: [INode]) => value.mul(2));
    expect(single(uv)[TSL_NODE]).toBeGreaterThan(0);
    expect(callback).toHaveBeenCalledTimes(2);
    expect(a[TSL_NODE]).not.toBe(b[TSL_NODE]);
    expect(runtime.call).toHaveBeenCalledWith("mul", uv[TSL_NODE], expect.any(Array));
  });

  it("passes named parameters and closes a failed callback scope", () => {
    const { tsl, runtime } = setup();
    const named = tsl.Fn(({ value }: { value: INode }) => value.add(1));
    expect(named({ value: 3 })[TSL_NODE]).toBeGreaterThan(0);
    const broken = tsl.Fn(() => {
      throw new Error("callback failed");
    });
    expect(() => broken()).toThrow("callback failed");
    expect(runtime.call).toHaveBeenLastCalledWith("scope:close", null, []);
    expect(tsl.Fn(() => tsl.float(1))()[TSL_NODE]).toBeGreaterThan(0);
  });
});

describe("Wasm TSL extras", () => {
  it("builds densityFogFactor and saturate over the engine's functions, as the V8 player does", () => {
    const { tsl, runtime } = setup();
    const extras = tsl as unknown as {
      densityFogFactor(density: number): INode;
      saturate(value: INode): INode;
      fog(color: unknown, factor: unknown): { isFogNode: boolean };
      velocity: unknown;
    };
    expect(extras.densityFogFactor(0.02)[TSL_NODE]).toBeGreaterThan(0);
    expect(runtime.call).toHaveBeenCalledWith("linearDepth", null, expect.any(Array));
    expect(extras.saturate(tsl.float(2))[TSL_NODE]).toBeGreaterThan(0);
    expect(runtime.call).toHaveBeenCalledWith("clamp", null, expect.any(Array));
    expect(extras.fog(1, 2).isFogNode).toBe(true);
    expect(() => (extras.velocity as { x: number }).x).toThrow("TN_NATIVE_UNSUPPORTED_VELOCITY");
  });
});

describe("Wasm TSL normal target", () => {
  it("names the engine normal target by vec4(normalView, 0), as three's templates and the V8 player do", () => {
    const { tsl } = setup();
    const exports = tsl as unknown as {
      vec4(...args: unknown[]): INode;
      normalView: INode;
    };
    const { mrt, output, metalness, roughness } = definePass(tsl as never);
    expect(() =>
      mrt({
        output,
        normal: exports.vec4(exports.normalView, 0),
        metalness,
        roughness,
      }),
    ).not.toThrow();
  });
});

describe("Wasm TSL fog", () => {
  // r185's fog(color, factor) is what `scene.fogNode` holds. The engine applies one graph node, so fog() is a
  // real node, vec4(color, factor): a frozen description had no engine node to set and the fog was dropped.
  it("answers an engine node that joins the colour and the factor", () => {
    const { tsl, runtime } = setup();
    const fog = (
      tsl as unknown as { fog(color: unknown, factor: unknown): INode & { isFogNode?: boolean } }
    ).fog;
    const haze = tsl.vec2(0.25, 0.75);
    const node = fog(haze, 0);
    expect(typeof node[TSL_NODE]).toBe("number");
    expect(node.isFogNode).toBe(true);
    expect(runtime.call).toHaveBeenCalledWith("vec4", null, expect.any(Array));
  });
});

describe("mutable texture values", () => {
  it("retains the graph node and rebinds its replacement texture", () => {
    const { runtime } = setup();
    const { exports } = defineTsl(runtime);
    const texture = exports.texture as (value: unknown) => { value: unknown; [TSL_NODE]: number };
    const first = { name: "first" };
    const second = { name: "second" };
    const sampled = texture(first);
    const id = sampled[TSL_NODE];
    sampled.value = second;
    expect(sampled.value).toBe(second);
    expect(sampled[TSL_NODE]).toBe(id);
    expect(runtime.call).toHaveBeenLastCalledWith("textureValue", id, [
      { kind: "named", text: "second" },
    ]);
  });

  it("rebinds a texture3D or cubeTexture node's replacement too", () => {
    const { runtime } = setup();
    const { exports } = defineTsl(runtime);
    const engineTexture = (key: string) => ({ [REF]: { key, type: 9 } });
    for (const name of ["texture3D", "cubeTexture"]) {
      const make = exports[name] as (value: unknown) => { value: unknown; [TSL_NODE]: number };
      const sampled = make(engineTexture("first"));
      const second = engineTexture("second");
      sampled.value = second;
      expect(sampled.value).toBe(second);
      expect(runtime.call).toHaveBeenLastCalledWith("textureValue", sampled[TSL_NODE], [
        { kind: "handle", ref: second[REF] },
      ]);
    }
  });
});

describe("r185 math surface census", () => {
  const root = resolve(
    dirname(createRequire(import.meta.url).resolve("three")),
    "../src/nodes/math",
  );
  for (const file of ["MathNode.js", "OperatorNode.js"]) {
    const source = readFileSync(resolve(root, file), "utf8");
    const exports = [...source.matchAll(/export const (\w+)/g)].map((match) => match[1] ?? "");
    const methods = [...source.matchAll(/addMethodChaining\( '(\w+)'/g)].map(
      (match) => match[1] ?? "",
    );
    it(`${file}: exposes every export`, () => {
      const { tsl } = setup();
      expect(
        exports.filter((name) => {
          const value = (tsl as unknown as Record<string, unknown>)[name];
          return /^[A-Z_]+$/.test(name) || name === "PI2"
            ? typeof value !== "object"
            : typeof value !== "function";
        }),
      ).toEqual([]);
    });
    it(`${file}: keeps the V8 player exports and registrations in sync`, () => {
      const player = readFileSync(
        new URL("../../runtime-native/src/engine/player/core-tsl.mjs", import.meta.url),
        "utf8",
      );
      const adapter = readFileSync(
        new URL("../../runtime-native/src/adapters/v8/tsl.cpp", import.meta.url),
        "utf8",
      );
      const playerExports = new Set(
        [...player.matchAll(/export const \{([^}]+)\}/g)].flatMap(
          (match) => (match[1] ?? "").match(/\w+/g) ?? [],
        ),
      );
      expect(exports.filter((name) => !playerExports.has(name))).toEqual([]);
      expect(methods.filter((name) => !adapter.includes(`"${name}"`))).toEqual([]);
    });
    it(`${file}: exposes every registered method`, () => {
      const { tsl } = setup();
      const node = tsl.float(0.5);
      expect(
        methods.filter(
          (name) => typeof (node as unknown as Record<string, unknown>)[name] !== "function",
        ),
      ).toEqual([]);
    });
  }
});

it("the native player exports each three/tsl name that the web engine has", () => {
  const player = readFileSync(
    new URL("../../runtime-native/src/engine/player/core-tsl.mjs", import.meta.url),
    "utf8",
  );
  const native = new Set(
    [...player.matchAll(/export (?:const )?(?:\{([^}]+)\}|(\w+))/g)].flatMap(
      (match) => (match[1] ?? match[2] ?? "").match(/\w+/g) ?? [],
    ),
  );
  const web = Object.keys(setup().tsl).filter((name) => name in upstreamTsl);
  expect(web.length).toBeGreaterThan(150);
  expect(web.filter((name) => !native.has(name))).toEqual([]);
});

// Upstream three has no such export, so nothing fails at build time: without the name core takes the
// builder path, and the player refuses that one (TN_NATIVE_FN_BUILDER_UNSUPPORTED).
it("the V8 player exports the engine-only names that core looks up in three/tsl", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const surface = read("../../core/src/render/world-impostor-surface.ts");
  const names = [...surface.matchAll(/Reflect\.get\(threeTsl, "(\w+)"\)/g)]
    .map((match) => match[1] as string)
    .filter((name) => name !== "__tnTsl");
  expect(names).toEqual(["instanceMatrix"]);
  const player = read("../../runtime-native/src/engine/player/core-tsl.mjs");
  const exported = [...player.matchAll(/export const \{([^}]+)\} = globalThis\.tsl;/g)].flatMap(
    (match) => match[1]?.match(/\w+/g) ?? [],
  );
  expect(exported).toEqual(expect.arrayContaining(names));
  // The same surface calls these two on every engine, so the player may not refuse them.
  for (const name of ["element", "transformNormal"]) {
    expect(surface).toMatch(new RegExp(`\\b${name}\\(`));
    expect(player).not.toContain(`unsupportedExport("${name}")`);
  }
});

describe("Wasm MaterialX scalar Worley noise", () => {
  it("forwards omitted arguments and explicit zero jitter to the shared engine call", () => {
    const { tsl, runtime } = setup();
    const noise = (
      tsl as unknown as { mx_worley_noise_float(position?: INode, jitter?: number): INode }
    ).mx_worley_noise_float;
    expect(noise()[TSL_NODE]).toBeGreaterThan(0);
    expect(runtime.call).toHaveBeenLastCalledWith("mx_worley_noise_float", null, []);
    const point = tsl.vec2(0.25, -0.75);
    expect(noise(point, 0)[TSL_NODE]).toBeGreaterThan(0);
    expect(runtime.call).toHaveBeenLastCalledWith("mx_worley_noise_float", null, [
      { kind: "node", node: point[TSL_NODE] },
      { kind: "number", number: 0 },
    ]);
  });
});

/**
 * three's `material*` accessors each build `material.<value> * material.<map>` (MaterialNode.js). The engine
 * bridges four, and `tsl_material_accessors_test.cpp` proves each samples its map. A bridged accessor that
 * dropped its map left a bare factor: a glTF emissiveFactor of 1 beside a near-black emissiveMap drew a white part.
 * A three accessor must be in one list: a new one fails here until it is bridged with its map or named unbridged.
 */
describe("MaterialNode accessor census", () => {
  const MAP_AWARE = ["materialColor", "materialEmissive", "materialMetalness", "materialRoughness"];
  // Not bridged: an import of one is refused by name (TN_NATIVE_UNCATALOGUED_<NAME>) at its use.
  const UNBRIDGED = [
    "materialAO",
    "materialAlphaTest",
    "materialAnisotropy",
    "materialAnisotropyVector",
    "materialAttenuationColor",
    "materialAttenuationDistance",
    "materialClearcoat",
    "materialClearcoatNormal",
    "materialClearcoatRoughness",
    "materialDiffuseRoughness",
    "materialDispersion",
    "materialIOR",
    "materialIridescence",
    "materialIridescenceIOR",
    "materialIridescenceThickness",
    "materialLightMap",
    "materialLineDashOffset",
    "materialLineDashSize",
    "materialLineGapSize",
    "materialLineScale",
    "materialLineWidth",
    "materialNormal",
    "materialOpacity",
    "materialPointSize",
    "materialReflectivity",
    "materialRetroreflectivity",
    "materialRotation",
    "materialSheen",
    "materialSheenRoughness",
    "materialShininess",
    "materialSpecular",
    "materialSpecularColor",
    "materialSpecularIntensity",
    "materialSpecularStrength",
    "materialThickness",
    "materialTransmission",
  ];
  const source = readFileSync(
    resolve(
      dirname(createRequire(import.meta.url).resolve("three")),
      "../src/nodes/accessors/MaterialNode.js",
    ),
    "utf8",
  );
  const accessors = [...source.matchAll(/export const (material\w+)/g)].map(
    (match) => match[1] ?? "",
  );

  it("lists every accessor three declares", () => {
    expect(accessors.filter((name) => ![...MAP_AWARE, ...UNBRIDGED].includes(name))).toEqual([]);
  });
  it("bridges exactly the map-aware accessors", () => {
    const { tsl } = setup();
    const bridged = accessors.filter(
      (name) => (tsl as unknown as Record<string, unknown>)[name] !== undefined,
    );
    expect(bridged.sort()).toEqual([...MAP_AWARE].sort());
  });
});

// three's `lights([...])` (a LightsNode for NodeMaterial.lightsNode) takes one array: each light must cross as its own
// engine object, so the engine can key the material's program on exactly those lights.
it("lights([...]) spreads its list into one engine object argument per light", () => {
  const { runtime, tsl } = setup();
  const { lights } = tsl as unknown as { lights(list?: readonly unknown[]): INode };
  expect(lights([])[TSL_NODE]).toBeGreaterThan(0);
  expect(runtime.call).toHaveBeenLastCalledWith("lights", null, []);
  // A plain object is not an engine light: refused by its position in the list, not as an array.
  expect(() => lights([{}])).toThrow("TN_TSL lights: argument 0 is not");
});

// PRD-878: a post quad's draw and a dispatch ask the engine which hooked uniforms their graphs read; a scene's render
// runs every hook, since its fog, background and lights read uniforms no mesh names.
describe("the hooks one draw reads", () => {
  it("asks the engine for a mesh root or kernels, and runs every hook for a scene", () => {
    const { runtime } = setup();
    const reads = vi.fn(
      (_root: unknown, _kernels: readonly number[], candidates: readonly number[]) =>
        candidates.length > 1 ? [1] : [],
    );
    runtime.reads = reads;
    const tsl = defineTsl(runtime);
    const uniform = tsl.exports.uniform as (value: number) => {
      [TSL_NODE]: number;
      onRenderUpdate(callback: () => number): unknown;
    };
    const ran: string[] = [];
    const fog = uniform(0);
    const glow = uniform(0);
    fog.onRenderUpdate(() => ran.push("fog"));
    glow.onRenderUpdate(() => ran.push("glow"));
    tsl.sync({ scene: { isScene: true }, frameId: 1 });
    expect(ran).toEqual(["fog", "glow"]);
    expect(reads).not.toHaveBeenCalled();
    ran.length = 0;
    const quad = { [REF]: { key: "1:0:2:1", type: 1 } };
    tsl.sync({ scene: quad, frameId: 1 });
    tsl.sync({ frameId: 1, kernels: [42] });
    expect(ran).toEqual(["glow", "glow"]);
    expect(reads.mock.calls).toEqual([
      [{ key: "1:0:2:1", type: 1 }, [], [fog[TSL_NODE], glow[TSL_NODE]]],
      [undefined, [42], [fog[TSL_NODE], glow[TSL_NODE]]],
    ]);
  });

  it("caches compute kernel reads per hooked/object list and invalidates when uniforms grow", () => {
    const { runtime } = setup();
    const reads = vi.fn(
      (_root: unknown, _kernels: readonly number[], candidates: readonly number[]) =>
        candidates.length > 0 ? [candidates.length - 1] : [],
    );
    runtime.reads = reads;
    const tsl = defineTsl(runtime);
    const uniform = tsl.exports.uniform as (value: unknown) => {
      [TSL_NODE]: number;
      onRenderUpdate(callback: () => number): unknown;
    };
    let a = 1;
    uniform(0).onRenderUpdate(() => ++a);
    const matA = { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] };
    // Unwatched object via custom getter/accessor so it enters `objects`.
    const watchedMatrix = new Proxy(matA, {}) as { elements: number[] };
    Object.defineProperty(watchedMatrix, "isMatrix4", { value: true });
    uniform(watchedMatrix);

    tsl.sync({ frameId: 1, kernels: [77] });
    tsl.sync({ frameId: 2, kernels: [77] });
    tsl.sync({ frameId: 3, kernels: [77] });
    // Called once for `updating` and once for `objectNodes`, then cached across frames 2 & 3.
    expect(reads).toHaveBeenCalledTimes(2);

    // Registering a new matrix uniform invalidates the compute reads cache for objects.
    const matB = Object.defineProperty(
      { elements: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1] },
      "isMatrix4",
      { value: true },
    );
    uniform(matB);
    tsl.sync({ frameId: 4, kernels: [77] });
    expect(reads).toHaveBeenCalledTimes(3);
  });

  it("caches reads per leaf-mesh material and invalidates when graphVersion or material changes", () => {
    const { runtime } = setup();
    let version = 1;
    const reads = vi.fn(
      (_root: unknown, _kernels: readonly number[], candidates: readonly number[]) =>
        candidates.length > 0 ? [0] : [],
    );
    runtime.reads = reads;
    runtime.graphVersion = () => version;
    const tsl = defineTsl(runtime);
    const uniform = tsl.exports.uniform as (value: number) => {
      [TSL_NODE]: number;
      onRenderUpdate(callback: () => number): unknown;
    };
    let a = 0;
    uniform(0).onRenderUpdate(() => ++a);
    const mat1 = { name: "mat1" };
    const mat2 = { name: "mat2" };
    const quad = { [REF]: { key: "1:0:9:1", type: 1 }, isMesh: true, children: [], material: mat1 };

    tsl.sync({ scene: quad, frameId: 1 });
    tsl.sync({ scene: quad, frameId: 2 });
    expect(reads).toHaveBeenCalledTimes(1);

    version = 2;
    tsl.sync({ scene: quad, frameId: 3 });
    expect(reads).toHaveBeenCalledTimes(2);

    quad.material = mat2;
    tsl.sync({ scene: quad, frameId: 4 });
    expect(reads).toHaveBeenCalledTimes(3);

    tsl.sync({ scene: quad, frameId: 5 });
    expect(reads).toHaveBeenCalledTimes(3);
  });
});
