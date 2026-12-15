// PRD-987: `template-nonvisual` ran one job per shipped kit (37 jobs, ~55 machine-min of repeated
// checkout/install/playwright setup and ~697 min of queue wait). Kits are grouped into at most
// eight deterministic buckets so one job scaffolds, installs and checks several kits on one runner
// setup. Bucket membership is fixed on the full shipped inventory, so a kit's bucket id is the
// same in every plan and in every run: `template-nonvisual (3/8)` always means the same kits.
import { templateNames } from "../lib/repo-inventory.mjs";

export const MAX_TEMPLATE_BUCKETS = 8;
const TARGET_TEMPLATES_PER_BUCKET = 5;
// Setup cost of scaffolding/checking/parity one kit, on top of its scenario files. A kit missing
// from the table below counts as setup only.
const KIT_SETUP_WEIGHT = 4;
// Playtest files each shipped kit carried at 2026-12; only balances wall time across buckets and
// never decides what runs, so a stale entry costs seconds, not coverage.
const KIT_SCENARIO_WEIGHT = {
  shooter: 39,
  "platform-fighter": 31,
  starter: 27,
  collectathon: 24,
  rpg: 22,
  "survival-crafting": 22,
  platformer: 21,
  "survival-horror": 21,
  "car-combat": 19,
  "open-world": 19,
  racing: 19,
  adventure: 18,
  farming: 18,
  flight: 17,
  rain: 17,
  "tomb-explorer": 17,
  kart: 16,
  puzzle: 16,
  rhythm: 16,
  "board-party": 15,
  "arena-fighter": 14,
  metroidvania: 14,
  "turn-based-tactics": 14,
  "military-shooter": 13,
  "rail-shooter": 13,
  roguelike: 13,
  "tower-defense": 13,
  "action-rpg": 12,
  "planet-platformer": 12,
  "squad-commander": 12,
  stealth: 11,
  "portal-puzzle": 11,
  rts: 10,
  sailing: 9,
  minimal: 8,
  snow: 7,
  runner: 6,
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
