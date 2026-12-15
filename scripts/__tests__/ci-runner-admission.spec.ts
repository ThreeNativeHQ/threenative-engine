import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";

const {
  ADMISSION_INVENTORY,
  ADMISSION_NAMESPACES,
  admissionPlan,
  canonicalInstanceId,
  integrationJobLanes,
  parseAdmissionPlan,
  selectInstances,
  validateAdmissionPlan,
} = await import(new URL("../ci-runner-admission.mjs", import.meta.url).href);

const { gpuTemplateBucketInventory, templateBucketInventory } = await import(
  new URL("../ci/template-buckets.mjs", import.meta.url).href
);
const bucketIds = templateBucketInventory();
const gpuBuckets = gpuTemplateBucketInventory();

const here = (namespace: string) =>
  ADMISSION_INVENTORY.filter((id: string) => id.startsWith(`${namespace}:`));

const selected = [
  "ci:test-unit:1/4",
  "native:desktop-parity",
  "integration:csg",
  `ci:template-nonvisual:${gpuBuckets[0]}`,
  "ci:typecheck",
];

it("lists the 80 eligible HEAVY instances as 63 ci + 13 integration + 4 native", () => {
  expect(ADMISSION_NAMESPACES).toEqual(["ci", "integration", "native"]);
  expect(ADMISSION_INVENTORY).toHaveLength(80);
  expect(here("ci")).toHaveLength(63);
  expect(here("integration")).toHaveLength(13);
  expect(here("native")).toHaveLength(4);
  expect(new Set(ADMISSION_INVENTORY).size).toBe(80);
});

it("counts each matrix leg as its own instance", () => {
  for (const leg of ["1/4", "2/4", "3/4", "4/4"])
    expect(ADMISSION_INVENTORY).toContain(`ci:test-unit:${leg}`);
  for (const leg of ["starter", "platformer"])
    expect(ADMISSION_INVENTORY).toContain(`ci:golden-path-template:${leg}`);
  for (const bucket of bucketIds)
    expect(ADMISSION_INVENTORY).toContain(`ci:template-nonvisual:${bucket}`);
  expect(ADMISSION_INVENTORY).toContain("ci:template-engine-cost:racing");
  expect(ADMISSION_INVENTORY).toContain("native:starter-linux:linux-x64");
});

it("builds well-formed canonical ids and rejects the malformed ones", () => {
  expect(canonicalInstanceId("ci", "typecheck")).toBe("ci:typecheck");
  expect(canonicalInstanceId("ci", "test-unit", "2/4")).toBe("ci:test-unit:2/4");
  expect(ADMISSION_INVENTORY).toContain(
    canonicalInstanceId("native", "starter-linux", "linux-x64"),
  );
  expect(() => canonicalInstanceId("ci", "test-unit")).toThrow(/LEG_REQUIRED/u);
  expect(() => canonicalInstanceId("ci", "nope")).toThrow(/UNKNOWN_JOB/u);
  expect(() => canonicalInstanceId("ci", "test-unit", "9/9")).toThrow(/UNKNOWN_LEG/u);
});

it("admits at most the published slots, in the caller's order, across every workflow", () => {
  expect(admissionPlan(selected, 3)).toEqual([
    "ci:test-unit:1/4",
    "native:desktop-parity",
    "integration:csg",
  ]);
  expect(admissionPlan(selected, 1)).toEqual(["ci:test-unit:1/4"]);
});

it("keeps GPU-designated instances out of CPU slots only when a GPU runner is configured", () => {
  const selected = [
    "ci:test-unit:1/4",
    "ci:benchmark",
    `ci:template-nonvisual:${gpuBuckets[0]}`,
    "ci:strata",
    "ci:typecheck",
  ];
  expect(admissionPlan(selected, 3, { gpuRunner: "tn-gpu" })).toEqual([
    "ci:test-unit:1/4",
    "ci:typecheck",
  ]);
  expect(admissionPlan(selected, 3)).toEqual(selected.slice(0, 3));
});

// The workflow is the authority on which legs take the GPU label; a leg it sends there must not
// also spend a shared CPU slot, or rain's leg idles one slot and pushes another job to a hosted
// runner.
it("keeps every template-nonvisual leg the workflow routes to the GPU runner out of CPU slots", async () => {
  const workflow = await readFile(
    new URL("../../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  const job = workflow.slice(workflow.indexOf("\n  template-nonvisual:"));
  const runsOn = job.slice(job.indexOf("\n    runs-on:")).split("\n")[1];
  if (runsOn === undefined) throw new Error("template-nonvisual has no runs-on line in ci.yml");
  const gpuTemplates = [...runsOn.matchAll(/contains\(matrix\.templates, '([^']+)'\)/gu)].map(
    (m) => m[1],
  );
  expect(gpuTemplates).toContain("racing");
  expect(gpuTemplates).toContain("rain");
  expect(gpuBuckets.length).toBeGreaterThan(0);
  for (const bucket of gpuBuckets)
    expect(
      admissionPlan([`ci:template-nonvisual:${bucket}`, "ci:typecheck"], 5, {
        gpuRunner: "tn-gpu",
      }),
    ).toEqual(["ci:typecheck"]);
});

it("keeps GPU-designated instances hosted for forks even when both runner labels exist", () => {
  expect(admissionPlan(selected, 5, { fork: true, gpuRunner: "tn-gpu" })).toEqual([]);
});

it("treats zero capacity, a missing count or an absent runner as hosted", () => {
  expect(admissionPlan(selected, 0)).toEqual([]);
  expect(admissionPlan(selected, undefined)).toEqual([]);
  expect(admissionPlan(selected, null)).toEqual([]);
  expect(admissionPlan(selected, "")).toEqual([]);
});

it("never routes a fork locally, even with free slots", () => {
  expect(admissionPlan(selected, 4, { fork: true })).toEqual([]);
});

it("returns every selected instance when capacity exceeds the population", () => {
  expect(admissionPlan(selected, 99)).toEqual(selected);
});

it("admits only the caller-selected instances, never the wider inventory", () => {
  const admitted = admissionPlan(["ci:typecheck"], 99);
  expect(admitted).toEqual(["ci:typecheck"]);
  expect(admitted).not.toContain("ci:test-unit:1/4");
});

it.each(["abc", "-1", "1.5", "2x", 1.5, -1])(
  "fails closed on a malformed nonempty count %p",
  (slots) => {
    expect(() => admissionPlan(selected, slots)).toThrow(/INVALID_SLOTS/u);
  },
);

it("fails closed on a count that parses past the safe integer range", () => {
  expect(() => admissionPlan(selected, "999999999999999999999999")).toThrow(/INVALID_SLOTS/u);
  expect(() => admissionPlan(selected, Number.MAX_SAFE_INTEGER + 2)).toThrow(/INVALID_SLOTS/u);
  expect(() => admissionPlan(selected, Number.POSITIVE_INFINITY)).toThrow(/INVALID_SLOTS/u);
  expect(admissionPlan(selected, String(Number.MAX_SAFE_INTEGER))).toEqual(selected);
});

it.each([3, "3"])("accepts the nonnegative integer count %p", (slots) => {
  expect(admissionPlan(selected, slots)).toHaveLength(3);
});

it("selects only the plan-required instances, in the inventory's CPU-heavy order", () => {
  const plan = {
    jobs: {
      typecheck: { required: true },
      strata: { required: true },
      "test-unit": { required: true },
      benchmark: { required: false },
      integration: { required: true },
      "native-platforms": { required: false },
    },
    unitMatrix: { shard: ["1/4", "2/4"] },
    goldenMatrix: { template: [] },
    templateMatrix: { template: [] },
  };
  expect(selectInstances(plan, { csg: true, ik: false })).toEqual([
    "ci:test-unit:1/4",
    "ci:test-unit:2/4",
    "ci:typecheck",
    "ci:strata",
    "integration:csg",
  ]);
  expect(selectInstances(plan, {})).not.toContain("integration:csg");
});

it("keeps a plan-required instance with an unroutable matrix leg out of the selection", () => {
  const plan = {
    jobs: { "test-unit": { required: true } },
    unitMatrix: { shard: ["1/1"] },
    goldenMatrix: { template: [] },
    templateMatrix: { template: [] },
  };
  expect(selectInstances(plan, {})).toEqual([]);
});

it("selects ci:native-engine exactly once when the plan requires it, and omits it otherwise", () => {
  const plan = {
    jobs: { "native-engine": { required: true }, typecheck: { required: true } },
    unitMatrix: { shard: [] },
    goldenMatrix: { template: [] },
    templateMatrix: { template: [] },
  };
  const ids = selectInstances(plan, {});
  expect(ids).toContain("ci:native-engine");
  expect(ids.filter((id: string) => id === "ci:native-engine")).toHaveLength(1);
  expect(
    selectInstances(
      { ...plan, jobs: { "native-engine": { required: false }, typecheck: { required: true } } },
      {},
    ),
  ).not.toContain("ci:native-engine");
  expect(selectInstances({ ...plan, jobs: { typecheck: { required: true } } }, {})).not.toContain(
    "ci:native-engine",
  );
});

it("never emits a golden-path leg the inventory does not carry", () => {
  // A `template` selection runs golden-path against the changed kit, which may be neither of the
  // inventory's starter/platformer legs. That leg stays hosted rather than becoming an invalid id.
  const plan = {
    jobs: { "golden-path-template": { required: true } },
    unitMatrix: { shard: [] },
    goldenMatrix: { template: ["racing"] },
    templateMatrix: { template: [] },
  };
  expect(selectInstances(plan, {})).toEqual([]);
  expect(admissionPlan(selectInstances(plan, {}), 4)).toEqual([]);
});

it("normalizes the two integration lanes whose output name differs from the job id", () => {
  const lanes = integrationJobLanes({ "world-capture": true, "fluid-particles": true });
  expect(lanes.capture).toBe(true);
  expect(lanes["fluid-collision"]).toBe(true);
  expect(lanes.csg).toBe(false);
  expect(integrationJobLanes(null).csg).toBe(false);
});

it("rejects malformed JSON, non-arrays, duplicates and unrecognized ids", () => {
  expect(() => parseAdmissionPlan("{")).toThrow(/not valid JSON/u);
  expect(() => parseAdmissionPlan("{}")).toThrow(/must be an array/u);
  expect(() => parseAdmissionPlan("12")).toThrow(/must be an array/u);
  expect(() => parseAdmissionPlan('{"a":1}')).toThrow(/must be an array/u);
  expect(() => parseAdmissionPlan('["ci:typecheck","ci:typecheck"]')).toThrow(/duplicate/u);
  expect(() => parseAdmissionPlan('["ci:typecheck","ci:bogus"]')).toThrow(/unrecognized/u);
  expect(() => validateAdmissionPlan(["ci:typecheck", "ci:typecheck"])).toThrow(/duplicate/u);
});

it("treats an absent plan or legacy missing capacity as hosted", () => {
  expect(parseAdmissionPlan(undefined)).toEqual([]);
  expect(parseAdmissionPlan(null)).toEqual([]);
  expect(parseAdmissionPlan("")).toEqual([]);
  expect(validateAdmissionPlan(undefined)).toEqual([]);
  expect(validateAdmissionPlan(null)).toEqual([]);
});

it("round-trips a published plan back to the same admitted ids", () => {
  const admitted = admissionPlan(selected, 2);
  expect(parseAdmissionPlan(JSON.stringify(admitted))).toEqual([...admitted]);
});
