// PRD-961 Phase 3: Raycaster.params, AnimationMixer.time write, and
// Extrude/Shape/TubeGeometry.parameters plus TubeGeometry Frenet frames.

import { readFileSync } from "node:fs";
import path from "node:path";

import {
  ExtrudeGeometry as ThreeExtrudeGeometry,
  Raycaster as ThreeRaycaster,
  ShapeGeometry as ThreeShapeGeometry,
  TubeGeometry as ThreeTubeGeometry,
} from "three";
import { describe, expect, it } from "vitest";

import {
  type EngineValue,
  type IBrowserRuntime,
  type IEngineRef,
  type IRegistryDump,
  defineBrowserClasses,
  engineRef,
} from "../src/browser-backend.js";
import { loadCatalog } from "../src/catalog.js";
import { defineObjectSurface } from "../src/object-surface.js";

const REPO = process.cwd();
const registry = JSON.parse(
  readFileSync(path.join(REPO, "packages/three-native/api/native-registry.json"), "utf8"),
) as IRegistryDump;
const catalog = loadCatalog(REPO);

describe("PRD-961 Phase 3: Raycaster.params", () => {
  it("exposes three's params shape and forwards Line and Points threshold writes to the engine", () => {
    class BufferGeometry {}
    class FakeRaycaster {
      __lineThreshold = 1;
      __pointsThreshold = 1;
    }
    defineObjectSurface({
      bufferGeometry: BufferGeometry,
      geometries: [],
      materials: [],
      raycaster: FakeRaycaster,
    });
    const upstream = new ThreeRaycaster() as ThreeRaycaster & {
      params: Record<string, unknown>;
    };
    const caster = new FakeRaycaster() as FakeRaycaster & {
      params: {
        Mesh: Record<string, unknown>;
        Line: { threshold: number };
        LOD: Record<string, unknown>;
        Points: { threshold: number };
        Sprite: Record<string, unknown>;
      };
    };

    expect(Object.keys(caster.params)).toEqual(Object.keys(upstream.params));
    expect(caster.params).toEqual(upstream.params);
    expect(caster.params).toBe(caster.params);

    caster.params.Line.threshold = 0.25;
    expect(caster.__lineThreshold).toBe(0.25);
    expect(caster.params.Line.threshold).toBe(0.25);

    caster.params.Points.threshold = 0.5;
    expect(caster.__pointsThreshold).toBe(0.5);
    expect(caster.params.Points.threshold).toBe(0.5);

    // Replacing a sub-object or the whole params object keeps syncing threshold writes.
    caster.params.Line = { threshold: 0.75 };
    expect(caster.__lineThreshold).toBe(0.75);
    caster.params.Line.threshold = 0.1;
    expect(caster.__lineThreshold).toBe(0.1);

    caster.params = {
      Mesh: {},
      Line: { threshold: 2.5 },
      LOD: {},
      Points: { threshold: 3.5 },
      Sprite: {},
    };
    expect(caster.__lineThreshold).toBe(2.5);
    expect(caster.__pointsThreshold).toBe(3.5);
    caster.params.Points.threshold = 4;
    expect(caster.__pointsThreshold).toBe(4);
  });

  it("registers engine threshold bindings on Raycaster and routes Points.raycast to the engine", () => {
    expect(registry.classes.Raycaster?.getters).toContain("__lineThreshold");
    expect(registry.classes.Raycaster?.setters).toContain("__lineThreshold");
    expect(registry.classes.Raycaster?.getters).toContain("__pointsThreshold");
    expect(registry.classes.Raycaster?.setters).toContain("__pointsThreshold");

    const invoked: string[] = [];
    const types = new Map<string, number>();
    let next = 0;
    const runtime: IBrowserRuntime = {
      typeId(name) {
        if (!types.has(name)) types.set(name, types.size + 1);
        return types.get(name) as number;
      },
      construct: (name) => ({ key: `${name}:${++next}`, type: runtime.typeId(name) }),
      invoke(_self, method) {
        invoked.push(method);
        return [];
      },
      get: () => 0,
      set: () => undefined,
      release: () => undefined,
      setCallback: () => undefined,
    };
    const { classes } = defineBrowserClasses(registry, runtime, catalog);
    const Points = classes.Points as new () => {
      raycast(caster: unknown, hits: unknown[]): void;
    };
    const Raycaster = classes.Raycaster as new () => object;
    const points = new Points();
    const caster = new Raycaster();
    const hits: unknown[] = [];
    points.raycast(caster, hits);
    expect(invoked).toContain("__tnIntersectObject");
  });
});

describe("PRD-961 Phase 3: AnimationMixer.time write", () => {
  it("binds a setter for AnimationMixer.time and sends writes through the runtime", () => {
    expect(registry.classes.AnimationMixer?.setters).toContain("time");
    const writes: Array<{ property: string; value: EngineValue }> = [];
    const types = new Map<string, number>();
    let next = 0;
    const runtime: IBrowserRuntime = {
      typeId(name) {
        if (!types.has(name)) types.set(name, types.size + 1);
        return types.get(name) as number;
      },
      construct: (name) => ({ key: `${name}:${++next}`, type: runtime.typeId(name) }),
      invoke: () => null,
      get: () => 0,
      set(_self, property, value) {
        writes.push({ property, value });
      },
      release: () => undefined,
      setCallback: () => undefined,
    };
    const { classes } = defineBrowserClasses(registry, runtime, catalog);
    const Object3D = classes.Object3D as new () => object;
    const AnimationMixer = classes.AnimationMixer as new (root: object) => { time: number };
    const mixer = new AnimationMixer(new Object3D());
    mixer.time = 1.75;
    expect(writes).toContainEqual({ property: "time", value: 1.75 });
  });
});

describe("PRD-961 Phase 3: Extrude/Shape/TubeGeometry parameters and TubeGeometry frames", () => {
  it("registers member bindings for parameters and TubeGeometry frames", () => {
    expect(registry.classes.ShapeGeometry?.members).toContain("parameters");
    expect(registry.classes.ExtrudeGeometry?.members).toContain("parameters");
    expect(registry.classes.TubeGeometry?.members).toContain("parameters");
    expect(registry.classes.TubeGeometry?.members).toContain("tangents");
    expect(registry.classes.TubeGeometry?.members).toContain("normals");
    expect(registry.classes.TubeGeometry?.members).toContain("binormals");

    const types = new Map<string, number>();
    let next = 0;
    const ref = (name: string): IEngineRef => {
      if (!types.has(name)) types.set(name, types.size + 1);
      return { key: `${name}:${++next}`, type: types.get(name) as number };
    };
    const shapeRef = ref("Shape");
    const curveRef = ref("QuadraticBezierCurve3");
    const vRef = () => ref("Vector3");
    const runtime: IBrowserRuntime = {
      typeId(name) {
        if (!types.has(name)) types.set(name, types.size + 1);
        return types.get(name) as number;
      },
      construct: (name) => ref(name),
      invoke: () => null,
      get(self, property): EngineValue {
        const cls = self.key.split(":")[0];
        if (cls === "ShapeGeometry" && property === "parameters")
          return { shapes: shapeRef, curveSegments: 12 };
        if (cls === "ExtrudeGeometry" && property === "parameters")
          return { shapes: shapeRef, options: { depth: 2 } };
        if (cls === "TubeGeometry" && property === "parameters")
          return {
            path: curveRef,
            tubularSegments: 64,
            radius: 1,
            radialSegments: 8,
            closed: false,
          };
        if (
          cls === "TubeGeometry" &&
          (property === "tangents" || property === "normals" || property === "binormals")
        )
          return [vRef(), vRef()];
        return 0;
      },
      set: () => undefined,
      release: () => undefined,
      setCallback: () => undefined,
    };
    const { classes } = defineBrowserClasses(registry, runtime, catalog);
    const ShapeGeometry = classes.ShapeGeometry as new () => {
      parameters: Record<string, unknown>;
    };
    const ExtrudeGeometry = classes.ExtrudeGeometry as new () => {
      parameters: Record<string, unknown>;
    };
    const TubeGeometry = classes.TubeGeometry as new () => {
      parameters: Record<string, unknown>;
      tangents: unknown[];
      normals: unknown[];
      binormals: unknown[];
    };

    const shapeGeo = new ShapeGeometry();
    expect(Object.keys(shapeGeo.parameters)).toEqual(
      Object.keys(new ThreeShapeGeometry().parameters),
    );
    expect(engineRef(shapeGeo.parameters.shapes as object)).toEqual(shapeRef);

    const extrudeGeo = new ExtrudeGeometry();
    expect(Object.keys(extrudeGeo.parameters)).toEqual(
      Object.keys(new ThreeExtrudeGeometry().parameters),
    );
    expect(extrudeGeo.parameters.options).toEqual({ depth: 2 });

    const tubeGeo = new TubeGeometry();
    expect(Object.keys(tubeGeo.parameters)).toEqual(
      Object.keys(new ThreeTubeGeometry().parameters),
    );
    expect(engineRef(tubeGeo.parameters.path as object)).toEqual(curveRef);
    expect(tubeGeo.tangents).toHaveLength(2);
    expect(tubeGeo.normals).toHaveLength(2);
    expect(tubeGeo.binormals).toHaveLength(2);
  });
});
