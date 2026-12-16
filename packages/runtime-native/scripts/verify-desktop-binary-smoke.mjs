#!/usr/bin/env node
// PRD-987: a promotion PR's native-release proof ran the whole `native:verify:desktop` chain
// (audio, stability, core, physics, native contracts, loading, UI frame, host tests) on three
// platforms — 11 minutes of the 21 minute Linux/macOS jobs and 15 of Windows — while the same
// pull request's CI board already runs that suite. When the desktop full suite is proven on the
// same tree, the release build smoke-checks the binaries it publishes: the runtime starts and
// reports its version, its `mystral-tools` helper is present, and a 300-frame launch renders and
// passes the existing marker/screenshot checks.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyDesktopCore } from './verify-desktop-core.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export function presetForPlatform(platform = process.platform) {
  return platform === 'darwin' ? 'tn-macos' : platform === 'win32' ? 'tn-windows' : 'tn-linux';
}

export function releaseBinaryPaths(platform = process.platform) {
  const suffix = platform === 'win32' ? '.exe' : '';
  const directory = join(root, 'build', presetForPlatform(platform));
  return {
    directory,
    runtime: join(directory, `mystral${suffix}`),
    tools: join(directory, `mystral-tools${suffix}`),
  };
}

export function analyzeRuntimeVersion(result) {
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  if (result.status !== 0)
    throw new Error(`runtime --version exited ${String(result.status)}:\n${output}`);
  const matched = /Mystral Native Runtime v\d+\.\d+\.\d+/u.exec(output);
  if (matched === null)
    throw new Error(`runtime --version did not name a release version:\n${output}`);
  return matched[0];
}

export function verifyRuntimeVersion(binary, run = spawnSync) {
  const result = run(binary, ['--version'], { encoding: 'utf8', timeout: 30_000 });
  if (result.error) throw result.error;
  return analyzeRuntimeVersion(result);
}

export function verifyDesktopBinarySmoke({
  platform = process.platform,
  run = spawnSync,
  core = verifyDesktopCore,
} = {}) {
  const paths = releaseBinaryPaths(platform);
  for (const [label, path] of [
    ['runtime binary', paths.runtime],
    ['tools helper', paths.tools],
  ]) {
    if (!existsSync(path)) throw new Error(`${label} is missing: ${path}`);
    if (statSync(path).size === 0) throw new Error(`${label} is empty: ${path}`);
  }
  const version = verifyRuntimeVersion(paths.runtime, run);
  core({ frames: 300 });
  return { version };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const result = verifyDesktopBinarySmoke();
    console.log(`release desktop binary smoke passed: ${result.version}, 300 frames`);
  } catch (error) {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exit(1);
  }
}
