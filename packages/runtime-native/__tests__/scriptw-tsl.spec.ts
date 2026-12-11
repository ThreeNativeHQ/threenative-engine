import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";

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
it("generates every kit and Stress Lab TSL export with the shared FFI", () => {
  const out = makeTempDirSync("tn-tsl-module-");
  const support = join(out, "support.ts");
  writeFileSync(support, "function clamp(x:number){return x;} const y = clamp(1);");
  const ffi: { functions: { symbol: string }[] } = { functions: [] };
  addTsl(out, ffi);
  const source = readFileSync(support, "utf8");
  expect(new Set(required).size).toBe(89);
  for (const name of required)
    expect(source).toMatch(new RegExp(`export (?:function|const) ${name}\\b`));
  expect(source).toContain("math_clamp(1)");
  expect(ffi.functions.map((f) => f.symbol)).toEqual([
    "script_tsl_push",
    "script_tsl_call",
    "script_tsl_set",
    "script_tsl_uniform",
    "script_tsl_release",
    "script_tsl_frames",
  ]);
});

// Same graph as tests/native-engine/abi_test.cpp:tsl_call, built without scriptw or its adapter.
function referenceShader(out: string) {
  const program = join(out, "reference");
  const target = join(out, "reference.wgsl");
  const { libraries } = JSON.parse(readFileSync(join(out, "fast/engine.ffi.json"), "utf8")) as {
    libraries: string[];
  };
  execFileSync(
    "clang++",
    [
      "-std=c++20",
      "-Ipackages/runtime-native/include",
      "-o",
      program,
      "-x",
      "c++",
      "-",
      "-x",
      "none",
      ...libraries.slice(1),
    ],
    {
      input: `
#include "threenative/abi/tn_tsl.h"
#include <cassert>
int main(int argc, char **argv) {
  tn_context_t *ctx = nullptr;
  auto version = tn_engine_version();
  tn_diagnostic_t d{};
  assert(tn_context_create(&ctx, &version, &d) == TN_OK);
  tn_handle_t material{};
  assert(tn_construct(ctx, "MeshBasicNodeMaterial", nullptr, 0, &material, &d) == TN_OK);
  tn_tsl_arg_t number{.kind=TN_TSL_ARG_NUMBER, .number=0.5};
  uint64_t clock, scaled, uv, color;
  assert(tn_tsl_call(ctx, "uniform", nullptr, &number, 1, &clock, &d) == TN_OK);
  number.number = 2;
  assert(tn_tsl_call(ctx, "mul", &clock, &number, 1, &scaled, &d) == TN_OK);
  assert(tn_tsl_call(ctx, "uv", nullptr, nullptr, 0, &uv, &d) == TN_OK);
  tn_tsl_arg_t parts[] = {{.node=uv}, {.node=scaled}, {.kind=TN_TSL_ARG_NUMBER, .number=1}};
  assert(tn_tsl_call(ctx, "vec4", nullptr, parts, 3, &color, &d) == TN_OK);
  assert(tn_tsl_set(ctx, material, "colorNode", color, &d) == TN_OK);
  assert(tn_tsl_compile(material, argv[1], &d) == TN_OK);
  assert(tn_context_destroy(ctx, &d) == TN_OK);
}`,
    },
  );
  execFileSync(program, [target]);
  return readFileSync(target, "utf8");
}

it.skipIf(!process.env.SCRIPTW_SRC || !process.env.TN_ENGINE_LIBS)(
  "compiles a generated scriptw material through the public TSL ABI",
  () => {
    const out = makeTempDirSync("tn-scriptw-tsl-");
    try {
      const fixture = join(out, "shader.ts");
      const shader = join(out, "material.wgsl");
      writeFileSync(
        fixture,
        `
import { CatmullRomCurve3, Path, Shape, QuadMesh, Vector3, Color, Scene, PerspectiveCamera, MeshBasicNodeMaterial, Texture, Data3DTexture, DirectionalLight } from "three/webgpu";
import { ${required.join(", ")}, traa, tslSet, tslCompile, tslRelease, tslUpdateReferences } from "three/tsl";
declare function scriptTslCall(name:Uint8Array, receiver:number):number;
const material = new MeshBasicNodeMaterial();
const quad = new QuadMesh(material);
if (quad.mesh.geometry.attributes.position?.count !== 3) throw new Error("bad fullscreen triangle");
const shape = new Shape();
shape.holes.push(new Path());
if (shape.holes.length !== 1) throw new Error("lost arch");
const curve = new CatmullRomCurve3([new Vector3(0,0,0), new Vector3(0,1,0),new Vector3(0,2,0)]);
const basis = curve.computeFrenetFrames(3, false);
if (basis.normals.length !== 4 || basis.tangents[0]!.y !== 1 || Math.abs(basis.normals[1]!.dot(basis.binormals[1]!)) > 0.0001) throw new Error("bad curve frame");
const clock = uniform(0);
clock.value = 0.5;
const rgb = vec4(uv(), clock.mul(2), 1);
material.colorNode = rgb;
tslCompile(material, ${JSON.stringify(shader)});
const density = uniform(0);
density.onRenderUpdate(() => { density.value = 0.4; });
const sunDirection = uniform(new Vector3());
sunDirection.value.set(0, 1, 0);
const sky = uniform(new Color()).onRenderUpdate(() => new Color(0xff0000));
tslUpdateReferences();
if (density.value !== 0.4 || sky.value.g !== 0) throw new Error("missed uniform update");
instancedArray(4, "vec3").toAttribute();
const counter = instancedArray(2, "uint").toAtomic();
Fn(() => {
  atomicStore(counter.element(uint(0)), uint(0));
  return atomicAdd(counter.element(uint(0)), uint(1));
})();
mx_fractal_noise_float(positionWorld);
const shade = Fn(() => {
  const x = float(1).toVar();
  If(clock.greaterThan(0), () => { x.assign(clock); });
  Loop(2, ({ i }) => { x.assign(x.mul(float(i))); });
  return x;
})();
const d = dot(normalize(positionWorld.sub(cameraPosition)), normalView);
const ramp = smoothstep(0, 1, min(max(d, shade), 1));
const light = mix(materialColor, vec3(1), select(clock.greaterThan(0), ramp, float(0)));
tslSet(material, "colorNode", fog(light, saturate(densityFogFactor(clock))));
tslCompile(material, ${JSON.stringify(join(out, "fog.wgsl"))});
const tex = new Texture();
const volume = new Data3DTexture(new Uint8Array(4), 1, 1, 1);
const t = texture(tex, vec2(0));
texture3D(volume);
const pulse = floor(fract(clamp(abs(cos(sin(time))), 0, 1)));
const edge = dFdx(pulse).add(dFdy(pulse));
const seed = hash(uint(instanceIndex));
const local = varying(positionLocal.add(positionGeometry));
const tint = color(0xff0000).mul(materialEmissive);
const normal = reflect(positionViewDirection, normalWorldGeometry);
const energy = step(materialMetalness, pow(exp2(log2(materialRoughness)), 2));
const world = nodeObject(positionWorldDirection).add(attribute("normal", "vec3"));
const view = cameraViewMatrix.mul(vec4(world, 1));
const level = exp(length(normal)).add(edge).add(seed).add(energy);
add(tint, local).mul(view.xyz).mul(level);
const depth = linearDepth(viewportLinearDepth);
const z = logarithmicDepthToViewZ(depth, 0.1, 100);
viewZToOrthographicDepth(z, 0.1, 100);
viewZToPerspectiveDepth(z, 0.1, 100);
getViewPosition(screenUV, depth, cameraViewMatrix);
const sun = new DirectionalLight();
lightShadowMatrix(sun);
const bias = reference("bias", "float", sun.shadow);
sun.shadow.bias = 0.005;
tslUpdateReferences();
const camera = new PerspectiveCamera();
const worldPass = pass(new Scene(), camera);
worldPass.setMRT(mrt({ output, normal:normalView }));
traa(worldPass.getTextureNode(), worldPass.getTextureNode("depth"), worldPass.getTextureNode("velocity"), camera);
const gain = wgslFn("fn gain(x: f32) -> f32 { return x * 2.; }");
gain(clock);
const typed = struct({ gain: "float", tint: "vec3" });
const sample = typed(bias, tint);
sample.get("tint");
renderOutput(saturation(vec4(normalWorld, 1), luminance(t)));
textureSize(t);
ivec2(int(0), 1);
uvec2(screenSize);
rtt(convertToTexture(rgb));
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
      expect(readFileSync(shader, "utf8")).toEqual(referenceShader(out));
      expect(readFileSync(join(out, "fog.wgsl"), "utf8")).toContain("@fragment");
      if (process.env.TN_WASM_LIBS) {
        // The Wasm engine has its own filesystem. Compile in memory.
        writeFileSync(
          fixture,
          readFileSync(fixture, "utf8")
            .replaceAll(JSON.stringify(shader), '""')
            .replaceAll(JSON.stringify(join(out, "fog.wgsl")), '""'),
        );
        run(["--web"]);
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  240_000,
);
