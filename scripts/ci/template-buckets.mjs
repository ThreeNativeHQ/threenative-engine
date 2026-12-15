// PRD-987: `template-nonvisual` ran one job per shipped kit (37 jobs, ~55 machine-min of repeated
// checkout/install/playwright setup and ~697 min of queue wait). Kits are grouped into at most
// eight deterministic buckets so one job scaffolds, installs and checks several kits on one runner
// setup. Bucket membership is fixed on the full shipped inventory, so a kit's bucket id is the
// same in every plan and in every run: `template-nonvisual (3/8)` always means the same kits.
import { templateNames } from "../lib/repo-inventory.mjs";

export const MAX_TEMPLATE_BUCKETS = 8;
const TARGET_TEMPLATES_PER_BUCKET = 5;
// Setup cost of scaffolding/checking/parity one kit, plus its share of the bucket's shared setup.
// Measured across the 2026-12 template boards: parity is ~50-60 s per kit and checkout/install/
// scaffold/check ~90 s per bucket, so 80 s per kit balances the per-kit overhead against the
// scenario wall time below.
const KIT_SETUP_WEIGHT = 80;
// Measured nonvisual scenario wall seconds per kit at the batch pool's four concurrent contexts
// (sum of each scenario's `totalMs` / 4, from the 2026-12 template boards: run 49646963767 and the
// preceding board). Counting scenario files under-weighted a few heavy kits (shooter/farming/
// collectathon held 10-20 min each while light kits held 1-3 min) and left 25-33 minute buckets.
// This only balances wall time across buckets and never decides what runs, so a stale entry costs
// seconds, not coverage.
const KIT_SCENARIO_WEIGHT = {
  shooter: 607,
  farming: 484,
  collectathon: 476,
  "platform-fighter": 402,
  flight: 305,
  rhythm: 291,
  "open-world": 289,
  "survival-crafting": 288,
  "survival-horror": 277,
  rpg: 275,
  "car-combat": 236,
  racing: 210,
  "board-party": 201,
  metroidvania: 195,
  "turn-based-tactics": 191,
  "tomb-explorer": 190,
  platformer: 189,
  kart: 182,
  adventure: 175,
  "arena-fighter": 168,
  "military-shooter": 163,
  "squad-commander": 145,
  rts: 124,
  stealth: 123,
  puzzle: 118,
  "action-rpg": 117,
  "planet-platformer": 110,
  "tower-defense": 83,
  "portal-puzzle": 76,
  "rail-shooter": 73,
  roguelike: 66,
  runner: 33,
  rain: 31,
  minimal: 23,
  snow: 18,
  sailing: 14,
  starter: 10,
};

function templateWeight(template) {
  return KIT_SETUP_WEIGHT + (KIT_SCENARIO_WEIGHT[template] ?? 0);
}

function buildMembership(templates) {
  const count = Math.min(
    MAX_TEMPLATE_BUCKETS,
    Math.max(1, Math.ceil(templates.length / TARGET_TEMPLATES_PER_BUCKET)),
  );
  const ordered = templates
    .map((template) => ({ template, weight: templateWeight(template) }))
    .sort(
      (left, right) =>
        right.weight - left.weight || left.template.localeCompare(right.template, "en"),
    );
  const buckets = Array.from({ length: count }, () => ({ weight: 0, templates: [] }));
  for (const entry of ordered) {
    let target = 0;
    for (let index = 1; index < count; index += 1) {
      const candidate = buckets[index];
      const best = buckets[target];
      if (candidate === undefined || best === undefined) continue;
      if (candidate.weight < best.weight) target = index;
    }
    const bucket = buckets[target];
    if (bucket === undefined) throw new Error("TN_TEMPLATE_BUCKETS_EMPTY");
    bucket.templates.push(entry.template);
    bucket.weight += entry.weight;
  }
  const membership = new Map();
  const include = [];
  for (const [index, bucket] of buckets.entries()) {
    const id = `${index + 1}/${count}`;
    const members = [...bucket.templates].sort();
    for (const template of members) membership.set(template, id);
    include.push({ bucket: id, templates: members });
  }
  return { membership, include };
}

let cached;
function section() {
  cached ??= buildMembership(templateNames());
  return cached;
}

/** The bucket id a kit belongs to; fixed for the shipped inventory. */
export function templateBucketId(template) {
  const id = section().membership.get(template);
  if (id === undefined) throw new Error(`TN_TEMPLATE_BUCKET_UNKNOWN: ${template}`);
  return id;
}

/** The Actions job name a kit's results live in. */
export function templateBucketJobName(template) {
  return `template-nonvisual (${templateBucketId(template)})`;
}

/** Every bucket id of the shipped inventory, in matrix order. */
export function templateBucketInventory() {
  return section().include.map((entry) => entry.bucket);
}

/** The bucket ids whose kits need the GPU runner (racing, rain). */
export function gpuTemplateBucketInventory() {
  return section()
    .include.filter((entry) => entry.templates.some((name) => name === "racing" || name === "rain"))
    .map((entry) => entry.bucket);
}

/**
 * The GitHub matrix for the kits a plan owes: only the buckets those kits occupy, each with the
 * owed kits in it. `bucket` keeps the fixed inventory ids so carry results across runs line up.
 */
export function templateBucketsFor(templates) {
  const owed = new Set(templates);
  const include = section()
    .include.map((entry) => ({
      bucket: entry.bucket,
      // Artifact names reject `/`; keep the job-name bucket id and give uploads a safe sibling.
      artifact: entry.bucket.replace("/", "-"),
      templates: entry.templates.filter((template) => owed.has(template)),
    }))
    .filter((entry) => entry.templates.length > 0);
  return { bucket: include.map((entry) => entry.bucket), include };
}
