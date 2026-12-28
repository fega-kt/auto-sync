#!/usr/bin/env node
// Quét version AI-Delivery mới nhất; repo nào cũ hơn thì nhờ AI (claude hoặc agy, prompt.md) nâng lên.
// Mỗi repo làm trong git worktree riêng -> không đụng thay đổi đang làm dở của người dùng.
// Kết quả: nhánh chore/<uuid>/fan-ai-<ver> đã commit, push, mở PR, bật auto-complete (nếu có ADO_PAT), ghi lịch sử (Mongo + history.jsonl).
// Chạy được trên Windows và Linux/macOS.
//
//   node sync.mjs                 # chạy thật
//   node sync.mjs --dry-run       # chỉ báo repo nào cần nâng
//   node sync.mjs --only geleximco
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { parseClaudeResult } from './lib/claude-result.mjs';
import { formatShortstat, renderPrDescription } from './lib/pr-description.mjs';
import { vnParts } from './lib/time.mjs';
import { parseAdoUrl } from './lib/ado-url.mjs';
import { agentCommand, agentName, commitTrailer } from './lib/agent.mjs';
import { blockingChanges, isWaitingMerge } from './lib/repo-status.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here); // mỗi repo nằm ở <root>/<tên repo>
const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;

// ---------- cấu hình ----------
if (fs.existsSync(path.join(here, '.env'))) process.loadEnvFile(path.join(here, '.env')); // biến có sẵn được ưu tiên
// Một số repo commit cả __pycache__/*.pyc: chạy Python trong worktree sẽ ghi đè làm cây bẩn -> cấm mọi tiến trình con ghi .pyc
process.env.PYTHONDONTWRITEBYTECODE = '1';
let cfg, prCfg, claudeCfg; // gán trong applyConfig(): đọc từ 3 bảng cfg_* trong Mongo
const workRoot = path.join(here, '.work');
const logDir = path.join(here, 'logs');
const stateFile = path.join(here, 'state.json');
fs.mkdirSync(logDir, { recursive: true });

// ---------- log (che token) ----------
const secrets = () => ['ADO_PAT', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY'].map((k) => process.env[k]).filter(Boolean);
const adoAuth = () => 'Basic ' + Buffer.from(`:${process.env.ADO_PAT}`).toString('base64');
function mask(t) {
  t = String(t);
  if (process.env.ADO_PAT) t = t.replaceAll(adoAuth(), '***').replaceAll(Buffer.from(`:${process.env.ADO_PAT}`).toString('base64'), '***');
  for (const s of secrets()) t = t.replaceAll(s, '***');
  return t;
}
const hhmmss = (d = new Date()) => vnParts(d).hms; // log theo giờ Việt Nam (GMT+7), kể cả khi server để UTC
const ymd = (d = new Date()) => vnParts(d).ymd;
// Màu chỉ cho console (khi là terminal, hoặc đặt FORCE_COLOR=1; NO_COLOR=1 để tắt). File log luôn là chữ thường.
const useColor = !process.env.NO_COLOR && (process.env.FORCE_COLOR ? process.env.FORCE_COLOR !== '0' : process.stdout.isTTY);
const paint = (code, s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
function colorize(msg) {
  const m = /^([\w. -]+?): (.*)$/s.exec(msg); // "<repo>: nội dung"
  const [name, body] = m ? [m[1], m[2]] : ['', msg];
  const rest = (c) => (m ? `${paint('1;35', name)}: ${paint(c, body)}` : paint(c, body));
  if (/LỖI|THẤT BẠI|CẦN NGƯỜI|lỗi \d+ lần|cần người xử lý|thoát \d/.test(body)) return rest('1;31'); // đỏ
  if (/^OK ->/.test(body)) return rest('1;32'); // xanh lá đậm: sync thành công
  if (/đã push|đã mở PR|đã bật auto-complete/.test(body)) return rest('32'); // xanh lá
  if (/mới nhất \(|đã pull/.test(body)) return rest('2'); // mờ: không có gì mới
  if (/->|chờ merge|khôi phục|bỏ qua|chỉ fetch|có thay đổi chưa commit/.test(body)) return rest('33'); // vàng: đang nâng / cần chú ý
  return rest('0');
}
function log(m) {
  const msg = mask(m);
  const line = `[${hhmmss()}] ${msg}`;
  console.log(useColor ? `${paint('36', `[${hhmmss()}]`)} ${colorize(msg)}` : line);
  fs.appendFileSync(path.join(logDir, `${ymd()}.log`), line + '\n');
}

// ---------- git ----------
// Lệnh chạm mạng dùng PAT qua header (máy chủ Linux thường không có credential manager)
const NET = new Set(['fetch', 'clone', 'push']);
function git(dir, a, { allowFail = false } = {}) {
  const net = a.some((x) => NET.has(x));
  const full = [...(dir ? ['-C', dir] : []), ...(net && process.env.ADO_PAT ? ['-c', `http.extraheader=Authorization: ${adoAuth()}`] : []), ...a];
  const r = spawnSync('git', full, { encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status !== 0 && !allowFail) throw new Error(mask(`git ${a.join(' ')} [${dir ?? ''}] -> ${out}`));
  return r.status === 0 ? (r.stdout ?? '').trim() : '';
}
const ver = (s) => s.replace(/^v/, '').split('.').map(Number);
const cmp = (a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };

function resolveRepo(item) {
  const { url, branch } = item;
  const a = parseAdoUrl(url);
  const dir = path.join(root, a.name);
  if (!fs.existsSync(path.join(dir, '.git'))) { log(`Chưa có ${dir} -> git clone`); git(null, ['clone', '--quiet', url, dir]); }
  return { name: a.name, slug: a.slug, dir, url, branch, ado: a };
}

// Luôn fetch; chỉ fast-forward checkout hiện tại khi đang đúng nhánh cấu hình và cây sạch
function updateRepo(r) {
  git(r.dir, ['fetch', '--quiet', '--prune', 'origin']);
  const cur = git(r.dir, ['branch', '--show-current']);
  const dirty = git(r.dir, ['status', '--porcelain', '--untracked-files=no']).length > 0;
  if (cur !== r.branch) return log(`${r.name}: checkout đang ở '${cur}' (cấu hình '${r.branch}') -> chỉ fetch, không pull`);
  if (dirty) return log(`${r.name}: có thay đổi chưa commit -> chỉ fetch, không pull`);
  try { git(r.dir, ['merge', '--ff-only', '--quiet', `origin/${r.branch}`]); log(`${r.name}: đã pull origin/${r.branch} mới nhất`); }
  catch (e) { log(`${r.name}: không fast-forward được (${e.message}) -> bỏ qua pull`); }
}

// ---------- ADO: push + mở PR + auto-complete ----------
async function ado(url, method, body) {
  const res = await fetch(url, { method, headers: { Authorization: adoAuth(), 'Content-Type': 'application/json; charset=utf-8' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}
async function publishBranch(r, branch, base, title, desc) {
  const res = { pushed: false, prId: null, prUrl: null, autoMerge: false, error: null };
  if (!prCfg.enabled) return res;
  if (!process.env.ADO_PAT) { res.error = 'thiếu ADO_PAT trong .env -> chưa push/PR'; log(`${r.name}: ${res.error}`); return res; }
  try {
    const { api, web } = r.ado;
    git(r.dir, ['push', 'origin', `${branch}:${branch}`]);
    res.pushed = true; log(`${r.name}: đã push ${branch}`);
    const q = `${api}/pullrequests?searchCriteria.sourceRefName=refs/heads/${branch}&searchCriteria.targetRefName=refs/heads/${base}&searchCriteria.status=active&api-version=5.0`;
    let pr = (await ado(q, 'GET')).value?.[0];
    if (!pr) {
      pr = await ado(`${api}/pullrequests?api-version=5.0`, 'POST', { sourceRefName: `refs/heads/${branch}`, targetRefName: `refs/heads/${base}`, title, description: desc });
      log(`${r.name}: đã mở PR #${pr.pullRequestId}`);
    } else log(`${r.name}: PR #${pr.pullRequestId} đã có`);
    res.prId = pr.pullRequestId; res.prUrl = `${web}/pullrequest/${pr.pullRequestId}`;
    if (prCfg.autoMerge) {
      const me = (await ado(`${r.ado.coll}/_apis/connectionData?api-version=5.0-preview`, 'GET')).authenticatedUser.id;
      await ado(`${api}/pullrequests/${pr.pullRequestId}?api-version=5.0`, 'PATCH', {
        autoCompleteSetBy: { id: me },
        completionOptions: { mergeStrategy: prCfg.mergeStrategy, deleteSourceBranch: !!prCfg.deleteSourceBranch, mergeCommitMessage: title, bypassPolicy: false },
      });
      res.autoMerge = true; log(`${r.name}: đã bật auto-complete cho PR #${pr.pullRequestId}`);
    }
  } catch (e) { res.error = mask(e.message); log(`${r.name}: PUBLISH LỖI ${res.error}`); }
  return res;
}

// ---------- lịch sử ----------
// Ghi MỌI lượt quét (kể cả không cần nâng) vào Mongo + history.jsonl. Một kết nối cho cả lượt chạy.
const runId = `${ymd()}T${hhmmss().replaceAll(':', '')}-${process.pid}`;
let mongo = null, mongoDb = null, mongoCol = null, mongoTried = false;
async function getDb() {
  if (mongoDb || mongoTried) return mongoDb;
  mongoTried = true;
  const uri = process.env.AUTOSYNC_MONGO_URI;
  if (!uri) { log('mongo: bỏ qua (chưa đặt AUTOSYNC_MONGO_URI)'); return null; }
  try {
    const { MongoClient } = await import('mongodb');
    mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
    await mongo.connect();
    mongoDb = mongo.db(process.env.AUTOSYNC_MONGO_DB || 'auto_sync');
  } catch (e) { log(`mongo LỖI kết nối: ${mask(e.message)}`); mongoDb = null; }
  return mongoDb;
}
async function getCol() {
  if (mongoCol) return mongoCol;
  const db = await getDb();
  if (!db) return null;
  try {
    mongoCol = db.collection(process.env.AUTOSYNC_MONGO_COLLECTION || 'sync_history');
    await mongoCol.createIndex({ repo: 1, toVersion: 1, startedAt: -1 });
    await mongoCol.createIndex({ runId: 1 });
  } catch (e) { log(`history -> mongo LỖI: ${mask(e.message)}`); mongoCol = null; }
  return mongoCol;
}
async function writeHistory(rec) {
  const now = new Date().toISOString();
  rec = { runId, host: os.hostname(), startedAt: now, finishedAt: now, ...rec };
  fs.appendFileSync(path.join(here, 'history.jsonl'), JSON.stringify(rec) + '\n'); // luôn có bản local
  const col = await getCol();
  if (!col) return;
  try { await col.insertOne({ ...rec, startedAt: new Date(rec.startedAt), finishedAt: new Date(rec.finishedAt) }); }
  catch (e) { log(`history -> mongo LỖI: ${mask(e.message)}`); }
}
async function closeHistory() { try { await mongo?.close(); } catch { /* bỏ qua */ } }

// node sync.mjs --import-history <file.jsonl>: nạp bản ghi cũ (vd từ máy khác) vào Mongo, bỏ qua bản đã có
async function importHistory(file) {
  const col = await getCol();
  if (!col) { console.error('Không kết nối được Mongo (kiểm tra AUTOSYNC_MONGO_URI trong .env)'); process.exit(1); }
  let n = 0, dup = 0;
  for (const line of fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean)) {
    const rec = JSON.parse(line);
    const doc = { ...rec, startedAt: new Date(rec.startedAt), finishedAt: new Date(rec.finishedAt ?? rec.startedAt) };
    const r = await col.updateOne({ repo: doc.repo, toVersion: doc.toVersion, status: doc.status, startedAt: doc.startedAt }, { $setOnInsert: doc }, { upsert: true });
    r.upsertedCount ? n++ : dup++;
  }
  console.log(`Đã nạp ${n} bản ghi, bỏ qua ${dup} bản đã có.`);
  await closeHistory();
  process.exit(0);
}
if (args.includes('--import-history')) await importHistory(args[args.indexOf('--import-history') + 1]);

// ---------- config: 3 bảng trong Mongo (tên cố định), đọc lại mỗi lượt quét ----------
// Schema từng bảng: thư mục schemas/<tên bảng>.schema.json (JSON Schema; nguồn duy nhất cho kiểu, bắt buộc, mặc định). Trường lạ được bỏ qua.
const CFG = { aiDelivery: 'cfg_ai_delivery', repos: 'cfg_repos', pullRequest: 'cfg_pull_request' };
const ajv = new Ajv({ allErrors: true, strict: false });
const validators = Object.fromEntries(Object.values(CFG).map((name) => [name, ajv.compile(JSON.parse(fs.readFileSync(path.join(here, 'schemas', `${name}.schema.json`), 'utf8')))]));
const isObjectId = (id) => id?._bsontype === 'ObjectId' || id?._bsontype === 'ObjectID'; // BSON ObjectId
const validateResult = ajv.compile(JSON.parse(fs.readFileSync(path.join(here, 'schemas', 'claude_result.schema.json'), 'utf8'))); // khuôn đầu ra của AI
function schemaErrors(table, doc) { // trả về chuỗi lỗi, hoặc null nếu hợp lệ; _id bắt buộc là ObjectId
  const v = validators[table];
  const errs = v(doc) ? [] : v.errors.map((e) => `${e.instancePath ? e.instancePath.slice(1) : 'dòng'} ${e.message}`);
  if (!isObjectId(doc._id)) errs.push('_id phải là ObjectId (dòng cũ dùng UUID: chạy scripts/migrate-uuid-to-objectid.js)');
  return errs.length ? errs.join('; ') : null;
}
const stripMeta = ({ _id, updatedAt, ...rest }) => rest;
async function applyConfig() {
  const db = await getDb();
  if (!db) throw new Error('config: không kết nối được Mongo (kiểm tra AUTOSYNC_MONGO_URI trong .env) -> không chạy');
  const have = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  for (const name of Object.values(CFG)) if (!have.has(name)) { await db.createCollection(name); log(`config: đã tạo bảng ${name} (trống, cần bạn thêm dữ liệu)`); }
  // Bảng 1 dòng: phải có ĐÚNG 1 dòng
  const one = async (name) => {
    const rows = await db.collection(name).find({}).limit(2).toArray();
    if (rows.length > 1) throw new Error(`config: bảng ${name} phải có đúng 1 dòng (đang có nhiều hơn)`);
    return rows[0] ?? null;
  };
  const [ai, repos, pr] = await Promise.all([
    one(CFG.aiDelivery),
    db.collection(CFG.repos).find({}).sort({ url: 1 }).toArray(),
    one(CFG.pullRequest),
  ]);
  const missing = [!ai && CFG.aiDelivery, !repos.length && CFG.repos, !pr && CFG.pullRequest].filter(Boolean);
  if (missing.length) throw new Error(`config: bảng chưa có dữ liệu: ${missing.join(', ')} -> hãy thêm dữ liệu (xem readme mục 4)`);
  for (const [name, doc] of [[CFG.aiDelivery, ai], [CFG.pullRequest, pr]]) {
    const err = schemaErrors(name, doc);
    if (err) throw new Error(`config: ${name} sai schema: ${err} (xem schemas/${name}.schema.json)`);
  }
  const goodRepos = repos.filter((r) => {
    const err = schemaErrors(CFG.repos, r);
    if (err) log(`config: ${CFG.repos}/${r._id} sai schema -> bỏ qua repo này: ${err}`);
    return !err;
  });
  const seenUrls = new Set(); // trùng url (vd thêm hai lần với _id khác nhau) thì chỉ dùng dòng đầu
  for (let i = goodRepos.length - 1; i >= 0; i--) {
    const u = goodRepos[i].url.replace(/\/+$/, '').toLowerCase();
    if (seenUrls.has(u)) { log(`config: ${CFG.repos}/${goodRepos[i]._id} trùng url với dòng khác -> bỏ qua dòng này`); goodRepos.splice(i, 1); } else seenUrls.add(u);
  }
  if (!goodRepos.length) throw new Error(`config: ${CFG.repos} không có dòng nào hợp lệ (xem schemas/${CFG.repos}.schema.json)`);
  cfg = { aiDelivery: stripMeta(ai), repos: goodRepos.map(stripMeta).filter((r) => r.enabled) }; // enabled:false = tạm tắt repo
  prCfg = stripMeta(pr);
  claudeCfg = { model: 'sonnet', maxBudgetUsd: 5 };
}
// node sync.mjs --show-config: in config đang đọc được từ Mongo
try { await applyConfig(); } catch (e) { log(`LỖI CHUNG: ${e.message}`); await closeHistory(); process.exit(1); }
if (args.includes('--show-config')) { console.log(JSON.stringify({ ...cfg, pullRequest: prCfg }, null, 2)); await closeHistory(); process.exit(0); }

// ---------- state + khóa ----------
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8').replace(/^\uFEFF/, '')) : {};
const saveState = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
const lock = path.join(here, '.lock');
if (fs.existsSync(lock)) {
  const ageMin = (Date.now() - fs.statSync(lock).mtimeMs) / 60000;
  if (ageMin < 180) { log(`Đang có lượt chạy khác (lock ${Math.round(ageMin)} phút) -> bỏ qua`); process.exit(0); }
}
fs.writeFileSync(lock, String(process.pid));
const cleanup = () => fs.rmSync(lock, { force: true });
process.on('exit', cleanup);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(1));

// ---------- chính ----------
async function processRepo(r, target, latestTag, aid) {
  const base = r.branch;
  updateRepo(r);
  const current = JSON.parse(git(r.dir, ['show', `origin/${base}:.fan-ai/manifest.json`])).version;
  // mỗi lượt quét đều ghi một bản ghi (trừ --dry-run để không làm bẩn lịch sử)
  const note = (status, extra = {}) => DRY ? null : writeHistory({ kind: 'check', status, repo: r.name, url: r.url, baseBranch: base, fromVersion: current, toVersion: target, aiDeliveryTag: latestTag, ...extra });
  if (cmp(current, target) >= 0) { log(`${r.name}: ${current} đã mới nhất (origin/${base})`); await note('UP_TO_DATE'); return; }

  const legacyBranch = `chore/fan-ai-${target}`; // tên cũ, chưa có uuid
  const key = `${r.name}@${target}`;
  const title = `chore(ai): fan-ai ${target}`;
  // Tên có uuid để không trùng; state nhớ tên đã tạo, lượt thử lại dùng lại đúng tên đó
  const known = state[key]?.branch ?? (state[key]?.status === 'OK' ? legacyBranch : null);
  const has = !!known && git(r.dir, ['branch', '--list', known]).length > 0;
  const remoteBranch = git(r.dir, ['branch', '-r', '--format=%(refname:lstrip=3)', '--list', `origin/${legacyBranch}`, `origin/chore/*/fan-ai-${target}`]).split(/\r?\n/)[0];
  const hasRemoteBranch = !!remoteBranch;
  const branch = (has ? known : remoteBranch) || known || `chore/${randomUUID()}/fan-ai-${target}`;
  // nhánh của lượt hỏng thì đi tiếp xuống kiểm tra NEEDS_HUMAN / số lần thử
  if (isWaitingMerge({ hasBranch: has, hasRemoteBranch, status: state[key]?.status })) { // đã OK nhưng chưa có PR (vd chưa có PAT lúc đó) -> đẩy lên
    const st = state[key];
    if (st?.status === 'OK' && !st.prId && prCfg.enabled && process.env.ADO_PAT && !DRY) {
      const pub = await publishBranch(r, branch, base, title, st.desc ?? `Nâng fan-ai ${current} → ${target} (tự động bởi auto-sync).\n\n${st.note}`);
      if (pub.prId) { state[key] = { status: 'OK', branch, at: st.at, note: st.note, desc: st.desc, prId: pub.prId, prUrl: pub.prUrl, autoMerge: pub.autoMerge }; saveState(); }
      await note('PUBLISHED', { branch, pushed: pub.pushed, prId: pub.prId, prUrl: pub.prUrl, autoMerge: pub.autoMerge, publishError: pub.error });
    } else { log(`${r.name}: ${current} -> ${target} đã có nhánh ${branch}, chờ merge`); await note('WAITING_MERGE', { branch, prId: st?.prId ?? null, prUrl: st?.prUrl ?? null }); }
    return;
  }
  if (state[key]?.status === 'NEEDS_HUMAN') { log(`${r.name}: ${key} cần người xử lý (${state[key].note}) -> không thử lại`); await note('SKIPPED_NEEDS_HUMAN', { branch, note: state[key].note }); return; }
  if ((state[key]?.tries ?? 0) >= 3) { log(`${r.name}: ${key} đã lỗi 3 lần -> dừng`); await note('SKIPPED_RETRY_LIMIT', { branch, note: state[key].note }); return; }

  log(`${r.name}: ${current} -> ${target} (base origin/${base})`);
  if (DRY) return;

  // worktree AI-Delivery đúng tag
  const aidWt = path.join(workRoot, `AI-Delivery-${target}-${aidSha.slice(0, 7)}`);
  if (!fs.existsSync(path.join(aidWt, 'bin', 'fan-ai.mjs'))) {
    fs.rmSync(aidWt, { recursive: true, force: true });
    git(aid, ['worktree', 'unlock', aidWt], { allowFail: true });
    git(aid, ['worktree', 'prune']);
    git(aid, ['worktree', 'add', '--detach', aidWt, aidSha]);
  }
  // worktree dự án
  const wt = path.join(workRoot, `${r.slug}-${target}`);
  if (fs.existsSync(wt)) git(r.dir, ['worktree', 'remove', '--force', wt], { allowFail: true });
  fs.rmSync(wt, { recursive: true, force: true });
  git(r.dir, ['worktree', 'prune']);
  git(r.dir, ['worktree', 'add', '-B', branch, wt, `origin/${base}`]);

  // nhờ AI (claude hoặc agy)
  const prompt = fs.readFileSync(path.join(here, 'prompt.md'), 'utf8')
    .replaceAll('{{repo}}', r.name).replaceAll('{{current}}', current).replaceAll('{{target}}', target)
    .replaceAll('{{resultSchema}}', JSON.stringify(JSON.parse(fs.readFileSync(path.join(here, 'schemas', 'claude_result.schema.json'), 'utf8')), null, 2)).replaceAll('{{sha}}', aidSha.slice(0, 7)).replaceAll('{{branch}}', branch).replaceAll('{{base}}', base).replaceAll('{{aidDir}}', aidWt).replaceAll('{{coAuthor}}', commitTrailer(agent));
  const d = new Date();
  const runLog = path.join(logDir, `${ymd(d).replaceAll('-', '')}-${vnParts(d).hm.replace(':', '')}-${r.slug}-${target}.txt`);
  const startedAt = new Date();
  log(`${r.name}: gọi ${agent}`);
  const call = agentCommand(agent, { prompt, addDir: aidWt, claude: claudeCfg });
  const c = spawnSync(call.cmd, call.args, { cwd: wt, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...call.options });
  const out = mask(`${c.stdout ?? ''}${c.stderr ?? ''}${c.error ? '\n' + c.error.message : ''}`);
  fs.writeFileSync(runLog, out);
  const parsed = parseClaudeResult(out, validateResult); // { ok, data | error }
  // không có kết quả (hết hạn mức, lỗi đăng nhập, quá giờ...) -> đưa nguyên nhân ra log chính, khỏi phải mở runLog
  if (!parsed.ok) log(`${r.name}: ${agent} thoát ${c.status}${c.signal ? ` (${c.signal})` : ''}, cuối đầu ra: ${out.trim().slice(-400) || '(trống)'}`);

  let newVer = null;
  try { newVer = JSON.parse(fs.readFileSync(path.join(wt, '.fan-ai', 'manifest.json'), 'utf8')).version; } catch { /* để null */ }
  // Hook của dự án có thể sửa file (vd docs/ai/brief.md) sau commit: ghi log, khôi phục về bản đã commit, rồi bắt buộc `fan-ai check` = 0
  let leftover = git(wt, ['status', '--porcelain']);
  if (leftover) {
    log(`${r.name}: sau commit còn thay đổi chưa commit, khôi phục: ${leftover.split(/\r?\n/).map((l) => l.trim()).join(' | ')}`);
    try { git(wt, ['checkout', '--', '.']); } catch (e) { log(`${r.name}: khôi phục lỗi: ${e.message}`); }
    leftover = git(wt, ['status', '--porcelain']);
    if (leftover) log(`${r.name}: khôi phục xong vẫn còn: ${leftover.split(/\r?\n/).map((l) => l.trim()).join(' | ')}`);
  }
  const chk = spawnSync('node', [path.join(aidWt, 'bin', 'fan-ai.mjs'), 'check'], { cwd: wt, encoding: 'utf8' });
  const checkOk = chk.status === 0;
  if (!checkOk) log(`${r.name}: fan-ai check thoát ${chk.status}: ${mask(`${chk.stdout ?? ''}${chk.stderr ?? ''}`).trim().slice(0, 400)}`);
  const dirty = blockingChanges(leftover).length > 0 || !checkOk;
  const committed = Number(git(wt, ['rev-list', '--count', `origin/${base}..HEAD`])) > 0;
  const rec = { kind: 'sync', agent, repo: r.name, url: r.url, fromVersion: current, toVersion: target, branch, baseBranch: base, runLog, host: os.hostname() };
  const timing = () => ({ startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(), durationSec: Math.round((Date.now() - startedAt) / 1000) });

  if (parsed.ok && parsed.data.status === 'OK' && newVer === target && committed && !dirty) {
    log(`${r.name}: OK -> ${branch} | ${parsed.data.summary}`);
    const desc = renderPrDescription(fs.readFileSync(path.join(here, 'templates', 'pr-description.md'), 'utf8'), {
      current, target, aidSha, aidUrl: cfg.aiDelivery.url, shortstat: formatShortstat(git(wt, ['diff', '--shortstat', `origin/${base}..HEAD`])),
      summary: parsed.data.summary, todos: parsed.data.todos, autoMerge: prCfg.autoMerge, mergeStrategy: prCfg.mergeStrategy, host: os.hostname() });
    const pub = await publishBranch(r, branch, base, title, desc);
    await writeHistory({ ...rec, status: 'OK', commit: git(wt, ['rev-parse', 'HEAD']), pushed: pub.pushed, prId: pub.prId, prUrl: pub.prUrl, autoMerge: pub.autoMerge, publishError: pub.error, note: parsed.data.summary, todos: parsed.data.todos, ...timing() });
    state[key] = { status: 'OK', branch, at: new Date().toISOString(), note: parsed.data.summary, desc, prId: pub.prId, prUrl: pub.prUrl, autoMerge: pub.autoMerge };
    git(r.dir, ['worktree', 'remove', '--force', wt]); // nhánh vẫn còn trong repo
  } else {
    const detail = `version=${newVer} committed=${committed} dirty/check-fail=${dirty}`;
    const note = parsed.ok ? `${parsed.data.summary} (${detail})` : `đầu ra ${agent} sai khuôn: ${parsed.error} (${detail})`;
    const human = parsed.ok && parsed.data.status === 'NEEDS_HUMAN';
    const status = human ? 'NEEDS_HUMAN' : 'FAILED';
    log(`${r.name}: THẤT BẠI/CẦN NGƯỜI -> ${note} (worktree giữ ở ${wt}, log ${runLog})`);
    await writeHistory({ ...rec, status, commit: null, pushed: false, note, worktree: wt, ...timing() });
    state[key] = { status, branch, tries: (state[key]?.tries ?? 0) + 1, at: new Date().toISOString(), note };
  }
  saveState();
}

let aidSha = null, agent = null;
try {
  agent = agentName();
  // thiếu lệnh thì dừng cả lượt, tránh mỗi repo tính một lần lỗi (tối đa 3)
  if (!DRY) { const probe = spawnSync(agent, ['--version'], { encoding: 'utf8', timeout: 30_000 }); if (probe.error) throw new Error(`không chạy được lệnh '${agent}': ${probe.error.message}`); }
  const aidRepo = resolveRepo(cfg.aiDelivery);
  const aid = aidRepo.dir;
  updateRepo(aidRepo);
  // "Mới nhất" = version trong package.json trên nhánh cấu hình của AI-Delivery (không dựa vào tag: tag có thể chậm hơn nhánh chính)
  const target = JSON.parse(git(aid, ['show', `origin/${aidRepo.branch}:package.json`])).version;
  const aidRef = git(aid, ['rev-parse', `origin/${aidRepo.branch}`]);
  const latestTag = `v${target}@${aidRef.slice(0, 7)}`; // nhãn dùng cho log / lịch sử
  log(`AI-Delivery mới nhất: ${target} (origin/${aidRepo.branch} ${aidRef.slice(0, 7)})`);
  aidSha = aidRef;

  for (const item of cfg.repos) {
    let name = item.url; // dùng tạm nếu url sai tới mức không đọc được tên
    try { // clone cũng nằm trong try: một repo lỗi không được chặn các repo phía sau
      name = parseAdoUrl(item.url).name;
      if (ONLY && name !== ONLY) continue;
      await processRepo(resolveRepo(item), target, latestTag, aid);
    } catch (e) { log(`${name}: LỖI ${e.message}`); if (!DRY) await writeHistory({ kind: 'check', status: 'ERROR', repo: name, url: item.url, baseBranch: item.branch, toVersion: target, aiDeliveryTag: latestTag, note: mask(e.message) }); }
  }
} catch (e) { log(`LỖI CHUNG: ${e.message}`); process.exitCode = 1; if (!DRY) await writeHistory({ kind: 'check', status: 'ERROR', repo: 'AI-Delivery', note: mask(e.message) }); }
await closeHistory();
