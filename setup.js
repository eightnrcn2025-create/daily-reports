/* ===============================================
 * 组长设置面板（加密版）
 *   - 团队对称密钥 teamKey 用来加密日报内容
 *   - 每个组员存的是 {botPat, teamKey} 用密码加密后的 bundle
 *   - 新建：自动生成新 teamKey
 *   - 编辑现有：需要先用任一现有账号"解锁"出 teamKey
 * =============================================== */

const alertBox = document.getElementById('alert');
function showErr(msg, type = 'error') {
  alertBox.innerHTML = msg ? `<div class="alert alert-${type}">${msg}</div>` : '';
}
document.getElementById('showBotGuide').onclick = (e) => {
  e.preventDefault(); document.getElementById('botGuide').classList.remove('hidden');
};

function autoDetectRepo() {
  const host = location.hostname;
  if (host.endsWith('.github.io')) {
    const owner = host.replace('.github.io', '');
    const seg = location.pathname.split('/').filter(Boolean)[0];
    if (owner && seg) return `${owner}/${seg}`;
  }
  return '';
}
document.getElementById('repoInput').value = autoDetectRepo();

let members = []; // {username, displayName, role, salt, iv, encryptedToken}
let teamKey = null; // base64
let isLockedFromExisting = false; // 已加载现有 users.json 但尚未解锁 teamKey

function getRepo() {
  const v = document.getElementById('repoInput').value.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(v)) throw new Error('请填写正确的仓库地址，如 username/daily-reports');
  return v;
}
function getBotPat() {
  const v = document.getElementById('botPatInput').value.trim();
  if (!v) throw new Error('请粘贴 Bot Token');
  return v;
}

async function ensureTeamKey() {
  if (teamKey) return teamKey;
  if (isLockedFromExisting) {
    throw new Error('请先在下方"解锁"区域用一个现有账号解出团队密钥');
  }
  teamKey = await generateTeamKey();
  return teamKey;
}

/* ---------- 渲染成员列表 ---------- */
function renderMembers() {
  const wrap = document.getElementById('memberList');
  let banner = '';
  if (isLockedFromExisting && !teamKey) {
    banner = `
      <div class="alert alert-info" style="margin-bottom:12px;">
        ⚠️ 当前 users.json 中有 ${members.length} 个账号，但 <b>团队密钥还未解锁</b>。
        修改任何账号前请先在下方解锁。
      </div>
      <div class="card" style="margin-bottom: 12px; background: #fffbeb;">
        <div class="card-title">🔓 解锁团队密钥</div>
        <div class="row-2">
          <div class="form-row">
            <label>用任一现有账号</label>
            <select class="input" id="unlockUser">
              ${members.map((m) => `<option value="${escapeHtml(m.username)}">${escapeHtml(m.displayName)} (${escapeHtml(m.username)})</option>`).join('')}
            </select>
          </div>
          <div class="form-row">
            <label>该账号的密码</label>
            <input class="input" type="password" id="unlockPwd" />
          </div>
        </div>
        <button class="btn btn-sm" id="unlockBtn">解锁</button>
      </div>
    `;
  } else if (teamKey && !isLockedFromExisting) {
    banner = `<div class="alert alert-success" style="margin-bottom:12px;">🔑 团队密钥已${members.length ? '解锁' : '生成'}，可以管理账号</div>`;
  }
  const tableHtml = !members.length
    ? '<p style="color: var(--text-muted); font-size:13px; margin: 0;">（还没有组员，先在下方添加。组长账号也要添加。）</p>'
    : `
      <table style="width:100%; border-collapse: collapse; font-size: 13px;">
        <thead>
          <tr style="background: var(--bg);">
            <th style="text-align:left; padding: 8px 10px;">账号</th>
            <th style="text-align:left; padding: 8px 10px;">姓名</th>
            <th style="text-align:left; padding: 8px 10px;">角色</th>
            <th style="text-align:left; padding: 8px 10px;">状态</th>
            <th style="padding: 8px 10px;"></th>
          </tr>
        </thead>
        <tbody>
          ${members.map((m, i) => `
            <tr style="border-top: 1px solid var(--border);">
              <td style="padding: 8px 10px;"><code>${escapeHtml(m.username)}</code></td>
              <td style="padding: 8px 10px;">${escapeHtml(m.displayName)}</td>
              <td style="padding: 8px 10px;">
                <span class="badge ${m.role === 'leader' ? 'badge-leader' : 'badge-member'}">${m.role === 'leader' ? '组长' : '组员'}</span>
              </td>
              <td style="padding: 8px 10px;">${m.encryptedToken ? '✅ 已加密' : '<span style="color:var(--warning)">⚠️ 需重设密码</span>'}</td>
              <td style="padding: 8px 10px; text-align: right;">
                <button class="btn btn-sm btn-secondary" onclick="resetPassword(${i})">重设密码</button>
                <button class="btn btn-sm btn-secondary" onclick="removeMember(${i})">删除</button>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  wrap.innerHTML = banner + tableHtml;
  const ub = document.getElementById('unlockBtn');
  if (ub) ub.onclick = unlockWithExistingUser;
}
renderMembers();

async function unlockWithExistingUser() {
  showErr('');
  try {
    const username = document.getElementById('unlockUser').value;
    const pwd = document.getElementById('unlockPwd').value;
    const m = members.find((x) => x.username === username);
    if (!m) throw new Error('找不到该账号');
    const raw = await decryptWithPassword(pwd, m.salt, m.iv, m.encryptedToken);
    const bundle = JSON.parse(raw);
    if (!bundle.teamKey) throw new Error('该账号的数据格式异常');
    teamKey = bundle.teamKey;
    isLockedFromExisting = false;
    // 把当前 Bot Token 也用解出的覆盖（提醒用户）
    if (!document.getElementById('botPatInput').value) {
      document.getElementById('botPatInput').value = bundle.botPat;
    }
    renderMembers();
    showErr(`✅ 已用 ${m.displayName} 的账号解锁团队密钥，可以继续操作`, 'success');
  } catch (e) {
    showErr('解锁失败：' + e.message + '（密码错误？）');
  }
}

window.removeMember = (i) => {
  if (!confirm(`确认删除 ${members[i].displayName}？`)) return;
  members.splice(i, 1);
  renderMembers();
};

window.resetPassword = async (i) => {
  showErr('');
  try {
    if (!teamKey) throw new Error('请先解锁团队密钥');
    const botPat = getBotPat();
    const pw = prompt(`为 ${members[i].displayName} 设置新密码（≥ 6 位）：`);
    if (!pw) return;
    if (pw.length < 6) return alert('密码至少 6 位');
    const bundle = JSON.stringify({ botPat, teamKey });
    const enc = await encryptWithPassword(pw, bundle);
    members[i].salt = enc.salt; members[i].iv = enc.iv; members[i].encryptedToken = enc.data;
    renderMembers();
    showErr(`✅ 已重设 ${members[i].displayName} 的密码`, 'success');
  } catch (e) { showErr(e.message); }
};

/* ---------- 添加新组员 ---------- */
document.getElementById('addMemberBtn').onclick = async () => {
  showErr('');
  try {
    const username = document.getElementById('newUsername').value.trim();
    const displayName = document.getElementById('newDisplayName').value.trim();
    const password = document.getElementById('newPassword').value;
    const role = document.getElementById('newRole').value;
    if (!/^[a-zA-Z0-9_-]{2,}$/.test(username)) throw new Error('账号只能含字母/数字/-/_，至少 2 位');
    if (!displayName) throw new Error('请填写姓名');
    if (password.length < 6) throw new Error('密码至少 6 位');
    if (members.find((m) => m.username === username)) throw new Error('该账号已存在');
    const botPat = getBotPat();
    const tk = await ensureTeamKey();
    const bundle = JSON.stringify({ botPat, teamKey: tk });
    const enc = await encryptWithPassword(password, bundle);
    members.push({
      username, displayName, role,
      salt: enc.salt, iv: enc.iv, encryptedToken: enc.data,
    });
    renderMembers();
    document.getElementById('newUsername').value = '';
    document.getElementById('newDisplayName').value = '';
    document.getElementById('newPassword').value = '';
    document.getElementById('newRole').value = 'member';
    showErr(`✅ 已添加 ${displayName}（账号 ${username}）`, 'success');
  } catch (e) {
    showErr(e.message);
  }
};

/* ---------- 拉取已有 users.json ---------- */
document.getElementById('loadExisting').onclick = async () => {
  showErr('');
  try {
    const repo = getRepo();
    let cfg = null;
    for (const branch of ['main', 'master']) {
      const r = await fetch(`https://raw.githubusercontent.com/${repo}/${branch}/users.json?t=` + Date.now(), { cache: 'no-store' });
      if (r.ok) { cfg = await r.json(); break; }
    }
    if (!cfg) throw new Error('未找到现有 users.json（404）。如果是首次设置，跳过这一步直接添加组员即可。');
    if (Array.isArray(cfg.users)) {
      members = cfg.users.map((u) => ({
        username: u.username, displayName: u.displayName, role: u.role || 'member',
        salt: u.salt, iv: u.iv, encryptedToken: u.encryptedToken,
      }));
      teamKey = null;
      isLockedFromExisting = members.length > 0;
      renderMembers();
      showErr(`✅ 已读取 ${members.length} 个账号。请用其中任一账号"解锁团队密钥"才能继续操作。`, 'success');
    }
  } catch (e) { showErr(e.message); }
};

/* ---------- 生成 users.json ---------- */
document.getElementById('generateBtn').onclick = () => {
  showErr('');
  try {
    const repo = getRepo();
    if (!members.length) throw new Error('请先添加组员');
    if (!teamKey) throw new Error('团队密钥未就绪');
    if (members.some((m) => !m.encryptedToken)) throw new Error('有账号未加密，请先重设密码');
    if (!members.some((m) => m.role === 'leader')) {
      if (!confirm('⚠️ 当前没有任何"组长"账号，没人能查看全员看板。确认继续？')) return;
    }
    const cfg = {
      version: 2,
      dataRepo: repo,
      encrypted: true,
      users: members.map((m) => ({
        username: m.username, displayName: m.displayName, role: m.role,
        salt: m.salt, iv: m.iv, encryptedToken: m.encryptedToken,
      })),
    };
    const txt = JSON.stringify(cfg, null, 2);
    document.getElementById('output').value = txt;
    document.getElementById('outputBox').classList.remove('hidden');
    document.getElementById('hintRepoLink').innerHTML =
      `<a href="https://github.com/${repo}/new/main?filename=users.json" target="_blank">https://github.com/${repo}/edit/main/users.json</a>`;
    showErr('✅ 生成成功！请按下方步骤把它贴回 GitHub', 'success');
    document.getElementById('outputBox').scrollIntoView({ behavior: 'smooth' });
  } catch (e) {
    showErr(e.message);
  }
};

document.getElementById('copyBtn').onclick = async () => {
  const txt = document.getElementById('output').value;
  try {
    await navigator.clipboard.writeText(txt);
    showErr('✅ 已复制到剪贴板，去 GitHub 粘贴吧', 'success');
  } catch {
    document.getElementById('output').select();
    document.execCommand('copy');
    showErr('已尝试复制（如失败请手动选中复制）', 'success');
  }
};
