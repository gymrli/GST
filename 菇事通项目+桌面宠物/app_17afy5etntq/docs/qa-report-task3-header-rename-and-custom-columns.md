# QA 测试报告：产能数据三页表头重命名 + 自定义列补齐（task3）

- 测试人：Edward（QA Engineer，独立验证，未参与开发）
- 测试日期：2026-09-17
- 被测版本：package.json 0.1.998 基础上的 task3 增量
- 测试轮次：**1 轮**（轮内 3 次测试脚本自身缺陷自修，未改动任何 src/ 源码）
- 参考依据：docs/prd-task3-header-rename-and-custom-columns.md、docs/arch-task3-header-rename-and-custom-columns.md

---

## 1. 结论总览

| 项目 | 结果 |
|---|---|
| 静态检查 tsc | **0 error** ✅ |
| 静态检查 eslint | 3 error，全部为 v0.1.998 既有基线（app.tsx:132 / dingtalkAuth.ts:69 / AboutDialog.tsx:5），**本次改动文件 0 error** ✅ |
| 动态用例1（解析+兼容+上传收集） | **30/30 通过** ✅ |
| 动态用例2（下载还原+跨设备 round-trip） | **13/13 通过** ✅ |
| 源码级断言 | **10/10 通过** ✅ |
| 发现源码 Bug | **0**（P0/P1/P2 均无） |
| 路由判定 | **Send To: NoOne（全部通过）** |

通过率：**53/53（100%）**。

## 2. 测试脚本与产物

| 文件 | 说明 |
|---|---|
| docs/qa-task3-test1-upload.cjs | 用例1：getDisplayName 解析、存量兼容、非法 JSON 降级、结构校验、save/load round-trip、上传收集 7 个 data_type、USER_SCOPED_KEYS/迁移 |
| docs/qa-task3-test2-download.cjs | 用例2：下载还原分发、非 raw JSON 分支、还原消息文案、跨设备 round-trip（含两层菇类映射、日/月行键、删列清数值）、空快照保护、还原事件明细 |
| docs/qa-task3-bundle-colSettings.cjs / -userDataBackup.cjs / -userScoped.cjs | esbuild 打包的 CJS 测试夹具（从当前 src/ 现打包，非缓存） |
| docs/qa-task2-shim.cjs | 复用 task2 的 localStorage/StorageEvent 垫片 |

运行方式：`node docs/qa-task3-test1-upload.cjs && node docs/qa-task3-test2-download.cjs`

## 3. 动态用例明细（43 例）

### 用例1（30/30）
- **A1–A8 getDisplayName**：null/undefined→默认名；固定列自定义名整串替换（含单位后缀）；空串→默认名；纯空白→默认名；菇类「组键→typeId」两层解析；未知 typeId/组键/列键→默认名；首尾空白 trim。全部通过。
- **B1–B4 存量兼容**：localStorage 为空时三页 7 键 load 全部返回默认/空，不抛错。通过（PRD 验收 5）。
- **C1–C3 非法 JSON**：renames→空映射、columns→[]、数值表→{}，静默降级不抛错。通过。
- **D1–D4 结构校验**：缺 visible/类型不符→[]；非数组→[]；合法结构字段收敛为 {id,name,visible}；数值表含非有限数→{}。通过。
- **E1–E4 round-trip**：三层组键+逐 typeId 无损；{id,name,visible} 无损；日行键 `emp01_2026-07-15_cc_1` 与月行键 `emp01_2026-07_cc_1` 两套数值隔离无损；保存落 mogu_u30_ 作用域键、不写裸键。通过。
- **F1–F5 上传收集**：BACKUP_ITEMS 收集 7 个新 data_type 完整；payload 与 user 作用域键值 deep-equal（user 30）；payload 为对象（JSON 非 raw 分支，与 extra_col_name 的 raw 裸字符串分支正确区分）。通过。
- **G1–G2 注册与迁移**：USER_SCOPED_KEYS 含 7 新键；migrateLegacyKeysForUser 覆盖「先登录后升级」时序。通过。

### 用例2（13/13）
- **A1–A3 下载还原**：7 个新 data_type 全部还原到 mogu_u30_ 前缀键且值与服务端 payload 一致；非 raw 分支落盘 JSON 文本可直接解析（无双引号二次包装）。通过。
- **B1–B2 还原消息**：isSettings 文案含「设置已同步」+ 7 个新中文标签（员工计件/产能集成/厂房产能 列名映射·自定义列·自定义列数值），设置类不显示「N 条」。通过。
- **C1–C5 跨设备 round-trip**：设备 A 上传 → 设备 B（同账号、全新本地）下载 → 业务读取侧逐键 deep-equal；菇类孤儿 typeId 解析回默认名不串列（增删菇类防漂移）；RoomProduction dayExtra=「修脚重」还原；日/月两套行键数值还原；删除列（`_cc_1` 后缀清理）数值表清空。通过。
- **D1–D2 空快照保护**：空对象 payload 被 skippedEmpty 跳过，不覆盖非空本地。通过。
- **E1 事件明细**：LOCAL_DATA_RESTORED_EVENT 携带 7 个 scoped 键（新 hook useDataRestoreListener 重读的触发前提成立）。通过。

## 4. 源码级断言（grep/读码证据）

| # | 断言 | 证据（文件:行号） | 结果 |
|---|---|---|---|
| 1 | EmployeePiecework 导出表头经 getDisplayName（含菇类/output/wage） | EmployeePiecework.tsx:1002-1011 | ✅ |
| 2 | EmployeePiecework 表格 th 经 dispName（=getDisplayName 同源） | EmployeePiecework.tsx:1627-1645 | ✅ |
| 3 | EmployeePiecework 面板 label 经 dispName + renamed 标识 | EmployeePiecework.tsx:1502-1545、1554-1555（onRename/onResetNames） | ✅ |
| 4 | handleExportTemplate 无改名（模板契约不动，字面量 `${mt.name}(kg)`） | EmployeePiecework.tsx:884-897（header L886） | ✅ |
| 5 | 导出自定义列追加在「班次信息」后；remarkColIdx 偏移正确（追加列在备注合并位之后，row1 null 占位） | EmployeePiecework.tsx:997、1014-1016、1098-1099 | ✅ |
| 6 | 导出取值链：月键优先→当月日键求和→空串（arch §8.3 回退链） | EmployeePiecework.tsx:1070-1086；monthStr 定义 L664 = `${year}-${MM}` | ✅ |
| 7 | ProductionAnalysis 两 sheet 导出表头经 dispName，「班次」列名不改；合计行按去重日期求和 | ProductionAnalysis.tsx:342-344、389-392、361-376、413-429 | ✅ |
| 8 | ProductionAnalysis 表格 th/面板/自定义列单元格行键 `${date}` | ProductionAnalysis.tsx:721-736、767、807-809 | ✅ |
| 9 | RoomProduction：现有列 th 与导出用 dispName，dayExtra/nightExtra 优先级 renames > extraColName > 默认名；旧行内改名入口（startEditColName/confirmColName）已移除；数值逻辑不动 | RoomProduction.tsx:287-310、299/308、449/461、74-95（extraColName 原样保留） | ✅ |
| 10 | ColumnSettingsPopover 向后兼容：onRename/onResetNames/renameKey/mushroomTypeId/renamed 全部可选；不传时 renameable=false 渲染纯文本 span、不渲染「恢复默认名」按钮，路径与 v0.1.998 一致；RoomProduction children 区块不受影响 | ColumnSettingsPopover.tsx:37-43、160-172、142-152 | ✅ |
| 补 | 三页删除自定义列均调用 removeByColId 清数值 | EmployeePiecework.tsx:625、ProductionAnalysis.tsx:291 | ✅ |
| 补 | 三个新 hook 均订阅 useDataRestoreListener（还原后重读） | useColSettings.ts:109-113、165-169、223-227 | ✅ |
| 补 | RESTORE_KEY_HINTS 覆盖 7 新键（col_renames/custom_columns/custom_col_values 子串命中）+ extra_col_name 补漏 | useDataRestoreListener.ts:41-45 | ✅ |

## 5. 发现的问题

### 源码 Bug：无

- P0：0　P1：0　P2：0

### 测试脚本自身缺陷（已自修，计入第 1 轮，不影响判定）

1. 登录会话建立时机错误：初始版本在用例 F 才写 `mogu_user_session`，而 `getUserScopedKey` 在无会话时解析为裸键，导致断言键前缀与服务层读写不一致（D3/E4/F1-F4 失败）→ 修复：会话建立前置并在每次 `store.reset()` 后重建。
2. 用例数据遗漏：未写入 `production_analysis_col_renames`，上传正确跳过空键导致 F2/F4 失败 → 修复：补写该键。
3. 顶部 `USER_ID` 重复声明语法错误 → 修复。

判定：以上均为断言/夹具错误（服务层行为正确），按路由规则 **Send To: QA (self)** 处理，未修改任何 src/ 文件。

### 观察项（非缺陷，供评审参考）

1. `RenameableLabel.commit` 以「新值 === 当前显示名」跳过提交：若列已有自定义名，用户将其改回与默认名相同的字串时，会以该默认名写入映射而非清除条目。显示结果正确（getDisplayName 同串），仅存储残留一条冗余映射，无功能影响。
2. 导出仅追加 `visibleCustomCols`（隐藏的自定义列不导出），与 arch §4.2「visibleCustomCols.map」一致；注意这与 D1「现有列导出全列」口径不同（现有列含隐藏全导，自定义列仅导可见），属设计如此，报告存档。

## 6. 遗留问题 / 已知限制

- 无阻塞遗留。表格/DOM 层渲染与 XLSX.writeFile 实际文件落盘超出 Node 直跑范围，本次以源码级断言覆盖（§4），建议在发布前人工冒烟一次三页导出打开效果。

## 7. 路由判定

**Send To: NoOne** — 全部通过，无需工程师修复。

---

## 8. 回归轮次（string map 修复验证，2026-09-17）

### 8.0 修复内容概述

用户需求：自定义列手填单元格需支持**汉字及整数**（原为纯数字输入框）。工程师改动 4 文件：
`pieceworkColSettings.ts`（parseStringMap + load/saveStringValueMap，loadColValueMap 改 Record<string,string>）、
`useColSettings.ts`（useNumberMap→useStringMap，空串/纯空白删键）、
`EmployeePiecework.tsx`（2 处输入框改 text；导出回退链 parseFloat 容错）、
`ProductionAnalysis.tsx`（2 处输入框改 text；4 处合计 parseFloat 容错）。

### 8.1 静态检查（第 1 轮，通过）

| 项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck` | ✅ 0 error |
| Lint | `npm run lint:eslint` | ✅ 仅 3 个基线既有 error（app.tsx:132 / dingtalkAuth.ts:69 / AboutDialog.tsx:5），无新增 |

### 8.2 测试脚本与夹具更新

- **Bundle 重建**（关键前置）：`docs/qa-task3-bundle-*.cjs` 为 QA Round 1 遗留的陈旧产物（仍是 number map 版），已用 esbuild 从最新 src 重建 3 个 bundle（colSettings / userDataBackup / userScoped），否则动态用例测的是旧代码。
- `docs/qa-task3-test1-upload.cjs`：断言整体切换为 string map；新增 H（string map 专项）/I（RoomProduction 数值链路回归）两组用例。
- `docs/qa-task3-test2-download.cjs`：断言切换为 string map；新增 F（存量 number payload 兼容）/G（RoomProduction 还原回归）。
- 新增 `docs/qa-task3r-test3-source-and-sum.cjs`：源码级断言（输入框类型/导出直写字符串/删键语义）+ 从源码提取真实求和块执行混合列求和验证。

### 8.3 动态回归结果（第 1 轮执行，全部通过）

**用例 1（40/40）** 关键用例：
- E3 汉字「夜班补助」「张三班」+ 整数字符串 save/load round-trip 无损
- H1/H2 存量 number 型 JSON（今天已录入形态）→ loadColValueMap 返回 String，回存 round-trip 恒为字符串（存储中无裸 number）
- H3 混合列：["3","夜班","5","白班补助"] 同列共存类型保持
- H4 空串/纯空白删键语义（模拟 useStringMap.setValue），空值不落存储
- D4/H5 非法类型（boolean/null/嵌套对象）→ parseStringMap 返回 null → 静默降级 {}
- C3/I5 非法 JSON → 空对象不抛错
- I1-I5 RoomProduction 回归：loadRoomExtraColValues/loadRoomCustomColValues 仍走 parseNumberMap，number round-trip 无损、字符串/汉字拒绝、旧裸键迁移后仍 number

**用例 2（16/16）** 关键用例：
- C4 跨设备 round-trip：汉字值逐键一致且为 string
- F1/F2 服务器返回存量 number payload → 还原落盘保留原样，业务读取侧规范化为 String，回存后恒为字符串
- G1 RoomProduction 数值表还原后仍为 number
- D1/D2 空快照保护不受影响

**用例 3（15/15）** 源码级断言：
- A1/A2/A3 自定义列「单元格值」输入框共 **4 处**（EP 1689/1795 + PA 773/943）均为 `type="text" inputMode="text"`。**第 5 处核实结果**：任务描述所称第 5 处实际不存在——EP/PA 其余 type="text" 为新增列名/列重命名/搜索框等管理面板输入（EP 1197/1570/1600、PA 577/607），非单元格输入，以实际 4 处为准。
- B1/B2 RoomProduction 自定义列/切根重量输入框仍 type="number"，数值链路仍走 loadNumberMap（签名 Record<string, number>），未被误改
- C1 其他数字输入（EP 菇类产量、PieceworkSettings 单价、RoomProduction 日期 dayInput）未被改为 text
- D1 EP 导出月键命中直接 `row.push(monthVal)` 字符串原样写出
- F1-F5 混合列求和（执行源码提取的真实求和块）：PA `["3","夜班","5"]→8`、纯文本列→0（有限数字非 NaN）、parseFloat 容错 4 处（月度/班次合计行 + 月表/班次表合计）+ EP 导出回退链 `["3","夜班","5"]→8`、无数字→空串

### 8.4 测试脚本自身缺陷（已自修，计入本轮）

1. 并行编辑同一文件导致部分修改互相覆盖（makePaSumRunner/H4/B2/C1 修改丢失）→ 逐条串行重改。
2. H4 删键夹具传参错位（rowKey/colId 拼反）→ 修正为 `${rowKey}_${colId}` 对齐 hook 键拼装。
3. I4 用例在 store.reset() 后未重建登录会话，迁移分支未触发 → 补 setSession()。
4. PA 求和块提取正则与实际 reduce 形态不符（误假设 `sum += n` 形态）→ 按真实源码（`return Number.isFinite(n) ? s + n : s;` ×4）修正提取与执行器。
5. F5 误设 `parseFloat('x5')=5` 预期（实际 NaN）→ 修正为 '5x'→5、'x5'→跳过。
判定：均属断言/夹具错误，**Send To: QA (self)**，未修改任何 src/ 文件。

### 8.5 回归结论

- 总用例：71（40 + 16 + 15）｜通过：71｜失败：0（第 1 轮即全通过）
- **源码 Bug：无**（P0: 0　P1: 0　P2: 0）
- **路由判定：Send To: NoOne**
