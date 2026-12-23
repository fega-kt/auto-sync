// Đọc và kiểm tra dòng kết quả của Claude: `RESULT_JSON: {...}` (schema: schemas/claude_result.schema.json).
// Trả về { ok: true, data } hoặc { ok: false, error }. Lấy dòng RESULT_JSON cuối cùng trong đầu ra.
export function parseClaudeResult(out, validate) {
  const hits = [...String(out).matchAll(/^\s*RESULT_JSON:\s*(\{.*\})\s*$/gm)];
  if (!hits.length) return { ok: false, error: 'không có dòng RESULT_JSON' };
  let data;
  try { data = JSON.parse(hits.at(-1)[1]); } catch (e) { return { ok: false, error: `RESULT_JSON không phải JSON hợp lệ (${e.message})` }; }
  if (!validate(data)) return { ok: false, error: 'RESULT_JSON sai schema: ' + validate.errors.map((e) => `${e.instancePath ? e.instancePath.slice(1) : 'gốc'} ${e.message}`).join('; ') };
  return { ok: true, data };
}
