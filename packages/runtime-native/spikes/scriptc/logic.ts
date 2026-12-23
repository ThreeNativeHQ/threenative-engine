// Headless game-logic benchmark: `logic-sim.ts` with no renderer. It runs unchanged on V8 and compiled by Scriptw.
// Argument: the agent count. stdout: the checksum. stderr: one JSON line with the median milliseconds of a tick and of
// each system.
import { LOGIC_SYSTEMS, LogicSim } from "./logic-sim.js";

const COUNT = Number(process.argv[2] ?? "1500");
const WARMUP = 300;
const TICKS = 900;

const sim = new LogicSim(COUNT);
const totals: number[] = [];
const systems: number[][] = LOGIC_SYSTEMS.map((): number[] => []);
for (let tick = 0; tick < WARMUP + TICKS; tick++) {
  let total = 0;
  for (let i = 0; i < LOGIC_SYSTEMS.length; i++) {
    const start = performance.now();
    sim.run(i);
    const spent = performance.now() - start;
    total += spent;
    if (tick >= WARMUP) systems[i].push(spent);
  }
  if (tick >= WARMUP) totals.push(total);
}
const at = (values: number[], share: number): number => {
  const sorted = values.slice().sort((a, b) => a - b);
  return (
    Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] * 10000) /
    10000
  );
};
console.log(`checksum ${sim.checksum()} agents ${COUNT}`);
const rows = LOGIC_SYSTEMS.map((name, i) => `"${name}":${at(systems[i], 0.5)}`).join(",");
console.error(
  `TN_LOGIC {"tickP50":${at(totals, 0.5)},"tickP95":${at(totals, 0.95)},"tickMax":${at(totals, 1)},"systems":{${rows}}}`,
);
