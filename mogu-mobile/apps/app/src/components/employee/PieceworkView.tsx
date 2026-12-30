import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, radius } from '../../lib/theme';
import { useTheme } from '../../context/ThemeContext';
import { fmtNum, fitNumSize, mmdd } from '../../lib/format';
import { readViewSettings } from '../../lib/viewSettings';
import { CN_FONT, useResponsive } from '../../lib/responsive';
import { DataTable, type TableColumn, type TableRow } from '../table/DataTable';

/**
 * 计件明细（纯展示组件，不含请求）
 * ------------------------------------------------------------------
 * 数据源：「GET /piecework」或「GET /admin/employees/:empId/piecework」。
 * 布局：
 *  - 汇总卡 + 阶段胶囊固定在上方
 *  - 「每日明细」用固定表头的表格，表体独立上下滚动（fill=true 时占满剩余高度）
 */
export function PieceworkView({ data, fill = false }: { data: any; fill?: boolean }) {
  const s = data?.summary;
  const { scale } = useResponsive();
  const { palette } = useTheme();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const fs = (n: number, min = 11) => Math.max(min, Math.round(n * scale * 10) / 10);

  if (!data?.rows?.length) {
    return (
      <View style={styles.emptyCard}>
        <Text style={[styles.emptyTitle, { fontSize: fs(13) }]}>本月暂无计件记录</Text>
        <Text style={[styles.emptySub, { fontSize: fs(11.5) }]}>生产文员录入后会自动出现在这里</Text>
      </View>
    );
  }

  /**
   * 列宽交给 DataTable 按内容实测（fitColumns.ts），这里只给富余空间的分配权重。
   * 管理员关闭某项查阅权限后，对应列直接不出现（后端同时已把值置空）。
   */
  const vs = readViewSettings(data);
  const columns: TableColumn[] = [
    { key: 'date', title: '日期', flex: 1.0 },
    { key: 'stage', title: '阶段', flex: 1.3 },
  ];
  if (vs.personalOutput) columns.push({ key: 'qty', title: '个人产量', flex: 1.5, align: 'right', num: true });
  if (vs.groupOutput) columns.push({ key: 'gqty', title: '小组产量', flex: 1.5, align: 'right', num: true });
  if (vs.headcount) columns.push({ key: 'people', title: '人数', flex: 0.62, align: 'right', num: true });
  if (vs.pieceworkWage) columns.push({ key: 'wage', title: '计件工资', flex: 1.25, align: 'right', num: true });

  const rows: TableRow[] = data.rows.map((r: any) => {
    const cells: React.ReactNode[] = [mmdd(r.date), r.label];
    if (vs.personalOutput) cells.push(`${fmtNum(r.myQty)} ${r.unit}`);
    if (vs.groupOutput) cells.push(r.groupQty > 0 ? `${fmtNum(r.groupQty)} ${r.unit}` : '—');
    if (vs.headcount) cells.push(r.groupPeople ?? 0);
    if (vs.pieceworkWage) cells.push(r.myWage > 0 ? `¥${fmtNum(r.myWage, 2)}` : '—');
    return { key: `${r.date}-${r.stageKey}`, cells };
  });

  const body = (
    <>
      {/* 汇总：被关闭的项不渲染 */}
      <View style={styles.sumCard}>
        {vs.personalOutput ? (
          <View style={styles.sumItem}>
            <Text style={[styles.sumLabel, { fontSize: fs(10, 9) }]} numberOfLines={1}>
              本月产量
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.sumValue, { fontSize: fitNumSize(fmtNum(s?.totalQty), fs(15), 9) }]}
            >
              {fmtNum(s?.totalQty)}
              <Text style={[styles.sumUnit, { fontSize: fs(9.5, 9) }]}> {s?.totalUnit}</Text>
            </Text>
          </View>
        ) : null}
        {vs.personalOutput && vs.pieceworkWage ? <View style={styles.sumDivider} /> : null}
        {vs.pieceworkWage ? (
          <View style={styles.sumItem}>
            <Text style={[styles.sumLabel, { fontSize: fs(10, 9) }]} numberOfLines={1}>
              计件工资
            </Text>
            <Text
              numberOfLines={1}
              style={[
                styles.sumValue,
                { fontSize: fitNumSize(`¥${fmtNum(s?.totalWage, 2)}`, fs(15), 9), color: '#7C3AED' },
              ]}
            >
              ¥{fmtNum(s?.totalWage, 2)}
            </Text>
          </View>
        ) : null}
        {vs.personalOutput || vs.pieceworkWage ? <View style={styles.sumDivider} /> : null}
        <View style={styles.sumItem}>
          <Text style={[styles.sumLabel, { fontSize: fs(10, 9) }]} numberOfLines={1}>
            计件天数
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.sumValue, { fontSize: fs(15), color: '#0891B2' }]}
          >
            {s?.days}
            <Text style={[styles.sumUnit, { fontSize: fs(9.5, 9) }]}> 天</Text>
          </Text>
        </View>
      </View>

      {/* 分阶段（个人产量口径） */}
      {vs.personalOutput && s?.byStage?.length > 1 ? (
        <View style={styles.chips}>
          {s.byStage.map((b: any) => (
            <View key={b.stageKey} style={styles.chip}>
              <Text style={[styles.chipLabel, { fontSize: fs(9.5, 9) }]} numberOfLines={1}>
                {b.label}
              </Text>
              <Text style={[styles.chipValue, { fontSize: fs(11, 10) }]} numberOfLines={1}>
                {fmtNum(b.qty)} {b.unit}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {/* 明细：表头固定 + 表体滚动 */}
      <View style={styles.listHead}>
        <Text
          style={[styles.listTitle, { fontSize: fs(12, 11) }, CN_FONT ? { fontFamily: CN_FONT } : null]}
        >
          每日明细
        </Text>
        <Text style={[styles.listMeta, { fontSize: fs(10, 9) }]}>{data.rows.length} 条</Text>
      </View>
      <DataTable columns={columns} rows={rows} fill={fill} maxHeight={320} style={fill ? undefined : styles.tableInline} />
    </>
  );

  if (!fill) return <>{body}</>;

  return <View style={styles.fillWrap}>{body}</View>;
}

const makeStyles = (_palette: any) => StyleSheet.create({
  fillWrap: { flex: 1, minHeight: 0 },
  tableInline: { marginTop: 2 },

  sumCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    paddingVertical: 11,
    paddingHorizontal: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  sumItem: { flex: 1, alignItems: 'center', minWidth: 0 },
  sumDivider: { width: StyleSheet.hairlineWidth, height: 24, backgroundColor: colors.border },
  sumLabel: { color: colors.sub },
  sumValue: { fontWeight: '800', color: colors.primary, marginTop: 3 },
  sumUnit: { fontWeight: '500', color: colors.muted },

  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  chip: {
    backgroundColor: colors.card,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  chipLabel: { color: colors.sub },
  chipValue: { fontWeight: '700', color: colors.text, marginTop: 1 },

  listHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: 14,
    marginBottom: 7,
  },
  listTitle: { fontWeight: '700', color: colors.text },
  listMeta: { color: colors.muted },

  emptyCard: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 22,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  emptyTitle: { fontWeight: '600', color: colors.text },
  emptySub: { color: colors.muted, marginTop: 6 },
});
