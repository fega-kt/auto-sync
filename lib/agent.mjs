// Dựng lệnh gọi AI: `claude` hoặc `agy` (Antigravity CLI), chọn theo token đang có.
export const AGY_TIMEOUT_MIN = 30;

const CLAUDE_TOOLS = 'Read,Edit,Write,Glob,Grep,Bash(node:*),Bash(git add:*),Bash(git commit:*),Bash(git status:*),Bash(git diff:*),Bash(git log:*),Bash(ls:*),Bash(cat:*)';
// agy chạy với mọi quyền được tự duyệt -> không đưa cho nó các bí mật mà bước nâng không cần
const AGY_HIDDEN_ENV = ['ADO_PAT', 'AUTOSYNC_MONGO_URI', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'];

// Có token Claude -> claude; chỉ có GEMINI_API_KEY -> agy; không có token nào -> claude (máy đã đăng nhập sẵn)
export function agentName(env = process.env) {
  const has = (k) => !!env[k]?.trim();
  if (has('CLAUDE_CODE_OAUTH_TOKEN') || has('ANTHROPIC_API_KEY')) return 'claude';
  return has('GEMINI_API_KEY') ? 'agy' : 'claude';
}

// Dòng thêm vào prompt.md về đuôi message commit
export const commitTrailer = (agent) => (agent === 'claude'
  ? 'Cuối message commit thêm dòng trống rồi: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.'
  : '');

// Trả về { cmd, args, options } cho spawnSync
export function agentCommand(agent, { prompt, addDir, claude, env = process.env }) {
  if (agent === 'claude') {
    return {
      cmd: 'claude',
      args: ['-p', '--model', claude.model, '--max-budget-usd', String(claude.maxBudgetUsd),
        '--permission-mode', 'acceptEdits', '--allowedTools', CLAUDE_TOOLS, '--add-dir', addDir],
      options: { input: prompt, env },
    };
  }
  const childEnv = Object.fromEntries(Object.entries(env).filter(([k]) => !AGY_HIDDEN_ENV.includes(k.toUpperCase())));
  const model = env.AGY_MODEL?.trim();
  return {
    cmd: 'agy',
    // agy không có trần chi phí, chỉ giới hạn được thời gian; prompt đi qua đối số của -p
    args: ['--add-dir', addDir, '--dangerously-skip-permissions', '--print-timeout', `${AGY_TIMEOUT_MIN}m`,
      ...(model ? ['--model', model] : []), '-p', prompt],
    options: { env: childEnv, timeout: (AGY_TIMEOUT_MIN + 5) * 60_000 },
  };
}
