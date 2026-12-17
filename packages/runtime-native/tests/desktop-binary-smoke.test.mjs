import { expect, test } from 'vitest';
import {
  analyzeRuntimeVersion,
  presetForPlatform,
  releaseBinaryPaths,
} from '../scripts/verify-desktop-binary-smoke.mjs';

test('release runtime version output requires a clean exit and a named release', () => {
  expect(
    analyzeRuntimeVersion({
      status: 0,
      stdout: 'TN_COLD_START:{\"segment\":\"process\",\"atMs\":0.000}\nMystral Native Runtime v0.3.44\n',
    }),
  ).toBe('Mystral Native Runtime v0.3.44');
  expect(() => analyzeRuntimeVersion({ status: 1, stdout: 'Mystral Native Runtime v0.3.44' })).toThrow(
    'exited 1',
  );
  expect(() => analyzeRuntimeVersion({ status: 0, stdout: 'Usage: mystral <script>' })).toThrow(
    'did not name a release version',
  );
});

test('release binary paths follow the desktop preset and executable suffix', () => {
  expect(presetForPlatform('darwin')).toBe('tn-macos');
  expect(presetForPlatform('win32')).toBe('tn-windows');
  expect(presetForPlatform('linux')).toBe('tn-linux');
  expect(releaseBinaryPaths('win32')).toMatchObject({
    runtime: expect.stringMatching(/[\\/]tn-windows[\\/]mystral\.exe$/u),
    tools: expect.stringMatching(/[\\/]tn-windows[\\/]mystral-tools\.exe$/u),
  });
  expect(releaseBinaryPaths('linux')).toMatchObject({
    runtime: expect.stringMatching(/[\\/]tn-linux[\\/]mystral$/u),
    tools: expect.stringMatching(/[\\/]tn-linux[\\/]mystral-tools$/u),
  });
});
