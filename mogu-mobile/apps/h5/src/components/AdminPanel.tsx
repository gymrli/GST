import { useCallback, useEffect, useRef, useMemo, useState } from 'react';
import { View, Text, ScrollView, Input } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Overview from './Overview';
import Attendance from './Attendance';
import Piecework from './Piecework';
import Records from './Records';
import { adminApi, ApiError, friendlyError, isSessionDead, type AdminEmployee } from '../lib/api';
import type { SessionUser } from '../lib/store';
import './admin.scss';

type TabKey = 'overview' | 'attendance' | 'piecework' | 'records';

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'overview', label: '概览' },
  { key: 'attendance', label: '考勤' },
  { key: 'piecework', label: '计件' },
  { key: 'records', label: '绩效与加班' },
];

/**
 * 管理端面板（Taro）
 * ------------------------------------------------------------------
 * 一级：在职人员列表 + 姓名搜索（防抖 300ms）
 * 二级：某个员工的 概览 / 考勤 / 计件
 * 渲染直接复用员工端 Overview / Attendance / Piecework，
 * 通过 loader 把取数换成管理员接口（返回结构完全一致）。
 */
export default function AdminPanel({
  token,
  user,
  onLogout,
  onExpire,
}: {
  token: string;
  user: SessionUser;
  onLogout: () => void;
  onExpire: () => void;
}) {
  const [detail, setDetail] = useState<AdminEmployee | null>(null);

  const [q, setQ] = useState('');
  const [list, setList] = useState<AdminEmployee[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(
    async (keyword: string) => {
      const my = ++seq.current;
      setLoading(true);
      setErr(null);
      try {
        const rows = await adminApi.employees(token, keyword);
        if (my !== seq.current) return;
        setList(rows);
        if (!keyword) setTotal(rows.length);
      } catch (e: any) {
        if (my !== seq.current) return;
        if (isSessionDead(e)) return onExpire();
        setErr(friendlyError(e, '人员列表加载失败'));
      } finally {
        if (my === seq.current) setLoading(false);
      }
    },
    [token, onExpire],
  );

  /* 防抖 300ms（首次 q 为空立即加载） */
  useEffect(() => {
    const keyword = q.trim();
    const t = setTimeout(() => void load(keyword), keyword ? 300 : 0);
    return () => clearTimeout(t);
  }, [q, load]);

  const doLogout = () => {
    Taro.showModal({
      title: '退出登录',
      content: '确定要退出管理员账号吗？',
      success: (r) => {
        if (r.confirm) onLogout();
      },
    });
  };

  if (detail) {
    return (
      <EmployeeDetail
        token={token}
        emp={detail}
        onBack={() => setDetail(null)}
        onExpire={onExpire}
      />
    );
  }

  const keyword = q.trim();

  return (
    <ScrollView scrollY className="admin-page">
      <View className="admin-head">
        <View style={{ flex: 1 }}>
          <Text className="admin-title">人员查询</Text>
          <Text className="admin-sub">
            {user?.name ? `${user.name} · 管理员` : '管理员'}
            {total !== null ? `　在职 ${total} 人` : ''}
          </Text>
        </View>
        <View className="admin-logout" onClick={doLogout}>
          <Text>退出</Text>
        </View>
      </View>

      <View className="admin-search-wrap">
        <View className="admin-search">
          <Text className="admin-search-icon">🔍</Text>
          <Input
            className="admin-search-input"
            value={q}
            placeholder="搜索姓名"
            onInput={(e) => setQ(String(e.detail.value || ''))}
          />
          {q ? (
            <Text className="admin-search-clear" onClick={() => setQ('')}>
              ✕
            </Text>
          ) : null}
        </View>
        {keyword ? (
          <Text className="admin-match">
            匹配 {list.length} 人{total !== null ? `　/　在职 ${total} 人` : ''}
          </Text>
        ) : null}
      </View>

      <View className="admin-list">
        {loading ? (
          <Text className="admin-center">{keyword ? '搜索中…' : '正在读取人员名单…'}</Text>
        ) : err ? (
          <View className="admin-center" onClick={() => load(keyword)}>
            <Text className="admin-err">{err}</Text>
            <Text className="admin-retry">点击重试</Text>
          </View>
        ) : !list.length ? (
          <View className="admin-center">
            <Text className="admin-empty-t">没有匹配的人员</Text>
            <Text className="admin-empty-s">{keyword ? '换个姓名片段再试试' : '在职名单为空'}</Text>
          </View>
        ) : (
          list.map((it) => (
            <View key={it.employeeId} className="admin-row" onClick={() => setDetail(it)}>
              <View className="admin-row-top">
                <Text className="admin-row-name">{it.name || '—'}</Text>
                {it.position ? <Text className="admin-row-pos">{it.position}</Text> : null}
                <Text className="admin-row-chev">›</Text>
              </View>
              <Text className="admin-row-sub">
                {it.department || '部门未填写'}
                {it.phoneMasked ? `　·　${it.phoneMasked}` : ''}
              </Text>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}

/* ==================== 二级：员工详情 ==================== */

function EmployeeDetail({
  token,
  emp,
  onBack,
  onExpire,
}: {
  token: string;
  emp: AdminEmployee;
  onBack: () => void;
  onExpire: () => void;
}) {
  const [tab, setTab] = useState<TabKey>('overview');

  const empId = emp.employeeId;

  /* loader 必须是稳定引用，否则子组件会反复触发取数 */
  const overviewLoader = useCallback(
    async (month: string) => {
      try {
        return await adminApi.overview(token, empId, month);
      } catch (e) {
        if (isSessionDead(e)) onExpire();
        throw e instanceof ApiError ? e : new ApiError('EMPLOYEE', friendlyError(e, '加载失败'));
      }
    },
    [token, empId, onExpire],
  );

  const attendanceLoader = useCallback(
    async (month: string) => {
      try {
        return await adminApi.attendance(token, empId, month);
      } catch (e) {
        if (isSessionDead(e)) onExpire();
        throw e instanceof ApiError ? e : new ApiError('EMPLOYEE', friendlyError(e, '加载失败'));
      }
    },
    [token, empId, onExpire],
  );

  const pieceworkLoader = useCallback(
    async (month: string) => {
      try {
        return await adminApi.piecework(token, empId, month);
      } catch (e) {
        if (isSessionDead(e)) onExpire();
        throw e instanceof ApiError ? e : new ApiError('EMPLOYEE', friendlyError(e, '加载失败'));
      }
    },
    [token, empId, onExpire],
  );

  const recordsLoader = useMemo(
    () => ({
      deductions: async (month: string) => {
        try {
          return await adminApi.deductions(token, empId, month);
        } catch (e) {
          if (isSessionDead(e)) onExpire();
          throw e instanceof ApiError ? e : new ApiError('EMPLOYEE', friendlyError(e, '加载失败'));
        }
      },
      overtime: async (month: string) => {
        try {
          return await adminApi.overtime(token, empId, month);
        } catch (e) {
          if (isSessionDead(e)) onExpire();
          throw e instanceof ApiError ? e : new ApiError('EMPLOYEE', friendlyError(e, '加载失败'));
        }
      },
    }),
    [token, empId, onExpire],
  );

  /* 仅用于填充被隐藏的员工端头部信息 */
  const asUser: SessionUser = {
    id: 0,
    employeeId: empId,
    name: emp.name,
    department: emp.department,
    position: emp.position,
    role: 'employee',
  };

  return (
    <View className="admin-detail">
      <View className="ad-head">
        <View className="ad-back" onClick={onBack}>
          <Text>‹ 返回</Text>
        </View>
        <View className="ad-name-row">
          <Text className="ad-name">{emp.name || '—'}</Text>
          {emp.position ? <Text className="ad-pos">{emp.position}</Text> : null}
        </View>
        <Text className="ad-dept">
          {emp.department || '部门未填写'}
          {empId ? `　·　${empId}` : ''}
        </Text>
      </View>

      <View className="ad-seg">
        {TABS.map((t) => (
          <View key={t.key} className={`ad-seg-item ${tab === t.key ? 'on' : ''}`} onClick={() => setTab(t.key)}>
            <Text>{t.label}</Text>
          </View>
        ))}
      </View>

      {tab === 'overview' ? (
        <Overview token={token} user={asUser} onExpire={onExpire} loader={overviewLoader} hideHeader />
      ) : null}
      {tab === 'attendance' ? <Attendance token={token} onExpire={onExpire} loader={attendanceLoader} /> : null}
      {tab === 'piecework' ? <Piecework token={token} onExpire={onExpire} loader={pieceworkLoader} /> : null}
      {tab === 'records' ? (
        <Records
          token={token}
          onExpire={onExpire}
          loader={recordsLoader}
          hideHeader
          empName={emp.name}
          empDept={emp.department}
          empPos={emp.position}
        />
      ) : null}
    </View>
  );
}
