import { describe, expect, it } from "vitest";
const { artifactWaitVerdict } = await import(
  new URL("../ci/wait-for-artifact.mjs", import.meta.url).href
);

describe("wait-for-artifact (PRD-987)", () => {
  it("proceeds once the artifact is listed, even after its producer finished", () => {
    expect(artifactWaitVerdict(["workspace-packages"], "workspace-packages", null)).toBe("ready");
    expect(artifactWaitVerdict(["workspace-packages"], "workspace-packages", "success")).toBe(
      "ready",
    );
  });

  it("waits while the producer runs and fails once it ends without the upload", () => {
    expect(artifactWaitVerdict([], "workspace-packages", null)).toBe("wait");
    expect(artifactWaitVerdict(["other"], "workspace-packages", "failure")).toBe(
      "failed: failure without uploading workspace-packages",
    );
    expect(artifactWaitVerdict([], "workspace-packages", "success")).toMatch(/^failed: success/u);
  });
});
