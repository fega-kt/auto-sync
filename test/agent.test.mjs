// Test lệnh gọi AI (claude / agy). Không chạy lệnh thật.
import test from 'node:test';
import assert from 'node:assert/strict';
import { agentCommand, agentName, commitTrailer } from '../lib/agent.mjs';

const input = { prompt: 'làm đi', addDir: '/aid', claude: { model: 'sonnet', maxBudgetUsd: 5 } };

test('chọn agent theo token đang có, ưu tiên claude', () => {
  assert.equal(agentName({}), 'claude');
  assert.equal(agentName({ GEMINI_API_KEY: 'g' }), 'agy');
  assert.equal(agentName({ GEMINI_API_KEY: 'g', CLAUDE_CODE_OAUTH_TOKEN: 't' }), 'claude');
  assert.equal(agentName({ GEMINI_API_KEY: 'g', ANTHROPIC_API_KEY: 'k' }), 'claude');
  assert.equal(agentName({ GEMINI_API_KEY: 'g', CLAUDE_CODE_OAUTH_TOKEN: '' }), 'agy'); // dòng để trống trong .env
});

test('claude: prompt qua stdin, giữ trần chi phí và danh sách quyền', () => {
  const c = agentCommand('claude', { ...input, env: { ADO_PAT: 'p' } });
  assert.equal(c.cmd, 'claude');
  assert.deepEqual(c.args.slice(0, 7), ['-p', '--model', 'sonnet', '--max-budget-usd', '5', '--permission-mode', 'acceptEdits']);
  assert.equal(c.options.input, 'làm đi');
  assert.equal(c.options.env.ADO_PAT, 'p');
  assert.ok(!c.args.includes('--dangerously-skip-permissions'));
});

test('agy: prompt là đối số của -p, không nhận bí mật, model tuỳ chọn', () => {
  const env = { PATH: '/bin', ADO_PAT: 'p', AUTOSYNC_MONGO_URI: 'm', CLAUDE_CODE_OAUTH_TOKEN: 't', ANTHROPIC_API_KEY: 'k', GEMINI_API_KEY: 'g' };
  const c = agentCommand('agy', { ...input, env });
  assert.equal(c.cmd, 'agy');
  assert.deepEqual(c.args.slice(-2), ['-p', 'làm đi']);
  assert.deepEqual(c.options.env, { PATH: '/bin', GEMINI_API_KEY: 'g' });
  assert.ok(!c.args.includes('--model'));
  const withModel = agentCommand('agy', { ...input, env: { AGY_MODEL: 'x' } });
  assert.equal(withModel.args[withModel.args.indexOf('--model') + 1], 'x');
});

test('đuôi Co-Authored-By chỉ dành cho claude', () => {
  assert.match(commitTrailer('claude'), /Co-Authored-By: Claude/);
  assert.equal(commitTrailer('agy'), '');
});
