import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, shadow } from '../../lib/theme';
import { useTheme } from '../../context/ThemeContext';
import { fmtDelta, fitNumSize, fmtNum, mmdd } from '../../lib/format';
import { readViewSettings } from '../../lib/viewSettings';

/**
 * 概览数据展示（纯展示组件，不含请求）
 * ------------------------------------------------------------------
 * 数据源一律是「GET /overview」或「GET /admin/employees/:empId/overview」，
 * 两者返回结构完全一致，因此员工端首页与管理端详情共用本组件。
 *
 * 交互（2026-11-25）：产量卡片 → 计件页；「本月出勤」卡片 → 考勤页。
 * 用可选回调实现，管理端可传「切换分段」而不是跳路由。
 */
export function OverviewView({
  data,
  onPressPiecework,
  onPressAttendance,
}: {
  data: any;
  onPressPiecework?: () => void;
  onPressAttendance?: () => void;
}) {
  const { palette } = useTheme();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  /* 管理员设置「员工查阅权限」后，后端会置空对应字段并带回 viewSettings */
  const vs = readViewSettings(data);
  const showBreakdown =
    !!data?.stageBreakdown?.length && (vs.personalOutput || vs.pieceworkWage);

  return (
    <>
      {vs.personalOutput ? (
        <>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionTitle}>产量概览</Text>
            <Text style={styles.sectionSub}>
              最近生产日 {mmdd(data?.latestProductionDate)}
              {onPressPiecework ? '　点击卡片看明细 ›' : ''}
            </Text>
          </View>

          {data?.metrics?.length ? (
            data.metrics.map((m: any, i: number) => (
              <MetricCard key={m.stageKey} metric={m} primary={i === 0} onPress={onPressPiecework} />
            ))
          ) : (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>最近暂无计件记录</Text>
              <Text style={styles.emptySub}>生产文员录入后会自动出现在这里</Text>
            </View>
          )}
        </>
      ) : null}

      <View style={styles.statRow}>
        <StatCard
          label="本月出勤"
          value={fmtNum(data?.attendanceDays)}
          unit="天"
          color={colors.primary}
          onPress={onPressAttendance}
          hint="查看考勤 ›"
        />
        {vs.pieceworkWage ? (
          <StatCard label="参考计件工资" value={fmtNum(data?.pieceworkWage, 2)} unit="元" color="#7C3AED" />
        ) : null}
      </View>

      <View style={[styles.statRow, { marginTop: 10 }]}>
        {vs.personalOutput ? (
          <StatCard
            label="本月产量"
            value={fmtNum(data?.pieceworkQty)}
            unit={data?.pieceworkUnit || ''}
            color="#0891B2"
            onPress={onPressPiecework}
            hint="查看计件 ›"
          />
        ) : null}
        <StatCard label="本月加班" value={fmtNum(data?.overtimeHours, 1)} unit="小时" color="#D97706" />
      </View>

      {showBreakdown ? (
        <View style={styles.detailCard}>
          <Text style={styles.detailTitle}>本月分阶段明细</Text>
          {data.stageBreakdown.map((item: any) => (
            <View key={item.stageKey} style={styles.detailRow}>
              <Text style={styles.detailLabel} numberOfLines={1}>
                {item.label}
              </Text>
              {vs.personalOutput ? (
                <Text style={styles.detailQty} numberOfLines={1}>
                  {fmtNum(item.qty)} {item.unit}
                </Text>
              ) : null}
              {vs.pieceworkWage ? (
                <Text style={styles.detailWage} numberOfLines={1}>
                  ¥{fmtNum(item.wage, 2)}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}

function MetricCard({ metric, primary, onPress }: { metric: any; primary?: boolean; onPress?: () => void }) {
  const { palette } = useTheme();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const delta = fmtDelta(metric.delta);
  const up = (metric.delta ?? 0) > 0;
  const flat = metric.delta === null || metric.delta === 0;
  const valText = fmtNum(metric.value);

  const cardStyle = [styles.metricCard, primary && styles.metricPrimary];

  const inner = (
    <>
      <View style={styles.metricTop}>
        <Text style={[styles.metricLabel, primary && { color: 'rgba(255,255,255,0.85)' }]}>{metric.label}</Text>
        <Text style={[styles.metricDate, primary && { color: 'rgba(255,255,255,0.7)' }]}>{metric.date}</Text>
      </View>

      <View style={styles.metricValueRow}>
        <Text
          numberOfLines={1}
          style={[
            styles.metricValue,
            { fontSize: fitNumSize(valText, 22, 9) },
            primary && { color: '#fff' },
          ]}
        >
          {valText}
        </Text>
        <Text style={[styles.metricUnit, primary && { color: 'rgba(255,255,255,0.85)' }]}>{metric.unit}</Text>
        {delta ? (
          <View
            style={[
              styles.deltaPill,
              primary
                ? { backgroundColor: 'rgba(255,255,255,0.2)' }
                : { backgroundColor: flat ? '#F3F4F6' : up ? '#FEF2F2' : '#F0FDF4' },
            ]}
          >
            <Text
              style={[
                styles.deltaText,
                primary ? { color: '#fff' } : { color: flat ? colors.sub : up ? colors.up : colors.down },
              ]}
            >
              {up ? '▲' : flat ? '—' : '▼'} {delta}
            </Text>
          </View>
        ) : (
          <Text style={[styles.noPrev, primary && { color: 'rgba(255,255,255,0.6)' }]}>上期无数据</Text>
        )}
      </View>

      <View style={[styles.barTrack, primary && { backgroundColor: 'rgba(255,255,255,0.22)' }]}>
        <View
          style={[
            styles.barFill,
            primary ? { backgroundColor: '#fff' } : { backgroundColor: up ? colors.up : colors.down },
            { width: `${Math.min(100, Math.max(4, Math.abs(metric.delta ?? 0) * 100 + 12))}%` },
          ]}
        />
      </View>
      <Text style={[styles.metricPrev, primary && { color: 'rgba(255,255,255,0.72)' }]}>
        上一生产日 {fmtNum(metric.prevValue)} {metric.unit}
      </Text>
    </>
  );

  if (!onPress) return <View style={cardStyle}>{inner}</View>;

  return (
    <Pressable onPress={onPress} style={({ pressed }) => [...cardStyle, pressed && styles.pressed]}>
      {inner}
    </Pressable>
  );
}

function StatCard({
  label,
  value,
  unit,
  color,
  onPress,
  hint,
}: {
  label: string;
  value: string;
  unit: string;
  color: string;
  onPress?: () => void;
  hint?: string;
}) {
  const { palette } = useTheme();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const inner = (
    <>
      <View style={[styles.statBar, { backgroundColor: color }]} />
      <Text style={styles.statLabel} numberOfLines={1}>
        {label}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: 4 }}>
        <Text
          numberOfLines={1}
          style={[styles.statValue, { fontSize: fitNumSize(value, 17, 9), color }]}
        >
          {value}
        </Text>
        <Text style={styles.statUnit} numberOfLines={1}>
          {unit}
        </Text>
      </View>
      {onPress && hint ? <Text style={[styles.statHint, { color }]}>{hint}</Text> : null}
    </>
  );

  if (!onPress) return <View style={styles.statCard}>{inner}</View>;

  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.statCard, pressed && styles.pressed]}>
      {inner}
    </Pressable>
  );
}

const makeStyles = (_palette: any) => StyleSheet.create({
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: 18,
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 13, fontWeight: '700', color: colors.text },
  sectionSub: { fontSize: 10.5, color: colors.sub },

  metricCard: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 14,
    marginBottom: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    ...shadow.card,
  },
  metricPrimary: { backgroundColor: colors.primary, borderColor: colors.primary },
  metricTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  metricLabel: { fontSize: 12, fontWeight: '700', color: colors.text },
  metricDate: { fontSize: 10, color: colors.muted },
  metricValueRow: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 6, gap: 4 },
  metricValue: { fontSize: 22, fontWeight: '800', color: colors.text, letterSpacing: -0.5, flexShrink: 1 },
  metricUnit: { fontSize: 11, color: colors.sub, marginBottom: 4 },
  deltaPill: { marginLeft: 'auto', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, marginBottom: 6 },
  deltaText: { fontSize: 10.5, fontWeight: '700' },
  noPrev: { marginLeft: 'auto', fontSize: 10, color: colors.muted, marginBottom: 8 },
  barTrack: {
    height: 5,
    borderRadius: 999,
    backgroundColor: colors.border,
    marginTop: 10,
    overflow: 'hidden',
  },
  barFill: { height: 5, borderRadius: 999 },
  metricPrev: { marginTop: 6, fontSize: 10, color: colors.muted },

  emptyCard: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 22,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  emptyTitle: { fontSize: 13, fontWeight: '600', color: colors.text },
  emptySub: { fontSize: 11.5, color: colors.muted, marginTop: 6 },

  statRow: { flexDirection: 'row', gap: 10 },
  statCard: {
    flex: 1,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  statBar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3 },
  statLabel: { fontSize: 10.5, color: colors.sub, marginLeft: 4 },
  statValue: { fontSize: 17, fontWeight: '800', marginLeft: 4, letterSpacing: -0.3, flexShrink: 1 },
  statUnit: { fontSize: 10, color: colors.muted, marginBottom: 3, marginLeft: 3 },
  statHint: { fontSize: 10, fontWeight: '600', marginTop: 5, marginLeft: 4 },
  pressed: { opacity: 0.86 },

  detailCard: {
    marginTop: 14,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  detailTitle: { fontSize: 12, fontWeight: '700', color: colors.text, marginBottom: 8 },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  detailLabel: { flex: 1, fontSize: 11.5, color: colors.text },
  /* 产量列不再固定宽度：数字短就靠右排开，数字长就自己压缩，绝不折行 */
  detailQty: { marginLeft: 8, fontSize: 11.5, color: colors.sub, textAlign: 'right', flexShrink: 1 },
  detailWage: { width: 76, fontSize: 11.5, fontWeight: '700', color: colors.primary, textAlign: 'right' },
});
