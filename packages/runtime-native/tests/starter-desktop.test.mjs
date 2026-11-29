import { makeTempDirSync } from '../../../test-support/temp-dir.js';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { test } from 'vitest';

import {
  analyzeStarterLog,
  assertPlayerPrerequisites,
  desktopLaunchTarget,
  inspectStarterScreenshot,
  verifyStarterContainer,
  verifyStarterDesktop,
} from '../scripts/verify-starter-desktop.mjs';

// Captured from the scaffolded starter on Linux x64, Dawn/Vulkan and llvmpipe.
const REAL_CAPTURE = fileURLToPath(
  new URL('./fixtures/starter-desktop-real-capture.png', import.meta.url),
);
const ASSET_MARKER = 'TN_NATIVE_STARTER_ASSETS_LOADED:mannequin-combat.glb';

function saveFrame(png) {
  const directory = makeTempDirSync('starter-frame-test-');
  const path = join(directory, 'frame.png');
  writeFileSync(path, PNG.sync.write(png));
  return path;
}

function frame(shades = 128, size = 128) {
  const png = new PNG({ height: size, width: size });
  for (let i = 0; i < png.data.length; i += 4) {
    const grey = 20 + (i / 4) % shades;
    png.data.set([grey, grey, grey, 255], i);
  }
  return png;
}

function paintRectangle(png, x, y, width, height, color = [34, 103, 185, 255]) {
  for (let row = y; row < y + height; row += 1) {
    for (let col = x; col < x + width; col += 1)
      png.data.set(color, (row * png.width + col) * 4);
  }
}

test('accepts the real native starter capture with the mannequin and finish flag visible', () => {
  assert.deepEqual(inspectStarterScreenshot(REAL_CAPTURE), {
    colors: 14035, flagPixels: 1335, height: 720, mannequinEdgePixels: 559, width: 1280,
  });
});

test('rejects the same native capture with the finish flag desaturated', () => {
  const png = PNG.sync.read(readFileSync(REAL_CAPTURE));
  // Mutate just the flag region. The rest of the real frame, including the blue crate, stays.
  for (let y = 280; y < 411; y += 1) {
    for (let x = 1040; x < 1115; x += 1) {
      const i = (y * png.width + x) * 4;
      png.data[i] = png.data[i + 1];
      png.data[i + 2] = png.data[i + 1];
    }
  }
  assert.throws(() => inspectStarterScreenshot(saveFrame(png)), /TN_NATIVE_STARTER_ASSET_NOT_VISIBLE/u);
});

test('rejects the real native capture with the mannequin erased and the finish flag intact', () => {
  const png = PNG.sync.read(readFileSync(REAL_CAPTURE));
  // Paint over the spawn silhouette with arena grey, leaving the flag and crate untouched.
  const floor = png.data.subarray((509 * png.width + 585) * 4, (509 * png.width + 585) * 4 + 4);
  for (let y = 360; y < 490; y += 1) {
    for (let x = 510; x < 575; x += 1) png.data.set(floor, (y * png.width + x) * 4);
  }
  assert.throws(() => inspectStarterScreenshot(saveFrame(png)), /TN_NATIVE_STARTER_MANNEQUIN_NOT_VISIBLE/u);
});

test('keeps a pale blue finish flag above the channel margins', () => {
  const png = frame();
  paintRectangle(png, 54, 65, 2, 12, [210, 210, 210, 255]);
  paintRectangle(png, 108, 38, 11, 33, [118, 150, 183, 255]);
  assert.equal(inspectStarterScreenshot(saveFrame(png)).flagPixels, 363);
});

test('accepts a finish flag in a small synthetic test frame', () => {
  const png = frame(1, 60);
  paintRectangle(png, 25, 31, 1, 5, [210, 210, 210, 255]);
  paintRectangle(png, 49, 17, 6, 20);
  assert.equal(inspectStarterScreenshot(saveFrame(png)).flagPixels, 120);
});

test('fails closed on a missing or blank screenshot', () => {
  assert.throws(() => inspectStarterScreenshot(`${REAL_CAPTURE}.missing`), /TN_NATIVE_STARTER_SCREENSHOT_MISSING/u);
  assert.throws(() => inspectStarterScreenshot(saveFrame(frame(1))), /TN_NATIVE_STARTER_SCREENSHOT_BLANK/u);
});

test('does not accept a flag on a frame without enough rendered colours', () => {
  const png = frame(3);
  paintRectangle(png, 108, 38, 11, 33);
  assert.throws(() => inspectStarterScreenshot(saveFrame(png)), /TN_NATIVE_STARTER_FRAME_NOT_RENDERED/u);
});

test('a diverse room without a finish flag names the missing asset', () => {
  assert.throws(() => inspectStarterScreenshot(saveFrame(frame())), /TN_NATIVE_STARTER_ASSET_NOT_VISIBLE/u);
});

test('rejects blue below the count floor', () => {
  const png = frame();
  paintRectangle(png, 108, 38, 5, 10);
  assert.throws(() => inspectStarterScreenshot(saveFrame(png)), /TN_NATIVE_STARTER_ASSET_NOT_VISIBLE/u);
});

test('ignores a blue crate or sky tint outside the finish-flag region', () => {
  const png = frame();
  paintRectangle(png, 5, 2, 115, 24);
  paintRectangle(png, 45, 38, 28, 40);
  assert.throws(() => inspectStarterScreenshot(saveFrame(png)), /TN_NATIVE_STARTER_ASSET_NOT_VISIBLE/u);
});

test.each([
  ['grey-blue shadows', [110, 120, 128, 255]],
  ['cyan lit surfaces', [32, 164, 165, 255]],
  ['transparent blue', [34, 103, 185, 0]],
])('rejects %s in the finish-flag region', (_name, color) => {
  const png = frame();
  paintRectangle(png, 108, 38, 11, 33, color);
  assert.throws(() => inspectStarterScreenshot(saveFrame(png)), /TN_NATIVE_STARTER_ASSET_NOT_VISIBLE/u);
});

test.each([
  ['a broad blue wash', 100, 35, 24, 49],
  ['the narrow mast without cloth', 108, 36, 2, 50],
  ['a squat blue panel', 108, 38, 14, 10],
])('rejects %s as a finish flag', (_name, x, y, width, height) => {
  const png = frame();
  paintRectangle(png, x, y, width, height);
  assert.throws(() => inspectStarterScreenshot(saveFrame(png)), /TN_NATIVE_STARTER_ASSET_NOT_LOCALIZED/u);
});

test('rejects blue scatter across otherwise plausible flag bounds', () => {
  const png = frame(128, 256);
  for (let y = 78; y < 162; y += 4) {
    for (let x = 207; x < 233; x += 5) paintRectangle(png, x, y, 1, 1);
  }
  assert.throws(() => inspectStarterScreenshot(saveFrame(png)), /TN_NATIVE_STARTER_ASSET_NOT_LOCALIZED/u);
});

test('starter desktop log fails closed without asset and frame markers', () => {
  assert.deepEqual(analyzeStarterLog('TN_NATIVE_SMOKE_READY:webgpu'), [
    `missing ${ASSET_MARKER}`,
    'missing TN_NATIVE_SMOKE_300_FRAMES:300',
    'missing exact 300-frame completion',
  ]);
});

test('a capture taken before the startup gate opened is not evidence', () => {
  const base = [
    'TN_NATIVE_SMOKE_READY:webgpu',
    ASSET_MARKER,
    'TN_NATIVE_SMOKE_300_FRAMES:300',
    'Rendered 300 frames in 3001ms',
  ].join('\n');
  assert.deepEqual(analyzeStarterLog(`${base}\nTN_STARTUP_CAPTURE_READY:1`), []);
  assert.deepEqual(analyzeStarterLog(`${base}\nTN_STARTUP_CAPTURE_READY:0`), [
    'startup gate never opened before capture (TN_STARTUP_CAPTURE_READY:0)',
  ]);
});

test('primary CI invokes the native lane on pull requests and pushes', () => {
  const ci = readFileSync('../../.github/workflows/ci.yml', 'utf8');
  const ciTriggers = ci.slice(ci.indexOf('\non:'), ci.indexOf('concurrency:'));
  assert.match(ciTriggers, /pull_request:\s*\n\s*branches:\s*\n\s*-\s*main/u);
  assert.match(ciTriggers, /push:\s*\n\s*branches:\s*\n\s*-\s*main/u);

  const native = readFileSync('../../.github/workflows/native-platforms.yml', 'utf8');
  const nativeTriggers = native.slice(native.indexOf('\non:'), native.indexOf('concurrency:'));
  assert.match(nativeTriggers, /workflow_call:/u);
  // ci.yml owns when this lane runs. The release candidate reads its reports from that CI run.
  assert.doesNotMatch(nativeTriggers, /(?:pull_request|push|schedule):/u);
});

test('native workflow verifies a freshly scaffolded starter on Linux', () => {
  const workflow = readFileSync('../../.github/workflows/native-platforms.yml', 'utf8');
  assert.match(
    workflow,
    /starter-linux:[\s\S]*uses: \.\/\.github\/actions\/scaffold-from-tarballs[\s\S]*template: starter[\s\S]*test:native/,
  );
  assert.match(workflow, /native-starter-\$\{\{ matrix\.platform \}\}/);
});

test('native workflow proves the Linux release container on x64 and arm64', () => {
  const workflow = readFileSync('../../.github/workflows/native-platforms.yml', 'utf8');
  const starter = workflow.match(/ {2}starter-linux:\n([\s\S]*?)\n {2}ios-simulator:/u)?.[1];
  assert.ok(starter);
  // The arm64 leg is the point of the matrix: a free hosted ARM runner, the same release steps,
  // and the same scope selection as the x64 leg because it is the same job.
  // The rows are shaped by the scope job — a job's `if` cannot read `matrix` — and an ordinary
  // pull request's reduced matrix (PRD-380 phase 2) keeps x64 alone. The scope job is light work and
  // stays on the light runner (PRD-620). linux-x64 is heavy: it routes through the TN_RUNNER switch
  // (PRD-480) only when the caller admitted this exact instance, and otherwise falls back to hosted;
  // arm64 stays hosted.
  const rows = workflow.match(/ {2}scope:\n([\s\S]*?)\n {2}web-reference:/u)?.[1];
  assert.ok(rows);
  assert.match(
    rows,
    /runs-on: \$\{\{ \(github\.event\.pull_request\.head\.repo\.fork \|\| !vars\.TN_RUNNER_LIGHT\) && 'ubuntu-24\.04' \|\| vars\.TN_RUNNER_LIGHT \}\}/u,
  );
  assert.match(
    rows,
    /\{ platform: "linux-x64", runner: "\$\{\{ \(github\.event\.pull_request\.head\.repo\.fork \|\| !vars\.TN_RUNNER \|\| !contains\(fromJSON\(steps\.admission\.outputs\.runner_admission \|\| '\[\]'\), 'native:starter-linux:linux-x64'\)\) && 'ubuntu-24\.04' \|\| vars\.TN_RUNNER \}\}" \}/u,
  );
  assert.match(rows, /\{ platform: "linux-arm64", runner: "ubuntu-24\.04-arm" \}/u);
  assert.match(rows, /rows\.slice\(0, 1\)/u);
  assert.match(starter, /matrix: \$\{\{ fromJSON\(needs\.scope\.outputs\.starter_rows\) \}\}/u);
  assert.match(starter, /runs-on: \$\{\{ matrix\.runner \}\}/u);
  // The runner has no GPU, so the software Vulkan ICD and its X display are provisioned.
  assert.match(starter, /mesa-vulkan-drivers/u);
  assert.match(starter, /xvfb/u);
  // The PRD states "lavapipe software Vulkan" only because the adapter is recorded, not assumed.
  assert.match(starter, /Record the WebGPU adapter the relocated release bound/u);
  assert.match(starter, /Adapter\|Vendor\|Backend/u);
  assert.match(starter, /adapter\.txt/u);
});

test('native workflow retains starter evidence when verification fails', () => {
  const workflow = readFileSync('../../.github/workflows/native-platforms.yml', 'utf8');
  const starter = workflow.match(/ {2}starter-linux:\n([\s\S]*?)\n {2}ios-simulator:/u)?.[1];
  assert.ok(starter);
  assert.match(starter, /- name: Collect starter evidence\n {8}if: always\(\)/u);
  assert.match(starter, /threenative-starter-native\/artifacts\/native/u);
});

test('starter verifier executes through a pnpm-style symlink', () => {
  const directory = makeTempDirSync('starter-desktop-cli-');
  const entrypoint = join(directory, 'verify-starter-desktop.mjs');
  symlinkSync(
    fileURLToPath(new URL('../scripts/verify-starter-desktop.mjs', import.meta.url)),
    entrypoint,
  );
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ name: 'starter' }));
  const result = spawnSync(process.execPath, [entrypoint], { cwd: directory, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /TN_NATIVE_STARTER_ARTIFACT_MISSING/u);
});

// PRD-365 phase 2: a player machine provides the system WebView runtime; the container records it
// as a prerequisite and ships none of it. The verifier must name the missing library and its
// install step, not leak the dynamic loader's bare "not found".
test('a missing player-side WebView runtime is named with its install step', () => {
  const run = () => ({
    status: 0,
    stderr: '',
    stdout: 'linux-vdso.so.1 (0x00007fff)\n\tlibwebkit2gtk-4.1.so.0 => not found\n',
  });
  const manifest = { prerequisites: [{ name: 'libwebkit2gtk-4.1.so.0' }] };
  assert.throws(
    () => assertPlayerPrerequisites(manifest, '/opt/game/starter', { platform: 'linux', run }),
    (error) =>
      /TN_NATIVE_STARTER_PREREQUISITE_MISSING/u.test(error.message) &&
      /libwebkit2gtk-4\.1\.so\.0/u.test(error.message) &&
      /WebKitGTK 4\.1 runtime/u.test(error.message),
  );
});

test('an unrecorded missing library still fails with the generic install step', () => {
  // The manifest decides which libraries get the specific WebView/WebKit hint; a library the
  // container did not record is still a failure, just without that tailored install command.
  const run = () => ({ status: 0, stderr: '', stdout: '\tlibmystery.so.1 => not found\n' });
  assert.throws(
    () => assertPlayerPrerequisites({ prerequisites: [] }, '/opt/game/starter', { platform: 'linux', run }),
    (error) =>
      /TN_NATIVE_STARTER_PREREQUISITE_MISSING/u.test(error.message) &&
      /libmystery\.so\.1/u.test(error.message) &&
      !/WebKitGTK/u.test(error.message),
  );
});

test('a resolvable player-side WebView runtime passes the prerequisite check', () => {
  const run = () => ({
    status: 0,
    stderr: '',
    stdout: '\tlibwebkit2gtk-4.1.so.0 => /usr/lib/x86_64-linux-gnu/libwebkit2gtk-4.1.so.0 (0x00007f2a00000000)\n',
  });
  assert.deepEqual(
    assertPlayerPrerequisites(
      { prerequisites: [{ name: 'libwebkit2gtk-4.1.so.0' }] },
      '/opt/game/starter',
      { platform: 'linux', run },
    ),
    [],
  );
});

// PRD-365 phase 2: the verifier inspects and launches the release container from wherever the
// player unpacked it, without developer tools on PATH. The fake executable stands in for the
// packaged game; the relocation and the container manifest are real.
test.runIf(process.platform === 'linux')(
  'a relocated release container launches without developer tools',
  () => {
    const root = makeTempDirSync('starter-container-test-');
    const project = makeTempDirSync('starter-container-project-');
    const expectedScreenshot = join(root, 'expected.png');
    writeFileSync(expectedScreenshot, readFileSync(REAL_CAPTURE));
    const executable = join(root, 'starter');
    writeFileSync(
      executable,
      [
        '#!/bin/sh',
        'set -eu',
        'screenshot=',
        'while [ "$#" -gt 0 ]; do',
        '  case "$1" in',
        '    --screenshot) screenshot="$2"; shift 2 ;;',
        '    *) shift ;;',
        '  esac',
        'done',
        'cp "$TN_TEST_SCREENSHOT" "$screenshot"',
        "printf '%s\\n' 'TN_NATIVE_SMOKE_READY:webgpu' 'TN_NATIVE_STARTER_ASSETS_LOADED:mannequin-combat.glb' 'TN_NATIVE_SMOKE_300_FRAMES:300' 'Rendered 300 frames in 1ms'",
        '',
      ].join('\n'),
    );
    chmodSync(executable, 0o755);
    const digest = createHash('sha256').update(readFileSync(executable)).digest('hex');
    // The game travels beside the executable, so a container without it is refused: a bare runtime
    // prints CLI usage instead of the game.
    const bundle = join(root, 'game.bundle');
    writeFileSync(bundle, Buffer.from('MYSBNDL1 fixture game payload'));
    const bundleDigest = createHash('sha256').update(readFileSync(bundle)).digest('hex');
    writeFileSync(
      join(root, 'threenative-container.json'),
      `${JSON.stringify(
        {
          app: { id: 'com.example.starter', name: 'Starter', version: '1.0.0', build: 1 },
          bundle: 'game.bundle',
          dependencies: [],
          executable: 'starter',
          format: 'tar.gz',
          platform: 'linux-x64',
          prerequisites: [],
          resources: { 'game.bundle': { sha256: bundleDigest }, starter: { sha256: digest } },
          schemaVersion: 1,
          ui: null,
        },
        null,
        2,
      )}\n`,
    );
    const report = verifyStarterContainer({
      env: { PATH: '/usr/bin:/bin', TN_TEST_SCREENSHOT: expectedScreenshot },
      project,
      root,
      // `ldd` on the shell-script stand-in is not a real ELF program; the seam returns a clean
      // census, which is the host's job to provide for a real binary.
      run: () => ({ status: 0, stderr: '', stdout: 'linux-vdso.so.1 (0x00007fff)\n' }),
    });
    assert.equal(report.pass, true);
    assert.equal(report.frames, 300);
  },
);

test('the container flag routes the verifier to the unpacked container', () => {
  // `--container` must populate the resolver's root, or the CLI route silently throws the
  // raw-artifact guard. An empty directory reaches the container resolver, which names the missing
  // manifest — proving the flag is wired.
  const directory = makeTempDirSync('starter-container-cli-');
  const entrypoint = join(directory, 'verify-starter-desktop.mjs');
  symlinkSync(
    fileURLToPath(new URL('../scripts/verify-starter-desktop.mjs', import.meta.url)),
    entrypoint,
  );
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ name: 'starter' }));
  const result = spawnSync(process.execPath, [entrypoint, '--container', directory], {
    cwd: directory,
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stderr, /TN_NATIVE_STARTER_CONTAINER_MISSING/u);
  assert.match(result.stderr, /TN_DESKTOP_CONTAINER_MANIFEST_MISSING/u);
});

// Cross-PR merge hazard (PRD-366 / PRD-375 #255), re-proved after #255 merged as 20f5d6191.
// `--container ""` was once falsy, so the CLI silently dropped the flag and ran the NON-container
// desktop path, reporting success for a container verification that never happened. #255 hardened
// the parser in verify-starter-desktop.mjs; this branch moved that code into
// verify-starter-desktop-base.mjs. These rows assert the hardening lives in the file that now
// SHIPS it, so the reconciliation cannot silently lose it. The error taxonomy is #255's
// (TN_NATIVE_STARTER_CLI_INVALID), which is the incumbent contract this branch converged on.
const BASE_CLI = fileURLToPath(new URL('../scripts/verify-starter-desktop-base.mjs', import.meta.url));

function runBaseCli(args, directory) {
  return spawnSync(process.execPath, [BASE_CLI, ...args], { cwd: directory, encoding: 'utf8' });
}

for (const flag of ['--container', '--config', '--frames', '--project']) {
  test(`an empty ${flag} value fails closed in the base file instead of silently dropping the flag`, () => {
    const directory = makeTempDirSync('starter-desktop-empty-flag-');
    const result = runBaseCli([flag, '', '--project', directory], directory);
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}${result.stderr}`, /TN_NATIVE_STARTER_CLI_INVALID/u);
    assert.match(`${result.stdout}${result.stderr}`, new RegExp(`${flag} needs a value`, 'u'));
  });
}

test('an unknown flag is refused by name rather than ignored', () => {
  const directory = makeTempDirSync('starter-desktop-unknown-flag-');
  const result = runBaseCli(['--not-a-flag', 'x', '--project', directory], directory);
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}${result.stderr}`, /TN_NATIVE_STARTER_CLI_INVALID: unknown flag/u);
});

test('--frames rejects a non-positive-integer rather than coercing it', () => {
  const directory = makeTempDirSync('starter-desktop-frames-');
  for (const value of ['0', '-1', 'abc', '1.5']) {
    const result = runBaseCli(['--frames', value, '--project', directory], directory);
    assert.notEqual(result.status, 0, `--frames ${value} should fail`);
    assert.match(`${result.stdout}${result.stderr}`, /--frames needs a positive whole number/u);
  }
});

test('--brand-only still reaches the brand surface and still refuses a missing --config', () => {
  const directory = makeTempDirSync('starter-desktop-brand-only-');
  const result = runBaseCli(['--brand-only', '--container', directory, '--project', directory], directory);
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}${result.stderr}`, /--brand-only needs --config/u);
});

test('the router re-exports the brand surface so --brand-only callers keep resolving', async () => {
  const router = await import('../scripts/verify-starter-desktop.mjs');
  for (const name of ['verifyContainerBrand', 'verifyStarterContainer', 'verifyStarterDesktop',
    'verifyStarterConsumerGameplay', 'assertConsumerTargetRows']) {
    assert.equal(typeof router[name], 'function', `${name} must resolve through the router`);
  }
});

test('launches the launcher inside a desktop container, not the container directory (PRD-637)', () => {
  // `build:desktop` of a registry install writes `dist-native/<name>/<name>`; spawning the
  // directory exited 126 ("Is a directory") in the post-publish clean room.
  const directory = makeTempDirSync('threenative-desktop-target-');
  const container = join(directory, 'dist-native', 'game');
  mkdirSync(container, { recursive: true });
  writeFileSync(join(container, 'game'), '#!/bin/sh\n');
  assert.equal(desktopLaunchTarget(container, 'game'), join(container, 'game'));
  const flat = join(directory, 'flat');
  writeFileSync(flat, '#!/bin/sh\n');
  assert.equal(desktopLaunchTarget(flat, 'flat'), flat);
});

function ownedSmokeFixture({ count = 300, blank = false, status = 0, source = 'present-return', gap = false, stdout } = {}) {
  const project = makeTempDirSync('owned-kit-smoke-');
  writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'shooter' }));
  const artifact = join(project, 'dist-native', 'shooter');
  mkdirSync(artifact, { recursive: true });
  writeFileSync(join(artifact, 'shooter'), 'launcher');
  writeFileSync(join(artifact, 'tn-native-engine-player-v8'), 'player');
  const cli = join(project, 'node_modules', '@threenative', 'playtest', 'dist', 'runner');
  mkdirSync(cli, { recursive: true });
  writeFileSync(join(cli, 'cli.js'), 'fixture runner');
  const calls = [];
  const run = (command, args, options) => {
    calls.push({ command, args, options });
    const scenario = JSON.parse(readFileSync(args.find((arg) => arg.endsWith('.playtest.json')), 'utf8'));
    assert.equal(scenario.steps.at(-1).label, 'native-smoke');
    assert.equal(options.env.TN_PLAYTEST_COMPLETION_WINDOW_MIN_FRAMES, '300');
    const output = args[args.indexOf('--artifacts') + 1];
    mkdirSync(output, { recursive: true });
    const png = new PNG({ width: 2, height: 2 });
    png.data.fill(255);
    if (!blank) png.data[0] = 0;
    writeFileSync(join(output, 'after.png'), PNG.sync.write(png));
    return { status, stdout: stdout ?? JSON.stringify({ pass: true, assertionResults: [{ pass: true }], acquisition: { completionWindow: {
      source, timebase: 'steady-clock-ms',
      samples: Array.from({ length: count }, (_, i) => ({ sequence: i + 101 + (gap && i > 5 ? 1 : 0), completedAtMs: 2000 + i * 20 })),
    } } }), stderr: '' };
  };
  return { project, run, calls };
}

test('ordinary owned-player verification uses a generic smoke and observes 300 presents', () => {
  const f = ownedSmokeFixture();
  const result = verifyStarterDesktop({ project: f.project, frames: 300, run: f.run });
  assert.equal(result.frames, 300);
  assert.equal(result.pass, true);
  assert.equal(result.gate, 'native-smoke');
  assert.equal(existsSync(f.calls[0].args.find((arg) => arg.endsWith('.playtest.json'))), false, 'temporary scenario cleaned');
});

test('owned-player verification supplies the settings its own completion window requires', () => {
  // The post-publish clean room for 0.3.8 failed TN_PLAYTEST_COMPLETION_WINDOW_FAILED on every Linux
  // machine: the verifier asked for the window and left its two admission settings to the caller.
  const f = ownedSmokeFixture();
  verifyStarterDesktop({ project: f.project, frames: 300, run: f.run, env: { PATH: process.env.PATH } });
  const { args, command, options } = f.calls[0];
  assert.equal(options.env.TN_PLAYER_VSYNC, '0');
  if (process.platform === 'linux') {
    assert.equal(command, 'sh');
    assert.match(args[0], /xvfb\.sh$/u);
    assert.deepEqual(args.slice(1, 3), ['env', 'TN_PLAYTEST_HOST_DISPLAY=1']);
    assert.equal(options.env.TN_PLAYTEST_HOST_DISPLAY, undefined, 'the private display stays the default');
  }
});

test('the owned-player CLI prints its completed smoke report and exits successfully', () => {
  const f = ownedSmokeFixture();
  const png = new PNG({ width: 2, height: 2 });
  png.data.fill(255);
  png.data[0] = 0;
  const cli = join(f.project, 'node_modules', '@threenative', 'playtest', 'dist', 'runner', 'cli.js');
  writeFileSync(cli, `
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    const output = args[args.indexOf('--artifacts') + 1];
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(output + '/after.png', Buffer.from('${PNG.sync.write(png).toString('base64')}', 'base64'));
    console.log(JSON.stringify({ pass: true, assertionResults: [{ pass: true }], acquisition: { completionWindow: {
      source: 'present-return', timebase: 'steady-clock-ms',
      samples: Array.from({ length: 300 }, (_, i) => ({ sequence: i + 1, completedAtMs: i * 20 }))
    } } }));
  `);
  const result = spawnSync(process.execPath, [BASE_CLI, '--project', f.project], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /300 native presents.*1 playtest assertions/u);
});

for (const [name, options, pattern] of [
  ['299 presents', { count: 299 }, /completion/u],
  ['callback counts instead of native presents', { source: 'render-callback-return' }, /completion/u],
  ['a completion gap', { gap: true }, /completion/u],
  ['blank capture', { blank: true }, /blank/u],
  ['failed runner', { status: 1 }, /runner/u],
]) {
  test(`owned-player verification rejects ${name} and cleans its scenario`, () => {
    const f = ownedSmokeFixture(options);
    assert.throws(() => verifyStarterDesktop({ project: f.project, frames: 300, run: f.run }), pattern);
    assert.equal(f.calls.length, 1);
    assert.equal(existsSync(f.calls[0].args[1]), false);
  });
}

test('a failed runner with no output names its exit status and the log it wrote', () => {
  // The capture smoke stopped with `runner failed: (empty stderr)` on both arms: the runner's stderr
  // was an empty string, so the exit status and the log path never reached the message.
  const f = ownedSmokeFixture({ status: 1, stdout: '' });
  assert.throws(
    () => verifyStarterDesktop({ project: f.project, frames: 300, run: f.run }),
    (error) => {
      assert.match(error.message, /runner failed: exit 1/u);
      assert.match(error.message, /starter-desktop\.log/u);
      return true;
    },
  );
});
