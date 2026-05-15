/* ===============================================
 * 共享工具库
 *   - 加解密（PBKDF2 + AES-GCM）
 *   - GitHub API 调用
 *   - 会话管理
 * =============================================== */

const _enc = new TextEncoder();
const _dec = new TextDecoder();

/* ---------- Base64 ---------- */
function b64(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function b64d(str) {
  const bin = atob(str);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

/* ---------- AES-GCM with password (PBKDF2) ---------- */
async function deriveKey(password, salt) {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    _enc.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 200000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptWithPassword(password, plaintext) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    _enc.encode(plaintext)
  );
  return { salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(ct)) };
}

async function decryptWithPassword(password, salt, iv, data) {
  const key = await deriveKey(password, b64d(salt));
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64d(iv) },
    key,
    b64d(data)
  );
  return _dec.decode(pt);
}

/* ---------- GitHub API ---------- */
async function ghApi(token, path, opts = {}) {
  const url = path.startsWith('http') ? path : `https://api.github.com${path}`;
  const res = await fetch(url, {
    ...opts,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) {}
  if (!res.ok) {
    const msg = (data && (data.message + (data.errors ? ': ' + JSON.stringify(data.errors) : ''))) || `HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/* ---------- 会话（sessionStorage，关闭浏览器即失效）---------- */
const SESSION_KEY = 'dr_session';
function getSession() {
  try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); }
  catch { return null; }
}
function setSession(s) { sessionStorage.setItem(SESSION_KEY, JSON.stringify(s)); }
function clearSession() { sessionStorage.removeItem(SESSION_KEY); }

/* ---------- 读取站点配置 ---------- */
async function loadSiteConfig() {
  const res = await fetch('./users.json?t=' + Date.now(), { cache: 'no-store' });
  if (!res.ok) throw new Error('未找到 users.json — 请让组长先在 setup.html 完成初始化');
  return await res.json();
}

/* ---------- 日期工具 ---------- */
function todayStr(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/* ---------- HTML 转义 ---------- */
function escapeHtml(s) {
  if (s == null) return '';
  return String(s).replace(/[&<>"']/g, (m) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[m]));
}

function initials(name) {
  if (!name) return '?';
  if (/[一-龥]/.test(name)) return name.slice(-1);
  return name[0].toUpperCase();
}

/* ---------- 团队对称密钥（用于加密日报正文） ---------- */
async function generateTeamKey() {
  return b64(crypto.getRandomValues(new Uint8Array(32))); // 256-bit
}
async function _importTeamKey(keyB64) {
  return crypto.subtle.importKey(
    'raw', b64d(keyB64), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']
  );
}
async function encryptForTeam(teamKeyB64, plaintext) {
  const key = await _importTeamKey(teamKeyB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, key, _enc.encode(plaintext)
  );
  return { iv: b64(iv), data: b64(new Uint8Array(ct)) };
}
async function decryptForTeam(teamKeyB64, ivB64, dataB64) {
  const key = await _importTeamKey(teamKeyB64);
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64d(ivB64) }, key, b64d(dataB64)
  );
  return _dec.decode(pt);
}

/* ---------- 日报正文编解码（v2 - 加密版） ---------- */
async function buildIssueBody(teamKey, { date, author, editCount, completed, plan, problems }) {
  const payload = JSON.stringify({ completed, plan, problems: problems || '' });
  const enc = await encryptForTeam(teamKey, payload);
  return `<!-- daily-report:v2 -->
<!-- author:${author} -->
<!-- report_date:${date} -->
<!-- edit_count:${editCount} -->
<!-- enc:1 -->
<!-- iv:${enc.iv} -->

🔒 **这份日报已加密**。请到日报系统（登录后）查看内容。

ENC:${enc.data}`;
}

async function parseIssue(issue, teamKey) {
  const body = issue.body || '';
  const author = (body.match(/author:([^\s\n]+)/) || [])[1] || '';
  const date = (body.match(/report_date:(\d{4}-\d{2}-\d{2})/) || [])[1] || '';
  const editCount = parseInt((body.match(/edit_count:(\d+)/) || [])[1] || '0', 10);
  let completed = '', plan = '', problems = '';
  const isV2 = /daily-report:v2/.test(body);
  if (isV2) {
    const iv = (body.match(/iv:([^\s\n]+)/) || [])[1];
    const encMatch = body.match(/ENC:([A-Za-z0-9+/=]+)/);
    if (!teamKey) {
      completed = '[需要登录后解密]';
    } else if (iv && encMatch) {
      try {
        const decrypted = await decryptForTeam(teamKey, iv, encMatch[1]);
        const obj = JSON.parse(decrypted);
        completed = obj.completed || '';
        plan = obj.plan || '';
        problems = obj.problems || '';
      } catch (e) {
        completed = `[解密失败：可能是团队密钥不匹配。${e.message}]`;
      }
    } else {
      completed = '[正文格式错误]';
    }
  } else {
    // 兼容 v1 明文格式（早期版本数据）
    const get = (name) => {
      const re = new RegExp(`##[^\\n]*${name}[^\\n]*\\n+([\\s\\S]*?)(?=\\n##|$)`);
      const m = body.match(re);
      return m ? m[1].trim() : '';
    };
    completed = get('今日完成');
    plan = get('明日计划');
    problems = get('问题');
  }
  return {
    issue,
    id: issue.id,
    number: issue.number,
    htmlUrl: issue.html_url,
    author,
    date,
    editCount,
    completed, plan, problems,
    encrypted: isV2,
    createdAt: issue.created_at,
    updatedAt: issue.updated_at,
  };
}

/* ---------- 标签 ---------- */
async function ensureLabel(token, repo, name, color = '0e8a16', description = '') {
  await ghApi(token, `/repos/${repo}/labels`, {
    method: 'POST',
    body: JSON.stringify({ name, color, description }),
  }).catch((e) => { if (e.status !== 422) throw e; });
}
