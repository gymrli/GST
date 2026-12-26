# QA 测试报告：Task4 — 批量新增改造 + 未出勤行联动

| 项 | 内容 |
|---|---|
| 测试人 | 严过关（Edward，QA） |
| 测试对象 | Task4（`remarkShift.ts` / `personnel.ts` / `EmployeePiecework.tsx`） |
| 测试脚本 | `docs/qa-task4-test1-dynamic.cjs`（esbuild 现打包 src + 源码级断言，76 项） |
| 轮次 | 2 轮（已用满上限，符合规约） |
| 最终结论 | **通过（76/76，100%）→ 路由：NoOne** |

## Summary

- Round 1：73/76（3 个 P0 失败，路由 Engineer）
- Round 2：**76/76 全部通过**，exit=0（运行日志：`docs/qa-task4-round2-final.log`）
- 静态：`npm run typecheck` 0 error ✅；`npx eslint src` 恰好 3 个基线 error（app.tsx L132 / AboutDialog.tsx L5 / dingtalkAuth.ts L69）✅
- 最终路由判定：**NoOne**（无遗留缺陷、无 Known Issues）

## Round 1 发现并已确认修复的 Bug（3 × P0）

均属未出勤行联动 `locked/dis` 禁用覆盖遗漏（`src/pages/PieceworkPage/sections/EmployeePiecework.tsx`）：

| # | 位置 | 问题 | 修复验证（Round 2 实读源码） |
|---|---|---|---|
| Bug-1 | L1976-1992 | 主行菇类产量 input 无 `{...dis}`，未出勤行仍可编辑 | L1989 已 spread `{...dis}`（disabled+bg-muted+cursor-not-allowed）✅ |
| Bug-2 | L1964-1972 | 主行房间号 Combobox 无 `disabled={locked}` | L1972 已加 `disabled={locked}`（Combobox 自带 prop）✅ |
| Bug-3 | L2030-2062 | 子行 Combobox/删除按钮/数字输入框均未禁用 | L2039 `disabled={locked}`、L2043 删除按钮 `disabled={locked}`+cursor-not-allowed+title 提示、L2059 `{...dis}`、子行灰底（L2022-2024/2030）✅ |

## Round 2 过程说明（含测试自修）

1. Engineer 修复后复跑：75/76，仅 B2-8 失败。
2. **判定为测试自身缺陷而非源码 Bug**：磁盘源码（Read 逐行核实）三处修复均已落盘；B2-8 原断言用「200 字符窗口正则」匹配 `handleRoomOutputCellChange...}` 到 `{...dis}`，实际源码中间隔 onKeyDown 长行恰好超出窗口 → 误报。按路由规则 QA 自修测试（不算第 3 轮，未改源码）。
3. B2-8 改为块级 order-independent 断言（逐元素提取 `<Combobox>`/`<button>`/`<input>` 块后断言 `disabled={locked}`/`cursor-not-allowed`/`{...dis}`），重跑 76/76。
4. 既有 73 项零回归。

## 最终通过范围（全部验收口径）

1. **remark 合并契约（P0-4）**：mergeShiftIntoRemark 15 用例（undefined/空串/同班次/相反班次/双班次词/残缺分隔符「；白班」「夜班；」/「白班夜班」/全半角分号/空白）+ detectShiftConflict 9 用例；任意输入合并后**最多一个班次词**，getShiftFromRemark（ProductionAnalysis L80-85 镜像）解析与写入班次 100% 一致，其他备注文本保留，纯函数不改原串
2. **未出勤判定**：getAttendanceStatusOn 8 用例（含月模式空 dateStr→null）；NOT_PRESENT_STATUSES=['rest','leave','absent']；SHIFT_TYPES=['白班','夜班']；锁定口径 rest/leave/absent 锁、full/half/无记录不锁
3. **批量 upsert**：已有记录仅 remark 变（mushrooms/roomNumber/roomOutputs/id 原样）；新建全 0 空记录（id=`pw{ts}_{empId}`、remark=班次）；混合批次；其他日期不受影响；月模式守卫 `!!batchShift && !!dateStr`；冲突预检在写入前且 window.confirm 取消整体不写；确认函数内**单次** setPieceworkRecords
4. **批量新增 UI**：维度切换（按部门/按班长）+ 标题随动、班长候选去重排序过滤、班次下拉动态取自 SHIFT_TYPES+「不设置」无第三种硬编码、月模式禁用+提示、toast 汇总（P1-2）、候选行考勤符号（P1-3）
5. **未出勤行联动（P0-5/P0-6）**：姓名红字 + ATTENDANCE_STATUS_CONFIG 符号圆徽；菇类/自定义列/主行 Combobox/子行全部控件 + 添加生育室按钮 locked 禁用；月模式渲染分支零联动代码；handler 零改动（只锁 UI 不动数据）
6. **回归兼容**：ProductionAnalysis/RoomProduction 解析端未被修改；`attendance_records`/`piecework_records` 已在备份 data 列表（Layout.tsx L448-449，未新增 data_type）

## Known Issues

无。

## 环境备注

本轮 QA 会话 shell 输出层同样故障（命令 stdout 为空），动态测试改用「输出重定向到日志文件 + Read 读取」方式完成，测试结果真实有效（exit code 与日志一致）。Engineer 排查残留的 4 个空日志（qa-diag/qa-flag/qa-task4-run1/qa-task4-static-result.log）已顺手清理；保留 `qa-task4-round2-final.log` 作为最终运行凭证。
