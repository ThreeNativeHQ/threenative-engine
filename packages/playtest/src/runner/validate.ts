/**
 * `threenative-playtest validate <scenario...>`: the scenario parser alone, so a schema mistake
 * costs milliseconds instead of a browser run. No display, browser, server or project check runs,
 * and this module must never import one (`bin.ts` loads it before Playwright).
 */
import { resolve } from "node:path";
import { requiredPlaytestCapabilities } from "../assertion-schema.js";
import { loadPlaytestScenario, PlaytestScenarioError } from "../scenario.js";

export interface IPlaytestValidation {
  error?: { code: string; fix?: string; message: string };
  pass: boolean;
  /** Bridge capabilities the scenario needs; a bridge missing one fails the handshake by name. */
  requiredCapabilities?: readonly string[];
  scenario: string;
}

export async function validateScenarios(paths: readonly string[], projectPath = process.cwd()): Promise<IPlaytestValidation[]> {
  const results: IPlaytestValidation[] = [];
  for (const path of paths) {
    try {
      const scenario = await loadPlaytestScenario(resolve(projectPath), path);
      results.push({ pass: true, requiredCapabilities: requiredPlaytestCapabilities(scenario), scenario: path });
    } catch (error) {
      if (!(error instanceof PlaytestScenarioError)) throw error;
      const fix = error.diagnostic.fix?.instruction ?? error.diagnostic.suggestion;
      results.push({
        error: { code: error.diagnostic.code, ...(fix === undefined ? {} : { fix }), message: error.diagnostic.message },
        pass: false,
        scenario: path,
      });
    }
  }
  return results;
}

/** Exit 0 when every scenario parses, 2 when one does not (it would never have reached assertions). */
export async function validateCommand(argv: readonly string[]): Promise<number> {
  const paths = argv.filter((argument) => argument !== "--scenario");
  if (paths.length === 0 || paths.some((path) => path.startsWith("--"))) {
    process.stderr.write("validate: name one or more scenario files, for example `threenative-playtest validate playtests/*.playtest.json`.\n");
    return 2;
  }
  const results = await validateScenarios(paths);
  const pass = results.every((result) => result.pass);
  process.stdout.write(`${JSON.stringify({ pass, scenarios: results }, null, 2)}\n`);
  return pass ? 0 : 2;
}
