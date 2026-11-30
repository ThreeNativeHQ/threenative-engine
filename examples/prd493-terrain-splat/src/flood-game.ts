/**
 * The native entry for PRD-948's dam break: the player has no query string to pick a scene, so
 * `bundle-native-engine.mjs --entry src/flood-game.ts` bundles this game instead of `src/game.ts`.
 */
import { terrainGame } from "./game.js";

export default terrainGame(true);
