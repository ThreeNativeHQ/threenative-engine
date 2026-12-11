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
const engine = defineBrowserClasses(registry, createWasmRuntime(await createTnAbi()));

export const { BoxGeometry, Mesh, MeshStandardMaterial, Scene } =
  engine.classes as unknown as typeof THREE;
