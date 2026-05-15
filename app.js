/* ===============================================
 * 部门日报系统 - 主应用（基于 GitHub Issues）
 *   - 组员只能写/看自己的日报
 *   - 组长可以看所有人
 *   - 用 Bot PAT 调 Issues API（每次都从 session 拿）
 * =============================================== */

const session = getSession();
if (!session) { location.href = './index.html'; }

const { username, displayName, role, botPat, teamKey, dataRepo } = session || {};
const isLeader = role === 'leader';

let allUsersFromSiteConfig = []; // 来自 users.json 的成员列表
let visibleUsernames = []; // 当前用户能看到的 username 列表

/* ---------- 顶栏 ---------- */
document.getElementById('userAvatar').textContent = initials(displayName);
document.getElementById('userName').textContent = displayName;
document.getElementById('roleBadge').textContent = isLeader ? '组长' : '组员';
document.getElementById('roleBadge').classList.add(isLeader ? 'badge-leader' : 'badge-member');
document.getElementById('logoutBtn').onclick = () => {
  clearSession();
  location.href = './index.html';
};
document.getElementById('boardScopeTip').textContent =
  isLeader ? '（组长权限：可查看全部组员）' : '（组员权限：只能查看自己）';

/* ---------- 站点配置（用户列表） ---------- */
async function ensureUsersLoaded() {
  if (allUsersFromSiteConfig.length) return;
  const cfg = await loadSiteConfig();
  allUsersFromSiteConfig = cfg.users.map((u) => ({
    username: u.username,
    displayName: u.displayName,
    role: u.role || 'member',
  }));
  if (isLeader) {
    visibleUsernames = allUsersFromSiteConfig.map((u) => u.username);
  } else {
    visibleUsernames = [username];
  }
}

/* ---------- 自动建基础标签 ---------- */
async function ensureBaseLabels() {
  await ensureLabel(botPat, dataRepo, 'daily-report', '0e8a16', '日报');
  await ensureLabel(botPat, dataRepo, `author:${username}`, 'b60205', `${displayName} 的日报`);
}
ensureBaseLabels().catch(() => {});

/* ---------- Tab 切换 ---------- */
document.querySelectorAll('.nav-item').forEach((it) => {
  it.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach((n) => n.classList.remove('active'));
    it.classList.add('active');
    const p = it.dataset.page;
    ['submit', 'mine', 'board'].forEach((x) => {
      document.getElementById('sub-' + x).classList.toggle('hidden', x !== p);
    });
    if (p === 'submit') loadSubmit();
    if (p === 'mine') loadMine();
    if (p === 'board') initBoardIfNeeded();
  });
});

/* ===========================================================
 * 写日报 / 编辑
 * =========================================================== */
const reportForm = document.getElementById('reportForm');
const reportDateEl = document.getElementById('reportDate');
const statusBox = document.getElementById('statusBox');
const submitAlert = document.getElementById('submitAlert');
const viewOnGh = document.getElementById('viewOnGh');
let currentIssue = null;

reportDateEl.value = todayStr();
reportDateEl.max = todayStr();
reportDateEl.addEventListener('change', loadSubmit);

function showSubmitAlert(msg, type = 'error') {
  submitAlert.innerHTML = msg ? `<div class="alert alert-${type}">${msg}</div>` : '';
}
function setFormDisabled(d) {
  ['completed', 'plan', 'problems'].forEach((n) => (reportForm[n].disabled = d));
  document.getElementById('saveBtn').disabled = d;
}

async function findMyIssueForDate(date) {
  const q = `repo:${dataRepo} is:issue label:daily-report label:"author:${username}" label:"report-date:${date}"`;
  const r = await ghApi(botPat, `/search/issues?q=${encodeURIComponent(q)}&per_page=1`);
  return (r.items && r.items[0]) || null;
}

async function loadSubmit() {
  showSubmitAlert('');
  viewOnGh.style.display = 'none';
  const date = reportDateEl.value;
  if (!date) return;
  statusBox.value = '加载中...';
  setFormDisabled(true);
  try {
    currentIssue = await findMyIssueForDate(date);
    if (currentIssue) {
      const p = await parseIssue(currentIssue, teamKey);
      reportForm.completed.value = p.completed;
      reportForm.plan.value = p.plan;
      reportForm.problems.value = p.problems;
      viewOnGh.href = currentIssue.html_url;
      viewOnGh.style.display = 'inline-block';
      if (p.editCount >= 2) {
        statusBox.value = `已锁定（编辑 ${p.editCount}/2，不能再修改）`;
        setFormDisabled(true);
      } else {
        statusBox.value = `已提交，剩余可编辑次数：${2 - p.editCount}`;
        setFormDisabled(false);
      }
    } else {
      reportForm.completed.value = '';
      reportForm.plan.value = '';
      reportForm.problems.value = '';
      statusBox.value = '未填写';
      setFormDisabled(false);
    }
  } catch (e) {
    showSubmitAlert('加载失败：' + e.message);
    setFormDisabled(false);
  }
}
loadSubmit();

reportForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  showSubmitAlert('');
  const date = reportDateEl.value;
  const completed = reportForm.completed.value.trim();
  const plan = reportForm.plan.value.trim();
  const problems = reportForm.problems.value.trim();
  if (!date || !completed || !plan) return showSubmitAlert('请填写日期、今日完成、明日计划');
  setFormDisabled(true);
  try {
    if (currentIssue) {
      const p = await parseIssue(currentIssue, teamKey);
      if (p.author !== username) throw new Error('安全检查失败：这份日报不是你的');
      if (p.editCount >= 2) throw new Error('已达到最大编辑次数（2 次）');
      const newBody = await buildIssueBody(teamKey, {
        date: p.date,
        author: username,
        editCount: p.editCount + 1,
        completed, plan, problems,
      });
      await ghApi(botPat, `/repos/${dataRepo}/issues/${currentIssue.number}`, {
        method: 'PATCH',
        body: JSON.stringify({ body: newBody }),
      });
      showSubmitAlert(`✅ 修改成功！剩余可编辑次数：${2 - (p.editCount + 1)}`, 'success');
    } else {
      await ensureLabel(botPat, dataRepo, `report-date:${date}`, '1f6feb', '日报日期');
      const newBody = await buildIssueBody(teamKey, { date, author: username, editCount: 0, completed, plan, problems });
      const issue = await ghApi(botPat, `/repos/${dataRepo}/issues`, {
        method: 'POST',
        body: JSON.stringify({
          title: `[${date}] ${displayName}`,
          body: newBody,
          labels: ['daily-report', `author:${username}`, `report-date:${date}`],
        }),
      });
      showSubmitAlert('✅ 提交成功！', 'success');
      currentIssue = issue;
    }
    await loadSubmit();
  } catch (e) {
    showSubmitAlert(e.message);
    setFormDisabled(false);
  }
});

/* ===========================================================
 * 日报卡片渲染
 * =========================================================== */
function renderReport(p, allowEdit = false) {
  const userMeta = allUsersFromSiteConfig.find((u) => u.username === p.author);
  const authorName = (userMeta && userMeta.displayName) || p.author || '未知';
  const cls = p.editCount >= 2 ? 'badge-edit-2' : p.editCount === 1 ? 'badge-edit-1' : 'badge-edit-0';
  const txt = p.editCount >= 2 ? '已锁定（剩余 0 次）' : `已编辑 ${p.editCount} 次（剩余 ${2 - p.editCount} 次）`;
  return `
    <div class="report-item">
      <div class="report-head">
        <div class="report-meta">
          <div class="avatar">${escapeHtml(initials(authorName))}</div>
          <div class="report-name">${escapeHtml(authorName)}</div>
          <div class="report-date">📅 ${p.date}</div>
          <span class="badge ${cls}">${txt}</span>
        </div>
        <div style="display:flex; gap:6px;">
          ${allowEdit && p.editCount < 2 && p.author === username
            ? `<button class="btn btn-sm btn-secondary" onclick="jumpToEdit('${p.date}')">编辑</button>` : ''}
          <a class="btn btn-sm btn-secondary" href="${p.htmlUrl}" target="_blank" style="text-decoration:none;">GitHub ↗</a>
        </div>
      </div>
      <div class="section">
        <div class="section-label">✅ 今日完成</div>
        <div class="section-content">${escapeHtml(p.completed)}</div>
      </div>
      <div class="section">
        <div class="section-label">📌 明日计划</div>
        <div class="section-content">${escapeHtml(p.plan)}</div>
      </div>
      ${p.problems ? `<div class="section">
        <div class="section-label">❓ 问题 / 需要支持</div>
        <div class="section-content">${escapeHtml(p.problems)}</div>
      </div>` : ''}
    </div>
  `;
}

window.jumpToEdit = function (date) {
  document.querySelector('.nav-item[data-page="submit"]').click();
  reportDateEl.value = date;
  loadSubmit();
};

/* ===========================================================
 * 我的日报
 * =========================================================== */
async function loadMine() {
  const list = document.getElementById('mineList');
  list.innerHTML = '<div class="empty">加载中...</div>';
  try {
    await ensureUsersLoaded();
    const q = `repo:${dataRepo} is:issue label:daily-report label:"author:${username}"`;
    const r = await ghApi(botPat, `/search/issues?q=${encodeURIComponent(q)}&sort=created&order=desc&per_page=100`);
    const items = (await Promise.all(r.items.map((it) => parseIssue(it, teamKey)))).sort((a, b) => b.date.localeCompare(a.date));
    if (!items.length) {
      list.innerHTML = '<div class="empty">还没有写过日报，去「写日报」记一笔吧 👉</div>';
      return;
    }
    list.innerHTML = items.map((p) => renderReport(p, true)).join('');
  } catch (e) {
    list.innerHTML = `<div class="alert alert-error">${e.message}</div>`;
  }
}

/* ===========================================================
 * 综合看板
 * =========================================================== */
let selectedUsernames = new Set();
let selectedDates = new Set();
let boardInited = false;

async function initBoardIfNeeded() {
  await ensureUsersLoaded();
  if (!boardInited) {
    renderUserChips();
    bindBoardEvents();
    boardInited = true;
  }
  applyBoardFilter();
}

function renderUserChips() {
  const wrap = document.getElementById('userChips');
  // 组员只能选自己（chip 仍展示便于一致体验，自动选中）
  const choices = isLeader ? allUsersFromSiteConfig : allUsersFromSiteConfig.filter((u) => u.username === username);
  if (!isLeader) {
    document.getElementById('userFilterWrap').classList.add('hidden');
    selectedUsernames = new Set([username]);
    return;
  }
  wrap.innerHTML = choices
    .map((u) => `<span class="chip" data-username="${u.username}">${escapeHtml(u.displayName)}${u.role === 'leader' ? ' 👑' : ''}</span>`)
    .join('');
  wrap.querySelectorAll('.chip').forEach((c) => {
    c.onclick = () => {
      const u = c.dataset.username;
      if (selectedUsernames.has(u)) { selectedUsernames.delete(u); c.classList.remove('active'); }
      else { selectedUsernames.add(u); c.classList.add('active'); }
    };
  });
}

function bindBoardEvents() {
  document.querySelectorAll('#dateQuick .chip').forEach((c) => {
    c.onclick = () => applyDateQuick(c.dataset.quick);
  });
  document.getElementById('addDateInput').onchange = (e) => {
    if (e.target.value) { selectedDates.add(e.target.value); renderDateChips(); e.target.value = ''; }
  };
  document.getElementById('applyFilter').onclick = applyBoardFilter;
  document.getElementById('clearFilter').onclick = () => {
    if (isLeader) selectedUsernames.clear();
    selectedDates.clear();
    document.getElementById('dateFrom').value = '';
    document.getElementById('dateTo').value = '';
    document.querySelectorAll('#userChips .chip').forEach((c) => c.classList.remove('active'));
    renderDateChips();
    applyBoardFilter();
  };
}

function applyDateQuick(kind) {
  if (kind === 'clear') selectedDates.clear();
  else if (kind === 'today') selectedDates.add(todayStr());
  else if (kind === 'yesterday') selectedDates.add(todayStr(-1));
  else if (kind === 'last7') for (let i = 0; i < 7; i++) selectedDates.add(todayStr(-i));
  else if (kind === 'thisWeek') {
    const d = new Date();
    const w = d.getDay() === 0 ? 7 : d.getDay();
    for (let i = 0; i < w; i++) selectedDates.add(todayStr(-(w - 1 - i)));
  } else if (kind === 'thisMonth') {
    const day = new Date().getDate();
    for (let i = 0; i < day; i++) selectedDates.add(todayStr(-i));
  }
  renderDateChips();
}

function renderDateChips() {
  const wrap = document.getElementById('dateChips');
  const arr = Array.from(selectedDates).sort().reverse();
  wrap.innerHTML = arr.length
    ? arr.map((d) => `<span class="chip active" data-date="${d}">${d} ✕</span>`).join('')
    : '<span style="color:var(--text-muted); font-size:12px;">（未选具体日期）</span>';
  wrap.querySelectorAll('.chip').forEach((c) => {
    c.onclick = () => { selectedDates.delete(c.dataset.date); renderDateChips(); };
  });
}

async function applyBoardFilter() {
  const list = document.getElementById('boardList');
  const summary = document.getElementById('boardSummary');
  list.innerHTML = '<div class="empty">加载中...</div>';
  try {
    // 决定要拉取哪些 username
    let targets;
    if (isLeader) {
      targets = selectedUsernames.size ? Array.from(selectedUsernames) : visibleUsernames;
    } else {
      targets = [username];
    }
    // 一个 username 一次 search，并发
    const queries = targets.map((u) =>
      `repo:${dataRepo} is:issue label:daily-report label:"author:${u}"`
    );
    const results = await Promise.all(
      queries.map((q) => ghApi(botPat, `/search/issues?q=${encodeURIComponent(q)}&per_page=100&sort=created&order=desc`))
    );
    const seen = new Set();
    const toParse = [];
    for (const r of results) {
      for (const it of r.items) {
        if (seen.has(it.id)) continue;
        seen.add(it.id);
        toParse.push(it);
      }
    }
    let parsed = await Promise.all(toParse.map((it) => parseIssue(it, teamKey)));
    // 客户端日期过滤
    const from = document.getElementById('dateFrom').value;
    const to = document.getElementById('dateTo').value;
    if (selectedDates.size) parsed = parsed.filter((p) => selectedDates.has(p.date));
    if (from) parsed = parsed.filter((p) => p.date >= from);
    if (to) parsed = parsed.filter((p) => p.date <= to);
    parsed.sort((a, b) => b.date.localeCompare(a.date) || a.author.localeCompare(b.author));
    summary.textContent = `共 ${parsed.length} 条日报${describeFilter()}`;
    if (!parsed.length) {
      list.innerHTML = '<div class="empty">没有匹配的日报</div>';
      return;
    }
    list.innerHTML = parsed.map((p) => renderReport(p, true)).join('');
  } catch (e) {
    list.innerHTML = `<div class="alert alert-error">${e.message}</div>`;
  }
}

function describeFilter() {
  const parts = [];
  if (isLeader && selectedUsernames.size) {
    const names = allUsersFromSiteConfig
      .filter((u) => selectedUsernames.has(u.username))
      .map((u) => u.displayName);
    parts.push('人员：' + names.join('、'));
  }
  if (selectedDates.size) parts.push('日期：' + Array.from(selectedDates).sort().reverse().join('、'));
  const from = document.getElementById('dateFrom')?.value;
  const to = document.getElementById('dateTo')?.value;
  if (from || to) parts.push(`范围：${from || '不限'} → ${to || '不限'}`);
  return parts.length ? `（${parts.join('；')}）` : '';
}
