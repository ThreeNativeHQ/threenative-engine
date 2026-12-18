import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = resolve(dirname(fileURLToPath(import.meta.url)), "../../src");

/** Every source file a light-host entry reaches through relative imports. */
function reach(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  const text = readFileSync(entry, "utf8");
  for (const [, spec] of text.matchAll(/from\s+["'](\.{1,2}\/[^"']+)\.js["']/gu))
    reach(join(dirname(entry), `${spec}.ts`), seen);
  return seen;
}

describe("light-host bundle isolation", () => {
  it.each(["client.ts", "cloudflare.ts"])("%s reaches no full-host code", (entry) => {
    const files = [...reach(join(src, entry))].map((file) => file.slice(src.length + 1));
    expect(files.length).toBeGreaterThan(1);
    expect(files.filter((file) => file.startsWith("full/"))).toEqual([]);
  });
});
