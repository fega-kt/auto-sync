// Dựng Description (markdown) của PR từ templates/pr-description.md. Placeholder {{ten}}: thiếu giá trị hoặc template có placeholder lạ thì báo lỗi (không im lặng lệch).
import { vnParts } from './time.mjs';

const MAX = 3900; // ADO giới hạn 4000 ký tự

// " 28 files changed, 1200 insertions(+), 3 deletions(-)" -> "28 file thay đổi (+1200 −3)"
export function formatShortstat(raw) {
  const n = (re) => Number((raw?.match(re) ?? [])[1] ?? 0);
  const files = n(/(\d+) files? changed/), add = n(/(\d+) insertions?\(\+\)/), del = n(/(\d+) deletions?\(-\)/);
  return files ? `${files} file thay đổi (+${add} −${del})` : 'không đo được số file thay đổi';
}

// Giờ Việt Nam (GMT+7): "2026-12-23 11:30 (GMT+7)"
export function vnTime(date = new Date()) {
  const p = vnParts(date);
  return `${p.ymd} ${p.hm} (GMT+7)`;
}

export function renderPrDescription(template, v) {
  const vars = {
    current: v.current, target: v.target, aidSha: String(v.aidSha ?? '').slice(0, 7), summary: v.summary, shortstat: v.shortstat,
    changelogUrl: `${String(v.aidUrl).replace(/\/+$/, '')}?path=%2FCHANGELOG.md&version=GC${v.aidSha}`,
    todos: v.todos.length ? v.todos.map((t) => `- [ ] ${t}`).join('\n') : '- Không có việc nào.',
    mergeNote: v.autoMerge ? `PR tự merge khi qua hết policy (${v.mergeStrategy}); không bỏ qua policy.` : 'PR chờ người duyệt, không tự merge.',
    createdAt: vnTime(v.at ?? new Date()), host: v.host,
  };
  const text = template.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (!(k in vars)) throw new Error(`template PR có placeholder lạ: {{${k}}}`);
    if (vars[k] === undefined || vars[k] === null || vars[k] === '') throw new Error(`thiếu giá trị cho placeholder {{${k}}}`);
    return vars[k];
  }).trim();
  return text.length > MAX ? text.slice(0, MAX) + '\n\n…(đã cắt bớt)' : text;
}
