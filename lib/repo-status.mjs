// Quyết định dựa trên trạng thái của một repo (hàm thuần để test được).

// Nhánh chore/<uuid>/fan-ai-<ver> được tạo trước khi gọi AI, nên lượt hỏng cũng để lại nhánh local.
// Chỉ coi là "chờ merge" khi nhánh đã lên origin, hoặc state ghi lượt đó OK (chưa push vì thiếu PAT / tắt PR).
export const isWaitingMerge = ({ hasBranch, hasRemoteBranch, status }) =>
  hasRemoteBranch || (hasBranch && status === 'OK');

// Thay đổi còn sót làm lượt nâng bị coi là hỏng. Bỏ qua file .pyc bị sửa: là bytecode rác một số repo lỡ commit,
// và phần chưa commit không đi theo nhánh được push. Đầu vào: `git status --porcelain` (đã bị trim).
export const blockingChanges = (porcelain) =>
  String(porcelain).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^M\s.*__pycache__\/[^/]+\.pyc"?$/.test(l));
