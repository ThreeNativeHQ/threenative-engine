// Stage core spells against native particle buffers and TSL node handles.
// Use a keyed channel table because ReactionField allocates its arrays in a loop.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
export function stageSpells(out, source) {
  const dir = join(out, "spells");
  mkdirSync(dir, { recursive: true });
  const text = (file) =>
    source(file)
      .map((s) => s.getText())
      .join("\n");
  const modules = [
    "cast-pool",
    "mechanisms",
    "reaction-field",
    "spell-lights",
    "spell-world",
    "spell",
    "spells",
  ];
  for (const name of modules)
    writeFileSync(
      join(dir, `${name}.ts`),
      text(`spells/${name}`)
        .replace("../camera-shake.js", "player-shake")
        .replaceAll("Record<ReactionChannel, Float32Array>", "Record<string, Float32Array>")
        .replaceAll("camera: { readonly position: Vector3 }", 'camera: import("three").Camera')
        .replace("camera?: { position: Vector3 }", 'camera?: import("three").Camera')
        .replace("origin: at }", "origin: {x:at.x,y:at.y,z:at.z} }"),
    );
  writeFileSync(
    join(dir, "index.ts"),
    'export {CastPool} from "./cast-pool.js";\nexport {SpellWorld} from "./spell-world.js";\nexport {createFireball} from "./spells.js";',
  );
  writeFileSync(
    join(out, "particle-kinds.ts"),
    text("particle-kinds")
      .replace("three/src/nodes/Nodes.js", "three/webgpu")
      .replace(/\bNode<"[^"]+">/g, 'import("three").TslNode'),
  );
}
