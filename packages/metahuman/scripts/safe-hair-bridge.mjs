#!/usr/bin/env node

import {
  constants,
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const flag = "--allow-noncommercial-research";

async function main() {
  const [optIn, source, destination, radiusText, ...extra] = process.argv.slice(2);
  if (optIn !== flag) throw new Error(`SAFE-Hair requires ${flag}`);
  const radius = Number(radiusText);
  if (
    !source ||
    !destination ||
    !Number.isFinite(radius) ||
    radius <= 0 ||
    radius > 500 ||
    extra.length
  )
    throw new Error(
      `Usage: node safe-hair-bridge.mjs ${flag} input.shf new-output-directory scalp-radius-mm`,
    );
  const dest = resolve(destination);
  const parent = realpathSync(dirname(dest));
  const output = join(parent, basename(dest));
  for (let path = parent; ; path = dirname(path)) {
    if (existsSync(join(path, ".git")))
      throw new Error("Keep SAFE-Hair data outside Git worktrees");
    if (path === dirname(path)) break;
  }
  const { tsImport } = await import("tsx/esm/api");
  const [{ fitSafeHair }, { researchExportTerms }, { mannequinThumbnail }] = await Promise.all([
    tsImport("../src/hair/safe-hair.ts", import.meta.url),
    tsImport("../src/hair/export-terms.ts", import.meta.url),
    tsImport("../src/hair/mannequin.ts", import.meta.url),
  ]);
  const fd = openSync(source, constants.O_RDONLY | constants.O_NONBLOCK);
  let bytes;
  try {
    const stat = fstatSync(fd);
    const maxBytes = 36 + 32768 * (6 + 12 * 64);
    if (!stat.isFile() || stat.size > maxBytes)
      throw new Error("Invalid SAFE-Hair input size or file type");
    bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!count) throw new Error("SAFE-Hair source changed while being read");
      offset += count;
    }
    if (readSync(fd, Buffer.alloc(1), 0, 1, null))
      throw new Error("SAFE-Hair source grew while being read");
  } finally {
    closeSync(fd);
  }
  const groom = fitSafeHair(bytes, () => radius, optIn);
  mkdirSync(output, { mode: 0o700 });
  try {
    for (const [name, text] of Object.entries(researchExportTerms(optIn))) {
      writeFileSync(join(output, name), `${text}\n`, { mode: 0o600 });
    }
    writeFileSync(join(output, "thumbnail.ppm"), mannequinThumbnail(groom.strands), {
      mode: 0o600,
    });
    writeFileSync(
      join(output, "groom.json"),
      JSON.stringify(groom, (_, value) => (ArrayBuffer.isView(value) ? Array.from(value) : value)),
      { mode: 0o600 },
    );
  } catch (error) {
    rmSync(output, { recursive: true });
    throw error;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
