#!/usr/bin/env node
// Nạp dữ liệu mẫu (3 repo hiện tại) vào 3 bảng cfg_* trong Mongo; mỗi dòng nhận một _id ObjectId.
//   node scripts/insert-config.mjs              # thêm dòng còn thiếu; dòng đã có thì GIỮ NGUYÊN (không ghi đè chỉnh sửa của bạn)
//   node scripts/insert-config.mjs --force      # ghi đè các dòng này bằng dữ liệu cũ
//   node scripts/insert-config.mjs --dry-run    # chỉ in ra, không ghi
// Cần AUTOSYNC_MONGO_URI (và tuỳ chọn AUTOSYNC_MONGO_DB) trong .env hoặc môi trường. Mỗi dòng được kiểm tra theo schemas/*.schema.json trước khi ghi.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { MongoClient, ObjectId } from 'mongodb';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (fs.existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));
const FORCE = process.argv.includes('--force');
const DRY = process.argv.includes('--dry-run');

// ---------- dữ liệu mẫu (không ghi _id: script tự cấp ObjectId) ----------
const DATA = {
  cfg_ai_delivery: [
    { url: 'https://ado.sharepoint.vn/Projects/AI-Delivery/_git/AI-Delivery', branch: 'main' },
  ],
  cfg_repos: [
    { url: 'https://ado.sharepoint.vn/Projects/phulong/_git/phulong', branch: 'main', enabled: true },
    { url: 'https://ado.sharepoint.vn/Projects/geleximco/_git/geleximco', branch: 'main', enabled: true },
    { url: 'https://ado.sharepoint.vn/Projects/RFA-V4/_git/RFA-V4', branch: 'master', enabled: true },
  ],
  cfg_pull_request: [
    { enabled: true, autoMerge: true, mergeStrategy: 'squash', deleteSourceBranch: true },
  ],
};

// ---------- kiểm tra theo schema ----------
const ajv = new Ajv({ allErrors: true, strict: false });
let bad = 0;
for (const [table, docs] of Object.entries(DATA)) {
  const validate = ajv.compile(JSON.parse(fs.readFileSync(path.join(root, 'schemas', `${table}.schema.json`), 'utf8')));
  for (const d of docs) if (!validate({ _id: 'placeholder', ...d })) { bad++; console.error(`SAI SCHEMA ${table}/${d._id}: ${validate.errors.map((e) => `${e.instancePath || 'dòng'} ${e.message}`).join('; ')}`); }
}
if (bad) process.exit(1);

if (DRY) {
  for (const [table, docs] of Object.entries(DATA)) { console.log(`${table}:`); for (const d of docs) console.log('  ', JSON.stringify(d)); }
  console.log('(dry-run: chưa ghi gì; khi ghi, mỗi dòng nhận một _id ObjectId)');
  process.exit(0);
}

// ---------- ghi ----------
const uri = process.env.AUTOSYNC_MONGO_URI;
if (!uri) { console.error('Thiếu AUTOSYNC_MONGO_URI (đặt trong .env hoặc biến môi trường)'); process.exit(1); }
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
try {
  await client.connect();
  const db = client.db(process.env.AUTOSYNC_MONGO_DB || 'auto_sync');
  console.log(`Database: ${db.databaseName}${FORCE ? '  (--force: ghi đè)' : ''}`);
  const now = new Date();
  for (const [table, docs] of Object.entries(DATA)) {
    const col = db.collection(table);
    let added = 0, kept = 0, replaced = 0;
    for (const d of docs) {
      // nhận diện dòng đã có: cfg_repos theo url; bảng 1 dòng thì là dòng duy nhất của bảng
      const filter = table === 'cfg_repos' ? { url: d.url } : {};
      const existing = await col.findOne(filter);
      const doc = { ...d, updatedAt: now };
      if (!existing) { await col.insertOne({ _id: new ObjectId(), ...doc }); added++; }
      else if (FORCE) { await col.replaceOne({ _id: existing._id }, doc); replaced++; }
      else kept++;
    }
    console.log(`  ${table}: thêm mới ${added}, giữ nguyên ${kept}, ghi đè ${replaced}`);
  }
  console.log('Xong. Kiểm tra: node sync.mjs --show-config');
} catch (e) { console.error('LỖI: ' + e.message.replace(/\/\/[^@]*@/, '//***@')); process.exit(1); }
finally { await client.close(); }
