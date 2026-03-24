**Jira 任务模板版 Spec（可直接建单）**  
版本：`Jira-Spec-v1.0`  
基线日期：`2026-03-23`  
项目目录：`/Users/wangzhuoyang/own_projects/bird`

**全局 DoD（所有任务通用）**
1. 本地可运行：`docker compose up -d --build`
2. API 文档可访问：`http://localhost:8000/docs`
3. 新增接口有最少 1 条成功用例和 1 条降级用例
4. README 同步更新
5. 不破坏现有接口：`/api/spots`、`/api/birds`、`/api/chat`

---

### EPIC A：数据与映射层完善

**任务 A1：species_mapping 规范化（解决同学名多 bird_id）**  
类型：Backend  
优先级：P0  
背景：当前 `species_mapping` 以 `scientific_name` 主键，存在一对多冲突。  
输入：现有表 `species_mapping`、`birds`。  
输出：映射规则文档 + 迁移 SQL + 回填脚本。  
范围：
1. 定义 canonical bird 规则（同学名只保留一个主记录）。
2. 提供冲突表（如 `species_mapping_conflicts`）或等价方案。
验收标准：
1. 映射冲突可查询。
2. `/api/birds/{id}/photo` 与 `/api/birds/{id}/audio` 不因冲突返回 500。
风险：历史数据不一致导致映射漂移。  
依赖：无。  
预估：1.5d  
相关文件：
- [/Users/wangzhuoyang/own_projects/bird/sql/03_external_api_schema.sql](/Users/wangzhuoyang/own_projects/bird/sql/03_external_api_schema.sql)
- [/Users/wangzhuoyang/own_projects/bird/scripts/backfill_species_mapping.py](/Users/wangzhuoyang/own_projects/bird/scripts/backfill_species_mapping.py)

**任务 A2：taxonomy 落库与查询接口准备**  
类型：Backend/Data  
优先级：P1  
背景：`/birds` 页面后续要左侧目/科/种树。  
输入：`bird_taxonomy` 空表。  
输出：taxonomy 导入脚本 + 查询 SQL。  
范围：
1. 设计最小字段集：order/family/bird_id。
2. 提供 `GET /api/birds/taxonomy`（树形返回）。
验收标准：
1. 返回树结构：目->科->种。
2. 数据为空时返回空数组而非报错。  
风险：外部来源字段质量不稳定。  
依赖：A1。  
预估：1d  
相关文件：
- [/Users/wangzhuoyang/own_projects/bird/sql/03_external_api_schema.sql](/Users/wangzhuoyang/own_projects/bird/sql/03_external_api_schema.sql)
- [/Users/wangzhuoyang/own_projects/bird/app/main.py](/Users/wangzhuoyang/own_projects/bird/app/main.py)

**任务 A3：distribution_grid 增量调度**  
类型：Backend/Data  
优先级：P1  
背景：当前仅一次性回填。  
输入：`backfill_distribution_grid.py`。  
输出：按日/按月增量更新任务。  
范围：
1. 支持按 `month`、`bird_id` 局部重算。
2. 更新日志（处理数、耗时）。  
验收标准：
1. 连续执行两次结果幂等。
2. 失败时可重试，不产生脏数据。  
风险：大批量计算时间长。  
依赖：无。  
预估：1d  
相关文件：
- [/Users/wangzhuoyang/own_projects/bird/scripts/backfill_distribution_grid.py](/Users/wangzhuoyang/own_projects/bird/scripts/backfill_distribution_grid.py)

---

### EPIC B：后端聚合 API 完成

**任务 B1：新增 `/api/birds/{id}/info` 聚合接口**  
类型：Backend  
优先级：P0  
背景：前端鸟种详情需要单接口加载图/音/分布/基础信息。  
输入：现有 `/photo`、`/audio`、`/distribution`。  
输出：`GET /api/birds/{id}/info`。  
范围：
1. 聚合字段：基础信息、图片、音频、分布摘要、可用状态。
2. 降级策略：上游失败时返回 `partial=true`。  
验收标准：
1. 正常场景返回完整 JSON。
2. 任一上游失败仍返回 200 且含降级说明。  
风险：接口耗时上升。  
依赖：A1。  
预估：1.5d  
相关文件：
- [/Users/wangzhuoyang/own_projects/bird/app/main.py](/Users/wangzhuoyang/own_projects/bird/app/main.py)

**任务 B2：`/api/spots/{id}/recent` 改为 eBird 实时 + 缓存兜底**  
类型：Backend  
优先级：P1  
背景：当前实现仍是本地 `sightings.notes` 推导。  
输入：eBird key、spot locId 映射。  
输出：实时 recent 结果。  
范围：
1. 实时请求 eBird recent。
2. 失败时回退本地缓存/旧逻辑。  
验收标准：
1. 有 key 时可返回真实 recent。
2. 无 key 或上游失败时仍返回可用数据。  
风险：外部限流。  
依赖：无。  
预估：1d  
相关文件：
- [/Users/wangzhuoyang/own_projects/bird/app/main.py:472](/Users/wangzhuoyang/own_projects/bird/app/main.py:472)

**任务 B3：`/api/spots/heatmap` 加边界过滤与性能索引校验**  
类型：Backend  
优先级：P1  
背景：接口已完成基础版。  
输入：现有 `/api/spots/heatmap`。  
输出：性能优化版。  
范围：
1. 支持 bounds 过滤稳定返回。
2. 增加 explain 分析与索引建议。  
验收标准：
1. `month+type+bounds` 查询 < 300ms（本地样本库）。
2. 返回字段稳定：`spot_id,name,lat,lng,weight,bird_count`。  
风险：数据量扩大后慢查询。  
依赖：无。  
预估：0.5d  
相关文件：
- [/Users/wangzhuoyang/own_projects/bird/app/main.py:297](/Users/wangzhuoyang/own_projects/bird/app/main.py:297)

---

### EPIC C：外部 API 与缓存治理

**任务 C1：xeno-canto v3 正式接入（生产 key）**  
类型：Backend/Ops  
优先级：P0  
背景：v2 已废弃，v3 需要 key。  
输入：`XENO_API_KEY`。  
输出：音频接口可返回真实录音。  
范围：
1. 配置注入：`.env`、compose、运行文档。
2. 鉴权失败/401 明确错误码与提示。  
验收标准：
1. 配置 key 后 `/api/birds/{id}/audio` 返回 items>0（对至少1种常见鸟）。
2. 无 key 时返回空列表+message，不报 500。  
风险：key 泄露。  
依赖：无。  
预估：0.5d  
相关文件：
- [/Users/wangzhuoyang/own_projects/bird/app/config.py:15](/Users/wangzhuoyang/own_projects/bird/app/config.py:15)
- [/Users/wangzhuoyang/own_projects/bird/docker-compose.yml:33](/Users/wangzhuoyang/own_projects/bird/docker-compose.yml:33)

**任务 C2：缓存层抽象（先 DB，后 Redis）**  
类型：Backend  
优先级：P1  
背景：当前 photo/audio 缓存在 `external_asset_cache`。  
输入：现有缓存逻辑。  
输出：统一 cache service。  
范围：
1. 抽象 `get/set` 接口。
2. 保持 DB cache 兼容，并为 Redis 预留实现。  
验收标准：
1. `/photo` 与 `/audio` 逻辑迁移后行为一致。
2. 缓存命中率可观测（日志或指标）。  
风险：重构引入回归。  
依赖：B1。  
预估：1d

**任务 C3：Avibase 数据源替代方案评估**  
类型：Data/Research  
优先级：P1  
背景：spec 提供链接实测返回 HTML，不可直接当 JSON API。  
输入：`yuji-api-spec` Avibase段。  
输出：替代方案决策文档。  
范围：
1. 给出可用数据源 A/B。
2. 明确授权、稳定性、更新频率。  
验收标准：
1. 文档含推荐方案与回退方案。
2. 给出导入 PoC 样例。  
风险：版权与可用性。  
依赖：无。  
预估：1d

---

### EPIC D：前端页面联调落地

**任务 D1：鸟种详情面板接 `/api/birds/{id}/info`**  
类型：Frontend  
优先级：P0  
背景：当前 `/birds` 仅基础列表卡片。  
输入：新聚合接口。  
输出：右侧详情区（图+音+分布）。  
范围：
1. 点击鸟种加载详情。
2. 图片 attribution 展示。
3. 音频播放器单实例播放。  
验收标准：
1. 页面不再只显示卡片列表。
2. 降级场景可显示“暂无音频/图片”。  
风险：接口未完成时联调阻塞。  
依赖：B1。  
预估：1.5d  
相关文件：
- [/Users/wangzhuoyang/own_projects/bird/frontend/src/pages/BirdsPage.tsx](/Users/wangzhuoyang/own_projects/bird/frontend/src/pages/BirdsPage.tsx)

**任务 D2：地图热力层接 `/api/spots/heatmap`**  
类型：Frontend  
优先级：P1  
背景：已有热力数据接口。  
输入：`getSpotsHeatmap`。  
输出：地图热力覆盖层（classic + globe 至少其一）。  
范围：
1. 月份切换刷新热力层。
2. 权重映射可配置。  
验收标准：
1. 接口返回变化能驱动热力图变化。
2. 放大/缩小时不卡死。  
风险：渲染性能。  
依赖：B3。  
预估：1d  
相关文件：
- [/Users/wangzhuoyang/own_projects/bird/frontend/src/api.ts:54](/Users/wangzhuoyang/own_projects/bird/frontend/src/api.ts:54)

**任务 D3：鸟种分类树 UI（目/科/种）**  
类型：Frontend  
优先级：P1  
背景：spec 要求百科分类浏览。  
输入：`/api/birds/taxonomy`。  
输出：左侧树 + 搜索定位。  
范围：
1. 折叠展开交互。
2. 点击叶子项加载详情。  
验收标准：
1. 树可用、可检索。
2. 移动端不破版。  
风险：层级过深导致交互复杂。  
依赖：A2、B1。  
预估：1d

---

### EPIC E：测试与运维

**任务 E1：API 回归测试集**  
类型：QA/Backend  
优先级：P0  
背景：新增接口较多。  
输入：当前所有 API。  
输出：最小回归脚本（可在 CI 跑）。  
范围：
1. `photo/audio/distribution/heatmap/info` 正常与降级用例。
2. 关键断言：字段完整性与状态码。  
验收标准：
1. 一键执行通过。
2. 异常场景覆盖率达成约定阈值。  
风险：外部 API 不稳定导致 flaky。  
依赖：B1。  
预估：1d

**任务 E2：运行手册与报警规则**  
类型：Ops  
优先级：P1  
背景：外部依赖多，需可观测。  
输入：运行日志。  
输出：Runbook + 基础告警。  
范围：
1. 上游失败率、缓存命中率、响应耗时。
2. 关键告警：401/429/5xx。  
验收标准：
1. 文档可指导值班排障。
2. 告警能区分上游故障与本地故障。  
风险：监控口径不统一。  
依赖：C2。  
预估：0.5d

---

**建议建单顺序（Sprint 1）**
1. A1
2. B1
3. C1
4. D1
5. E1

如果你要，我可以下一条直接给“可导入 Jira 的 CSV 版本”（`Summary,Description,Priority,Labels,Epic Link`）。