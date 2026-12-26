# QA 验证报告（Q1 轮）— 阶段计件生成逻辑改造 + 总工资核算表项修正

- 项目：菇事通（`G:\工作台源码\app_17afy5etntq`）
- 验证人：QA 工程师 严过关（Edward）
- 验证日期：2026-10-04 ｜ 轮次：**Q1（第 1 轮，一次性通过）**
- 依据：`docs/PRD-阶段计件生成逻辑与总工资核算-增量-20261004.md`、`docs/架构设计-阶段计件生成与总工资核算-增量-20261004.md`、`docs/逻辑检测-鲜菇采收一键生成未出勤跳过-20261004.md`
- 结论：**全部通过（PASS 225 / FAIL 0 / WARN 0）→ 智能路由：NoOne（无源码缺陷）**

---

## 1. 计数表（PASS / FAIL / WARN）

| 脚本 | 命令 | PASS | FAIL | WARN |
|---|---|---|---|---|
| 主验证（A/B 全项） | `node docs/qa-20261004-wage-stage.cjs` | **202** | 0 | 0 |
| 合并口径 + 稳定性 | `node docs/qa-20261004-wage-stage-backup.cjs` | **23** | 0 | 0 |
| 类型检查 | `npx tsc -p tsconfig.app.json --noEmit` | EXIT 0（0 行输出） | 0 | — |
| **合计** | | **225** | **0** | **0** |

> 首轮运行出现 7 处 FAIL，经逐条定位**全部为测试脚本自身的期望值错误**（非源码缺陷），已按「测试脚本自身问题 → QA 自修」路由修正后重跑全绿。详见 §6。

---

## 2. 验证方法与环境（独立复算，未照搬工程师自测）

- **打包真实实现交叉验证**：esbuild **JS API `buildSync`**（Windows 下未调用 `node_modules/.bin/esbuild`）把真实 TS 模块（`stageDayGeneration` / `stagePiecework` / `personnel` / `totalWageCalc` / `wageColumns` / `manualColumns` / `totalWageIO` / `dataMerge`）打成临时 CJS，用 **localStorage 形状的真实数据结构**驱动，自己复算期望值后与实现输出逐值比对。
- **下载合并口径**：esbuild 异步 `build` + stub plugin 打包真实 `userDataBackup.ts`，调用真实 `restoreBusinessPayload` 观察落盘结果（复用 `docs/qa-20260929-offline-backup.cjs` 先例），仅对 IndexedDB/网络/Electron 重依赖做 stub。
- **组件层（React/JSX 无法在 Node 渲染）**：采用**源码结构断言**（函数体过滤链顺序、回执文案、挂载接线）+ **真实判定函数行为复现**（用真实 `isEmployeeActiveOn`/`isEmployeePresentOn` 构造场景）。
- 未修改任何业务源码；未升版/部署/打包；未触碰 `D:\nginx\html\mogu`；临时产物已清理（脚本自建自删 `docs/.qa-tmp-20261004-wage`）。

---

## 3. A 线逐项证据

| # | 验证点 | 结果 | 证据（命令 + 关键输出/数值） |
|---|---|---|---|
| A1 | 鲜菇采收**两个入口**叠加考勤跳过 | PASS | 结构：`ensureGroupRows` 与 `generateAllGroupRows` 内 `isEmployeeActiveOn` 索引 < `isEmployeePresentOn` 索引；无档案 `if(!emp) return true`；`skippedLeave` 计数存在。行为（真实判定函数）：A1 请假/缺勤/调休 → 组内只剩 `[A2,A3]`；无考勤记录 → 保留；已离职 → 跳过；不在档案 → 保留。 |
| A1b | 人均产能分母=实际行数 | PASS | 渲染 `groupRows.length>0?groupRows.length:(group.members.length||3)` + 标签 `÷{groupSize}人`；`recalcHarvestWages`：批次总产量 300、单价 2、**2 行** → 每人 **300**（若误按 3 人分摊则为 200，实测 ≠200）。界面与工资分摊口径一致。 |
| A5 | 回执三类计数 | PASS | 单组/一键回执均含「已离职」「当日调休/请假/缺勤」；一键回执另含「Z 个组当日已有记录未重新生成」；单组含「请先清空本组成果」提示。计数在 `setRecords` 外基于派生快照累加（无重复计数）。 |
| A2/A4 | 前段一键生成当日记录 | PASS | 多岗位默认人员含离职/请假/无档案：`addedCount=3`（甲+无档案者+乙）、`skippedResigned=1`、`skippedNotPresent=1`、`noDefaultWorkerPositions=1`、`scannedPositions=2`；行 `quantity=默认产量`、`unit='袋'`；已存在甲 → `added=2, skippedExisting=1`；phase3 未设默认产量 → 行产量 **0**。 |
| A3 | 第二阶段自动生成 + 幂等 | PASS | 幂等守卫（`prev` 内判当日 phase2 行）二次触发返回原引用不重复；`hasStageDayRecords` 命中/未命中/阶段区分正确；快照含甲 → `additions=0` 且 `skippedExisting=1`（**不覆盖人工行**）；接线：`handleSetDefaultQuantity` 含 `phase1 && qty>0` 分支、存在 phase2 挂载兜底 effect。 |
| A3 继承 | phase2 默认产量继承（F1） | PASS | phase1 昨日=800 → `resolveStageDayDefaultQuantity('phase2',day10)=800`；phase2 自身=300 → 返回 **300**（自身优先）；无任何默认产量 → **0**。 |
| A7 | 不破坏调休/顶岗语义 | PASS | `buildStageDayAdditions` 产出恒 `isOnLeave=false`、`isSubstitute=false`；未出勤者直接跳过（不生成调休行）。 |

## 4. B 线逐项证据

| # | 验证点 | 结果 | 证据 |
|---|---|---|---|
| B1/8 | 27 列结构 | PASS | 列数 **27**；基础信息 **7** / 出勤信息 **4** / 工资核算 **16**，且前三栏连续；**第 23 列显示名 = 「鹿茸菇计时（元）」**；序号/姓名 `hideable=false`，其余可隐藏；可编辑=9 人工列+核算方式。 |
| B2/9 | **防重复计数（最高风险）** | PASS | ① 仅移库（产量 55、dailyWage 110）：`pieceWage=0`、第18列 `monthlyPieceQty=0`、`moveWage=110`、`moveQuantity=55`、鹿茸菇合计=`110`（**≠220**，反证不重复）。② 移库+普通计件：`pieceWage=50`、第18列=`100`（不含移库 55）、`moveWage=110`、鹿茸菇合计=`160`（**≠270**）。移库金额在合计中**只计一次**。 |
| B2 移库均分 | 硬共享产量 | PASS | 2 人各录 55 架 → 每人 `moveQuantity=27.5`、`moveWage=110`。 |
| B14 第14列 | 班组长独立复算 | PASS | 部门当日计件合计（不含班组长自身）=100、出勤 2 人 → `100/2×1.1=55`（反证 ≠165）；系数改 2 → 100；半天计 1 人 → `100/3×1.1=36.67`；页面部门筛选不改变口径；非班组长恒 0。 |
| B11 第11列 | 单小时金额 | PASS | `50/(2×8+4)=2.5`；分母 0 → **0（无 NaN/Infinity）**；合计行 = 总鹿茸菇合计 ÷ 总合计出勤 = `200/16=12.5`（加权限值，非各行相加）。 |
| B12 置灰 | 计时/包月 → 4 列=0 | PASS | `time`/`monthly` → `grayAttendInfo=true` 且 4 列全 0；`piece`→合计出勤 20、不置灰；`mixed`→不置灰。置灰列仍参与合计（值 0，等效不贡献，符合 N4）。 |
| B14/26 | 合计公式 | PASS | 移库110+班组长0+满勤30+计件0+节假日0+计件工资50+茸菇出勤20+茸菇计时0 = **210**；总工资 = 210+双孢菇出勤40 = **250**。 |
| B15 | 人员范围 | PASS | 选定月「有出勤 ∪ 有计件」：甲(仅出勤)、乙(仅计件) 列入，丙(皆无) 排除。 |
| B3/B13 | 显示格式 | PASS | 空/NaN→`0.00`；`Infinity`→`0.0`；`1234.5`→`1234.50`；`55.5`→`55.5`；`2.4`→`2`；数值列无空白/无 `—`/无 `NaN`。 |
| B4 | 列配置 | PASS | 默认 27 全显示；持久化往返；坏 JSON → 回退默认；未知 id 剔除、缺失补全；**seq/name 强制可见**；恢复默认 27；隐藏整栏 → 该栏表头不渲染（span 7/4），`colSpan` 随可见列动态。 |
| B17 | 9 个人工列 | PASS | 9 列、9 个互异 key；逐列独立持久化往返正确；无数据取 0。 |
| B18/20 | 导出/导入回环 | PASS | 导出第 0 行分组表头 + merges `[0-6][7-10][11-26]`；隐藏 3 列 → 24 列且基础栏 span=6；导入识别 9 人工列+核算方式（`appliedCount=2`，含半角括号容错）；**合计行不被写入**；计算列不参与；旧列命中提示；无姓名列报错。 |
| B21 | 内置「移库转运」 | PASS | 首次 `changed=true`（单位 `架`、单价 0）；再次 `changed=false` 且数量不变；已存在同名不重复注入；`loadPositionPrices()` 返回含移库转运。 |
| B7/19 | 旧功能下线 | PASS | **去注释后**页面代码零出现「借调工资/奖惩金额/加班工资」；旧「工资设定」UI 下线；4 个旧 key 常量保留；含旧 key 脏数据加载**不抛错**；旧 key 未被删除。 |
| B18 合并 | 运行期合并口径 | PASS | 9 人工列：本机 甲=99 不被服务器 =1 覆盖、服务器独有键被新增（`addedCount≥1`）；`total_wage_columns_v2` / `stage_team_leader_settings` / `total_wage_gender_overrides` → **服务器整体覆盖**。 |
| B22 | 移库注入稳定性 | PASS | `loadPositionPrices()` 自身不写盘；首次持久化仅写 1 次；二次加载不新增岗位且唯一；同引用重复 effect 不产生额外写入（无渲染循环重写）；`ensureFreshPackBuiltinPosition` 幂等并返回同一引用。 |

---

## 5. 上一轮 3 个连带发现闭环确认

| 连带发现 | 是否闭环 | 证据 |
|---|---|---|
| ① 无考勤记录仍视为出勤 | ✅ 闭环 | A1-j：无考勤记录 → 保留（与项目统一口径一致）；A2 场景中无考勤的甲被保留生成。 |
| ② 已生成的当日记录不被覆盖 | ✅ 闭环 | 单组「当日已有记录未重新生成（如需按考勤刷新请先清空本组成果）」；一键生成按组跳过并回执；A3 守卫返回 `prev`；A2/A4 已存在者跳过。生成**只追加**、绝不改写既有行。 |
| ③ 界面人均产能分母口径不一致 | ✅ 闭环 | 渲染 `groupSize` 改为实际行数；实测 2 行按 2 分摊（300≠200），界面标签 `÷2人` 与工资分摊一致。 |

---

## 6. 首轮 7 处 FAIL 定位（均为测试脚本自身问题，已自修）

| 项 | 首轮表现 | 根因 | 处理 |
|---|---|---|---|
| A2-a / A2-b | 期望 2 人，实测 3 人（甲/无档案者/**乙**） | 测试脚本漏算 `defaultWorkers` 里的「乙」 | 期望值改为 3（`['甲','无档案者','乙']`） |
| A2-i | 期望 1，实测 2 | 同上（已存在甲后剩 无档案者+乙） | 期望值改为 2 |
| B12-e | 期望 16，实测 20 | 漏加出勤超时 4（2×8+4） | 期望值改为 20 |
| B7-a ×3 | 旧列名「借调工资/奖惩金额/加班工资」命中 | 旧列名仅存在于**文档注释**，测试未剥离注释 | 增加注释剥离后再断言；另加「原始含 / 去注释消失」正反证 |

> 结论：**无一处为源码缺陷**，均为 QA 断言自身错误（路由：QA 自修）。

---

## 7. 观察项与建议（WARN=0，以下为不阻断的建议）

1. **可编辑人工列输入框在值为 0 时渲染为空**（`value={raw || ''}`，占位符显示 `0.00/0.0`）。表格导出与合计仍按 `0` 处理，不影响口径；若追求「界面也不允许空白」，可改为 `value={raw}`。属展示细节。
2. **9 个人工列本地优先合并的粒度为「月」级**（`mergeKeyedMapsLocalFirst` 顶层键 `{...remote, ...local}`）。同月若服务器含本机没有的人，服务器该人值会被本机同月对象整体覆盖。该行为与既有 `monitor_labor_cost_monthly` 等合并原语一致，**非本轮引入**；本轮要求的「本机值不被覆盖」已满足。后续如追求更细粒度，可下沉到「人」级合并。
3. `stageDayGeneration.hasStageDayRecords` 已导出但组件内联 `.some(...)` 判定当日 phase2 行（功能等价，helper 未被组件引用），可择机统一。
4. A3「写入即生成」外层用 `recordsByDate` 快照短路，快速连续输入时理论上可能出现一次重复 `toast.info`（**不产生重复行**，`setRecords` 内 `prev` 守卫保证幂等）。

---

## 8. 智能路由判定

**Send To: NoOne（全通过，无需回退 Engineer）**

- 业务源码无 Bug：225 项断言全部通过（含类型检查）。
- 首轮 7 处 FAIL 均为测试脚本自身期望值错误，已自修（路由 QA）。
- 无 Round 2 必要。

---

## 9. 交付物与复现命令

| 交付物 | 路径 |
|---|---|
| 主验证脚本 | `docs/qa-20261004-wage-stage.cjs` |
| 合并/稳定性脚本 | `docs/qa-20261004-wage-stage-backup.cjs` |
| 打包入口 | `docs/qa-20261004-wage-stage-entry.ts` |
| 本报告 | `docs/qa-report-20261004-wage-stage.md` |

```bash
# 独立类型检查
npx tsc -p tsconfig.app.json --noEmit
# 主验证（A/B 全项）→ PASS 202 / FAIL 0 / WARN 0
node docs/qa-20261004-wage-stage.cjs
# 下载合并口径 + 移库注入稳定性 → PASS 23 / FAIL 0
node docs/qa-20261004-wage-stage-backup.cjs
```
