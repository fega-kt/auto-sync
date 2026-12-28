import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockingChanges, isWaitingMerge } from '../lib/repo-status.mjs';

test('lượt hỏng (hoặc đã xoá khoá state) chỉ để lại nhánh local -> không phải chờ merge', () => {
  for (const status of ['FAILED', 'NEEDS_HUMAN', undefined]) assert.equal(isWaitingMerge({ hasBranch: true, hasRemoteBranch: false, status }), false);
});

test('nhánh đã lên origin, hoặc lượt OK -> chờ merge', () => {
  assert.equal(isWaitingMerge({ hasBranch: true, hasRemoteBranch: true, status: 'FAILED' }), true);
  assert.equal(isWaitingMerge({ hasBranch: true, hasRemoteBranch: false, status: 'OK' }), true);
  assert.equal(isWaitingMerge({ hasBranch: false, hasRemoteBranch: false, status: undefined }), false);
});

test('bỏ qua .pyc bị sửa, giữ mọi thay đổi khác', () => {
  assert.deepEqual(blockingChanges('M .claude/s/__pycache__/core.cpython-310.pyc\n M .claude/s/__pycache__/x.cpython-310.pyc'), []);
  assert.deepEqual(blockingChanges('M docs/ai/brief.md\n D a/__pycache__/x.pyc\n?? new.txt'), ['M docs/ai/brief.md', 'D a/__pycache__/x.pyc', '?? new.txt']);
  assert.deepEqual(blockingChanges(''), []);
});
