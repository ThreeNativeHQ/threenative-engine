import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The four data kits. The allowlist also blocks path escape: a name reaches the disk only when it matches.
// The forest is a source kit: a game copies its whole folder from @threenative/terrain/starter/forest.
const KITS = ["alpine", "coastal", "desert", "tundra"];
const DEFAULT_TEMPLATES_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../templates",
);

// Checks each missing parent of the target, nearest first, and the first existing folder.
// The walk stops at that folder: links above it belong to the OS path itself (/tmp on macOS,
// /var), and the OS resolves them for every write anyway.
async function assertNoSymlinkAncestor(target: string): Promise<void> {
  let dir = path.dirname(path.resolve(target));
  for (;;) {
    const info = await lstat(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (info?.isSymbolicLink()) {
      throw new Error(
        `TN_TERRAIN_KIT_SYMLINK: A parent folder is a symlink: ${dir}. Choose a target path with real parent folders.`,
      );
    }
    if (info !== null) return;
    const parent = path.dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}

/**
 * Copies one packaged terrain kit into a new game-owned folder.
 * It checks the name, the packaged inputs and the target before it writes.
 */
export async function copyTerrainKit(
  kit: string,
  targetPath: string,
  templatesRoot = DEFAULT_TEMPLATES_ROOT,
): Promise<void> {
  const target = path.resolve(targetPath);
  if (!KITS.includes(kit)) {
    throw new Error(
      `TN_TERRAIN_KIT_NAME: "${kit}" is not a packaged terrain kit. Use one of: ${KITS.join(", ")}.`,
    );
  }
  const sourceDir = path.join(path.resolve(templatesRoot, "..", "template-assets", "terrain"), kit);
  const sourceStat = await lstat(sourceDir).catch(() => null);
  if (!sourceStat)
    throw new Error(
      `TN_TERRAIN_KIT_UNKNOWN: The packaged folder for "${kit}" is missing: ${sourceDir}.`,
    );
  if (!sourceStat.isDirectory()) {
    throw new Error(
      `TN_TERRAIN_KIT_SOURCE: The packaged folder is not a real directory: ${sourceDir}.`,
    );
  }

  // Read every file before the target exists. A symlink is not a regular file, so it fails here.
  const bytes = new Map<string, Buffer>();
  const walk = async (directory: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(directory)) {
      const source = path.join(directory, entry);
      const relative = prefix === "" ? entry : `${prefix}/${entry}`;
      const info = await lstat(source);
      if (info.isDirectory()) {
        await walk(source, relative);
        continue;
      }
      if (!info.isFile()) {
        throw new Error(
          `TN_TERRAIN_KIT_SOURCE: The packaged input is missing or not a regular file: ${source}.`,
        );
      }
      bytes.set(relative, await readFile(source));
    }
  };
  await walk(sourceDir, "");
  if (bytes.size === 0)
    throw new Error(
      `TN_TERRAIN_KIT_SOURCE: The packaged folder for "${kit}" is empty: ${sourceDir}.`,
    );

  const targetStat = await lstat(target).catch(() => null);
  if (targetStat?.isSymbolicLink()) {
    throw new Error(
      `TN_TERRAIN_KIT_SYMLINK: The target is a symlink. Choose a real folder: ${target}.`,
    );
  }
  if (targetStat)
    throw new Error(
      `TN_TERRAIN_KIT_EXISTS: The target already exists. Choose a new folder: ${target}.`,
    );

  // shortcut: the lstat checks are not race-proof. A parent can become a symlink after its check.
  // The packaged inputs are trusted, so this limit stays.
  // Add O_NOFOLLOW and a realpath walk if the roots become untrusted.
  await assertNoSymlinkAncestor(target);
  await mkdir(path.dirname(target), { recursive: true });
  await mkdir(target);
  for (const [file, data] of bytes) {
    const destination = path.join(target, file);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, data, { flag: "wx" });
  }
}
