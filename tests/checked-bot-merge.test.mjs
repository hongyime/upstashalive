import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';

const execFile = promisify(execFileCallback);
const root = fileURLToPath(new URL('..', import.meta.url));

test('checked-bot-merge decision truth table', async () => {
  const { stderr } = await execFile('python3', ['tests/test_checked_bot_merge.py'], { cwd: root });
  assert.equal(stderr.includes('FAILED'), false);
  assert.match(stderr, /Ran 14 tests/);
  assert.match(stderr, /\bOK\b/);
});
