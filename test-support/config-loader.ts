import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";

/**
 * Gives a fixture project what a scaffolded one has to load its `threenative.config.ts`:
 * create-threenative (the loader the native bundlers call) and esbuild (its transpiler).
 */
export async function linkConfigLoader(project: string): Promise<void> {
  const scaffolder = path.resolve(import.meta.dirname, "../packages/create-threenative");
  await mkdir(path.join(project, "node_modules"), { recursive: true });
  await symlink(scaffolder, path.join(project, "node_modules/create-threenative"));
  await symlink(
    path.join(scaffolder, "node_modules/esbuild"),
    path.join(project, "node_modules/esbuild"),
  );
}
