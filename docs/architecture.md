# TransitCanvas 架构与代码全景（2026-12）

本文档梳理 **TransitCanvas（轨道工坊）** 当前线上生产架构、代码模块边界、17 张数据库表结构、多端分发链路、测试基线与后续代码治理优先级。

---

## 1. 系统总体架构

```mermaid
flowchart TB
  subgraph Clients["四端客户端"]
    Web["Web 桌面 / 移动浏览器<br/>www.transitcanvas.com"]
    Win["Windows 客户端 v1.3.1<br/>Electron 本地离线优先"]
    And["Android 客户端 v1.2.1<br/>WebView + SAF 原生读写"]
  end

  subgraph Edge["前端与分发基础设施"]
    Vercel["Vercel SPA 静态托管<br/>+ 308 旧域重定向"]
    R2["Cloudflare R2<br/>Windows 安装包 & latest.yml"]
  end

  subgraph Backend["后端服务（Render · api.transitcanvas.com）"]
    API["Express API<br/>server/index.js + routes/*"]
    Tile["开源底图瓦片代理<br/>server/lib/tileProxy.js"]
  end

  subgraph DataAnd3P["持久化与第三方服务"]
    Neon["Neon PostgreSQL（17 张表）<br/>本地开发自动回退 db.json"]
    Resend["Resend 邮件<br/>mail.transitcanvas.com"]
    AI["DeepSeek / 用户 BYOK<br/>SSE 流式工具调用"]
    Maps["OSM / CARTO / 高德静态图"]
  end

  Web --> Vercel
  And --> Vercel
  Win -->|内置离线 SPA| Win
  Win -->|检查更新 / 下载| R2
  Web -->|Windows 下载| R2

  Web --> API
  Win --> API
  And --> API

  API --> Neon
  API --> Resend
  API --> AI
  Tile --> Maps
  API --> Tile
```

### 线上基础设施一览
- **主站前端**：`https://www.transitcanvas.com`（Vercel；`transitcanvas.com`、`metro-designer.com`、`www.metro-designer.com` 均 308 重定向至主站）
- **后端 API**：`https://api.transitcanvas.com`（Render Node/Express，严格 CORS 白名单 + `helmet` + 多级限流 + 24h 自动封禁）
- **生产数据库**：Neon PostgreSQL（默认开启 TLS 严格证书校验 `server/lib/pgSsl.js`，本地无 `DATABASE_URL` 时自动回退 `server/data/db.json`）
- **客户端分发**：
  - Windows `v1.3.1`（NSIS x64 + `latest.yml` + `.blockmap` + `SHA256SUMS.txt`）→ Cloudflare R2
  - Android `v1.2.1`（签名 APK + Adaptive Icon）→ Vercel `public/downloads/`
- **发信服务**：Resend（已配置 `mail.transitcanvas.com` SPF/DKIM/MX）

---

## 2. 代码规模与目录分布

| 目录 | 文件数 | 代码行数（不含测试/依赖） | 职责 |
|---|---:|---:|---|
| `src/` | 171 | ~78,950 | React 18 + TypeScript + Konva 前端 SPA（含 Pro Ops、作品广场、视频引擎、AI、会员、管理员统计） |
| `server/` | 31 | ~10,050 | Express 后端（双存储抽象、鉴权、云图乐观锁、作品广场、AI 代理、会员/邀请码、管理员统计） |
| `desktop/` | 12 | ~1,620 | Windows Electron 壳层（`localProtocol` 离线拦截、`.metro` 原生文件关联读写、安全策略、增量更新） |
| `android/app/src/` | 3 | ~395 | Android WebView 壳层（`MainActivity`、域名白名单 `ClientPolicy`、SAF 分块导入/导出、Adaptive Icon） |
| `scripts/` | 9 | ~820 | 生产构建、开源许可文本生成、17 表搬库与 8 张核心表逐主键内容摘要核验脚本、Node/画廊测试入口 |
| `public/` | 8 | ~410 | 静态入口、Windows/Android 下载页、隐私/协议/第三方声明、SEO（`sitemap.xml` / `robots.txt`） |

---

## 3. 前端模块架构（`src/`）

### 3.1 顶层与状态归属
- **`src/App.tsx`（~5,660 行）** + **`src/lib/projectLifecycle.ts`**：文档单一事实来源（Single Source of Truth），持有 `lines` / `stations` / `sections` / `mapSettings` / `proOps`、50 步快照撤销栈、统一文档会话票据（`DocumentSession`）、专业运营三态只读加载守卫、`.metro` 完整备份补读守卫、云端乐观锁冲突处理（409）、访客 IndexedDB 草稿、会员状态及所有懒加载弹窗开关。
- **`src/types/index.ts`**：规范化图数据模型（`Line` / `Station` / `Section` / `MapSettings` / `LightCity`）与防御性归一化函数 `normalizeMapSettings`（与 `server/lib/mapSettings.js` 保持同步）。
- **`src/api.ts`**：核心业务 API 客户端（含认证会话刷新、流式 SSE AI 编辑 `aiEditStream`、高德静态图拼接）。

### 3.2 核心业务域（按模块拆分）
| 模块 | 关键文件 | 核心能力 |
|---|---|---|
| **主画布与交互** | `src/components/Canvas.tsx` + `src/components/canvas/*`（`CanvasHudOverlays`、`CanvasTerrainLayer`、`CanvasContextMenus`、`CanvasSelectionModals`、`canvasLabelLayout`、`canvasUtils`） | Konva 分层渲染、三态弹性工具岛（选择/绘制/移动）、触屏偏移准星、视口剔除与高速重绘、Android 恢复防重影（`konvaRecovery.ts`） |
| **纯几何与线网引擎** | `src/lib/graphOps.ts`、`offsetPath.ts`、`roundedPath.ts`、`interchange.ts`、`networkEngine.ts`、`spatialGrid.ts`、`lineTrackStyle.ts` | Canvas、AI 编辑、SVG 与视频导出**共享同一套纯函数几何引擎**（多线平行聚类、枢纽端点连续性、圆弧折点、6 档城市制图风格与 6 种轨道样式） |
| **轻城市底图引擎** | `src/lib/lightCity.ts`、`lightCityGenerator.ts`、`lightCityCanvas.ts`、`lightCitySvg.ts` + 6 个懒加载城市数据包（上海/大上海/东京/伦敦/纽约/巴黎）+ `LightCitySculptBar.tsx` | 过程式城市水系/道路/绿地/地名生成与交互式造景 |
| **专业运营（Pro Ops）** | `src/pro-ops/*`（`ProWorkspace`、`reconcile`、`kinematics`、`timetable`、`ridership`、`ridership.worker`、`MareyChartView`、`ProBottomDock`、`ProCanvasOverlay`、`ServicesPanel`、`SpecsPanel`、`ConnectionsPanel`、`RidershipPanel`） | 独立懒加载工作台：快慢车/直通交路、运动学推演、斜线运行图（Marey）、Web Worker 客流分配仿真、独立旁路存储 `map_pro_ops` |
| **视频与导出引擎** | `src/lib/videoModel.ts`、`exportVideo.ts`、`recordVideo.ts`、`mp4Muxer.ts`、`webmDuration.ts`、`exportSvg.ts`、`lineSignage.ts`、`projectFile.ts` | 离屏 Canvas 2D 渲染 + WebCodecs H.264 硬编码 MP4（回退 WebM）、跟拍镜头与编年史 HUD、分层 SVG、站台/车厢单线导视图、`.metro` 工程文件 |
| **作品广场** | `src/gallery/*`（`GalleryPage`、`GalleryMap`、`PublishDialog`、`PrivateMapThumbnail`、`api.ts`、`gallery.css`） | 公开作品浏览/搜索/筛选、可缩放只读预览、Fork 复制溯源、点赞/收藏/举报与管理员审核台 |
| **AI 助手** | `src/components/AIAssistantModal.tsx`、`AIApiSettingsModal.tsx`、`src/lib/aiCustomConfig.ts`、`aiSessionStore.ts` | 自然语言流式编辑（function calling → `graphOps` 事务）、站名中英翻译、官方额度 + 本地自有 API Key（BYOK） |
| **会员、反馈与管理员统计** | `src/components/MembershipModal.tsx`、`FeedbackModal.tsx`、`AdminStatsModal.tsx`、`src/lib/membership.ts`、`feedbackClient.ts`、`analyticsClient.ts` | 环境变量总控会员体系、懒加载站内反馈中心（提交/截图/我的反馈/管理员收件箱与回复）、仅管理员懒加载的数据统计看板（纯 SVG 图表 + CSV/JSON 导出） |
| **移动端与客户端适配** | `src/hooks/useVisualViewport.ts`、`src/lib/desktopClient.ts`、`androidClient.ts`、`touchViewport.ts`、`mobileTouchAim.ts`、`guestDraft.ts` | 抽屉侧栏、底部视图控制条、软键盘贴合、Android SAF 导出桥、Electron IPC 桥、IndexedDB 游客草稿 |

### 3.3 懒加载与分包策略（`build/static/js/`）
- 主包 `main.js` 约 **444 kB gzip**；重型模块均通过 `React.lazy` 或动态 `import()` 拆为按需分包：
  - `Canvas`、`ProWorkspace`、`GalleryPage`、`VideoExportModal`、`exportVideo`、`LineSignageModal`、`AIAssistantModal`、`MembershipModal`、`FeedbackModal`、`AdminStatsModal`（~10 kB，普通用户零下载）、6 个轻城市数据包、`networkEngine`。
- 生产构建由 [`scripts/build-prod.cjs`](../scripts/build-prod.cjs) 强制关闭 sourcemap，CI 校验 `build/` 内 `.map` 数量为 0。

---

## 4. 后端与数据库架构（`server/`）

### 4.1 路由与服务分层
- **入口**（[`server/index.js`](../server/index.js)，~660 行）：安全中间件（`helmet`、CORS 白名单、requestId、24h 封禁检查、多级限流器）、JWT 鉴权与 `tokenVersion` 失效缓存、用户活跃时间节流更新、开源瓦片代理与高德静态图代理、定时清理任务。
- **路由模块**（`server/routes/`）：
  - `auth.js`：邮箱注册/验证、登录、老手机账号升级邮箱、跨设备验证轮询、找回/重置密码、`/api/me` 资料维护
  - `maps.js`：云端地图 CRUD、乐观锁 `expectedRevision` 冲突检测（409）、`/api/maps/:id/pro-ops` 独立旁路读写
  - `ai.js`：官方免费额度 + IP 硬顶 / BYOK 透传、站名翻译、非流式与 SSE 流式工具调用编辑
  - `membership.js`：注册策略、会员上下文、管理员档位/阶段模拟、邀请码预览/兑换/批量生成/停用
  - `analytics.js`：匿名白名单计数上报 `POST /api/analytics/event`、管理员全站聚合 `GET /api/admin/stats`
  - `feedback.js`：站内反馈提交 `POST /api/feedback`（支持压缩截图、可选环境诊断与 Resend 邮件提醒）、`GET /api/feedback/mine` 与管理员收件箱 CRUD
  - `server/lib/galleryRoutes.js`：作品广场发布、公开列表/详情、Fork 溯源凭证、点赞/收藏/举报与审核流

### 4.2 PostgreSQL 17 张表全景（登记于 [`scripts/db-migration-manifest.js`](../scripts/db-migration-manifest.js)）

| 分组 | 表名 | 用途与关键约束 |
|---|---|---|
| **账号与会话** | `users`、`email_tokens` | 邮箱唯一索引、字段级原子更新 + `token_version` SQL 原子自增、`last_active_at` 活跃追踪；单次 SHA-256 邮件令牌原子消费（15 min TTL） |
| **核心地图资产** | `maps`、`map_pro_ops` | 地图 JSONB + `revision` 乐观锁 + 访客草稿 `clientDraftId` 首次创建幂等保护；专业运营文档旁路表（级联删除，普通绘图零读写） |
| **商业化与邀请** | `user_entitlements`、`invite_codes`、`invite_redemptions` | 档位/到期时间/买断编号/管理员模拟态；码种严格隔离；`(code, user_id)` 唯一防重兑 |
| **作品广场** | `gallery_works`、`gallery_reactions`、`gallery_reports`、`gallery_origins` | 公开/待审双版本快照 + 乐观版本锁；点赞/收藏复合主键；举报；Fork 原作溯源 |
| **运营、反馈与风控** | `user_feedback`、`analytics_daily_events`、`analytics_daily_active_users`、`ai_daily_usage`、`rate_violations`、`bans` | 站内反馈与管理员回复（登录账号提交随用户级联删除）；UTC+8 无 PII 日聚合埋点；按日去重活跃留存；官方 AI 短期配额明细；违规流水与 24h IP 封禁 |

> 所有业务表均在启动或首次访问时由各模块 `ensureSchema()` 幂等建表/补列，同时保留本地 `db.json` 完整等价实现；搬库脚本 [`scripts/migrate-db.js`](../scripts/migrate-db.js) 与只读核验 [`scripts/verify-migration.js`](../scripts/verify-migration.js) 强制覆盖全部 17 张表，并对核心表执行逐主键版本与内容摘要核对。

---

## 5. 测试与 CI 质量门禁

GitHub Actions 工作流（[`.github/workflows/ci.yml`](../.github/workflows/ci.yml)）在每次推送 `main` 时自动执行：
1. `npm run typecheck` — TypeScript 全量严格类型检查
2. `npm run test:ci` — **45 套 / 285 项** Jest 前端单元与组件测试（几何算法、工程生命周期护栏、Pro Ops 时刻表与客流、视频片头与视觉模型、画布加载、多语言等）
3. `npm run test:node` — **76 项** Node 原生测试（覆盖 JSON 模式与 PostgreSQL 接口替身：后端安全/原子用户更新/AI IP 绑定与流大小上限/密码吊销、PG `updateMap` 正常提交与并发乐观锁、草稿幂等、反馈中心完整闭环与安全过滤、会员与邀请码、管理员统计按日去重活跃与鉴权、17 表搬库及 8 表逐主键同键异值演练、桌面端原子保存保护与离线协议；真实外部 Neon PostgreSQL 端到端写入由部署后冒烟验证覆盖）
4. `npm run test:gallery` — 隔离数据库端到端作品广场集成测试
5. `npm run build` + 零 `.map` 源码映射泄露断言

---

## 6. 当前代码健康度与后续可整理项（按收益/风险排序）

整体架构边界已经非常清晰（后端已模块化，前端重型引擎和算法层已抽离并覆盖核心流程回归测试，无孤立死文件）。真正值得后续分批整理的集中在这 4 处：

| 优先级 | 对象 | 现状 | 建议整理方式 |
|---|---|---|---|
| **P1（高收益低风险）** | [`src/styles.css`](../src/styles.css)（9,328 行） | 历史迭代积累了多段重叠媒体查询与 `!important` 兜底 | 按域拆分为 `tokens.css` / `header.css` / `sidebar.css` / `canvas.css` / `modals.css` / `mobile.css`，消除互相覆盖 |
| **P2（中收益中风险）** | [`src/App.tsx`](../src/App.tsx)（5,663 行） | 已抽离 `projectLifecycle.ts` 统一工程读写/备份/加载护栏，主体仍聚合多类编排状态 | 按 custom hooks 继续拆出 `useCloudSync`、`useLocalProject`、`useExportHandlers`、`useAuthLifecycle` |
| **P2（中收益中风险）** | [`src/components/Canvas.tsx`](../src/components/Canvas.tsx)（6,320 行） | Stage 2c 已抽离 HUD/地形/菜单/标签布局，主体仍承载渲染与指针交互 | 下一步可拆出 `useCanvasPointerInteractions` 与线路/站点渲染子层 |
| **P3（本地卫生）** | 根目录未跟踪历史产物 | 本地残留旧 `metro-dev-*.log` 与 `promo-v3`~`promo-v9` 宣传片目录（已被 `.gitignore` 忽略，不影响仓库） | 确认不再需要旧宣传片草稿后可自行清理释放磁盘空间 |
