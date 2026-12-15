import { describe, expect, it } from "vitest";

const { TEMPLATE_NAMES } = await import(new URL("../ci-change-scope.mjs", import.meta.url).href);
const {
  gpuTemplateBucketInventory,
  templateBucketId,
  templateBucketInventory,
  templateBucketJobName,
  templateBucketsFor,
} = await import(new URL("../ci/template-buckets.mjs", import.meta.url).href);

describe("template-nonvisual buckets", () => {
  it("groups every shipped kit into at most eight buckets, each exactly once", () => {
    const plan = templateBucketsFor(TEMPLATE_NAMES);
    expect(plan.bucket.length).toBeGreaterThan(1);
    expect(plan.bucket.length).toBeLessThanOrEqual(8);
    expect(plan.bucket.length).toBe(8);
    const grouped = plan.include.flatMap((entry: { templates: string[] }) => entry.templates);
    expect([...grouped].sort()).toEqual([...TEMPLATE_NAMES].sort());
    expect(new Set(grouped).size).toBe(TEMPLATE_NAMES.length);
    for (const entry of plan.include) expect(plan.bucket).toContain(entry.bucket);
  });

  it("keeps a kit's bucket id stable in every subset plan", () => {
    const subset = ["starter", "shooter", "rain"];
    const plan = templateBucketsFor(subset);
    expect(plan.bucket).toEqual(
      [...new Set(subset.map((name) => templateBucketId(name)))].sort((a, b) => {
        const index = (id: string) => templateBucketInventory().indexOf(id);
        return index(a) - index(b);
      }),
    );
    expect(
      plan.include.flatMap((entry: { templates: string[] }) => entry.templates).sort(),
    ).toEqual([...subset].sort());
    expect(plan.include.every((entry: { templates: string[] }) => entry.templates.length > 0)).toBe(
      true,
    );
  });

  it("names the bucket job and routes racing and rain through GPU buckets", () => {
    expect(templateBucketJobName("shooter")).toBe(
      `template-nonvisual (${templateBucketId("shooter")})`,
    );
    const gpu = gpuTemplateBucketInventory();
    expect(gpu).toContain(templateBucketId("racing"));
    expect(gpu).toContain(templateBucketId("rain"));
    expect(gpu.every((bucket: string) => templateBucketInventory().includes(bucket))).toBe(true);
  });
});
