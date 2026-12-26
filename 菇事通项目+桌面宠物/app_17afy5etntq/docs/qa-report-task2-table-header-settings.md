# QA 报告：产能数据三分页「表头自定义设置」（task2）

| 项目 | 内容 |
|---|---|
| 被测版本 | v0.1.997 工作区（工程师实现 + 主理人补修 BACKUP_ITEMS 4 个 data_type 注册） |
| QA | Edward（QA 工程师） |
| 测试轮次 | Round 1（代码级 + Node 运行时验证，未做浏览器 UI / 打包） |
| 结论 | **不通过（NO GO）**：功能与同步链路本身全部验证通过，但发现 1 个 P0 渲染层缺陷（员工计件页表头未跟随显隐） |

---

## 1. 测试执行汇总

| 必测项 | 结果 |
|---|---|
| 1. 上传收集（esbuild CJS bundle + Node 假 fetch） | ✅ 7/7 断言通过 |
| 2. 下载还原（Node 假 fetch 返回 /api/data/latest） | ✅ 6/6 断言通过 |
| 3. 静态断言（三页接入 / 锁定列 / 零耦合） | ✅ 通过（1 个 P0 渲染缺陷除外） |
| 4. typecheck / eslint | ✅ `npm run typecheck` 0 error；`npx eslint`（9 个改动文件）0 error |

总计 13 项运行时断言全部通过；typecheck / lint 均 0 error。

---

## 2. 用例 1：上传收集（docs/qa-task2-test1-upload.cjs）

环境：`npx esbuild src/services/userDataBackup.ts --bundle --platform=node --format=cjs --external:electron --alias:@=./src` → `docs/qa-task2-bundle-userDataBackup.cjs`；Node 22 + 内存 localStorage 垫片 + 假 fetch（模拟 `/api/upload/batch` 回 200）。登录态 `mogu_user_session.user.id=30`；4 个配置键同时写入 `mogu_u30_*`（新值）与裸键（旧值，内容不同以便区分来源）。

| # | 断言 | 结果 |
|---|---|---|
| 1.1 | 上传返回 success=true | PASS |
| 1.2 | 上报载荷包含 4 个新 data_type（piecework_col_visibility / production_analysis_col_visibility / room_production_col_visibility / room_production_custom_columns） | PASS |
| 1.3 | payload 内容 = `mogu_u30_` scoped 键值（不含旧裸键 LEGACY 标记数据） | PASS |
| 1.4 | 载荷 user_id=30 | PASS |
| 1.5 | `loadColVisibility` scoped 缺失时回退旧裸键读取，并幂等写回 scoped 键（旧裸键保留） | PASS |
| 1.6 | `migrateLegacyKeysForUser(30)` 将 4 个旧裸键复制到 `mogu_u30_` 前缀，写入幂等标记 `mogu_lsmigrated_u30=1` | PASS |
| 1.7 | 迁移幂等：scoped 键已有值时不被旧裸键覆盖 | PASS |

实际运行输出（节选）：

```
=== 用例1：上传收集（含 4 个新 data_type + 旧裸键迁移） ===
  PASS  上传返回 success=true
  PASS  上报载荷包含 4 个新 data_type
  PASS  payload 内容 = scoped 键值（非旧裸键 LEGACY 值）
  PASS  载荷 user_id 正确（30）
  PASS  loadColVisibility 回退旧裸键并迁移写回 scoped 键
  PASS  migrateLegacyKeysForUser 将 4 个旧裸键复制到 mogu_u30_ 前缀
  PASS  迁移幂等：scoped 已有值时不覆盖
用例1 结果：7/7 通过
```

## 3. 用例 2：下载还原（docs/qa-task2-test2-download.cjs）

环境：同上 bundle；假 fetch 返回 `/api/operation/log`（空）与 `/api/data/latest`（含 4 个新 data_type 真实 JSON payload + upload_time）。

| # | 断言 | 结果 |
|---|---|---|
| 2.1 | 下载返回 success=true | PASS |
| 2.2 | 还原消息包含「设置已同步」 | PASS |
| 2.3 | 还原消息包含 4 个设置名（员工计件表头设置、产能集成表头设置、厂房产能表头设置、厂房产能自定义列） | PASS |
| 2.4 | 4 个设置还原到 `mogu_u30_` 前缀键且值与服务端 payload 深度相等；`restoredLocalKeys` 齐全 | PASS |
| 2.5 | 设置类不出现在「N 条」条数明细中 | PASS |
| 2.6 | `LOCAL_DATA_RESTORED_EVENT` 事件派发且 detail.restoredLocalKeys 含 4 个 scoped 键 | PASS |
| 2.7 | 空快照（`{}`、更新 upload_time）被跳过：`skippedEmpty` 含 piecework_col_visibility，非空本地值保持不变，且不进「设置已同步」名单 | PASS |

实际运行输出（节选）：

```
=== 用例2：下载还原（含 4 个新 data_type） ===
  PASS  下载返回 success=true
  PASS  还原消息包含「设置已同步」
  PASS  还原消息包含 4 个设置名（…）
  PASS  4 个设置还原到 mogu_u30_ 前缀键且值正确
  PASS  设置类不显示「N 条」且不出现在条数明细中
  PASS  LOCAL_DATA_RESTORED_EVENT 携带还原明细（含 scoped 键）
用例2 结果：6/6 通过
（另有 2.7 空快照保护断言 PASS，详见脚本运行）
```

## 4. 静态断言（行号证据）

### 4.1 三分页均接入 ColumnSettingsPopover + useColSettings ✅

| 组件 | useColSettings | ColumnSettingsPopover | data_type |
|---|---|---|---|
| EmployeePiecework.tsx | L570-573 | L1391-1416 | DATA_TYPE_PIECEWORK_COL_VISIBILITY（L571） |
| ProductionAnalysis.tsx | L233-236 | L412-433 | DATA_TYPE_ANALYSIS_COL_VISIBILITY（L234） |
| RoomProduction.tsx | L90-94 | L684-789 | DATA_TYPE_ROOM_COL_VISIBILITY（L94） |

### 4.2 锁定列不在设置面板 groups 中 ✅

- EmployeePiecework groups（L1392-1412）：仅 department / shift / roomNumber / mushrooms / output / wage —— **无「序号」「姓名」**。
- ProductionAnalysis groups（L413-429）：仅 factory / totalOutput / mushroomsKg / mushroomsPct —— **无「日期」**（日期表头 L513 无条件渲染）。
- RoomProduction groups（L685-706）：仅 harvestDate / totalOutput / day* / night* —— **无 roomNumber（生育室号）**（表头 L806-808 独立渲染）。

### 4.3 导入/导出/统计函数与显隐零耦合 ✅

| 函数 | 定义/调用位置 | 证据 |
|---|---|---|
| detectHeaderRow | EmployeePiecework L121 定义、L358 调用 | 全文件 `visibility.` 引用仅在 L1021-1026（colCount）与 L1457+（渲染），导入解析路径无显隐条件 |
| buildColumnMapping | L184 定义、L364 调用 | 同上，无 visibility 包裹 |
| handleExportTemplate / handleExportData | L811 / L897 | 函数体内无任何 visibility 引用（grep 证据见 §4.3 grep 清单） |
| calcMonthlyPiecework | L622 调用 | 无条件执行，仅按 filteredEmployees 过滤 |
| handleExport（ProductionAnalysis） | L264-353 | 导出列固定全列，无 visibility 引用 |
| calcRoomProductionFromPiecework | RoomProduction L161 调用 | 无条件执行；其 handleExport（L291）使用 colVisibility 属 PRD §4 明确保留的「跟随显隐」现状，非缺陷 |

### 4.4 ❌ P0 缺陷：EmployeePiecework 表头未跟随显隐（详见 §5）

## 5. 发现的问题

### P0-1 员工计件页：表头列不随显隐隐藏，取消勾选后表头与数据列错位

- **位置**：`src/pages/PieceworkPage/sections/EmployeePiecework.tsx`
  - 表头 `<TableHeader>`（L1424-1443）：序号/姓名/部门/班次/生育室房间号/各菇类/产量/工资全部**无条件渲染**（仅 `isMonthlyMode` 控制 roomNumber），无任何 `visibility.*` 条件。
  - 数据单元格（L1457-1471、L1508-1563）：按 `visibility.department / shift / mushrooms / output / wage / roomNumber` 条件渲染。
  - 空态 colSpan 用 `colCount`（L1021-1026），而 colCount **按显隐剔除了隐藏列**，与全列表头不一致。
- **复现路径**：进入「员工产能计件」→ 点「表头设置」→ 取消勾选任一列（如「工资」）→ 数据列立即消失，但对应表头「当日工资(元)/X月工资(元)」仍在 → 该列起所有表头与数据错位一格；全部隐藏后仅剩表头悬空。
- **违反验收标准**：PRD §5 条款 2（「取消勾选任一列，表格表头与数据列**立即**消失」）与条款 8（不出现空表头渲染异常）。
- **对比**：ProductionAnalysis（表头 L513-528 有 visibility 条件）与 RoomProduction（表头 L806-837 有 show*/colVisibility 条件）两页均正确，仅员工计件页漏改表头。
- **建议修法**：将 L1428-1441 各 `<TableHead>` 按数据单元格同样的条件包裹：
  ```tsx
  {visibility.department && (<TableHead ...>部门</TableHead>)}
  {visibility.shift && (<TableHead ...>班次</TableHead>)}
  {isMonthlyMode ? null : (visibility.roomNumber ? (<TableHead ...>生育室房间号</TableHead>) : null)}
  {visibility.mushrooms && mushroomTypes.map((mt) => (<TableHead key={mt.id} ...>{mt.name}(kg)</TableHead>))}
  {visibility.output && (<TableHead ...>{...产量}</TableHead>)}
  {visibility.wage && (<TableHead ...>{...工资}</TableHead>)}
  ```
  即与 L1457-1563 的单元格条件一一对应（colCount L1021-1026 已是正确口径，无需改动）。
- **QA 不自行修复，待工程师（Alex）修改后回归。**

### P2-1（观察项，不阻塞）：RoomProduction 三个辅助键仍为本地裸键、不入同步

`COL_NAME_KEY`（切根重量列名，L67-74）、`COL_VALUES_KEY` / `CUSTOM_COL_VALUES_KEY`（切根重量数值 / 自定义列数值，L79-107、L125-134）为裸 localStorage 键，未入 user 作用域与 BACKUP_ITEMS。与 PRD §6-1「自定义列数值数据同步超出本期范围」一致，**符合范围定义**，仅提示后续迭代关注换设备后「列定义在、数值空」的体验落差。

## 6. 测试产物清单

| 文件 | 说明 |
|---|---|
| docs/qa-task2-shim.cjs | 共享垫片（内存 localStorage / StorageEvent / window EventTarget） |
| docs/qa-task2-entry-userScoped.ts + docs/qa-task2-bundle-userScoped.cjs | 迁移函数测试夹具入口与 bundle |
| docs/qa-task2-bundle-userDataBackup.cjs / docs/qa-task2-bundle-colSettings.cjs | esbuild CJS bundle |
| docs/qa-task2-test1-upload.cjs | 用例 1：上传收集 + 旧裸键迁移（7 断言） |
| docs/qa-task2-test2-download.cjs | 用例 2：下载还原 + 空快照保护（7 断言） |

## 7. 路由决策

- **Send To: Engineer（Alex）**：P0-1（EmployeePiecework 表头未接入 visibility）为源码缺陷，测试断言依据 PRD §5-2/§5-8 正确。
- 其余全部通过：typecheck 0 error、eslint（9 文件）0 error、上传/下载/迁移 13 断言全通过。
- 修复后需回归：重跑用例 1/2 脚本 + 对 EmployeePiecework.tsx 复查表头条件与 colCount 一致性（Round 2 内完成）。

---

## Round 2（P0-1 修复后回归，2026-09-16 24:00）

**P0-1 修复**：EmployeePiecework.tsx 表头 `<TableHead>` 已按数据单元格同款 visibility 条件包裹（L1428-1449：department/shift/roomNumber(仅日模式)/mushrooms/output/wage 共 6 处条件），表头与数据列同源，错位消除。

**回归结果**：
- 用例1 上传收集：7/7 通过（bundle 重打后复跑）
- 用例2 下载还原：6/6 通过
- typecheck：0 error；EmployeePiecework.tsx eslint：0 error
- 表头条件渲染静态复查：6 处 visibility 条件命中

**最终结论：✅ 通过（P0 已闭环）**。P2（RoomProduction 数值列仅本地）符合 PRD 范围定义，转需求池。

---

## Round 3（增量：厂房育室产能手动输入数据一并同步，2026-09-17 12:14）

**需求**：用户确认将 P2 遗留项纳入同步——切根重量列名（裸字符串）、切根重量数值表、自定义列数值表。

**改动**：pieceworkColSettings.ts 新增 3 组 load/save（带旧裸键回退迁移）；userDataBackup.ts BACKUP_ITEMS 注册 3 个 data_type（extra_col_name 走 localStorageRaw 裸字符串分支）；userScopedStorage.ts 登录迁移补 3 键；RoomProduction.tsx 初始化/自动保存/还原监听全部切换到共用模块。

**回归结果**：
- 用例1 上传收集：8/8 通过（新增：7 个 data_type 全部上报、切根列名 payload 为裸字符串未被 JSON 包装、7 键登录迁移+幂等）
- 用例2 下载还原：7/7 通过（新增：切根列名还原为裸字符串、6 个 JSON 设置值精确还原）
- typecheck 0 error；4 个改动文件 eslint 0 error

**结论：✅ 通过**。至此表头自定义设置共同步 7 个 data_type。
