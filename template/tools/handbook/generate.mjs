import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

function parseArg(flag, fallback = null) {
  const idx = process.argv.indexOf(flag)
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1]
  return fallback
}

const repoRoot = path.resolve(parseArg('--root', process.cwd()))
const configPath = path.resolve(repoRoot, parseArg('--config', 'handbook/handbook.config.json'))
const outHtml = path.resolve(repoRoot, parseArg('--out', 'handbook/index.html'))

if (!existsSync(configPath)) {
  console.error(`[opc-handbook] Config not found: ${configPath}`)
  console.error('[opc-handbook] Create handbook/handbook.config.json first.')
  process.exit(1)
}

const cfg = JSON.parse(readFileSync(configPath, 'utf8'))
mkdirSync(path.dirname(outHtml), { recursive: true })

function getGitInfo() {
  try {
    const hash = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim()
    const date = execFileSync('git', ['log', '-1', '--format=%ci'], { cwd: repoRoot, encoding: 'utf8' }).trim()
    const changed = execFileSync('git', ['status', '--short'], { cwd: repoRoot, encoding: 'utf8' })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    return { hash, date, changed }
  } catch {
    return { hash: 'no-git', date: new Date().toISOString(), changed: [] }
  }
}

function parseVitestResults(relPath) {
  if (!relPath) return null
  const abs = path.resolve(repoRoot, relPath)
  if (!existsSync(abs)) return null
  try {
    const raw = JSON.parse(readFileSync(abs, 'utf8'))
    const suites = (raw.testResults || []).map((s) => {
      const rel = path.relative(repoRoot, s.name || '').replace(/\\/g, '/')
      const assertions = (s.assertionResults || []).map((a) => ({
        title: a.fullName || a.title || '',
        status: a.status,
        durationMs: Math.round(a.duration || 0),
      }))
      const passed = assertions.filter((a) => a.status === 'passed').length
      const failed = assertions.filter((a) => a.status === 'failed').length
      return { file: rel, status: s.status, passed, failed, total: assertions.length, assertions }
    })
    return {
      success: Boolean(raw.success),
      numTotalTests: raw.numTotalTests || 0,
      numPassedTests: raw.numPassedTests || 0,
      numFailedTests: raw.numFailedTests || 0,
      suites,
    }
  } catch {
    return null
  }
}

function summarizeSuites(suites, prefixes) {
  if (!suites || !prefixes || !prefixes.length) return null
  const matched = suites.filter((s) => prefixes.some((p) => s.file.startsWith(p)))
  const passed = matched.reduce((a, b) => a + b.passed, 0)
  const failed = matched.reduce((a, b) => a + b.failed, 0)
  const total = matched.reduce((a, b) => a + b.total, 0)
  return { passed, failed, total, status: total === 0 ? 'empty' : failed === 0 ? 'pass' : 'fail', suites: matched }
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const git = getGitInfo()
const vitest = parseVitestResults(cfg.vitestResultsFile)
const generatedAt = new Date().toLocaleString('zh-CN', { hour12: false })

const steps = (cfg.steps || []).map((s) => ({
  id: s.id,
  badge: s.badge || '',
  title: s.title || s.id,
  oneLiner: s.oneLiner || '',
  manualSteps: s.manualSteps || [],
  commands: s.commands || [],
  checks: s.checks || [],
  notDoing: s.notDoing || [],
  decisionsMadeForYou: s.decisionsMadeForYou || [],
  evidence: vitest ? summarizeSuites(vitest.suites, s.testPrefixes || []) : null,
}))

const payload = {
  project: cfg.project || path.basename(repoRoot),
  refreshCommand: cfg.refreshCommand || 'pnpm handbook',
  git,
  generatedAt,
  vitestSummary: vitest
    ? { success: vitest.success, passed: vitest.numPassedTests, failed: vitest.numFailedTests, total: vitest.numTotalTests }
    : null,
  steps,
}

const badgeHtml = vitest
  ? `<span class="pill ${vitest.success ? 'ok' : 'fail'} accept-only">${vitest.success ? '✅' : '❌'} 自动实测 ${vitest.numPassedTests}/${vitest.numTotalTests} 通过</span>`
  : `<span class="pill accept-only">ℹ️ 未接入自动测试产物</span>`

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${esc(payload.project)} — 向导级验收与使用指引</title>
<style>
  :root { --bg:#0f172a; --panel:#1e293b; --panel-2:#0b1220; --border:#334155; --text:#f1f5f9; --muted:#94a3b8; --accent:#38bdf8; --ok:#22c55e; --err:#ef4444; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; background:var(--bg); color:var(--text); line-height:1.6; }
  body.manual-mode .accept-only { display:none !important; }
  header { position:sticky; top:0; z-index:20; background:rgba(15,23,42,.94); backdrop-filter:blur(10px); border-bottom:1px solid var(--border); padding:14px 24px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; }
  .brand { display:flex; align-items:center; gap:12px; }
  .brand h1 { margin:0; font-size:18px; }
  .pill { display:inline-flex; align-items:center; gap:6px; padding:3px 10px; border-radius:999px; font-size:12px; font-weight:600; border:1px solid var(--border); background:var(--panel); }
  .pill.ok { border-color:rgba(34,197,94,.45); color:#86efac; background:rgba(34,197,94,.12); }
  .pill.fail { border-color:rgba(239,68,68,.5); color:#fca5a5; background:rgba(239,68,68,.12); }
  .header-actions { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
  button { cursor:pointer; border:1px solid var(--border); background:var(--panel); color:var(--text); padding:7px 13px; border-radius:8px; font-size:13px; font-weight:500; }
  button:hover { border-color:var(--accent); color:#fff; }
  button.primary { background:linear-gradient(135deg,#0284c7,#4f46e5); border-color:transparent; color:#fff; }
  .layout { display:grid; grid-template-columns:280px 1fr; max-width:1280px; margin:0 auto; min-height:calc(100vh - 64px); }
  @media (max-width:860px) { .layout { grid-template-columns:1fr; } aside { border-right:none; border-bottom:1px solid var(--border); } }
  aside { border-right:1px solid var(--border); padding:18px 14px; background:rgba(11,18,32,.55); }
  .progress-box { background:var(--panel); border:1px solid var(--border); border-radius:10px; padding:12px; margin-bottom:16px; }
  .progress-label { display:flex; justify-content:space-between; font-size:12px; color:var(--muted); margin-bottom:6px; }
  .bar { height:7px; background:#0f172a; border-radius:999px; overflow:hidden; }
  .bar > div { height:100%; background:linear-gradient(90deg,var(--ok),var(--accent)); transition:width .25s; }
  .nav-item { display:flex; align-items:flex-start; gap:10px; padding:10px 11px; border-radius:9px; cursor:pointer; margin-bottom:6px; border:1px solid transparent; }
  .nav-item:hover { background:rgba(56,189,248,.08); }
  .nav-item.active { background:rgba(56,189,248,.14); border-color:rgba(56,189,248,.45); }
  .nav-dot { width:22px; height:22px; border-radius:50%; flex-shrink:0; display:flex; align-items:center; justify-content:center; font-size:11px; font-weight:700; background:var(--panel); border:1px solid var(--border); color:var(--muted); margin-top:2px; }
  .nav-item.done .nav-dot { background:rgba(34,197,94,.2); border-color:var(--ok); color:#86efac; }
  .nav-title { font-size:13px; font-weight:600; }
  .nav-sub { font-size:11px; color:var(--muted); }
  main { padding:26px 32px 60px; }
  .step-badge { font-size:12px; color:var(--accent); font-weight:600; }
  .step-title { margin:4px 0 8px; font-size:26px; }
  .one-liner { font-size:15px; color:#cbd5e1; margin:0 0 22px; }
  .card { background:var(--panel); border:1px solid var(--border); border-radius:12px; padding:18px 20px; margin-bottom:18px; }
  .card h3 { margin:0 0 12px; font-size:15px; display:flex; align-items:center; justify-content:space-between; }
  ol.wizard-steps { margin:0; padding-left:20px; }
  ol.wizard-steps li { margin-bottom:9px; color:#e2e8f0; }
  .cmd-row { display:flex; align-items:center; justify-content:space-between; gap:10px; background:var(--panel-2); border:1px solid var(--border); border-radius:8px; padding:10px 12px; margin-top:10px; }
  .cmd-meta { font-size:11px; color:var(--muted); margin-bottom:3px; }
  .cmd-code { font-family:Consolas,monospace; font-size:12.5px; color:#7dd3fc; word-break:break-all; }
  .check-item { display:flex; align-items:flex-start; gap:10px; padding:10px 12px; border-radius:8px; background:rgba(15,23,42,.45); border:1px solid rgba(51,65,85,.7); margin-bottom:8px; cursor:pointer; }
  .check-item input { margin-top:4px; width:16px; height:16px; accent-color:var(--ok); }
  .check-item.checked { border-color:rgba(34,197,94,.45); background:rgba(34,197,94,.08); }
  .note-box { width:100%; min-height:68px; background:var(--panel-2); border:1px solid var(--border); border-radius:8px; color:var(--text); padding:10px 12px; font-size:13px; resize:vertical; }
  ul.plain { margin:0; padding-left:18px; color:var(--muted); font-size:13.5px; }
  details.suite { background:var(--panel-2); border:1px solid var(--border); border-radius:8px; padding:8px 12px; margin-bottom:8px; }
  details.suite summary { cursor:pointer; font-size:13px; font-weight:600; display:flex; justify-content:space-between; }
  .assert-list { margin:8px 0 2px; padding-left:16px; font-size:12px; color:#cbd5e1; max-height:220px; overflow:auto; }
  .footer-nav { display:flex; justify-content:space-between; align-items:center; margin-top:24px; padding-top:16px; border-top:1px solid var(--border); }
  .toast { position:fixed; bottom:20px; right:20px; background:#0284c7; color:#fff; padding:10px 16px; border-radius:8px; font-size:13px; font-weight:600; opacity:0; pointer-events:none; transition:opacity .2s; z-index:50; }
  .toast.show { opacity:1; }
  .meta-foot { margin-top:18px; font-size:12px; color:var(--muted); }
</style>
</head>
<body>
<header>
  <div class="brand">
    <h1>${esc(payload.project)} — 向导级验收与使用指引</h1>
    ${badgeHtml}
    <span class="pill accept-only">Commit: ${esc(git.hash)}</span>
  </div>
  <div class="header-actions">
    <button id="btnMode" onclick="toggleMode()">📖 切换：纯净用户手册模式</button>
    <button class="primary accept-only" onclick="exportReport()">📋 复制验收报告</button>
    <button class="accept-only" onclick="resetProgress()">↺ 清空勾选</button>
  </div>
</header>
<div class="layout">
  <aside>
    <div class="progress-box accept-only">
      <div class="progress-label"><span>人工验收进度</span><strong id="progressText">0 / 0</strong></div>
      <div class="bar"><div id="progressBar" style="width:0%"></div></div>
    </div>
    <div id="navList"></div>
    <div class="meta-foot accept-only">
      <div>生成时间：${esc(generatedAt)}</div>
      <div>刷新命令：<code>${esc(payload.refreshCommand)}</code></div>
    </div>
  </aside>
  <main id="mainContent"></main>
</div>
<div id="toast" class="toast">已复制</div>
<script>
const DATA = ${JSON.stringify(payload)};
const STORAGE_KEY = 'opc_acceptance_' + DATA.project + '_' + DATA.git.hash;
let state = (() => { try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || { checks:{}, notes:{} }; } catch { return { checks:{}, notes:{} }; } })();
let currentIndex = 0;
function saveState() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {} }
function showToast(m) { const el = document.getElementById('toast'); el.textContent = m; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 1800); }
function copyText(t) { navigator.clipboard.writeText(t).then(() => showToast('已复制')).catch(() => { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove(); showToast('已复制'); }); }
function toggleMode() { document.body.classList.toggle('manual-mode'); document.getElementById('btnMode').textContent = document.body.classList.contains('manual-mode') ? '🛠️ 切回：验收向导模式' : '📖 切换：纯净用户手册模式'; }
function resetProgress() { if (!confirm('清空当前勾选与批注？')) return; state = { checks:{}, notes:{} }; saveState(); render(); }
function esc(s) { return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function stepDone(s) { const t = (s.checks||[]).length; return { done: (s.checks||[]).filter(c => state.checks[c.id]).length, total: t }; }
function goStep(i) { currentIndex = Math.max(0, Math.min(DATA.steps.length - 1, i)); render(); window.scrollTo({ top:0, behavior:'smooth' }); }
function toggleCheck(id) { state.checks[id] = !state.checks[id]; saveState(); render(); }
function setNote(id, v) { state.notes[id] = v; saveState(); }
function exportReport() {
  const lines = ['# ' + DATA.project + ' 人工验收结论', '- Commit: \`' + DATA.git.hash + '\` (' + DATA.git.date + ')'];
  if (DATA.vitestSummary) lines.push('- 自动实测: ' + DATA.vitestSummary.passed + '/' + DATA.vitestSummary.total + (DATA.vitestSummary.success ? ' (PASS)' : ' (FAIL)'));
  lines.push('');
  for (const s of DATA.steps) {
    const r = stepDone(s); const note = (state.notes[s.id] || '').trim();
    lines.push('## ' + s.title + ' [' + r.done + '/' + r.total + ']');
    for (const c of (s.checks || [])) lines.push('- [' + (state.checks[c.id] ? 'x' : ' ') + '] ' + c.text);
    if (note) lines.push('- **批注/打回意见**: ' + note);
    lines.push('');
  }
  copyText(lines.join('\\n'));
}
function renderEvidence(ev) {
  if (!ev) return '';
  const b = ev.status === 'pass' ? '<span class="pill ok">✅ ' + ev.passed + '/' + ev.total + '</span>' : '<span class="pill fail">❌ ' + ev.failed + '/' + ev.total + '</span>';
  const d = ev.suites.map(s => '<details class="suite"><summary><span>' + (s.failed===0?'✅ ':'❌ ') + esc(s.file) + '</span><span>' + s.passed + '/' + s.total + '</span></summary><ul class="assert-list">' + s.assertions.map(a => '<li>' + (a.status==='passed'?'✅ ':'❌ ') + esc(a.title) + '</li>').join('') + '</ul></details>').join('');
  return '<div class="card accept-only"><h3><span>🧪 自动化实测证据</span>' + b + '</h3>' + d + '</div>';
}
function render() {
  let tot = 0, dn = 0;
  for (const s of DATA.steps) { const r = stepDone(s); tot += r.total; dn += r.done; }
  const pct = tot ? Math.round((dn / tot) * 100) : 0;
  document.getElementById('progressText').textContent = dn + ' / ' + tot + ' (' + pct + '%)';
  document.getElementById('progressBar').style.width = pct + '%';
  document.getElementById('navList').innerHTML = DATA.steps.map((s, idx) => {
    const r = stepDone(s); const isDone = r.total > 0 && r.done === r.total;
    return '<div class="nav-item ' + (idx===currentIndex?'active ':'') + (isDone?'done':'') + '" onclick="goStep(' + idx + ')"><div class="nav-dot">' + (isDone?'✓':idx) + '</div><div><div class="nav-title">' + esc(s.title) + '</div><div class="nav-sub">' + esc(s.badge) + '</div></div></div>';
  }).join('');
  const s = DATA.steps[currentIndex];
  if (!s) return;
  const cmds = (s.commands||[]).length ? '<div class="card"><h3>⚡ 一键命令</h3>' + s.commands.map(c => '<div class="cmd-row"><div><div class="cmd-meta">' + esc(c.label) + '</div><div class="cmd-code">' + esc(c.cmd) + '</div></div><button onclick="copyText(' + JSON.stringify(c.cmd).replace(/"/g,'&quot;') + ')">复制</button></div>').join('') + '</div>' : '';
  const decs = (s.decisionsMadeForYou||[]).length ? '<div class="card accept-only"><h3>🤖 我替你做的决定（无需中途打断）</h3><ul class="plain">' + s.decisionsMadeForYou.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>' : '';
  const chks = (s.checks||[]).length ? '<div class="card accept-only"><h3>✅ 10 秒人工验收勾选</h3>' + s.checks.map(c => '<label class="check-item ' + (state.checks[c.id]?'checked':'') + '"><input type="checkbox" ' + (state.checks[c.id]?'checked':'') + ' onchange="toggleCheck(\\'' + c.id + '\\')" /><span>' + esc(c.text) + '</span></label>').join('') + '<textarea class="note-box" placeholder="不满意直接写一句大白话批注，导出后发回给 Agent 修改..." oninput="setNote(\\'' + s.id + '\\', this.value)">' + esc(state.notes[s.id]||'') + '</textarea></div>' : '';
  const nd = (s.notDoing||[]).length ? '<div class="card"><h3>🚫 本版本不做什么</h3><ul class="plain">' + s.notDoing.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>' : '';
  document.getElementById('mainContent').innerHTML =
    '<div class="step-badge">' + esc(s.badge) + '</div><h2 class="step-title">' + esc(s.title) + '</h2><p class="one-liner">' + esc(s.oneLiner) + '</p>' +
    '<div class="card"><h3>🧭 怎么操作</h3><ol class="wizard-steps">' + (s.manualSteps||[]).map(m => '<li>' + esc(m) + '</li>').join('') + '</ol></div>' +
    cmds + decs + chks + renderEvidence(s.evidence) + nd +
    '<div class="footer-nav"><button ' + (currentIndex===0?'disabled style="opacity:.4"':'') + ' onclick="goStep(' + (currentIndex-1) + ')">← 上一步</button><span style="font-size:12px;color:#94a3b8">第 ' + (currentIndex+1) + ' / ' + DATA.steps.length + ' 步</span><button class="primary" ' + (currentIndex===DATA.steps.length-1?'onclick="exportReport()">📋 复制验收结论':'onclick="goStep(' + (currentIndex+1) + ')">下一步 →') + '</button></div>';
}
render();
</script>
</body>
</html>
`

writeFileSync(outHtml, html, 'utf8')
console.log(`[opc-handbook] Generated: ${outHtml}`)
