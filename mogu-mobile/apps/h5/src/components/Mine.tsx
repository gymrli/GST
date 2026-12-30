import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Input } from '@tarojs/components';
import Taro from '@tarojs/taro';
import { api, ApiError } from '../lib/api';
import { clearSession, saveCreds, type SessionUser } from '../lib/store';
import { fmtNum } from '../lib/format';
import './dashboard.scss';

export default function Mine({
  token,
  user,
  onExpire,
  onLogout,
}: {
  token: string;
  user: SessionUser;
  onExpire: () => void;
  onLogout: () => void;
}) {
  const [me, setMe] = useState<any>(null);
  const [open, setOpen] = useState(false);
  const [oldPwd, setOldPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setMe(await api.me(token));
    } catch (e: any) {
      if (e?.code === 'UNAUTHORIZED') onExpire();
    }
  }, [token, onExpire]);

  useEffect(() => {
    load();
  }, [load]);

  const submit = async () => {
    setErr(null);
    if (!oldPwd) return setErr('请输入原密码');
    if (newPwd.length < 6) return setErr('新密码至少 6 位');
    if (newPwd !== confirmPwd) return setErr('两次输入的新密码不一致');

    setBusy(true);
    try {
      await api.changePassword(token, { oldPassword: oldPwd, newPassword: newPwd, confirmPassword: confirmPwd });
      setOpen(false);
      setOldPwd('');
      setNewPwd('');
      setConfirmPwd('');
      Taro.showToast({ title: '密码已修改', icon: 'success' });
    } catch (e: any) {
      setErr(e instanceof ApiError ? e.message : '修改失败');
    } finally {
      setBusy(false);
    }
  };

  const logout = () => {
    Taro.showModal({
      title: '退出登录',
      content: '确定要退出当前账号吗？',
      success: (r) => {
        if (!r.confirm) return;
        clearSession();
        saveCreds(null);
        onLogout();
      },
    });
  };

  return (
    <ScrollView scrollY className="page">
      <View className="mine-header">
        <View className="mine-avatar">
          <Text>{(user?.name || '员').slice(0, 1)}</Text>
        </View>
        <View className="mine-name-row">
          <Text className="mine-name">{user?.name}</Text>
          {(user?.position || me?.position) ? (
            <Text className="mine-pos-badge">{user?.position || me?.position}</Text>
          ) : null}
        </View>
        <Text className="mine-dept">{user?.department}</Text>
      </View>

      <View className="body">
        <View className="card">
          <Text className="card-title">本月数据</Text>
          <View className="sum-row">
            <View className="sum-item">
              <Text className="sum-k">出勤天数</Text>
              <Text className="sum-v">{fmtNum(me?.attendanceDays)} 天</Text>
            </View>
            <View className="sum-item">
              <Text className="sum-k">计件产量</Text>
              <Text className="sum-v">
                {fmtNum(me?.pieceworkQty)} {me?.pieceworkUnit || ''}
              </Text>
            </View>
            <View className="sum-item">
              <Text className="sum-k">加班</Text>
              <Text className="sum-v">{fmtNum(me?.overtimeHours, 1)} h</Text>
            </View>
          </View>
          <View className="sum-row" style={{ marginTop: '12px' }}>
            <View className="sum-item">
              <Text className="sum-k">参考计件工资</Text>
              <Text className="sum-v" style={{ color: '#7C3AED' }}>¥{fmtNum(me?.pieceworkWage, 2)}</Text>
            </View>
            <View className="sum-item">
              <Text className="sum-k">计件阶段</Text>
              <Text className="sum-v">{me?.stageBreakdown?.length || 0} 项</Text>
            </View>
          </View>
        </View>

        <View className="card mt">
          <Text className="card-title">账号信息</Text>
          <Row k="姓名" v={me?.name || '—'} />
          <Row k="部门" v={me?.department || '—'} />
          <Row k="岗位" v={me?.position || '—'} />
          <Row k="身份证" v={me?.idCardMasked || '—'} />
          <Row k="手机号" v={me?.phoneMasked || '—'} />
          <Row k="工号" v={me?.employeeId || '—'} />
        </View>

        <View className="card mt">
          <View className="setting-row" onClick={() => { setOpen(true); setErr(null); }}>
            <Text className="setting-text">修改登录密码</Text>
            <Text className="chev">›</Text>
          </View>
          <View
            className="setting-row"
            onClick={() => Taro.navigateTo({ url: '/pages/records/index' })}
          >
            <Text className="setting-text">绩效与加班明细</Text>
            <Text className="chev">›</Text>
          </View>
          <View className="setting-row" onClick={logout}>
            <Text className="setting-text danger">退出登录</Text>
            <Text className="chev">›</Text>
          </View>
        </View>

        <Text className="center-tip" style={{ padding: '10px 0', display: 'block', textAlign: 'center', fontSize: '10.5px', color: '#9ca3af' }}>
          个人信息仅支持查看，如需修改请联系生产文员
        </Text>

        <View className="mine-foot">
          <Text className="brand-line">壹朵蘑菇·菇事通·鹿茸菇</Text>
          <Text>移动工作台 · V.0.1.26</Text>
          <Text>生产一览通 李远灿©2026</Text>
        </View>
      </View>

      {open ? (
        <View className="mask" onClick={() => setOpen(false)}>
          <View className="modal" onClick={(e) => e.stopPropagation()}>
            <Text className="modal-title">修改登录密码</Text>
            <Input className="modal-input" password value={oldPwd} placeholder="原密码" onInput={(e) => setOldPwd(String(e.detail.value || ''))} />
            <Input className="modal-input" password value={newPwd} placeholder="新密码（6-32 位）" onInput={(e) => setNewPwd(String(e.detail.value || ''))} />
            <Input className="modal-input" password value={confirmPwd} placeholder="确认新密码" onInput={(e) => setConfirmPwd(String(e.detail.value || ''))} />
            {err ? <Text style={{ color: '#dc2626', fontSize: '11.5px' }}>{err}</Text> : null}
            <View className="modal-actions">
              <View className="btn-ghost" onClick={() => setOpen(false)}>
                <Text>取消</Text>
              </View>
              <View className="btn-primary" onClick={() => (busy ? null : submit())}>
                <Text>{busy ? '保存中…' : '保存'}</Text>
              </View>
            </View>
          </View>
        </View>
      ) : null}
    </ScrollView>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <View className="info-row">
      <Text className="info-k">{k}</Text>
      <Text className="info-v">{v}</Text>
    </View>
  );
}
