import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { PerspectiveCamera, Texture } from "three";
import DenoiseNode, { denoise } from "three/addons/tsl/display/DenoiseNode.js";
import { texture } from "three/tsl";
import { expect, it } from "vitest";

// r188's ray start and filter each darkened creases on `engine: "threejs"`; the engine's three patch keeps r187's.
const guides = {
  depth: texture(new Texture()),
  normal: texture(new Texture()),
  camera: new PerspectiveCamera(),
};
type Filter = { constructor: { name: string }; radius?: { value: number }; index?: object };

it("filters like three r187 when asked for the single pass", () => {
  const filter = denoise(texture(new Texture()), {
    ...guides,
    ...({ quality: "single" } as object),
  }) as Filter;
  expect(filter).not.toBeInstanceOf(DenoiseNode);
  expect(filter.radius?.value).toBe(5);
  expect(filter.index).toBeDefined();
});

it("leaves three r188's own filter to every other caller", () => {
  expect(denoise(texture(new Texture()), guides)).toBeInstanceOf(DenoiseNode);
});

const source = (name: string) =>
  readFile(fileURLToPath(import.meta.resolve(`three/addons/tsl/display/${name}.js`)), "utf8");

it("starts the SSGI rays at the surface, not up to a step behind it", async () => {
  // rand() answers in [0, 1): any offset outside it moves the start behind the surface.
  expect(/const initialRayStep = (.*?);/u.exec(await source("SSGINode"))?.[1]).toBe(
    "fract( noiseOffset.add( this._temporalOffset ) ).add( rand( uvNode.add( noiseJitterIdx ).mul( 2 ).sub( 1 ) ) )",
  );
});

it("starts the GTAO march one step from the surface", async () => {
  expect(/const t = (.*?)\.toConst/u.exec(await source("GTAONode"))?.[1]).toBe(
    "float( j ).add( 1.0 ).add( stepJitter ).mul( invSteps )",
  );
});
