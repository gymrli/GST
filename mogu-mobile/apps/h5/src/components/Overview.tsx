import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView } from '@tarojs/components';
import { api, ApiError } from '../lib/api';
import { clockCN, currentMonth, fmtDelta, fmtNum, mmdd, pad2, todayCN } from '../lib/format';
import type { SessionUser } from '../lib/store';
import './dashboard.scss';

export default function Overview({
  token,
  user,
  onExpire,
  loader,
  hideHeader,
}: {
  token: string;
  user: SessionUser;
  onExpire: () => void;
  /**
   * 自定义取数（管理端传入管理员接口）。
   * 传入时组件自己渲染月份切换，并调用 loader(month)；不传则走员工端 /overview。
   */
  loader?: (month: string) => Promise<any>;
  /** 管理端已有自己的详情头，隐藏员工端的蓝色头部 */
  hideHeader?: boolean;
}) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(new Date());
  const [month, setMonth] = useState(currentMonth());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = loader ? await loader(month) : await api.overview(token);
      setData(res);
    } catch (e: any) {
      if (e?.code === 'UNAUTHORIZED') return onExpire();
      setErr(e instanceof ApiError ? e.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, [token, onExpire, loader, month]);

  useEffect(() => {
    load();
  }, [load]);

  const shift = (d: number) => {
    const [y, m] = month.split('-').map(Number);
    const dt = new Date(y, m - 1 + d, 1);
    setMonth(`${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}`);
  };

  return (
    <ScrollView scrollY className="page">
      {hideHeader ? null : (
        <View className="ov-header">
          <View className="ov-top">
            <View style={{ flex: 1 }}>
              <Text className="ov-brand">壹朵蘑菇·菇事通·鹿茸菇</Text>
              <Text className="ov-clock">
                {todayCN(now)} {clockCN(now)}
              </Text>
            </View>
            <View className="ov-refresh" onClick={load}>
              <Text>↻ 刷新</Text>
            </View>
          </View>
          <View className="ov-who">
            <View className="ov-avatar">
              <Text>{(user?.name || '员').slice(0, 1)}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text className="ov-name">{user?.name}</Text>
              <Text className="ov-sub">
                {user?.department}
                {user?.position ? ` · ${user.position}` : ''}
              </Text>
            </View>
          </View>
        </View>
      )}

      <View className="body">
        {loader ? (
          <View className="month-bar">
            <View className="month-arrow" onClick={() => shift(-1)}>
              <Text>‹</Text>
            </View>
            <Text className="month-text">{month.replace('-', ' 年 ')} 月</Text>
            <View className="month-arrow" onClick={() => shift(1)}>
              <Text>›</Text>
            </View>
          </View>
        ) : null}

        {loading ? (
          <Text className="center-tip">正在读取生产数据…</Text>
        ) : err ? (
          <View className="center-tip" onClick={load}>
            <Text className="err">{err}</Text>
            <Text className="retry">点击重试</Text>
          </View>
        ) : (
          <>
            <View className="sec-head">
              <Text className="sec-title">产量概览</Text>
              <Text className="sec-sub">最近生产日 {mmdd(data?.latestProductionDate)}</Text>
            </View>

            {data?.metrics?.length ? (
              data.metrics.map((m: any, i: number) => <Metric key={m.stageKey} m={m} primary={i === 0} />)
            ) : (
              <View className="empty-card">
                <Text className="empty-t">最近暂无计件记录</Text>
                <Text className="empty-s">生产文员录入后会自动出现在这里</Text>
              </View>
            )}

            <View className="stat-row">
              <Stat label="本月出勤" value={fmtNum(data?.attendanceDays)} unit="天" color="#006BD6" />
              <Stat label="参考计件工资" value={fmtNum(data?.pieceworkWage, 2)} unit="元" color="#7C3AED" />
            </View>
            <View className="stat-row">
              <Stat label="本月产量" value={fmtNum(data?.pieceworkQty)} unit={data?.pieceworkUnit || ''} color="#0891B2" />
              <Stat label="本月加班" value={fmtNum(data?.overtimeHours, 1)} unit="小时" color="#D97706" />
            </View>

            {data?.stageBreakdown?.length ? (
              <View className="detail-card">
                <Text className="detail-title">本月分阶段明细</Text>
                {data.stageBreakdown.map((s: any) => (
                  <View key={s.stageKey} className="detail-row">
                    <Text className="detail-label">{s.label}</Text>
                    <Text className="detail-qty">
                      {fmtNum(s.qty)} {s.unit}
                    </Text>
                    <Text className="detail-wage">¥{fmtNum(s.wage, 2)}</Text>
                  </View>
                ))}
              </View>
            ) : null}

            {hideHeader ? null : <Text className="foot-note">生产一览通 李远灿©2026</Text>}
          </>
        )}
      </View>
    </ScrollView>
  );
}

function Metric({ m, primary }: { m: any; primary?: boolean }) {
  const delta = fmtDelta(m.delta);
  const up = (m.delta ?? 0) > 0;
  return (
    <View className={`metric ${primary ? 'primary' : ''}`}>
      <View className="metric-top">
        <Text className={`metric-label ${primary ? 'light' : ''}`}>{m.label}</Text>
        <Text className={`metric-date ${primary ? 'light-2' : ''}`}>{m.date}</Text>
      </View>
      <View className="metric-val-row">
        <Text className={`metric-val ${primary ? 'light' : ''}`}>{fmtNum(m.value)}</Text>
        <Text className={`metric-unit ${primary ? 'light-2' : ''}`}>{m.unit}</Text>
        {delta ? (
          <View className={`delta ${primary ? 'delta-on' : up ? 'delta-up' : 'delta-down'}`}>
            <Text>{up ? '▲' : '▼'} {delta}</Text>
          </View>
        ) : (
          <Text className={`no-prev ${primary ? 'light-2' : ''}`}>上期无数据</Text>
        )}
      </View>
      <View className={`track ${primary ? 'track-on' : ''}`}>
        <View
          className={`fill ${primary ? 'fill-on' : up ? 'fill-up' : 'fill-down'}`}
          style={{ width: `${Math.min(100, Math.max(4, Math.abs(m.delta ?? 0) * 100 + 12))}%` }}
        />
      </View>
      <Text className={`metric-prev ${primary ? 'light-2' : ''}`}>
        上一生产日 {fmtNum(m.prevValue)} {m.unit}
      </Text>
    </View>
  );
}

function Stat({ label, value, unit, color }: { label: string; value: string; unit: string; color: string }) {
  return (
    <View className="stat">
      <View className="stat-bar" style={{ background: color }} />
      <Text className="stat-label">{label}</Text>
      <View className="stat-val-row">
        <Text className="stat-val" style={{ color }}>{value}</Text>
        <Text className="stat-unit">{unit}</Text>
      </View>
    </View>
  );
}
