import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView } from '@tarojs/components';
import { api, adminApi, ApiError } from '../lib/api';
import { currentMonth, fmtNum, mmdd, pad2 } from '../lib/format';
import './dashboard.scss';

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function weekdayCN(date?: string | null) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''));
  if (!m) return '';
  return WEEK[new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay()];
}

function sourceLabelOf(o: any): string {
  if (o.source === 'nonPieceTimed') return '计件/混合人员 · 非计件计时录入';
  if (o.mode === 'monthly') return '包月人员 · 智能考勤';
  if (o.mode === 'mixed') return '混合核算 · 非计件计时录入';
  return '未设置核算方式 · 按智能考勤';
}

export default function Records({
  token,
  onExpire,
  loader,
  hideHeader,
  empName,
  empDept,
  empPos,
}: {
  token: string;
  onExpire: () => void;
  /** 自定义取数（管理端传入管理员接口）；不传则走员工端 */
  loader?: {
    deductions?: (month: string) => Promise<any>;
    overtime?: (month: string) => Promise<any>;
  };
  hideHeader?: boolean;
  empName?: string;
  empDept?: string;
  empPos?: string;
}) {
  const [month, setMonth] = useState(currentMonth());
  const [ded, setDed] = useState<any>(null);
  const [ot, setOt] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(
    async (m: string) => {
      setLoading(true);
      setErr(null);
      try {
        const [d, o] = await Promise.all([
          loader?.deductions ? loader.deductions(m) : api.deductions(token, m),
          loader?.overtime ? loader.overtime(m) : api.overtime(token, m),
        ]);
        setDed(d);
        setOt(o);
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
            {/* 绩效考核扣除 */}
            <View className="card mt">
              <View className="card-head">
                <Text className="card-title">绩效考核扣除</Text>
                {ded ? (
                  <Text className="ded-total">¥{fmtNum(ded.total, 2)}</Text>
                ) : null}
              </View>
              {!ded || !ded.entries?.length ? (
                <Text className="empty">本月无绩效扣除</Text>
              ) : (
                ded.entries.map((item: any, i: number) => (
                  <View key={`${item.date}-${i}`}>
                    {i > 0 ? <View className="divider" /> : null}
                    <View className="info-row">
                      <View style={{ flex: 1 }}>
                        <Text className="info-v">{item.reason || '未填写事由'}</Text>
                        <Text className="info-sub">{mmdd(item.date)}</Text>
                      </View>
                      <Text className="ded-amount">¥{fmtNum(item.amount, 2)}</Text>
                    </View>
                  </View>
                ))
              )}
            </View>

            {/* 额外加班 */}
            <View className="card mt">
              <View className="card-head">
                <View>
                  <Text className="card-title">额外加班</Text>
                  {ot ? <Text className="source">{sourceLabelOf(ot)}</Text> : null}
                </View>
                {ot ? (
                  <View className="ot-total-wrap">
                    <Text className="ot-total">{fmtNum(ot.totalHours, 1)} 小时</Text>
                    <Text className="ot-days">共 {ot.days.length} 天</Text>
                  </View>
                ) : null}
              </View>
              {!ot || !ot.days?.length ? (
                <Text className="empty">本月无额外加班</Text>
              ) : (
                ot.days.map((day: any, i: number) => (
                  <View key={`${day.date}-${i}`}>
                    {i > 0 ? <View className="divider" /> : null}
                    <View className="info-row">
                      <View style={{ flex: 1 }}>
                        <Text className="info-v">{day.date}</Text>
                        <Text className="info-sub">{day.note || weekdayCN(day.date)}</Text>
                      </View>
                      <Text className="ot-hours">{fmtNum(day.hours, 1)} 小时</Text>
                    </View>
                  </View>
                ))
              )}
            </View>

            <Text className="foot-note">
              统计口径：绩效=电脑端录入的扣款金额与事由；加班=包月取智能考勤，计件/混合取非计件计时录入
            </Text>
          </>
        )}
      </View>
    </ScrollView>
  );
}
