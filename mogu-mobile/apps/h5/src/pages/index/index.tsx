import { useEffect, useState } from 'react';
import { View, Text } from '@tarojs/components';
import Login from '../../components/Login';
import Overview from '../../components/Overview';
import Attendance from '../../components/Attendance';
import Piecework from '../../components/Piecework';
import Mine from '../../components/Mine';
import AdminPanel from '../../components/AdminPanel';
import { api } from '../../lib/api';
import { EMPLOYEE_FEATURES, COMING_SOON_TEXT, COMING_SOON_TITLE } from '../../lib/features';
import { deviceMeta, getCreds, getDeviceId, getToken, getUser, clearSession, saveSession, type SessionUser } from '../../lib/store';
import './index.scss';

type TabKey = 'overview' | 'attendance' | 'piecework' | 'mine';

const TABS: Array<{ key: TabKey; label: string; icon: string }> = [
  { key: 'overview', label: '概览', icon: '◉' },
  { key: 'attendance', label: '考勤', icon: '▦' },
  { key: 'piecework', label: '计件', icon: '◈' },
  { key: 'mine', label: '我的', icon: '◍' },
];

export default function Index() {
  const [booting, setBooting] = useState(true);
  const [token, setToken] = useState('');
  const [user, setUser] = useState<SessionUser | null>(null);
  const [tab, setTab] = useState<TabKey>('overview');

  useEffect(() => {
    (async () => {
      const t = getToken();
      const u = getUser();

      if (t && u) {
        setToken(t);
        setUser(u);
      }

      // 管理员不落员工凭据：只有员工登录态才做自动登录，避免把管理员顶掉
      const creds = getCreds();
      if (creds?.autoLogin && creds.idCard && creds.password && u?.role !== 'admin') {
        try {
          const res = await api.login({
            idCard: creds.idCard,
            password: creds.password,
            deviceId: getDeviceId(),
            ...deviceMeta(),
          });
          saveSession(res.token, res.user);
          setToken(res.token);
          setUser({ ...res.user, role: 'employee' });
        } catch {
          /* 自动登录失败走手动 */
        }
      }
      setBooting(false);
    })();
  }, []);

  const onLoggedIn = () => {
    setToken(getToken());
    setUser(getUser());
    setTab('overview');
  };

  const onExpire = () => {
    clearSession();
    setToken('');
    setUser(null);
  };

  const onLogout = () => {
    // 同时清 token 与 user（本地存储里的也一并清）
    clearSession();
    setToken('');
    setUser(null);
  };

  if (booting) {
    return (
      <View className="mogu-h5-root">
        <Text className="boot-tip">正在读取登录状态…</Text>
      </View>
    );
  }

  if (!token || !user) {
    return (
      <View className="mogu-h5-root">
        <Login onDone={onLoggedIn} />
      </View>
    );
  }

  // 路由分流：管理员走人员查询面板（无员工 tab），员工走四 tab
  if (user.role === 'admin') {
    return (
      <View className="mogu-h5-root">
        <AdminPanel token={token} user={user} onLogout={onLogout} onExpire={onExpire} />
      </View>
    );
  }

  return (
    <View className="mogu-h5-root">
      <View className="tab-content">
        {tab === 'overview' ? (
          EMPLOYEE_FEATURES.overview ? (
            <Overview token={token} user={user} onExpire={onExpire} />
          ) : (
            <ComingSoon feature="产量概览" onGo={() => setTab('attendance')} />
          )
        ) : null}
        {tab === 'attendance' ? <Attendance token={token} onExpire={onExpire} /> : null}
        {tab === 'piecework' ? (
          EMPLOYEE_FEATURES.piecework ? (
            <Piecework token={token} onExpire={onExpire} />
          ) : (
            <ComingSoon feature="计件明细" onGo={() => setTab('attendance')} />
          )
        ) : null}
        {tab === 'mine' ? <Mine token={token} user={user} onExpire={onExpire} onLogout={onLogout} /> : null}
      </View>

      <View className="tabbar">
        {TABS.map((t) => (
          <View key={t.key} className={`tabbar-item ${tab === t.key ? 'on' : ''}`} onClick={() => setTab(t.key)}>
            <Text className="tabbar-icon">{t.icon}</Text>
            <Text className="tabbar-label">{t.label}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/**
 * 「构建中」占位
 * 员工端未开放的功能页（概览 / 计件）用它替换内容区，
 * 保留原有组件代码不动，开关打开即恢复（见 src/lib/features.ts）。
 */
function ComingSoon({ feature, onGo }: { feature: string; onGo: () => void }) {
  return (
    <View className="coming-soon">
      <Text className="coming-soon-pill">开发中</Text>
      <Text className="coming-soon-title">
        {feature} · {COMING_SOON_TITLE}
      </Text>
      <Text className="coming-soon-text">{COMING_SOON_TEXT}</Text>
      <Text className="coming-soon-note">当前已开放「考勤」查询，其余功能上线后会自动显示。</Text>
      <View className="coming-soon-btn" onClick={onGo}>
        <Text>去查看考勤</Text>
      </View>
    </View>
  );
}
