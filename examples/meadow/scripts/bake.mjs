// Bakes the five plants into public/plants. GLBs stay out of git: the same ones are in the shared
// asset library under their `meadow-` ids.
import { rename } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { bakeMeadowPlant, environmentElements } from "@threenative/procedural-environment";

const out = fileURLToPath(new URL("../public/plants/", import.meta.url));
for (const { id } of environmentElements({ kind: "meadow" })) {
  const [baked] = await bakeMeadowPlant({ module: id, out });
  await rename(baked.path, `${out}${id}.glb`);
  console.info(`${id}: ${baked.triangles} triangles`);
}
