/**
 * PRD-1001: what a player downloads for a Linux desktop package. Sums the regular files of the
 * runnable output once, by relative path, split into the player (host executable, its libraries and
 * the top-level launcher), the assets (`native/`) and the game (everything else the build wrote).
 *
 *   pnpm exec tsx scripts/package-footprint.ts <dist-native/<game>>
 *
 * The CLI also walks the directory with `find` and fails when the two totals differ.
 */
import { execFileSync } from "node:child_process";
import { lstatSync, readdirSync } from "node:fs";
import path from "node:path";

export interface IPackageFootprint {
  readonly assets: number;
  readonly files: number;
  readonly game: number;
  readonly player: number;
  readonly total: number;
}

const isPlayer = (relative: string): boolean => {
  if (relative.includes("/")) return false;
  const name = path.basename(relative);
  return name.startsWith("tn-native-engine-player") || name.includes(".so") || !name.includes(".");
};

export function packageFootprint(dir: string): IPackageFootprint {
  let stat: ReturnType<typeof lstatSync> | undefined;
  try {
    stat = lstatSync(dir);
  } catch {}
  if (!stat?.isDirectory()) throw new Error(`TN_FOOTPRINT_DIR: ${dir} is not a directory.`);
  const sums = { assets: 0, files: 0, game: 0, player: 0 };
  let hostSeen = false;
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) {
        const relative = path.relative(dir, file).split(path.sep).join("/");
        const size = lstatSync(file).size;
        sums.files += 1;
        if (relative.startsWith("native/")) sums.assets += size;
        else if (isPlayer(relative)) {
          sums.player += size;
          hostSeen ||= entry.name.startsWith("tn-native-engine-player");
        } else sums.game += size;
      }
    }
  };
  walk(dir);
  if (!hostSeen)
    throw new Error(`TN_FOOTPRINT_PLAYER: ${dir} has no tn-native-engine-player executable.`);
  return { ...sums, total: sums.player + sums.game + sums.assets };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2];
  if (dir === undefined) throw new Error("TN_FOOTPRINT_ARGS: pass the runnable package directory.");
  const result = packageFootprint(dir);
  const independent = execFileSync("find", [dir, "-type", "f", "-printf", "%s\n"], {
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean)
    .reduce((sum, line) => sum + Number(line), 0);
  if (independent !== result.total)
    throw new Error(
      `TN_FOOTPRINT_RECONCILE: find sums ${independent} bytes, the walk ${result.total}.`,
    );
  process.stdout.write(`${JSON.stringify({ ...result, independentFindTotal: independent })}\n`);
}
