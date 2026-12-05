# TransitCanvas · 轨道工坊

在浏览器里绘制城市轨道线网、造景轻城市、推演快慢车运行图与客流仿真，并导出 60fps「按开通日期演进」的动态演示视频。

- **在线访问**：https://www.transitcanvas.com
- **Windows 客户端（v1.3.1）**：[下载页面](https://www.transitcanvas.com/downloads.html) · Windows 10 / 11 x64，内置离线工作台资源，支持断网读写本地 `.metro` 工程，安装包与更新源托管于 Cloudflare R2，联网与网页版共用账号及云端地图。
- **Android 客户端（v1.2.1）**：[下载页面](https://www.transitcanvas.com/android.html) · Android 8.0+ 在线 WebView 客户端，支持 SAF 系统文件导出/导入。
- **详细架构全景**：见 [`docs/architecture.md`](docs/architecture.md) · 桌面打包说明见 [`desktop/README.md`](desktop/README.md) · 移动端交互见 [`docs/mobile-interactions.md`](docs/mobile-interactions.md)。

## 主要功能

- **免登录预览与本机草稿**：[直接试用](https://www.transitcanvas.com/?preview=1)，草稿保存在本机 IndexedDB，登录后可一键转存云端（说明见 [`docs/guest-preview.md`](docs/guest-preview.md)）。
- **三模式底图**：纯画布示意图 / 过程式「轻城市」可交互造景底图（内置 6 大都市底图包）/ 真实地理底图（仅支持用户本机自填个人高德 Web 端 JS API Key，直连高德矢量底图，不内置或代理公开瓦片）。
- **专业线网编辑与制图风格**：站点拖拽、三点圆弧与途经点、自动吸附、50 步撤销重做、命令栏快捷输入；6 档城市视觉风格（现代 / 经典 / 粗体 / 管道 / 港铁 / 伦敦）、6 种线路轨道样式、3 种换乘站符号、多线平行自动排版。
- **专业运营模式（Pro Ops）**：快慢车/直通交路编排、运动学时间推演、斜线运行图（Marey Chart）、Web Worker 客流满载率仿真，独立旁路持久化。
- **AI 线网助手**：自然语言 SSE 流式编辑线网 + 站名中英翻译；支持平台每日免费额度与用户自有 API Key（BYOK，本地存储、后端零落盘透传）。
- **全格式高清导出**：WebCodecs H.264 MP4（回退 WebM）编年史动态视频（1080p/720p、30/60 fps、四种画幅）、高清 PNG、无损分层 SVG、单线站台/车厢导视图、`.metro` 工程文件。
- **作品广场与官方范本**：`/gallery` 公开浏览、搜索、点赞/收藏/举报、Fork 复制溯源与审核台；内置 12 份官方范本（伦敦、东京、北京、粤港澳、上海、纽约 6 大现实都市圈 + 6 份架空轻城市）。
- **多端云同步、会员体系与管理员看板**：邮箱验证登录 + 乐观锁冲突解决（409）；环境变量总控会员体系与邀请码/买断码；管理员专属数据统计看板（DAU/WAU/MAU、会员结构、导出与 AI 用量趋势、转化漏斗、付费拦截热榜、CSV/JSON 导出）。
- **中 / 英双语与全端响应式**：支持中英切换、亮/暗主题、桌面/平板/手机竖横屏自适应布局。

## 技术栈与部署

| 层 | 选型 |
|---|---|
| 前端 | React 18 + TypeScript + Konva（Canvas 渲染）+ Ant Design 5 |
| 后端 | Node.js + Express + JWT + bcryptjs + `helmet` + `express-rate-limit` |
| 存储 | Neon PostgreSQL（17 张表，生产） / `server/data/db.json`（本地开发自动回退） |
| 邮件 / AI | Resend（`mail.transitcanvas.com`） / DeepSeek（OpenAI 兼容，支持 BYOK） |
| 客户端 | Electron 45（Windows NSIS） + AndroidX WebKit（Android 8.0+） |
| 部署与分发 | Vercel（前端）+ Render（`api.transitcanvas.com` 后端）+ Cloudflare R2（Windows 安装包与更新源） |

## 本地开发与验证

```bash
npm install
npm run dev          # 同时启动前端 :3000 与后端 :4000（零环境变量即可本地运行）
npm run typecheck    # TypeScript 全量检查
npm run test:ci      # 前端 Jest 全量测试（45 套 / 281 项）
npm run test:node    # 后端 + 桌面端 Node 单元测试（71 项，含反馈中心与 17 表搬库演练）
npm run test:gallery # 作品广场隔离端到端集成测试
npm run build        # 生产构建（关闭 sourcemap）
```

环境变量参考 [`.env.example`](./.env.example)。GitHub Actions CI（[`.github/workflows/ci.yml`](.github/workflows/ci.yml)）在每次推送 `main` 时自动执行全套类型检查、单元测试、画廊集成测试与构建校验。

## 作品广场审核配置

管理员白名单基线在 `server/config/gallery-admins.json`，后端环境变量 `GALLERY_ADMIN_EMAILS`（逗号分隔）可覆盖；账号需完成邮箱验证后方可访问「作品审核」「会员内测控制台」与「管理员数据统计看板」。

---

个人项目，版权所有。
