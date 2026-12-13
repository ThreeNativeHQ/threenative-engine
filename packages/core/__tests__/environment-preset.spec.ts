import {
  BoxGeometry,
  Color,
  DataTexture,
  DirectionalLight,
  Fog,
  FogExp2,
  HemisphereLight,
  PerspectiveCamera,
  Scene,
} from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyEnvironment, applyTriplanarUvs } from "../src/index.js";
import type { IRendererLike } from "../src/renderer.js";

function renderer() {
  const raw = { toneMappingExposure: 1, shadowMap: { enabled: false, type: 1 } };
  const stages: (readonly string[] | undefined)[] = [];
  const target = {
    kind: "webgpu",
    raw,
    get shadowMap() {
      return raw.shadowMap;
    },
    createRenderChain(options: { request?: { stages?: readonly string[] } }) {
      stages.push(options.request?.stages);
      return { applied: { stages: [], dropped: [] }, dispose() {} };
    },
  } as unknown as IRendererLike;
  return { raw, stages, target };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("applyEnvironment (PRD-973)", () => {
  it("sets the sky, fog, lights, IBL and exposure from the game's values, and nothing else", () => {
    const scene = new Scene();
    const { raw, target } = renderer();
    const sky = new DataTexture();
    const ibl = new DataTexture();
    const env = applyEnvironment(scene, target, {
      background: sky,
      backgroundIntensity: 0.8,
      environment: ibl,
      environmentIntensity: 0.6,
      fog: { color: "#8fa3b8", density: 0.012 },
      sun: {
        color: 0xfff1d6,
        intensity: 3,
        position: { x: 30, y: 50, z: 10 },
        castShadow: true,
        shadowMapSize: 2048,
      },
      hemisphere: { skyColor: "skyblue", groundColor: new Color(0.2, 0.15, 0.1), intensity: 0.4 },
      exposure: 0.9,
    });
    expect(scene.background).toBe(sky);
    expect(scene.backgroundIntensity).toBe(0.8);
    expect(scene.environment).toBe(ibl);
    expect(scene.environmentIntensity).toBe(0.6);
    expect(scene.fog).toBeInstanceOf(FogExp2);
    expect((scene.fog as FogExp2).density).toBe(0.012);
    expect((scene.fog as FogExp2).color.getHexString()).toBe(new Color("#8fa3b8").getHexString());
    expect(env.sun).toBeInstanceOf(DirectionalLight);
    expect(env.sun?.intensity).toBe(3);
    expect(env.sun?.castShadow).toBe(true);
    expect(env.sun?.shadow.mapSize.x).toBe(2048);
    expect(env.sun?.parent).toBe(scene);
    expect(env.hemisphere).toBeInstanceOf(HemisphereLight);
    expect(env.hemisphere?.groundColor.toArray()).toEqual(new Color(0.2, 0.15, 0.1).toArray());
    expect(raw.shadowMap.enabled).toBe(true);
    expect(raw.toneMappingExposure).toBe(0.9);
  });

  it("leaves every part the config does not name exactly as it was", () => {
    const scene = new Scene();
    const fog = new Fog(0x000000, 1, 2);
    scene.fog = fog;
    scene.background = new Color(0x123456);
    const { raw, target } = renderer();
    applyEnvironment(scene, target, { hemisphere: { skyColor: 1, groundColor: 0, intensity: 1 } });
    expect(scene.fog).toBe(fog);
    expect((scene.background as Color).getHex()).toBe(0x123456);
    expect(raw.toneMappingExposure).toBe(1);
    expect(raw.shadowMap.enabled).toBe(false);
  });

  it("takes linear fog and a colour background", () => {
    const scene = new Scene();
    applyEnvironment(scene, renderer().target, {
      background: "#202830",
      fog: { color: 0x202830, near: 10, far: 200 },
    });
    expect((scene.background as Color).getHexString()).toBe("202830");
    expect(scene.fog).toBeInstanceOf(Fog);
    expect((scene.fog as Fog).far).toBe(200);
  });

  it("restores the scene on dispose, and replaces an earlier environment instead of stacking on it", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const scene = new Scene();
    const { raw, target } = renderer();
    const config = {
      background: "#ffffff",
      fog: { color: 0xffffff, density: 0.02 },
      sun: { color: 0xffffff, intensity: 2, position: { x: 0, y: 10, z: 0 }, castShadow: true },
      exposure: 2,
    } as const;
    const first = applyEnvironment(scene, target, config);
    const second = applyEnvironment(scene, target, config);
    expect(
      info.mock.calls.some(([line]) => String(line).startsWith("TN_ENVIRONMENT_REPLACED")),
    ).toBe(true);
    expect(first.sun?.parent).toBeNull();
    expect(scene.children.filter((child) => child instanceof DirectionalLight)).toHaveLength(1);
    second.dispose();
    expect(scene.children).toHaveLength(0);
    expect(scene.background).toBeNull();
    expect(scene.fog).toBeNull();
    expect(raw.toneMappingExposure).toBe(1);
    expect(raw.shadowMap.enabled).toBe(false);
  });

  it("builds the post chain through WorldEnvironment with the game's options", () => {
    const scene = new Scene();
    const { stages, target } = renderer();
    const env = applyEnvironment(scene, target, {
      world: {
        camera: new PerspectiveCamera(),
        options: { bloomEnabled: false, autoExposureEnabled: false, exposure: 0.7 },
      },
    });
    expect(env.world).toBeDefined();
    expect(stages).toHaveLength(1);
    expect(stages[0]).not.toContain("bloom");
  });

  it("fails closed on a bad value before it touches the scene", () => {
    const scene = new Scene();
    const { target } = renderer();
    expect(() =>
      applyEnvironment(scene, target, {
        fog: { color: 0, density: 0.01 },
        sun: { color: 0, intensity: Number.NaN, position: { x: 0, y: 1, z: 0 } },
      }),
    ).toThrow("applyEnvironment sun.intensity must be a finite number >= 0.");
    expect(scene.fog).toBeNull();
    expect(() => applyEnvironment(scene, target, { fog: { color: 0, near: 5, far: 5 } })).toThrow(
      "fog.far must be greater than fog.near",
    );
    expect(() =>
      applyEnvironment(scene, target, { exposure: 1, world: { camera: new PerspectiveCamera() } }),
    ).toThrow("applyEnvironment takes exposure once");
  });
});

describe("applyTriplanarUvs (PRD-973)", () => {
  it("projects each face onto the axes it does not face, so a tall wall keeps the top's texel density", () => {
    // A 1 m x 10 m x 1 m pillar: planar top-down UVs would smear the whole 10 m wall into one texel row.
    const geometry = applyTriplanarUvs(new BoxGeometry(1, 10, 1), 0.5);
    const uv = geometry.getAttribute("uv");
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    let wallSpan = 0;
    for (let index = 0; index < position.count; index += 1) {
      if (Math.abs(normal.getX(index)) > 0.9) {
        expect(uv.getX(index)).toBeCloseTo(position.getZ(index) * 0.5);
        expect(uv.getY(index)).toBeCloseTo(position.getY(index) * 0.5);
        wallSpan = Math.max(wallSpan, Math.abs(uv.getY(index)));
      } else if (Math.abs(normal.getY(index)) > 0.9) {
        expect(uv.getX(index)).toBeCloseTo(position.getX(index) * 0.5);
        expect(uv.getY(index)).toBeCloseTo(position.getZ(index) * 0.5);
      } else {
        expect(uv.getX(index)).toBeCloseTo(position.getX(index) * 0.5);
        expect(uv.getY(index)).toBeCloseTo(position.getY(index) * 0.5);
      }
    }
    // Half the 10 m height at 0.5 UV per metre: 2.5 UV units up the wall, not squeezed into one.
    expect(wallSpan).toBeCloseTo(2.5);
  });

  it("computes normals a geometry lacks, and rejects a non-positive scale", () => {
    const geometry = new BoxGeometry(1, 1, 1);
    geometry.deleteAttribute("normal");
    applyTriplanarUvs(geometry);
    expect(geometry.getAttribute("normal")).toBeDefined();
    expect(() => applyTriplanarUvs(geometry, 0)).toThrow("applyTriplanarUvs scale");
  });
});
