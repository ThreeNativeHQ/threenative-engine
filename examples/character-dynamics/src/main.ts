import game from "./game.js";
import groom from "./groom-web.js";

// `?scene=groom` runs the layered hair-groom scene (PRD-1013); the default is the dynamics scene.
const scene = new URLSearchParams(globalThis.location?.search ?? "").get("scene");
void (scene === "groom" ? groom : game).start();
