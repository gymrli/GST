import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView } from '@tarojs/components';
import { api, ApiError } from '../lib/api';
import { currentMonth, fmtNum, pad2, STATUS } from '../lib/format';
import './dashboard.scss';

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];

export default function Attendance({
  token,
  onExpire,
  loader,
}: {
  token: string;
  onExpire: () => void;
  /** 自定义取数（管理端传入管理员接口）；不传则走员工端 /attendance */
  loader?: (month: string) => Promise<any>;
}) {
  const [month, setMonth] = useState(currentMonth());
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [picked, setPicked] = useState<any>(null);

  const load = useCallback(
    async (m: string) => {
      setLoading(true);
      setErr(null);
      try {
        const res = loader ? await loader(m) : await api.attendance(token, m);
        setData(res);
        setPicked(null);
      } catch (e: any) {
        if (e?.code === 'UNAUTHORIZED') return onExpire();
        setErr(e instanceof ApiError ? e.message : '加载失败');
      } finally {
        setLoading(false);
      }
    },
    [token, onExpire, loader],
  );

  useEffect(() => {
    load(month);
  }, [month, load]);

  const shift = (d: number) => {
    const [y, m] = month.split('-').map(Number);
    const dt = new Date(y, m - 1 + d, 1);
    setMonth(`${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}`);
  };

  const cells = useMemo(() => {
    if (!data?.days?.length) return [];
    const [y, m] = data.days[0].date.split('-').map(Number);
    const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7;
    return [...Array.from({ length: lead }, () => null), ...data.days];
  }, [data]);

  const s = data?.summary;

  return (
    <ScrollView scrollY className="page">
      <View className="body">
        <View className="month-bar">
          <View className="month-arrow" onClick={() => shift(-1)}>
            <Text>‹</Text>
          </View>
          <Text className="month-text">{month.replace('-', ' 年 ')} 月</Text>
          <View className="month-arrow" onClick={() => shift(1)}>
            <Text>›</Text>
          </View>
        </View>

        {loading ? (
          <Text className="center-tip">加载中…</Text>
        ) : err ? (
          <View className="center-tip" onClick={() => load(month)}>
            <Text className="err">{err}</Text>
            <Text className="retry">点击重试</Text>
          </View>
        ) : (
          <>
            <View className="calendar">
              <View className="week-row">
                {WEEK.map((w) => (
                  <Text key={w} className="week-cell">
                    {w}
                  </Text>
                ))}
              </View>
              <View className="grid">
                {cells.map((d: any, i: number) =>
                  d === null ? (
                    <View key={`b${i}`} className="day" />
                  ) : (
                    <View
                      key={d.date}
                      className="day"
                      style={d.hasRecord ? { background: STATUS[d.status]?.bg } : {}}
                      onClick={() => setPicked(d.hasRecord ? d : null)}
                    >
                      <Text className="day-num" style={{ color: d.hasRecord ? STATUS[d.status]?.fg : d.isFuture ? '#d1d5db' : '#9ca3af' }}>
                        {Number(d.date.slice(-2))}
                      </Text>
                      <Text className="day-sym" style={{ color: d.hasRecord ? STATUS[d.status]?.fg : '#e5e7eb' }}>
                        {d.hasRecord ? STATUS[d.status]?.symbol : d.isFuture ? '' : '·'}
                      </Text>
                      {d.overtimeHours > 0 ? <View className="ot-dot" /> : null}
                    </View>
                  ),
                )}
              </View>

              <View className="legend">
                {Object.entries(STATUS).map(([k, v]) => (
                  <View key={k} className="legend-item">
                    <Text style={{ color: v.fg, fontWeight: '700' }}>{v.symbol}</Text>
                    <Text>{v.label}</Text>
                  </View>
                ))}
                <View className="legend-item">
                  <View className="ot-dot" style={{ position: 'relative', right: 0, top: 0 }} />
                  <Text>有加班</Text>
                </View>
              </View>
            </View>

            {picked ? (
              <View className="card mt">
                <Text className="card-title">{picked.date}</Text>
                <View className="info-row">
                  <Text className="info-k">状态</Text>
                  <Text className="info-v" style={{ color: STATUS[picked.status]?.fg }}>
                    {STATUS[picked.status]?.label}（{STATUS[picked.status]?.symbol}）
                  </Text>
                </View>
                <View className="info-row">
                  <Text className="info-k">加班</Text>
                  <Text className="info-v">{fmtNum(picked.overtimeHours, 1)} 小时</Text>
                </View>
              </View>
            ) : null}

            <View className="sum-card">
              <Text className="sum-title">本月汇总</Text>
              <View className="sum-row">
                <Sum k="出勤" v={`${s?.presentDays ?? 0} 天`} color="#006BD6" />
                <Sum k="全勤" v={`${s?.full ?? 0} 天`} color={STATUS.full.fg} />
                <Sum k="半天" v={`${s?.half ?? 0} 天`} color={STATUS.half.fg} />
              </View>
              <View className="sum-row" style={{ marginTop: '10px' }}>
                <Sum k="休息" v={`${s?.rest ?? 0} 天`} color={STATUS.rest.fg} />
                <Sum k="请假" v={`${s?.leave ?? 0} 天`} color={STATUS.leave.fg} />
                <Sum k="加班" v={`${fmtNum(s?.overtimeHours, 1)} h`} color="#D97706" />
              </View>
            </View>
          </>
        )}
      </View>
    </ScrollView>
  );
}

function Sum({ k, v, color }: { k: string; v: string; color: string }) {
  return (
    <View className="sum-item">
      <Text className="sum-k">{k}</Text>
      <Text className="sum-v" style={{ color }}>{v}</Text>
    </View>
  );
}
