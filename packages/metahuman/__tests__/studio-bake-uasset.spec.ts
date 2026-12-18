import { rm } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { unzlibSync } from "fflate";
import { BufferAttribute, BufferGeometry } from "three";
import { build } from "tsup";
import { expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { readMaterialInstance } from "../../ueformat/src/material-instance.js";
import { bakeOutfit, dilateStudioMaps } from "../src/studio/bake.js";
import { studioFigure } from "../src/studio/figure.js";
import { linearPng } from "../src/studio/linear-png.js";
import { studioMaterialSlots } from "../src/studio/material-layout.js";
import { studioOverrideArray } from "../src/studio/overrides.js";
import { studioSlotSurface } from "../src/studio/slot-surface.js";
import { parseStudioTable } from "../src/studio/table.js";

const encoder = new TextEncoder();
const bytes = (...values: number[]) => Uint8Array.from(values);
function join(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
function words(...values: number[]) {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((value, i) => view.setInt32(i * 4, value, true));
  return out;
}
function floats(...values: number[]) {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((value, i) => view.setFloat32(i * 4, value, true));
  return out;
}

function materialFixture(wide: readonly string[] = []) {
  const names = [
    "None",
    "Class",
    "MaterialInstanceConstant",
    "MI_Studio",
    "Parent",
    "ObjectProperty",
    "/Game/Materials",
    "M_Base",
    "ScalarParameterValues",
    "ArrayProperty",
    "StructProperty",
    "ScalarParameterValue",
    "ParameterInfo",
    "MaterialParameterInfo",
    "Name",
    "NameProperty",
    "ParameterValue",
    "FloatProperty",
    "Roughness",
    "VectorParameterValues",
    "VectorParameterValue",
    "LinearColor",
    "Tint",
    "TextureParameterValues",
    "TextureParameterValue",
    "BaseMap",
    "T_Studio",
  ];
  const name = (value: string) => words(names.indexOf(value), 0);
  const prop = (key: string, typeTree: readonly string[], payload: Uint8Array) =>
    join(
      name(key),
      ...typeTree.map((type, i) => join(name(type), words(i === typeTree.length - 1 ? 0 : 1))),
      words(payload.length),
      bytes(0),
      payload,
    );
  const array = (kind: string, key: string, valueType: string[], payload: Uint8Array) =>
    prop(
      `${kind}ParameterValues`,
      ["ArrayProperty", "StructProperty", `${kind}ParameterValue`],
      join(
        words(1),
        prop(
          "ParameterInfo",
          ["StructProperty", "MaterialParameterInfo"],
          join(prop("Name", ["NameProperty"], name(key)), name("None")),
        ),
        prop("ParameterValue", valueType, payload),
        name("None"),
      ),
    );
  const body = join(
    bytes(0),
    prop("Parent", ["ObjectProperty"], words(-3)),
    array("Scalar", "Roughness", ["FloatProperty"], floats(0.375)),
    array("Vector", "Tint", ["StructProperty", "LinearColor"], floats(0.25, 0.5, 1, 1)),
    array("Texture", "BaseMap", ["ObjectProperty"], words(-4)),
    name("None"),
  );
  const utf16 = (value: string) =>
    Uint8Array.from([...value].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]));
  const nameTable = join(
    ...names.map((value) =>
      wide.includes(value)
        ? join(words(-(value.length + 1)), utf16(value), bytes(0, 0), words(0))
        : join(words(value.length + 1), encoder.encode(value), bytes(0), words(0)),
    ),
  );
  const ip = 256 + nameTable.length;
  const ep = ip + 160;
  const start = ep + 112;
  const out = new Uint8Array(start + body.length);
  const view = new DataView(out.buffer);
  const write = (offset: number, value: number) => view.setInt32(offset, value, true);
  write(0, 0x9e2a83c1);
  write(4, -9);
  write(60, names.length);
  write(64, 256);
  write(88, 1);
  write(92, ep);
  write(96, 4);
  write(100, ip);
  out.set(nameTable, 256);
  for (const [i, object] of [
    "MaterialInstanceConstant",
    "/Game/Materials",
    "M_Base",
    "T_Studio",
  ].entries()) {
    const entry = ip + i * 40;
    out.set(name(i === 0 ? "Class" : "None"), entry + 8);
    write(entry + 16, i >= 2 ? -2 : 0);
    out.set(name(object), entry + 20);
  }
  write(ep, -1);
  out.set(name("MI_Studio"), ep + 16);
  write(ep + 28, body.length);
  write(ep + 36, start);
  out.set(body, start);
  return out;
}

it("decodes bounded uncooked tagged material instances", () => {
  const fixture = materialFixture();
  expect(readMaterialInstance(fixture)).toMatchObject({
    asset: "MI_Studio",
    parent: "/Game/Materials.M_Base",
    parameters: { Roughness: 0.375, Tint: [0.25, 0.5, 1, 1] },
    textures: { BaseMap: "/Game/Materials.T_Studio" },
  });
  expect(() => readMaterialInstance(fixture.subarray(0, -1))).toThrow();
  expect(() => readMaterialInstance(new Uint8Array(32 * 1024 * 1024 + 1))).toThrow();
  const malformedLocalization = fixture.slice();
  malformedLocalization.copyWithin(84, 88, 104);
  new DataView(malformedLocalization.buffer).setInt32(76, -4, true);
  expect(() => readMaterialInstance(malformedLocalization)).toThrow();
  fixture[0] = 0;
  expect(() => readMaterialInstance(fixture)).toThrow();
});

it("reads UTF-16 names where TextDecoder decodes only UTF-8, as on the V8 desktop host", async () => {
  class Utf8Only extends TextDecoder {
    constructor(label = "utf-8", options?: TextDecoderOptions) {
      if (label.toLowerCase() !== "utf-8") throw new RangeError(`unsupported encoding "${label}"`);
      super(label, options);
    }
  }
  vi.stubGlobal("TextDecoder", Utf8Only);
  vi.resetModules();
  try {
    const { readMaterialInstance: read } = await import("../../ueformat/src/material-instance.js");
    expect(read(materialFixture(["T_Studio"])).textures).toEqual({
      BaseMap: "/Game/Materials.T_Studio",
    });
    const lone = materialFixture(["T_Studio"]);
    const at = lone.findIndex((_, i) => lone[i] === 84 && lone[i + 1] === 0 && lone[i + 2] === 95);
    lone.set([0x00, 0xd8], at);
    expect(() => read(lone)).toThrow();
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

it("reads literal pack tables without accepting executable syntax or prototype keys", () => {
  expect(parseStudioTable("figure.js", "export const info = {id: ['foo', -2, null]};")).toEqual({
    info: { id: ["foo", -2, null] },
  });
  expect(parseStudioTable("figure.json", '{"n":2}')).toEqual({ n: 2 });
  for (const input of [
    "export const a = Object.freeze({});",
    "export const a = (() => 1)();",
    "export const a = { get value() { return 1; } };",
    'export const a = {"__proto__": {}};',
  ])
    expect(() => parseStudioTable("figure.js", input)).toThrow();
  expect(() => parseStudioTable("figure.json", '{"constructor":1}')).toThrow();
});

it("preserves covered black texels and dilates channels together without crossing UDIMs", () => {
  const source = bytes(0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 22, 44, 66, 255);
  const normals = bytes(128, 128, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0, 255, 128, 128, 255);
  dilateStudioMaps([source, normals], 4, 1, 2, 2);
  expect([...source.slice(4, 12)]).toEqual([0, 0, 0, 255, 22, 44, 66, 255]);
  expect([...normals.slice(4, 12)]).toEqual([128, 128, 255, 255, 255, 128, 128, 255]);
  expect(studioMaterialSlots.LOD5to7.lods).toEqual([5, 6, 7]);
  expect(studioMaterialSlots.EyeShell.lods).toEqual([0, 1, 2, 3, 4]);
});

it("encodes the GPU map bytes directly as PNG without a gamma transform", async () => {
  const geometry = new BufferGeometry().setAttribute(
    "uv",
    new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2),
  );
  const channels = [
    bytes(12, 42, 64, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
    bytes(255, 113, 51, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
    bytes(128, 128, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
  ] as const;
  const result = await bakeOutfit(geometry, async (_geometry, map) => channels[map], {
    resolution: 2,
    padding: 1,
  });
  for (const index of [0, 1, 2] as const) {
    const png = result.png[index];
    if (!png) throw new Error("Missing baked PNG");
    expect(png).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(png.slice(0, 40))).not.toContain("gAMA");
    const compressed = new DataView(png.buffer, png.byteOffset).getUint32(33);
    expect([...unzlibSync(png.slice(41, 41 + compressed)).slice(0, 7)]).toEqual([
      0,
      ...channels[index].slice(0, 3),
      ...channels[index].slice(0, 3),
    ]);
  }
  expect(() => linearPng(bytes(10), 2, 1)).toThrow();
});

it("expands welded attributes lazily and selects the correct eyelash binding by LOD", () => {
  const welded = new BufferGeometry()
    .setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0, 1, 1, 1]), 3))
    .setAttribute("skinIndex", new BufferAttribute(new Uint16Array([2, 3]), 1));
  const figure = studioFigure(
    welded,
    new Uint32Array([0, 1, 0]),
    new Float32Array([0, 0, 1, 0, 0, 1]),
    new Uint32Array([0, 1, 2]),
  );
  const split = figure.uvSplit;
  expect(split.getAttribute("skinIndex").array).toEqual(new Uint16Array([2, 3, 2]));
  welded.getAttribute("position").setXYZ(0, 2, 3, 4);
  expect(figure.uvSplit).toBe(split);
  expect(split.getAttribute("position").getY(2)).toBe(3);
  figure.dispose();
  expect(figure.uvSplit).not.toBe(split);
  figure.dispose();
  welded.dispose();

  const source = readMaterialInstance(materialFixture());
  expect(studioSlotSurface("Eyelashes", 1, source)?.binding).toBe("eyelashes_shader_shader");
  expect(studioSlotSurface("Eyelashes", 2, source)?.binding).toBe("eyelashes_HiLOD_shader_shader");
  expect(studioSlotSurface("Eyelashes", 4, source)).toBeUndefined();
  const rgba = new Uint8Array(16);
  const map = studioOverrideArray(rgba, 2, 1, 2);
  expect(map.image).toMatchObject({ data: rgba, width: 2, height: 1, depth: 2 });
  expect(() => studioOverrideArray(rgba, 2, 1, 3)).toThrow();
  map.dispose();
});

it("renders a five-pass contact mask and bakes linear maps on a WebGPU device", async () => {
  const outDir = await makeTempDir("threenative-studio-gpu-");
  try {
    await build({
      config: false,
      entry: { studio: path.join(import.meta.dirname, "studio-gpu-fixture.ts") },
      outDir,
      format: ["iife"],
      globalName: "studioSpec",
      platform: "browser",
      noExternal: ["three", "fflate"],
      silent: true,
    });
    const browser = await chromium.launch({
      args: ["--enable-unsafe-webgpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    });
    try {
      const page = await browser.newPage();
      await page.route("http://localhost/", (route) => route.fulfill({ body: "<html></html>" }));
      await page.goto("http://localhost/");
      await page.addScriptTag({ path: path.join(outDir, "studio.global.js") });
      const result = await page.evaluate(() => {
        const globals = globalThis as typeof globalThis & {
          runStudioGpuFixture(): Promise<{
            rgb: number[][];
            floorCenter: number;
            floorCorner: number;
            error: string | null;
            directional: { first: number; second: number; unshadowed: number };
            spotlight: { first: number; second: number; unshadowed: number };
          }>;
        };
        return globals.runStudioGpuFixture();
      });
      expect(result.error).toBeNull();
      expect(result.rgb).toEqual([
        [64, 128, 255],
        [255, 128, 64],
        [128, 128, 255],
      ]);
      expect(result.floorCorner).toBe(255);
      expect(result.floorCenter).toBeLessThan(160);
      for (const lamp of [result.directional, result.spotlight]) {
        expect(lamp.unshadowed).toBeGreaterThan(0);
        expect(lamp.first).toBe(lamp.second);
      }
      expect(result.spotlight.first / result.spotlight.unshadowed).toBeGreaterThan(0.95);
    } finally {
      await browser.close();
    }
  } finally {
    await rm(outDir, { force: true, recursive: true });
  }
}, 30_000);
