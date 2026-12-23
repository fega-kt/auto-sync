// Đọc 1 bản ghi JSON từ stdin, ghi vào Mongo. Cấu hình qua biến môi trường:
//   AUTOSYNC_MONGO_URI (bắt buộc; không có thì bỏ qua, thoát 0), AUTOSYNC_MONGO_DB (mặc định "auto_sync"),
//   AUTOSYNC_MONGO_COLLECTION (mặc định "sync_history")
import { MongoClient } from 'mongodb';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// Nạp .env cạnh script này (biến đã có trong môi trường được ưu tiên hơn)
const envFile = fileURLToPath(new URL('./.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);
const uri = process.env.AUTOSYNC_MONGO_URI;
if (!uri) { console.log('SKIP: chưa đặt AUTOSYNC_MONGO_URI (trong .env hoặc biến môi trường)'); process.exit(0); }
let raw = ''; for await (const c of process.stdin) raw += c;
const rec = JSON.parse(raw.replace(/^\uFEFF/, ''));
for (const k of ['startedAt', 'finishedAt']) if (rec[k]) rec[k] = new Date(rec[k]);
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
try {
  await client.connect();
  const col = client.db(process.env.AUTOSYNC_MONGO_DB || 'auto_sync').collection(process.env.AUTOSYNC_MONGO_COLLECTION || 'sync_history');
  await col.createIndex({ repo: 1, toVersion: 1, startedAt: -1 });
  const r = await col.insertOne(rec);
  console.log('OK ' + r.insertedId);
} catch (e) { console.error('MONGO_ERROR: ' + e.message); process.exit(2); }
finally { await client.close(); }
