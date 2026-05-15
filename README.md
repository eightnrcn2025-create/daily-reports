# 部门日报系统（纯 GitHub 版）

零服务器、零外部账号 — 只需要一个 GitHub 仓库，组长统一分配账号密码给组员。

## 安全设计

- **两个 Token 分工**：
  - 🔐 **管理员 Token**（只组长保管）：能改 `users.json`（账号表）
  - 🤖 **机器人 Token**（用每个组员密码加密后存进 `users.json`）：**只能写 Issues**，无法改账号表
- 组员登录 = 输用户名密码 → 浏览器本地解密机器人 Token → 调 GitHub API 写 Issues
- 组员之间技术上可能用机器人 Token 改其他人的日报，但**无法把自己改成组长 / 添加新账号**（因为机器人 Token 没有改 users.json 的权限）
- 所有改动都有 GitHub 完整的编辑历史可追溯

## 文件结构

```
daily-report-github/
├── index.html       # 登录页（用户名 + 密码）
├── app.html         # 主应用：写日报 / 我的日报 / 综合看板
├── setup.html       # 组长设置面板：管理账号、生成 users.json
├── lib.js           # 共享工具（加解密 / GitHub API / 会话）
├── app.js           # 主应用逻辑
├── setup.js         # 设置面板逻辑
├── styles.css
├── users.json       # 由 setup.html 生成（首次使用前没有这个文件）
└── README.md
```

## 部署步骤（组长操作）

### 1. 创建仓库

1. 登录 GitHub → 右上角 + → New repository
2. 填名字（如 `daily-reports`），选 **Public**（免费版 GitHub Pages 需要公开仓库）
3. 创建后，点 **Add file → Upload files** → 把这个文件夹里的**所有文件**拖进去 → Commit
   - 注意不要上传 `node_modules`（这个项目本来就没有）

### 2. 开启 GitHub Pages

1. 仓库页 → **Settings** → **Pages**（左侧菜单）
2. **Source**：Deploy from a branch
3. **Branch**：main / `(root)` → Save
4. 等 1～2 分钟，页面顶部出现网址 `https://<用户名>.github.io/daily-reports/`

### 3. 创建 Bot Token

1. 打开 https://github.com/settings/personal-access-tokens/new
2. **Token name**：`日报系统-Bot`
3. **Expiration**：1 year（建议）
4. **Repository access**：Only select repositories → 选你刚创建的日报仓库
5. **Repository permissions**：
   - **Issues**：Read and write
   - **Metadata**：Read-only（默认）
   - 其他全部保持 No access
6. 点 **Generate token** → 复制以 `github_pat_` 开头的字符串

### 4. 初始化账号表

1. 打开 `https://<用户名>.github.io/daily-reports/setup.html`
2. 仓库地址自动填好，把 Bot Token 粘进去
3. 一个一个添加组员（包括你自己 — 记得选「组长」角色）
4. 点「生成 users.json」→ 复制内容
5. 在仓库网页新建 `users.json` 文件（链接会自动给你），把内容粘进去 → Commit
6. 等 30 秒（Pages 重新部署）

### 5. 通知组员

把以下信息发给每个组员：
- 登录网址：`https://<用户名>.github.io/daily-reports/`
- 账号：分配的 username
- 密码：你设置的初始密码

组员打开网址 → 输账号密码 → 进入应用 → 写日报。

## 日常使用

### 组员视角
- 写日报：选日期 → 填表 → 保存
- 我的日报：看自己的历史
- 综合看板：只能看自己的（角色权限）

### 组长视角
- 同上 + 综合看板可以**多选人员 + 多选日期**查看全员
- 想增减组员、改密码：再去打开 `setup.html` 操作

## 维护操作

### 添加新组员
1. 打开 `setup.html`
2. 填入 Bot Token
3. 点「从 GitHub 拉取已有的 users.json」
4. 点底部的「添加新组员」
5. 「生成 users.json」→ 复制 → 贴回 GitHub 仓库的 `users.json`

### 重设某人密码
- `setup.html` → 在列表里点该人「重设密码」 → 输入新密码 → 生成 → 贴回

### 删除组员
- `setup.html` → 在列表里点「删除」 → 生成 → 贴回

### 更换 Bot Token
- 在 GitHub 重新生成 Token
- `setup.html` → 拉取 users.json → 给每个组员**重设密码**（用新 Token 重新加密）→ 生成 → 贴回

## 注意 ⚠️

- **仓库是公开的**，意味着任何拿到仓库 URL 的人都能在 github.com 网页上看到 Issues 内容。如果日报含敏感信息（薪资 / 客户名等），建议：
  - 升级 GitHub Pro（$4/月），用私有仓库
  - 或切换到 Vercel 方案（同目录的 `daily-report/` 文件夹）
- 组员之间互相信任：技术好的组员能通过开发者工具看到 Bot Token，理论上能改别人日报的内容（但 GitHub 会留下完整修改历史可查）
- 注意 GitHub API 限流：每个 Token 每小时 5000 次请求，正常使用根本用不完
