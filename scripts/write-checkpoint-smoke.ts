import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  CHECKPOINT_SMOKE_FILE,
  checkpointSmokeScenario,
} from "../packages/playtest/src/kit-contract.js";
import { loadKitContract } from "./kit-contract.js";

/**
 * Writes each kit's `playtests/checkpoint-smoke.playtest.json` from its kit contract entry and names
 * it in the kit's `kit.json` (PRD-958). `--check` writes nothing and exits 1 on any drift.
 *
 *   tsx scripts/write-checkpoint-smoke.ts [--check]
 */
const TEMPLATES = path.resolve(import.meta.dirname, "../packages/create-threenative/templates");

export async function checkpointSmokeDrift(write: boolean): Promise<string[]> {
  const drift: string[] = [];
  for (const [kit, entry] of Object.entries(await loadKitContract())) {
    const file = path.join(TEMPLATES, kit, CHECKPOINT_SMOKE_FILE);
    const scenario = JSON.stringify(checkpointSmokeScenario(kit, entry));
    // Compared as data: Biome owns the bytes (it inlines short arrays), so a byte compare would drift.
    const current = await readFile(file, "utf8").then(
      (text) => JSON.stringify(JSON.parse(text)),
      () => "",
    );
    if (current !== scenario) {
      drift.push(path.relative(TEMPLATES, file));
      if (write) await writeFile(file, scenario);
    }
    const manifestFile = path.join(TEMPLATES, kit, "kit.json");
    const manifest = JSON.parse(await readFile(manifestFile, "utf8")) as Record<string, unknown>;
    if (manifest.checkpointSmoke !== CHECKPOINT_SMOKE_FILE) {
      drift.push(path.relative(TEMPLATES, manifestFile));
      if (write)
        await writeFile(
          manifestFile,
          JSON.stringify({ ...manifest, checkpointSmoke: CHECKPOINT_SMOKE_FILE }),
        );
    }
  }
  if (write && drift.length > 0)
    execFileSync(
      "pnpm",
      ["exec", "biome", "format", "--write", ...drift.map((file) => path.join(TEMPLATES, file))],
      { stdio: "inherit" },
    );
  return drift;
}

if (process.argv[1]?.endsWith("write-checkpoint-smoke.ts")) {
  const check = process.argv.includes("--check");
  const drift = await checkpointSmokeDrift(!check);
  process.stdout.write(
    drift.length === 0
      ? "checkpoint-smoke: every kit is current\n"
      : `${check ? "drift" : "wrote"}: ${drift.join(", ")}\n`,
  );
  if (check && drift.length > 0) process.exitCode = 1;
}
