import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { preset } from "../src/hair/curves.js";
import { hideResearchHair } from "../src/hair/library.js";
import { fitSafeHair } from "../src/hair/safe-hair.js";
import { sha256Hex } from "../src/sha256.js";

const bridge = fileURLToPath(new URL("../scripts/safe-hair-bridge.mjs", import.meta.url));
const flag = "--allow-noncommercial-research";

function fixture() {
  const count = 480;
  const points = 48;
  const pigmentStart = 16 + 4 * count * (1 + 3 * points);
  const data = new DataView(new ArrayBuffer(pigmentStart + 20 + count * 2));
  data.setUint32(0, count, true);
  data.setUint32(4, points, true);
  data.setUint32(8, 0xbb9977, true);
  data.setUint32(12, 0x31464853, true);
  for (let i = 0; i < count; i++) {
    data.setUint32(16 + i * 4, i, true);
    const azimuth = (i * 2.399963229728653) % (2 * Math.PI);
    const y = i / count;
    const ring = Math.sqrt(1 - y * y);
    for (let k = 0; k < points; k++) {
      const radius = 95 + k * 0.5;
      const offset = 16 + 4 * (count + (i * points + k) * 3);
      data.setFloat32(offset, (Math.sin(azimuth) * ring * radius - 4) / 0.87, true);
      data.setFloat32(offset + 4, (y * radius + 8) / 1.12, true);
      data.setFloat32(offset + 8, (Math.cos(azimuth) * ring * radius - 10) / 0.96, true);
    }
  }
  data.setUint32(pigmentStart, 0x31474950, true);
  data.setUint32(pigmentStart + 4, 0xbb9977, true);
  data.setUint32(pigmentStart + 8, 0x332211, true);
  data.setUint16(pigmentStart + 16, count, true);
  data.setUint8(pigmentStart + 18, 20);
  data.setUint8(pigmentStart + 19, 10);
  for (let i = 0; i < count; i++) data.setUint8(pigmentStart + 20 + 2 * i, 20);
  return new Uint8Array(data.buffer);
}

describe("local SAFE-Hair quarantine", () => {
  it("hides unknown custom strands and exempts only hash-matched procedural bytes", async () => {
    const research = fixture();
    const procedural = new Uint8Array(preset("waves").src.buffer);
    const catalog = [{ kind: "procedural" as const, strandSha256: await sha256Hex(procedural) }];
    await expect(hideResearchHair(research, catalog)).resolves.toBe(true);
    await expect(hideResearchHair(procedural, catalog)).resolves.toBe(false);
    procedural[0] = (procedural[0] as number) ^ 1;
    await expect(hideResearchHair(procedural, catalog)).resolves.toBe(true);
    expect(() => fitSafeHair(research, () => 95)).toThrow(flag);
  });

  it("requires opt-in before reading or exporting, with no partial outputs", () => {
    const dir = mkdtempSync(join(tmpdir(), "tn-safe-hair-"));
    try {
      const source = join(dir, "source.shf");
      const output = join(dir, "research");
      const denied = spawnSync(process.execPath, [bridge, source, output, "95"], {
        encoding: "utf8",
      });
      expect(denied.status).toBe(1);
      expect(denied.stderr).toContain(flag);
      expect(readdirSync(dir)).toEqual([]);
      writeFileSync(source, fixture());
      execFileSync(process.execPath, [bridge, flag, source, output, "95"]);
      expect(readFileSync(join(output, "NONCOMMERCIAL-TERMS.txt"), "utf8")).toContain(
        "USC-HairSalon",
      );
      expect(readFileSync(join(output, "TERMS.txt"), "utf8")).toContain("noncommercial");
      const fitted = JSON.parse(readFileSync(join(output, "groom.json"), "utf8"));
      expect(fitted.registration).toHaveLength(6);
      for (const [axis, expected] of [0.87, 1.12, 0.96].entries()) {
        expect(Math.abs(fitted.registration[axis] - expected)).toBeLessThan(0.015);
      }
      for (const [axis, expected] of [4, -8, 10].entries()) {
        expect(Math.abs(fitted.registration[axis + 3] - expected)).toBeLessThan(0.8);
      }
      expect(readFileSync(join(output, "thumbnail.ppm")).subarray(0, 15).toString()).toBe(
        "P6\n192 192\n255\n",
      );
      expect(fitted.pigment.rootColor).toBe("#332211");
      expect(fitted.provenance).toBe("SAFE-Hair research");
      const root = fitted.strands.slice(0, 3);
      expect(Math.hypot(root[0], root[1] - 1.61, root[2] - 0.01)).toBeCloseTo(0.095, 5);
      const bytes = fixture();
      bytes[bytes.length - 1] = 1;
      writeFileSync(source, bytes);
      expect(() =>
        execFileSync(process.execPath, [bridge, flag, source, `${output}-invalid`, "95"], {
          stdio: "pipe",
        }),
      ).toThrow(/pigment/u);
      expect(readdirSync(dir).sort()).toEqual(["research", "source.shf"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
