import {writeFileSync} from "node:fs";
import {join} from "node:path";

// Keep the authored spectrum, cascade bands, radix-2 butterflies and height pass.
// The native host dispatches compute graphs and retires their storage directly.
const OCEAN_PHYSICS_STUB = `export interface IOceanPhysicsOptions { readonly enabled: boolean; }
class OceanRipplesStub { advance(_seconds: number): void {} recenter(_x: number, _z: number): void {} }
class OceanRippleMapStub { rippleAt(_xz: ReturnType<typeof vec2>) { return vec4(0, 0, 0, 0); } upload(): void {} dispose(): void {} }
export class OceanPhysics {
  readonly ripples = new OceanRipplesStub();
  readonly map = new OceanRippleMapStub();
  constructor(_options: IOceanPhysicsOptions, _surface: (x: number, z: number) => number | undefined) {
    throw new Error("TN_SCRIPTW_UNSUPPORTED: SpectralOcean physics is not in the Scriptw build yet.");
  }
  dispose(): void {}
}`;

export function stageOcean(out,source) {
  const fft=source("ocean/fft").map(s=>s.getText()).join("\n");
  writeFileSync(join(out,"fft.ts"),fft);
  const ocean=source("ocean/spectral").map(s=>s.getText()).join("\n")
    // Ocean physics (opt-in, physics.enabled) runs a CPU ripple field the Scriptw build does not
    // carry yet: the stub keeps the API the game reads and refuses the feature by name.
    .replace('import { type IOceanPhysicsOptions, OceanPhysics } from "./interaction.js";', OCEAN_PHYSICS_STUB)
    .replace('import type { IComputeDriven } from "../compute-driven.js";',"")
    .replace(" implements IComputeDriven","")
    .replace("!Array.isArray(options.cascades)", "!validCascades(options.cascades)")
    .replace('import type { IRendererLike } from "../renderer.js";','import type {KitRenderer as IRendererLike} from "./kit-runtime.js";')
    .replace('from "../random.js"', 'from "./random.js"')
    .replace('import { GPUReadback } from "../gpu-readback.js";','import { GPUReadback, dispatchPasses, releaseStorage } from "./gpu-readback.js";')
    .replace("renderer.compute(passes);","dispatchPasses(passes);")
    .replace("this.#readback?.request(renderer);","this.#readback?.request();")
    .replace(/state\.(\w+)\.value\.dispose\(\);/g,"releaseStorage(state.$1.value);")
    .replace("this.#heightField?.value.dispose();","if(this.#heightField)releaseStorage(this.#heightField.value);")
    .replace('this.addEventListener("removed", this.#onRemoved);',"")
    .replace('this.removeEventListener("removed", this.#onRemoved);',"")
    .replace("#onRemoved = (): void => this.detach();","");
  writeFileSync(join(out,"ocean.ts"),"function validCascades(c: readonly ISpectralOceanCascade[]):boolean{return Array.isArray(c); }\n"+ocean);
}
