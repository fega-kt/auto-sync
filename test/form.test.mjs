// Test "form": khuôn đầu ra của Claude + template mô tả PR. Sửa prompt / schema / template mà làm lệch thì test này đỏ.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { parseClaudeResult } from '../lib/claude-result.mjs';
import { formatShortstat, renderPrDescription, vnTime } from '../lib/pr-description.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const validate = new Ajv({ allErrors: true, strict: false }).compile(JSON.parse(fs.readFileSync(path.join(root, 'schemas/claude_result.schema.json'), 'utf8')));
const template = fs.readFileSync(path.join(root, 'templates/pr-description.md'), 'utf8');
const prompt = fs.readFileSync(path.join(root, 'prompt.md'), 'utf8');
const sample = { current: '0.79.1', target: '0.84.1', aidSha: '5899af4e0c1d2b3a', aidUrl: 'https://ado.example/Projects/AI-Delivery/_git/AI-Delivery', shortstat: '28 file thay đổi (+1200 −3)', summary: 'Đã sync.', todos: ['Việc A', 'Việc B'], autoMerge: true, mergeStrategy: 'squash', host: 'zhizhu', at: new Date('2026-12-23T04:30:00Z') };

test('đọc RESULT_JSON hợp lệ (lấy dòng cuối cùng)', () => {
  const out = 'log...\nRESULT_JSON: {"status":"NEEDS_HUMAN","summary":"cũ","todos":[]}\nthêm\nRESULT_JSON: {"status":"OK","summary":"xong","todos":["a"]}\n';
  const r = parseClaudeResult(out, validate);
  assert.equal(r.ok, true); assert.equal(r.data.status, 'OK'); assert.deepEqual(r.data.todos, ['a']);
});
test('sai khuôn thì báo lỗi rõ, không đoán', () => {
  assert.match(parseClaudeResult('xong rồi', validate).error, /không có dòng RESULT_JSON/);
  assert.match(parseClaudeResult('RESULT_JSON: {"status":"OK","summary":"x"}', validate).error, /todos/);          // thiếu todos
  assert.match(parseClaudeResult('RESULT_JSON: {"status":"DONE","summary":"x","todos":[]}', validate).error, /status/); // status lạ
  assert.match(parseClaudeResult('RESULT_JSON: {"status":"OK","summary":"x","todos":[],"extra":1}', validate).error, /additional/); // trường thừa
  assert.match(parseClaudeResult('RESULT_JSON: {"status":"OK",}', validate).error, /JSON/);
  assert.equal(parseClaudeResult('RESULT: OK | kiểu cũ', validate).ok, false);
});
test('prompt nhúng schema và có ví dụ đúng khuôn', () => {
  assert.ok(prompt.includes('{{resultSchema}}'));
  for (const m of prompt.matchAll(/^RESULT_JSON: (\{.*\})$/gm)) assert.equal(validate(JSON.parse(m[1])), true, 'ví dụ trong prompt phải đúng schema: ' + m[1]);
});
test('template PR dựng được, đủ mục, giờ GMT+7', () => {
  const d = renderPrDescription(template, sample);
  for (const h of ['## Nâng fan-ai 0.79.1 → 0.84.1', '### Tóm tắt', '### Thay đổi', '### Đã kiểm tra', '### Việc cần làm sau khi merge', '### Ghi chú']) assert.ok(d.includes(h), h);
  assert.ok(d.includes('- [ ] Việc A') && d.includes('- [ ] Việc B'));
  assert.ok(d.includes('2026-12-23 11:30 (GMT+7)'), 'phải là giờ +7 (04:30 UTC = 11:30)');
  assert.ok(d.includes('version=GC5899af4e0c1d2b3a') && d.includes('`5899af4`'));
  assert.ok(!/\{\{/.test(d));
});
test('không có việc cần làm / không tự merge', () => {
  const d = renderPrDescription(template, { ...sample, todos: [], autoMerge: false });
  assert.ok(d.includes('- Không có việc nào.')); assert.ok(d.includes('PR chờ người duyệt'));
});
test('template có placeholder lạ hoặc thiếu giá trị thì báo lỗi', () => {
  assert.throws(() => renderPrDescription(template + '\n{{khongco}}', sample), /placeholder lạ/);
  assert.throws(() => renderPrDescription(template, { ...sample, summary: '' }), /thiếu giá trị/);
});
test('vnTime luôn là +7 bất kể múi giờ máy', () => {
  assert.equal(vnTime(new Date('2026-12-23T20:00:00Z')), '2026-12-24 03:00 (GMT+7)'); // qua nửa đêm
});
test('formatShortstat', () => {
  assert.equal(formatShortstat(' 28 files changed, 1200 insertions(+), 3 deletions(-)'), '28 file thay đổi (+1200 −3)');
  assert.equal(formatShortstat(''), 'không đo được số file thay đổi');
});

test('log: vnParts luôn là giờ Việt Nam', async () => {
  const { vnParts } = await import('../lib/time.mjs');
  assert.deepEqual(vnParts(new Date('2026-12-23T07:03:18Z')), { ymd: '2026-12-23', hm: '14:03', hms: '14:03:18' }); // server UTC 07:03 -> 14:03 VN
  assert.equal(vnParts(new Date('2026-12-23T20:00:00Z')).ymd, '2026-12-24'); // qua nửa đêm: sang ngày mới theo giờ VN
});

test('parseAdoUrl: dạng đầy đủ, dạng ngắn, tên có khoảng trắng', async () => {
  const { parseAdoUrl } = await import('../lib/ado-url.mjs');
  const a = parseAdoUrl('https://ado.example/Projects/phulong/_git/phulong');
  assert.deepEqual([a.coll, a.project, a.repo], ['https://ado.example/Projects', 'phulong', 'phulong']);
  const b = parseAdoUrl('https://ado.example/Projects/_git/AMVN-RFA'); // dạng ngắn
  assert.deepEqual([b.coll, b.project, b.repo], ['https://ado.example/Projects', 'AMVN-RFA', 'AMVN-RFA']);
  const c = parseAdoUrl('https://ado.example/Projects/_git/TNT%20-%20TVTL/');
  assert.deepEqual([c.coll, c.project, c.repo, c.name, c.slug], ['https://ado.example/Projects', 'TNT - TVTL', 'TNT - TVTL', 'TNT - TVTL', 'TNT_-_TVTL']);
  assert.equal(c.api, 'https://ado.example/Projects/TNT%20-%20TVTL/_apis/git/repositories/TNT%20-%20TVTL');
  assert.equal(c.web, 'https://ado.example/Projects/TNT%20-%20TVTL/_git/TNT%20-%20TVTL');
  assert.throws(() => parseAdoUrl('https://ado.example/khong-phai-repo'), /không tách được/);
});
