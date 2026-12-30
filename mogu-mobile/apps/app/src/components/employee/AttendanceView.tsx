import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, statusColor } from '../../lib/theme';
import { useTheme } from '../../context/ThemeContext';
import { fmtNum } from '../../lib/format';

const WEEK_HEAD = ['一', '二', '三', '四', '五', '六', '日'];

/**
 * 考勤日历 + 汇总（纯展示组件，不含请求）
 * ------------------------------------------------------------------
 * 数据源：「GET /attendance」或「GET /admin/employees/:empId/attendance」，
 * 两者结构完全一致。选中日期的 local state 留在组件内部。
 */
export function AttendanceView({ data }: { data: any }) {
  const [picked, setPicked] = useState<string | null>(null);
  const { palette } = useTheme();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  // 换数据（换月份 / 换人）时清空选中
  useEffect(() => setPicked(null), [data]);

  /* 组装日历格子：周一开头 */
  const cells = useMemo(() => {
    if (!data?.days?.length) return [];
    const first = data.days[0].date;
    const [y, m] = first.split('-').map(Number);
    const leading = (new Date(y, m - 1, 1).getDay() + 6) % 7;
    const blanks: Array<null> = Array.from({ length: leading }, () => null);
    return [...blanks, ...data.days];
  }, [data]);

  const pickedDay = data?.days?.find((d: any) => d.date === picked);
  const s = data?.summary;
  /* 包月应满勤天数：后端从电脑端「包月计件核算」设置读取；0 = 未读到，回退显示个人实际全勤 */
  const fullAttendDays = Number(data?.fullAttendDays) || 0;

  if (!data?.days?.length) {
    return (
      <View style={styles.emptyCard}>
        <Text style={styles.emptyTitle}>本月暂无考勤记录</Text>
        <Text style={styles.emptySub}>生产文员录入后会自动出现在这里</Text>
      </View>
    );
  }

  return (
    <>
      <View style={styles.calendar}>
        <View style={styles.weekRow}>
          {WEEK_HEAD.map((w) => (
            <Text key={w} style={styles.weekCell}>
              {w}
            </Text>
          ))}
        </View>

        <View style={styles.grid}>
          {cells.map((d: any, i: number) =>
            d === null ? (
              <View key={`b${i}`} style={styles.dayCell} />
            ) : (
              <Pressable
                key={d.date}
                onPress={() => setPicked(d.hasRecord ? d.date : null)}
                style={[
                  styles.dayCell,
                  d.hasRecord && {
                    backgroundColor: statusColor[d.status]?.bg || '#F3F4F6',
                    borderColor: statusColor[d.status]?.bg || '#F3F4F6',
                  },
                  picked === d.date && { borderColor: colors.primary, borderWidth: 1.5 },
                ]}
              >
                <Text
                  style={[
                    styles.dayNum,
                    !d.hasRecord && { color: d.isFuture ? '#D1D5DB' : colors.muted },
                    d.hasRecord && { color: statusColor[d.status]?.fg, fontWeight: '700' },
                  ]}
                >
                  {Number(d.date.slice(-2))}
                </Text>
                {d.hasRecord ? (
                  <Text style={[styles.daySym, { color: statusColor[d.status]?.fg }]}>
                    {statusColor[d.status]?.symbol}
                  </Text>
                ) : (
                  <Text style={styles.daySymEmpty}>{d.isFuture ? '' : '·'}</Text>
                )}
                {d.overtimeHours > 0 ? <View style={styles.otDot} /> : null}
              </Pressable>
            ),
          )}
        </View>

        {/* 图例 */}
        <View style={styles.legend}>
          {Object.entries(statusColor).map(([k, v]) => (
            <View key={k} style={styles.legendItem}>
              <Text style={[styles.legendSym, { color: v.fg }]}>{v.symbol}</Text>
              <Text style={styles.legendLabel}>{v.label}</Text>
            </View>
          ))}
          <View style={styles.legendItem}>
            <View style={styles.otDot} />
            <Text style={styles.legendLabel}>有加班</Text>
          </View>
        </View>
      </View>

      {/* 选中日详情 */}
      {pickedDay ? (
        <View style={styles.detailBox}>
          <Text style={styles.detailDate}>{pickedDay.date}</Text>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>状态</Text>
            <Text style={[styles.detailValue, { color: statusColor[pickedDay.status]?.fg }]}>
              {statusColor[pickedDay.status]?.label}（{statusColor[pickedDay.status]?.symbol}）
            </Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>加班</Text>
            <Text style={styles.detailValue}>{fmtNum(pickedDay.overtimeHours, 1)} 小时</Text>
          </View>
        </View>
      ) : null}

      {/* 汇总 */}
      <View style={styles.sumCard}>
        <Text style={styles.sumTitle}>本月汇总</Text>
        <View style={styles.sumRow}>
          <SumItem label="出勤" value={`${s?.presentDays ?? 0} 天`} color={colors.primary} />
          {fullAttendDays > 0 ? (
            <SumItem label="本月包月应全勤" value={`${fullAttendDays} 天`} color={statusColor.full.fg} />
          ) : (
            <SumItem label="全勤" value={`${s?.full ?? 0} 天`} color={statusColor.full.fg} />
          )}
          <SumItem label="半天" value={`${s?.half ?? 0} 天`} color={statusColor.half.fg} />
        </View>
        <View style={[styles.sumRow, { marginTop: 10 }]}>
          <SumItem label="休息" value={`${s?.rest ?? 0} 天`} color={statusColor.rest.fg} />
          <SumItem label="请假" value={`${s?.leave ?? 0} 天`} color={statusColor.leave.fg} />
          <SumItem label="加班" value={`${fmtNum(s?.overtimeHours, 1)} h`} color="#D97706" />
        </View>
      </View>
    </>
  );
}

function SumItem({ label, value, color }: { label: string; value: string; color: string }) {
  const { palette } = useTheme();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  return (
    <View style={{ flex: 1 }}>
      <Text style={styles.sumLabel}>{label}</Text>
      <Text style={[styles.sumValue, { color }]}>{value}</Text>
    </View>
  );
}

const makeStyles = (palette: any) => StyleSheet.create({
  calendar: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  weekRow: { flexDirection: 'row', paddingBottom: 6 },
  weekCell: { flex: 1, textAlign: 'center', fontSize: 10, color: colors.muted, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  dayCell: {
    width: `${100 / 7}%`,
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: 'transparent',
    marginVertical: 1.5,
  },
  dayNum: { fontSize: 11.5, color: colors.text },
  daySym: { fontSize: 10, marginTop: 1, lineHeight: 12 },
  daySymEmpty: { fontSize: 10, color: '#E5E7EB', marginTop: 1, lineHeight: 12 },
  otDot: {
    position: 'absolute',
    right: 6,
    top: 5,
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#F59E0B',
  },

  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendSym: { fontSize: 12, fontWeight: '700' },
  legendLabel: { fontSize: 10, color: colors.sub },

  detailBox: {
    marginTop: 12,
    backgroundColor: colors.primaryLight,
    borderRadius: radius.md,
    padding: 14,
  },
  detailDate: { fontSize: 12, fontWeight: '700', color: colors.primary, marginBottom: 8 },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
  detailLabel: { fontSize: 11.5, color: colors.sub },
  detailValue: { fontSize: 11.5, fontWeight: '700', color: colors.text },

  sumCard: {
    marginTop: 12,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  sumTitle: { fontSize: 12, fontWeight: '700', color: colors.text, marginBottom: 10 },
  sumRow: { flexDirection: 'row' },
  sumLabel: { fontSize: 10, color: colors.sub },
  sumValue: { fontSize: 14, fontWeight: '800', marginTop: 3 },

  emptyCard: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 22,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  emptyTitle: { fontSize: 12.5, fontWeight: '600', color: colors.text },
  emptySub: { fontSize: 11, color: colors.muted, marginTop: 6 },
});
