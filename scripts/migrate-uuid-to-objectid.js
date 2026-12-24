// Migrate _id của 3 bảng cfg_* từ UUID (Binary subtype 4) sang ObjectId.
// Chạy trong NoSQLBooster (chọn database auto_sync) hoặc: mongosh <uri>/auto_sync scripts/migrate-uuid-to-objectid.js
// Mongo không cho sửa _id tại chỗ nên: chèn bản sao với _id ObjectId mới rồi xoá dòng cũ. Chạy lại an toàn (dòng đã là ObjectId thì bỏ qua).
// Đặt DRY = true để chỉ xem trước, không ghi.
const DRY = false;
["cfg_ai_delivery", "cfg_repos", "cfg_pull_request"].forEach(function (name) {
  const col = db.getCollection(name);
  let moved = 0, kept = 0;
  col.find().toArray().forEach(function (d) {
    if (d._id instanceof ObjectId) { kept++; return; }
    const oldId = d._id;
    const copy = Object.assign({}, d, { _id: new ObjectId() });
    if (!DRY) { col.insertOne(copy); col.deleteOne({ _id: oldId }); }
    moved++;
  });
  print(name + ": đổi " + moved + ", đã là ObjectId " + kept + (DRY ? "  (dry-run)" : ""));
});
