import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import * as Three from "three/webgpu";
import { expect, it, vi } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";
import { TSL_NODE } from "../../three-native/src/browser-backend.js";
import { REF } from "../../three-native/src/browser-marshal.js";
import { type TslArgValue, defineTsl } from "../../three-native/src/browser-tsl.js";
import { definePass } from "../../three-native/src/pass-node.js";

// @ts-expect-error The spike uses an ESM generator without declaration files.
import { addTsl } from "../spikes/scriptc/tsl.mjs";

// 57 kit imports and 32 additional Stress Lab imports, including two named native refusals.
const required =
  `context, velocity, wgslFn, struct, mrt, pass, output, reference, atomicAdd, atomicStore, instancedArray, mx_fractal_noise_float, Fn, If, Loop, abs, attribute, cameraPosition, cameraViewMatrix, clamp, color, cos, dFdx, dFdy,
densityFogFactor, dot, exp, exp2, float, floor, fog, fract, hash, instanceIndex, length, log2,
materialColor, materialEmissive, materialMetalness, materialRoughness, max, min, mix, nodeObject,
normalView, normalWorldGeometry, normalize, positionGeometry, positionLocal, positionViewDirection,
positionWorld, positionWorldDirection, pow, reflect, saturate, select, sin, smoothstep, step, texture,
texture3D, time, uint, uniform, uv, varying, vec2, vec3, vec4,
add, convertToTexture, getViewPosition, int, ivec2, lightShadowMatrix, linearDepth, logarithmicDepthToViewZ,
luminance, normalWorld, renderOutput, rtt, saturation, screenSize, screenUV, textureSize, uvec2,
viewZToOrthographicDepth, viewZToPerspectiveDepth, viewportLinearDepth`.split(/,\s*/u);
const additional = [
  "cross",
  "atan",
  "sqrt",
  "transformNormalToView",
  "normalLocal",
  "modelWorldMatrix",
  "deltaTime",
  "uniformArray",
  "cameraProjectionMatrix",
  "cameraWorldMatrix",
  "oneMinus",
  "mx_noise_float",
  "mx_worley_noise_vec2",
  "pmremTexture",
];
it("generates every kit and Stress Lab TSL export with the shared FFI", () => {
  const out = makeTempDirSync("tn-tsl-module-");
  const support = join(out, "support.ts");
  writeFileSync(support, "function clamp(x:number){return x;} const y = clamp(1);");
  const ffi: { functions: { symbol: string }[] } = { functions: [] };
  addTsl(out, ffi);
  const source = readFileSync(support, "utf8");
  expect(new Set(required).size).toBe(89);
  for (const name of [...required, ...additional])
    expect(source).toMatch(new RegExp(`export (?:function|const) ${name}\\b`));
  expect(source).toContain("math_clamp(1)");
  expect(ffi.functions.map((f) => f.symbol)).toEqual([
    "script_tsl_push",
    "script_tsl_call",
    "script_tsl_set",
    "script_tsl_compute",
    "script_tsl_effect",
    "script_tsl_uniform",
    "script_tsl_release",
    "script_tsl_frames",
    "script_tsl_hits",
  ]);
});

// Run this same source through the shipped browser facade and the Scriptw compiler.
const graphs = `
const clock = uniform(0.5);
const rgb = vec4(uv(), clock.mul(2), 1);
const shade = Fn(() => {
  const x = float(1).toVar();
  If(clock.greaterThan(0), () => { x.assign(clock); });
  Loop(2, ({ i }) => { x.assign(x.mul(float(i))); });
  return x;
})();
const tap = Fn(([p, k]) => p.xyx.mul(k));
const nested = Fn(() => {
  const s = vec3(0).toVar();
  Loop({ start: int(-1), end: int(1), condition: "<=" }, { start: int(-1), end: int(1), condition: "<=" }, ({ i, j }) => {
    const q = tap(vec2(float(i), float(j)), 2);
    If(q.x.greaterThan(0), () => { s.addAssign(q.yzx); })
    .ElseIf(q.y.notEqual(0), () => { s.addAssign(q.zyx); })
    .Else(() => { s.addAssign(q.xxx); });
  });
  return vec4(s, 1);
})();
const d = dot(normalize(positionWorld.sub(cameraPosition)), normalView);
const ramp = smoothstep(0, 1, min(max(d, shade), 1));
const light = mix(materialColor, vec3(1), select(clock.greaterThan(0), ramp, float(0)));
const mist = fog(light, saturate(densityFogFactor(clock)));
const weights=uniformArray([0.2,0.6,0.8],"float");
const table=vec4(weights.element(0),weights.element(uint(instanceIndex)),weights.element(2),1);
const cells=vec4(mx_worley_noise_vec2(positionWorld.xy,float(1)),mx_noise_float(positionWorld),oneMinus(clock));
const projected=cameraProjectionMatrix.mul(cameraWorldMatrix.mul(vec4(positionWorld,1)));
const reflection=vec4(pmremTexture(tex,normalWorld,clock).rgb,1);
const noise = vec4(vec3(mx_fractal_noise_float(positionWorld)), 1);
const liveNoise = vec4(vec3(mx_fractal_noise_float(positionWorld, 2, clock, clock, clock)), 1);
const pulse = floor(fract(clamp(abs(cos(sin(time.sub(deltaTime)))), 0, 1)));
const edge = dFdx(pulse).add(dFdy(pulse)).add(pulse.dFdx()).add(pulse.dFdy());
const seed = hash(uint(instanceIndex));
const local = varying(positionLocal.add(positionGeometry));
const tint = color(0xff0000).mul(materialEmissive);
const normal = reflect(positionViewDirection, normalWorldGeometry).add(positionViewDirection.reflect(normalWorldGeometry));
const energy = step(materialMetalness, pow(exp2(log2(materialRoughness)), 2));
const world = nodeObject(positionWorldDirection).add(attribute("normal", "vec3"));
const view = cameraViewMatrix.mul(vec4(world, 1));
const level = exp(length(normal)).add(edge).add(seed).add(energy);
const lighting = vec4(add(tint, local).mul(view.xyz).mul(level), 1);
const depth = linearDepth(viewportLinearDepth);
const z = logarithmicDepthToViewZ(depth, 0.1, 100);
const depths = vec2(viewZToOrthographicDepth(z, 0.1, 100), viewZToPerspectiveDepth(z, 0.1, 100));
const cameraDepth = vec4(depths, getViewPosition(screenUV, depth, cameraViewMatrix).xy);
const screen = vec4(vec2(ivec2(int(0), 1)), vec2(uvec2(screenSize)));
const gain = wgslFn("fn gain(x: f32) -> f32 { return x * 2.; }");
const typed = struct({ gain: "float", tint: "vec3" });
const sample = typed(gain(clock), tint);
const custom = vec4(sample.get("tint"), sample.get("gain"));
const grading = vec4(saturation(vec4(normalWorld, 1), luminance(tint)), 1);
const t = texture(tex, vec2(0));
const surface = vec4(t.rgb, float(textureSize(t).x));
const volumeSample = texture3D(volume);
const bias = reference("bias", "float", sun.shadow);
const shadow = lightShadowMatrix(sun).mul(vec4(positionWorld, 1)).add(bias);
const worldPass = pass(scene, camera);
worldPass.setMRT(mrt({ output, normal:normalView }));
const attachments = worldPass.getTextureNode().add(worldPass.getTextureNode("normal"));
const converted = convertToTexture(rgb);
const display = renderOutput(grading);
const captured = rtt(converted, 8, 4);
const instances = vec4(instancedArray(4, "vec3").toAttribute(), 1);
const counter = instancedArray(2, "uint").toAtomic();
const kernel = Fn(() => {
  atomicStore(counter.element(uint(0)), uint(0));
  atomicAdd(counter.element(uint(0)), uint(1));
})().compute(2);

`;
const roots = [
  "nested",
  "table",
  "cells",
  "projected",
  "reflection",
  "rgb",
  "mist",
  "noise",
  "liveNoise",
  "lighting",
  "cameraDepth",
  "screen",
  "custom",
  "grading",
  "surface",
  "volumeSample",
  "shadow",
  "attachments",
  "converted",
  "display",
  "captured",
  "instances",
];

const outputs = [...roots, "kernel"];

function argument(arg: TslArgValue): string {
  if (arg.kind === "node") return `{.node=n[${arg.node}]}`;
  if (arg.kind === "number") return `{.kind=TN_TSL_ARG_NUMBER,.number=${arg.number}}`;
  if (arg.kind === "named") return `{.kind=TN_TSL_ARG_NAMED,.text=${JSON.stringify(arg.text)}}`;
  if (arg.kind === "string") return `{.kind=TN_TSL_ARG_STRING,.text=${JSON.stringify(arg.text)}}`;
  if (
    arg.kind === "handle" &&
    ["tex", "volume", "sun", "target", "quad", "points", "counter"].includes(arg.ref.key)
  )
    return `object(${arg.ref.key})`;
  throw new Error(`Unexpected reference argument ${arg.kind}`);
}

// Replay the browser facade's ABI calls in a separate engine context, without the Scriptw shim.
function referenceShaders(out: string, wasmLibs?: string) {
  const program = join(out, wasmLibs ? "reference.cjs" : "reference");
  const calls: string[] = [];
  const classes = {
    ...Three,
    Mesh: class extends Three.Mesh {
      readonly [REF] = { key: "quad", type: 0 };
    },
    RenderTarget: class extends Three.RenderTarget {
      readonly [REF] = { key: "target", type: 0 };
    },
    BufferAttribute: class extends Three.BufferAttribute {
      get [REF]() {
        return { key: this.array instanceof Uint32Array ? "counter" : "points", type: 0 };
      }
    },
  };
  const { exports } = defineTsl(
    {
      call(name, self, args) {
        const receiver = self === null ? "nullptr" : `&n[${self}]`;
        return calls.push(
          `call(${JSON.stringify(name)},${receiver},{${args.map(argument).join(",")}});`,
        );
      },
      release: vi.fn(),
      set: vi.fn(),
      setUniform: vi.fn(),
      effectParameter: vi.fn(),
      setPost: vi.fn(),
      compute: vi.fn(),
      readStorage: vi.fn(),
      deleteStorage: vi.fn(),
    },
    classes,
  );
  const { pass, mrt, output } = definePass(exports as unknown as Parameters<typeof definePass>[0]);
  Object.assign(exports, { pass, mrt, output });
  const names = [...required, ...additional].filter((name) =>
    new RegExp(`\\b${name}\\b`).test(graphs),
  );
  const build = new Function(
    "scene",
    "camera",
    "tex",
    "volume",
    "sun",
    ...names,
    `${graphs}\nreturn [${outputs.join(",")}];`,
  );
  const handle = (key: string) => ({ [REF]: { key, type: 0 } });
  const nodes = build(
    {},
    {},
    handle("tex"),
    handle("volume"),
    { ...handle("sun"), shadow: { bias: 0 } },
    ...names.map((name) => exports[name]),
  ) as { [TSL_NODE]: number }[];
  const ids = nodes.map((node) => node[TSL_NODE]);
  const kernel = ids.pop();
  const { libraries } = JSON.parse(readFileSync(join(out, "fast/engine.ffi.json"), "utf8")) as {
    libraries: string[];
  };
  const source = join(out, "reference.cpp");
  writeFileSync(
    source,
    `
#include "threenative/abi/tn_tsl.h"
#include <cassert>
#include <cstring>
#include <initializer_list>
int main(int argc, char **argv) {
  tn_context_t *ctx = nullptr;
  auto version = tn_engine_version();
  tn_diagnostic_t d{};
  assert(tn_context_create(&ctx, &version, &d) == TN_OK);
  tn_handle_t material{};
  assert(tn_construct(ctx, "MeshBasicNodeMaterial", nullptr, 0, &material, &d) == TN_OK);
  const double pixel[4]{};
  tn_value_t data{.kind=TN_VALUE_NUMBERS,.text="Uint8Array",.count=4,.numbers=pixel};
  tn_handle_t tex{},volume{},sun{};
  assert(tn_construct(ctx,"Texture",nullptr,0,&tex,&d)==TN_OK);
  assert(tn_construct(ctx,"Data3DTexture",&data,1,&volume,&d)==TN_OK);
  assert(tn_construct(ctx,"DirectionalLight",nullptr,0,&sun,&d)==TN_OK);
  tn_handle_t target{},quad{},geometry{},points{},counter{};
  assert(tn_construct(ctx,"RenderTarget",nullptr,0,&target,&d)==TN_OK);
  assert(tn_construct(ctx,"BufferGeometry",nullptr,0,&geometry,&d)==TN_OK);
  tn_value_t parts[]={{.kind=TN_VALUE_HANDLE,.handle=geometry},{.kind=TN_VALUE_HANDLE,.handle=material}};
  assert(tn_construct(ctx,"Mesh",parts,2,&quad,&d)==TN_OK);
  const double zeros[16]{};
  tn_value_t buffer[]={{.kind=TN_VALUE_NUMBERS,.text="Float32Array",.count=16,.numbers=zeros},
                       {.kind=TN_VALUE_NUMBER,.number=4}};
  assert(tn_construct(ctx,"InstancedBufferAttribute",buffer,2,&points,&d)==TN_OK);
  buffer[0].text="Uint32Array"; buffer[0].count=2; buffer[1].number=1;
  assert(tn_construct(ctx,"InstancedBufferAttribute",buffer,2,&counter,&d)==TN_OK);
  auto object = [](tn_handle_t h){
    tn_tsl_arg_t value{.kind=TN_TSL_ARG_HANDLE};
    std::memcpy(&value.reserved,&h,4);
    std::memcpy(&value.node,reinterpret_cast<const uint8_t*>(&h)+4,8);
    return value;
  };
  uint64_t n[${calls.length + 1}]{};
  int next = 0;
  auto call = [&](const char* op, const uint64_t* self, std::initializer_list<tn_tsl_arg_t> args) {
    assert(tn_tsl_call(ctx, op, self, args.begin(), args.size(), &n[++next], &d) == TN_OK);
  };
  ${calls.join("\n")}
  int path = 1;
  for (auto id : {${ids.join(",")}}) {
    assert(tn_tsl_set(ctx, material, "colorNode", n[id], &d) == TN_OK);
    assert(tn_tsl_compile(material, argv[path++], &d) == TN_OK);
  }
  assert(tn_tsl_compile_compute(ctx, n[${ids[0]}], nullptr, &d) == TN_ERROR_INVALID_ARGUMENT);
  tn_diagnostic_release(&d);
  assert(tn_tsl_compile_compute(ctx, n[${kernel}], argv[path++], &d) == TN_OK);
  assert(tn_tsl_release(ctx, n[${kernel}], &d) == TN_OK);
  assert(tn_tsl_compile_compute(ctx, n[${kernel}], nullptr, &d) == TN_ERROR_INVALID_ARGUMENT);
  tn_diagnostic_release(&d);
  assert(tn_context_destroy(ctx, &d) == TN_OK);
}`,
  );
  const archives = libraries
    .slice(1)
    .map((lib) => (wasmLibs ? join(wasmLibs, basename(lib)) : lib));
  // Compare on the same target. The native and Wasm compilers can order uniforms differently.
  const flags = wasmLibs
    ? [
        "-pthread",
        "-msimd128",
        "-flto=thin",
        "-fwasm-exceptions",
        "-sNODERAWFS=1",
        "-sSTACK_SIZE=1MB",
        "-sALLOW_MEMORY_GROWTH=1",
      ]
    : [];
  execFileSync(wasmLibs ? "em++" : "clang++", [
    "-std=c++20",
    "-Ipackages/runtime-native/include",
    ...flags,
    "-o",
    program,
    source,
    ...archives,
  ]);
  const paths = outputs.map((root) =>
    join(wasmLibs ? join(out, "web-fast") : out, `${root}.reference.wgsl`),
  );
  if (wasmLibs) execFileSync(process.execPath, [program, ...paths]);
  else execFileSync(program, paths);
}

it.skipIf(!process.env.SCRIPTW_SRC || !process.env.TN_ENGINE_LIBS)(
  "compiles a generated scriptw material through the public TSL ABI",
  () => {
    const out = makeTempDirSync("tn-scriptw-tsl-");
    try {
      const fixture = join(out, "shader.ts");
      const shader = join(out, "rgb.wgsl");
      writeFileSync(
        fixture,
        `
import { CatmullRomCurve3, Path, Shape, QuadMesh, Vector3, Vector4, Color, Scene, PerspectiveCamera, MeshBasicNodeMaterial, Texture, Data3DTexture, DirectionalLight } from "three/webgpu";
import { ${[...required, ...additional].join(", ")}, traa, tslSet, tslCompile, tslCompileCompute, tslRelease, tslUpdateReferences } from "three/tsl";
declare function scriptTslCall(name:Uint8Array, receiver:number):number;
const material = new MeshBasicNodeMaterial();
const tex = new Texture();
const volume = new Data3DTexture(new Uint8Array(4), 1, 1, 1);
const sun = new DirectionalLight();
const scene = new Scene();
const camera = new PerspectiveCamera();
const quad = new QuadMesh(material);
if (quad.mesh.geometry.attributes.position?.count !== 3) throw new Error("bad fullscreen triangle");
const shape = new Shape();
shape.holes.push(new Path());
if (shape.holes.length !== 1) throw new Error("lost arch");
const curve = new CatmullRomCurve3([new Vector3(0,0,0), new Vector3(0,1,0),new Vector3(0,2,0)]);
const basis = curve.computeFrenetFrames(3, false);
if (basis.normals.length !== 4 || basis.tangents[0]!.y !== 1 || Math.abs(basis.normals[1]!.dot(basis.binormals[1]!)) > 0.0001) throw new Error("bad curve frame");
${graphs}
tslCompileCompute(kernel, ${JSON.stringify(join(out, "kernel.wgsl"))});
${roots.map((root) => `material.colorNode = ${root}; tslCompile(material,${JSON.stringify(join(out, `${root}.wgsl`))});`).join("\n")}
clock.value = 0.25;
let invalidNoise = false;
try { mx_fractal_noise_float(positionWorld,17); } catch { invalidNoise = true; }
if (!invalidNoise) throw new Error("accepted invalid octave count");
const directions=uniformArray<"vec4">([new Vector4(0,1,2,3)],"vec4");
const firstDirection=directions.element(0);
if(firstDirection!==directions.element(0))throw new Error("uncached uniform");
let invalidElement=false;
try{directions.element(1);}catch{invalidElement=true;}
if(!invalidElement)throw new Error("out-of-range uniform");
const density = uniform(0);
density.onRenderUpdate(() => { density.value = 0.4; });
const sunDirection = uniform(new Vector3());
sunDirection.value.set(0, 1, 0);
const sky = uniform(new Color()).onRenderUpdate(() => new Color(0xff0000));
tslUpdateReferences();
if (density.value !== 0.4 || sky.value.g !== 0) throw new Error("missed uniform update");
sun.shadow.bias = 0.005;
sun.shadow.mapSize.set(1024,512);
if(sun.shadow.mapSize.x!==1024 || sun.shadow.mapSize.y!==512)throw new Error("shadow map dimensions");
tslUpdateReferences();
traa(worldPass.getTextureNode(), worldPass.getTextureNode("depth"), worldPass.getTextureNode("velocity"), camera);
renderOutput(saturation(vec4(normalWorld, 1), luminance(t)));
if(!captured.isRTTNode || captured.renderTarget.width!==8 || captured.renderTarget.height!==4 ||
   captured.renderTarget.texture.type!==1016 || captured._quadMesh.mesh.geometry.attributes.position?.count!==3)
  throw new Error("missing render target or quad");
material.colorNode = rgb;
if (scriptTslCall(new TextEncoder().encode("noSuchNode\\0"), 0) >= 0) throw new Error("accepted unknown operation");
let refused = 0;
try { context(); } catch { refused++; }
try { velocity(); } catch { refused++; }
if (refused !== 2) throw new Error("accepted unsupported renderer inputs");
let invalid = false;
try { tslSet(tex, "colorNode", rgb); } catch { invalid = true; }
if (!invalid) throw new Error("accepted wrong receiver");
tslRelease();
let released = false;
try { clock.value = 1; } catch { released = true; }
if (!released) throw new Error("accepted released uniform");
tslCompile(material, ${JSON.stringify(shader)});
`,
      );
      function run(args: string[]) {
        const result = spawnSync(
          process.execPath,
          [resolve("packages/runtime-native/spikes/scriptc/run.mjs"), ...args, "--tsl", fixture],
          { env: { ...process.env, SPIKE_OUT: out }, encoding: "utf8" },
        );
        expect(result.status, result.stderr).toBe(0);
        expect(result.stderr).toContain("TN_TSL_DYNAMIC_UNSUPPORTED noSuchNode");
      }
      run(["--fast"]);
      referenceShaders(out);
      let web = readFileSync(fixture, "utf8");
      for (const root of outputs) {
        const file = join(out, `${root}.wgsl`);
        const expected = readFileSync(join(out, `${root}.reference.wgsl`), "utf8");
        expect(expected).toContain(root === "kernel" ? "@compute" : "@fragment");
        if (root === "kernel") expect(expected).toMatch(/atomicStore[\s\S]*atomicAdd/);
        expect(readFileSync(file, "utf8"), root).toEqual(expected);
        web = web.replaceAll(JSON.stringify(file), JSON.stringify(`${root}.wgsl`));
      }
      if (process.env.TN_WASM_LIBS) {
        writeFileSync(fixture, web);
        run(["--web"]);
        referenceShaders(out, process.env.TN_WASM_LIBS);
        for (const root of outputs) {
          const wasm = readFileSync(join(out, "web-fast", `${root}.wgsl`), "utf8");
          expect(wasm, root).toEqual(
            readFileSync(join(out, "web-fast", `${root}.reference.wgsl`), "utf8"),
          );
        }
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  240_000,
);
