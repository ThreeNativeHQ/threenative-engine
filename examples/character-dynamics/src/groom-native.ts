// Desktop entry for the layered hair-groom scene: the native hair build, which has no
// meshoptimizer WebAssembly, so the scene names TN_NATIVE_GAME_HAIR_BAKE and draws no LOD row.
import * as hair from "../../../packages/metahuman/src/hair/native.js";
import { createGroomGame } from "./groom.js";

export default createGroomGame(hair);
