import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView } from '@tarojs/components';
import { api, ApiError } from '../lib/api';
import { currentMonth, fmtNum, mmdd, pad2 } from '../lib/format';
import './dashboard.scss';

export default function Piecework({
  token,
  onExpire,
  loader,
}: {
  token: string;
  onExpire: () => void;
  /** 自定义取数（管理端传入管理员接口）；不传则走员工端 /piecework */
  loader?: (month: string) => Promise<any>;
}) {
  const [month, setMonth] = useState(currentMonth());
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(
    async (m: string) => {
      setLoading(true);
      setErr(null);
      try {
        const res = loader ? await loader(m) : await api.piecework(token, m);
        setData(res);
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
        ) : !data?.rows?.length ? (
          <Text className="center-tip">本月暂无计件记录</Text>
        ) : (
          <>
            <View className="sum-card">
              <View className="sum-row">
                <View className="sum-item">
                  <Text className="sum-k">本月产量</Text>
                  <Text className="sum-v" style={{ color: '#006BD6' }}>
                    {fmtNum(s.totalQty)} {s.totalUnit}
                  </Text>
                </View>
                <View className="sum-item">
                  <Text className="sum-k">计件工资</Text>
                  <Text className="sum-v" style={{ color: '#7C3AED' }}>¥{fmtNum(s.totalWage, 2)}</Text>
                </View>
                <View className="sum-item">
                  <Text className="sum-k">计件天数</Text>
                  <Text className="sum-v" style={{ color: '#0891B2' }}>{s.days} 天</Text>
                </View>
              </View>
            </View>

            <Text className="sec-title" style={{ display: 'block', margin: '16px 2px 8px' }}>
              每日明细
            </Text>

            {data.rows.map((r: any) => (
              <View key={`${r.date}-${r.stageKey}`} className="pw-row">
                <View className="pw-date">
                  <Text className="pw-date-main">{mmdd(r.date)}</Text>
                  <Text className="pw-date-sub">{r.label}</Text>
                </View>
                <View className="pw-mid">
                  <Text className="pw-qty">
                    {fmtNum(r.myQty)} {r.unit}
                  </Text>
                  <Text className="pw-group">
                    小组 {fmtNum(r.groupQty)} {r.unit} · {r.groupPeople} 人
                  </Text>
                </View>
                <Text className="pw-wage">{r.myWage > 0 ? `¥${fmtNum(r.myWage, 2)}` : '—'}</Text>
              </View>
            ))}
          </>
        )}
      </View>
    </ScrollView>
  );
}
