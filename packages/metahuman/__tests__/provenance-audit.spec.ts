import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  auditCharacterArchive,
  auditCharacterTree,
} from "../../../scripts/check-character-provenance.js";

const epic = Buffer.from("Synthetic substitute for a raw Epic dependency payload.");
const sakura = Buffer.from("Synthetic substitute for a renamed Sakura Rabbit payload.");
const policy = {
  sha1: [createHash("sha1").update(epic).digest("hex")],
  sha256: [createHash("sha256").update(sakura).digest("hex")],
  gitBlobs: [],
};
const research = Buffer.alloc(16);
research.write("SHF1", 12);
const examples = [
  ["epic.txt", epic, "restricted SHA-1"],
  ["sakura.txt", sakura, "restricted SHA-256"],
  ["hair.dat", research, "SAFE-Hair"],
  ["renamed.txt", Buffer.of(0, 1, 2), "unreviewed binary"],
] as const;

describe("character distribution provenance", () => {
  it.each(examples)("rejects %s in source and npm tarballs", (name, bytes, reason) => {
    const root = mkdtempSync(join(tmpdir(), "tn-provenance-"));
    try {
      const source = join(root, "package");
      mkdirSync(source);
      writeFileSync(join(source, name), bytes);
      writeFileSync(
        join(source, "package.json"),
        JSON.stringify({ name: "character-audit-fixture", version: "1.0.0" }),
      );
      expect(auditCharacterTree(source, policy)).toEqual([expect.stringContaining(reason)]);
      execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", root], {
        cwd: source,
        stdio: "pipe",
      });
      expect(
        auditCharacterArchive(join(root, "character-audit-fixture-1.0.0.tgz"), policy),
      ).toEqual([expect.stringContaining(reason)]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it("accepts a source-only package and rejects an archive with unsupported members", () => {
    const root = mkdtempSync(join(tmpdir(), "tn-provenance-"));
    try {
      const source = join(root, "package");
      mkdirSync(source);
      writeFileSync(join(source, "index.js"), "export const label = 'verified source';\n");
      expect(auditCharacterTree(source, policy)).toEqual([]);
      const tarball = join(root, "archive.tgz");
      execFileSync("tar", ["-czf", tarball, "-C", root, "package/index.js"], { stdio: "pipe" });
      expect(auditCharacterArchive(tarball, policy)).toEqual([]);
      execFileSync("tar", ["-czf", tarball, "-C", source, "index.js"], { stdio: "pipe" });
      expect(() => auditCharacterArchive(tarball, policy)).toThrow(/package member/u);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
