// PRD-974 AC-6, arm "bridge": what `three` becomes under engine: "threenative" on the web, the browser-JS back end
// over the engine's Wasm ABI module (TN_ABI_MODULE), so game.ts runs unchanged through today's JS bridge.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import type * as THREE from "three";

import {
  type IRegistryDump,
  type TnAbiModule,
  createWasmRuntime,
  defineBrowserClasses,
  engineRef,
} from "../../../three-native/src/browser-backend.js";

const modulePath = process.env.TN_ABI_MODULE;
if (modulePath === undefined)
  throw new Error("TN_ABI_MODULE must name tn-native-engine-abi-module.js");
const createTnAbi = createRequire(import.meta.url)(
  path.resolve(modulePath),
) as () => Promise<TnAbiModule>;
const registry = JSON.parse(
  readFileSync(
    path.join(import.meta.dirname, "../../../three-native/api/native-registry.json"),
    "utf8",
  ),
) as IRegistryDump;
const abi = (await createTnAbi()) as TnAbiModule & {
  _tn_memory(handle: number, field: number, size: number): number;
  _tn_memory_changed(handle: number, field: number): void;
};
const engine = defineBrowserClasses(registry, createWasmRuntime(abi));

export const { BoxGeometry, MeshStandardMaterial, Scene } =
  engine.classes as unknown as typeof THREE;

// Control for compiler cost. Only implement the lanes game.ts touches. Each view keeps
// its owner alive, and fetches the current heap on every access in case Wasm grew.
import { packedRef } from "../../../three-native/src/browser-abi-types.js";
class Position {
  constructor(
    readonly owner: object,
    readonly at: number,
  ) {}
  get x() {
    return abi.HEAPF64[this.at];
  }
  get z() {
    return abi.HEAPF64[this.at + 2];
  }
  set(x: number, y: number, z: number) {
    const values = abi.HEAPF64;
    values[this.at] = x;
    values[this.at + 1] = y;
    values[this.at + 2] = z;
    return this;
  }
}
class Rotation {
  constructor(
    readonly owner: object,
    readonly at: number,
    readonly handle: number,
  ) {}
  get y() {
    return abi.HEAPF64[this.at + 1];
  }
  set y(value: number) {
    abi.HEAPF64[this.at + 1] = value;
    abi._tn_memory_changed(this.handle, 1);
  }
}
const release = new FinalizationRegistry<number>((handle) => abi._free(handle));
const Base = engine.classes.Mesh as typeof THREE.Mesh;
class DirectMesh extends Base {
  constructor(...args: ConstructorParameters<typeof Base>) {
    super(...args);
    const ref = engineRef(this);
    if (!ref) throw new Error("missing engine handle");
    const { w0, w1, w2 } = packedRef(ref);
    const handle = abi._malloc(24);
    if (!handle) throw new Error("cannot allocate handle");
    release.register(this, handle);
    new Uint32Array(abi.HEAPU8.buffer, handle, 3).set([w0, w1, w2]);
    const view = (field: number, length: number) => {
      const ptr = abi._tn_memory(handle, field, handle + 16);
      if (
        !ptr ||
        new DataView(abi.HEAPU8.buffer).getBigUint64(handle + 16, true) !== BigInt(length)
      )
        throw new Error("invalid transform lease");
      return ptr / 8;
    };
    Object.defineProperties(this, {
      position: { value: new Position(this, view(0, 24)) },
      rotation: { value: new Rotation(this, view(1, 28), handle) },
    });
  }
}
export const Mesh = process.env.TN_SPIKE_DIRECT === "1" ? DirectMesh : Base;
