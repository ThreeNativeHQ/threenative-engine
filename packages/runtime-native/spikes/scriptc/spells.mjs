// Stage core spells against native particle buffers and TSL node handles.
// Use a keyed channel table because ReactionField allocates its arrays in a loop.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
        .replace("camera?: { position: Vector3 }", 'camera?: import("three").Camera'),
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

// PRD-1003: `@threenative/core/vfx` recipes are particle data over GPUParticles3D. Stage the recipes,
// their particle builder and the donor table; the portal ribbon field (a compute pass) stays out.
export function stageVfx(out, packages) {
  const dir = join(out, "vfx");
  mkdirSync(dir, { recursive: true });
  const vfx = join(packages, "core/src/vfx");
  for (const name of ["particles", "presets"])
    writeFileSync(
      join(dir, `${name}.ts`),
      // The particle-kinds rewrite: Scriptw binds one TSL node type, not core's swizzle generics.
      readFileSync(join(vfx, `${name}.ts`), "utf8").replace(/\bNode<"[^"]+">/g, 'import("three").TslNode'),
    );
  const index = readFileSync(join(vfx, "index.ts"), "utf8")
    .replace(/^export \{ RibbonField \} from "\.\/portal\.js";\n/mu, "")
    .replace(/^export (?:type )?\{ (?:createPortalVortex|IPortalVortex) \} from "\.\/portal\.js";\n/gmu, "");
  if (index.includes("portal.js")) throw new Error("TN_SCRIPTW_VFX_STAGE: portal export left in vfx/index.ts");
  writeFileSync(join(dir, "index.ts"), index);
}
