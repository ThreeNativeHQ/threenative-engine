// A zip has to extract on a host that only has libarchive's `tar`. The `windows-2025` image of
// 2026-12-07 dropped `unzip` from PATH, and every native Windows lane died on
// `'unzip' is not recognized as an internal or external command` while installing its dependencies
// (main run 48746669904): the download and its checksum passed, then the extraction gave up.
//
// These cases pin both halves of the ladder: a missing tool moves to the next one, and a tool that
// runs and fails is a real failure rather than a reason to try another.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";

import { makeTempDirSync } from "../../../test-support/temp-dir.js";
import { extractArchive } from "../scripts/download-deps.mjs";

/** An empty zip: the extension picks the extractor, so the bytes never matter. */
function emptyZip(root) {
  const archive = join(root, "payload.zip");
  writeFileSync(archive, Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]));
  return archive;
}

function stubTool(root, name, script) {
  const directory = join(root, "bin");
  mkdirSync(directory, { recursive: true });
  const path = join(directory, name);
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
  return { directory, path };
}

async function withPath(directory, run) {
  const previous = process.env.PATH;
  process.env.PATH = directory;
  try {
    return await run();
  } finally {
    process.env.PATH = previous;
  }
}

test("extracts a zip through tar when unzip is absent", async () => {
  const root = makeTempDirSync("tn-download-extract-");
  const marker = join(root, "tar-ran");
  const { directory } = stubTool(root, "tar", `: > "${marker}"`);
  await withPath(directory, () => extractArchive(emptyZip(root), join(root, "out")));
  assert.equal(existsSync(marker), true, "the fallback extractor never ran");
});

test("does not fall through to tar when unzip runs and fails", async () => {
  const root = makeTempDirSync("tn-download-extract-");
  const marker = join(root, "tar-ran");
  const unzip = stubTool(root, "unzip", "exit 1");
  stubTool(root, "tar", `: > "${marker}"`);
  await assert.rejects(
    withPath(unzip.directory, () => extractArchive(emptyZip(root), join(root, "out"))),
  );
  assert.equal(existsSync(marker), false, "a failing unzip must not be retried with tar");
});
