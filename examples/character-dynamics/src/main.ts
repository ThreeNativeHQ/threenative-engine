import game from "./game.js";
import ragdoll from "./ragdoll.js";

const arm = new URLSearchParams(globalThis.location?.search ?? "").get("arm");
void (arm === "ragdoll" ? ragdoll : game).start();
