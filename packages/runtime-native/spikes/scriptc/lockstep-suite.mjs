// Run a game's playtest scenarios on its packaged Scriptw player, in lockstep (replay-lockstep.mjs).
//   node lockstep-suite.mjs <package dir> <game dir> <scenario.json...> [--skip movement,sceneNodes] [--web-ui]
// --skip names assertion kinds the native player cannot observe; each is reported as skipped.
// --web-ui accepts a package whose HUD runs in WebKit (not JS-free). Exit 1 when any scenario fails.
import { relative, resolve } from "node:path";
import { loadPlaytestScenario } from "@threenative/playtest";
import { runLockstep } from "./replay-lockstep.mjs";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const skip = (option("--skip") ?? "").split(",").filter(Boolean);
const positional = args.filter((arg, i) => !arg.startsWith("--") && args[i - 1] !== "--skip");
const [dir, game, ...files] = positional.map((path) => resolve(path));
if (!dir || !game || !files.length) throw new Error("usage: lockstep-suite.mjs <package dir> <game dir> <scenario.json...>");
let failed = 0;
for (const file of files) {
  const started = Date.now();
  const name = relative(game, file);
  try {
    const scenario = await loadPlaytestScenario(game, name);
    const run = await runLockstep({ dir, scenario, skip, jsFree: !flag("--web-ui"), env: { TN_PLAYER_VSYNC: "0" } });
    const bad = run.results.filter((check) => !check.pass);
    const skipped = run.results.filter((check) => check.skipped).map((check) => check.id);
    if (bad.length) failed++;
    console.log(`${bad.length ? "FAIL" : "PASS"} ${name} ${((Date.now() - started) / 1000).toFixed(0)}s checks=${run.results.length - skipped.length}${skipped.length ? ` skipped=${skipped.join(",")}` : ""}`);
    for (const check of bad) console.log(`  ✗ ${check.id} got ${JSON.stringify(check.got)}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name} ${String(error.message).split("\n")[0].slice(0, 300)}`);
  }
}
console.log(`TN_SCRIPTW_LOCKSTEP ${files.length - failed}/${files.length} passed`);
process.exit(failed ? 1 : 0);
