import { useEffect, useRef, useState } from 'react';
import { View, Text, Input, ScrollView } from '@tarojs/components';
import Taro from '@tarojs/taro';
import { api, adminApi, ApiError, friendlyError, type AdminCandidate } from '../lib/api';
import { deviceMeta, getCreds, getDeviceId, saveCreds, saveSession } from '../lib/store';
import { DEPARTMENTS } from '../lib/format';
import './login.scss';

type Mode = 'login' | 'register' | 'admin';

export default function Login({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<Mode>('login');

  /* ---------- 员工登录 ---------- */
  const [idCard, setIdCard] = useState('');
  const [password, setPassword] = useState('');
  const [savePassword, setSavePassword] = useState(true);
  const [autoLogin, setAutoLogin] = useState(true);

  /* ---------- 注册 ---------- */
  const [dept, setDept] = useState('');
  const [confirm, setConfirm] = useState('');
  const [agree, setAgree] = useState(false);
  const [person, setPerson] = useState<{ name: string; phone: string; position: string } | null>(null);
  const [lookupMsg, setLookupMsg] = useState<string | null>(null);
  const [lookupState, setLookupState] = useState<'idle' | 'loading' | 'found' | 'miss'>('idle');

  /* ---------- 管理员登录 ---------- */
  const [nameQ, setNameQ] = useState('');
  const [candidates, setCandidates] = useState<AdminCandidate[]>([]);
  const [candLoading, setCandLoading] = useState(false);
  const [candErr, setCandErr] = useState<string | null>(null);
  const [picked, setPicked] = useState<AdminCandidate | null>(null);
  const [adminPwd, setAdminPwd] = useState('');

  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<any>(null);
  const candTimer = useRef<any>(null);

  useEffect(() => {
    const c = getCreds();
    if (c) {
      setIdCard(c.idCard);
      if (c.savePassword) setPassword(c.password);
      setSavePassword(c.savePassword);
      setAutoLogin(c.autoLogin);
    }
  }, []);

  const idOk = /^\d{17}[\dX]$/.test(idCard);

  /* 注册模式：身份证满 18 位自动查人 */
  useEffect(() => {
    if (mode !== 'register') return;
    setPerson(null);
    setLookupMsg(null);

    if (!dept || !idOk) {
      setLookupState('idle');
      return;
    }

    setLookupState('loading');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        const res = await api.checkIdCard(dept, idCard);
        if (res.found) {
          setLookupState('found');
          setPerson({ name: res.name, phone: res.phone, position: res.position });
          if (res.registered) setLookupMsg('该身份证已注册，可直接登录');
        } else {
          setLookupState('miss');
          setLookupMsg(res.message || '无此员工');
        }
      } catch (e: any) {
        setLookupState('miss');
        setLookupMsg(e?.message || '查询失败');
      }
    }, 450);

    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [mode, dept, idCard, idOk]);

  /* 管理员模式：姓名联想，防抖 300ms */
  useEffect(() => {
    if (mode !== 'admin') return;
    const keyword = nameQ.trim();
    if (!keyword || picked) {
      setCandidates([]);
      setCandErr(null);
      setCandLoading(false);
      return;
    }

    setCandLoading(true);
    setCandErr(null);
    if (candTimer.current) clearTimeout(candTimer.current);
    candTimer.current = setTimeout(async () => {
      try {
        const rows = await adminApi.candidates(keyword);
        setCandidates(rows.slice(0, 3));
      } catch (e: any) {
        setCandidates([]);
        // 真实错误（网络/限流）如实展示后端 message，不伪装成「没有匹配」
        setCandErr(friendlyError(e, '姓名查询失败，请稍后重试'));
      } finally {
        setCandLoading(false);
      }
    }, 300);

    return () => {
      if (candTimer.current) clearTimeout(candTimer.current);
    };
  }, [nameQ, mode, picked]);

  const switchMode = (next: Mode) => {
    setMode(next);
    setErr(null);
  };

  const chooseCandidate = (c: AdminCandidate) => {
    setPicked(c);
    setNameQ(c.name);
    setCandidates([]);
    setAdminPwd('');
    setErr(null);
  };

  const reselect = () => {
    setPicked(null);
    setNameQ('');
    setCandidates([]);
    setAdminPwd('');
    setErr(null);
  };

  const doLogin = async () => {
    setErr(null);
    if (!idOk) return setErr('请输入 18 位身份证号码');
    if (!password) return setErr('请输入密码');

    setBusy(true);
    try {
      const res = await api.login({
        idCard,
        password,
        deviceId: getDeviceId(),
        ...deviceMeta(),
      });
      saveSession(res.token, res.user);
      if (savePassword || autoLogin) {
        saveCreds({ idCard, password: savePassword ? password : '', savePassword, autoLogin });
      } else {
        saveCreds(null);
      }
      onDone();
    } catch (e: any) {
      setErr(e instanceof ApiError ? e.message : '登录失败');
    } finally {
      setBusy(false);
    }
  };

  /* 管理员登录：复用主系统后台账号密码，无「设置密码」步骤 */
  const doAdminLogin = async () => {
    setErr(null);
    if (!picked) return setErr('请先选择姓名');
    if (!adminPwd) return setErr('请输入密码');

    setBusy(true);
    try {
      const res = await adminApi.login(picked.employeeId, adminPwd);
      // 管理员不落凭据：清掉员工侧自动登录，避免冷启动被员工账号顶掉
      saveCreds(null);
      saveSession(res.token, { ...res.user, role: 'admin' });
      Taro.showToast({ title: '登录成功', icon: 'success' });
      onDone();
    } catch (e: any) {
      setErr(friendlyError(e, '登录失败'));
    } finally {
      setBusy(false);
    }
  };

  const doRegister = async () => {
    setErr(null);
    if (!dept) return setErr('请先选择部门');
    if (!idOk) return setErr('请输入正确的 18 位身份证号码');
    if (lookupState !== 'found') return setErr('未在所选部门找到你的员工档案');
    if (password.length < 6) return setErr('密码至少 6 位');
    if (password !== confirm) return setErr('两次输入的密码不一致');
    if (!agree) return setErr('请先勾选《用户协议》');

    setBusy(true);
    try {
      const res = await api.register({
        department: dept,
        idCard,
        password,
        confirmPassword: confirm,
        deviceId: getDeviceId(),
        ...deviceMeta(),
      });
      saveSession(res.token, res.user);
      Taro.showToast({ title: '注册成功', icon: 'success' });
      onDone();
    } catch (e: any) {
      setErr(e instanceof ApiError ? e.message : '注册失败');
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    if (busy) return;
    if (mode === 'login') void doLogin();
    else if (mode === 'register') void doRegister();
    else void doAdminLogin();
  };

  return (
    <ScrollView scrollY className="mogu-login">
      <View className="hero">
        <View className="logo">
          <Text className="logo-text">菇</Text>
        </View>
        <Text className="brand">壹朵蘑菇·菇事通·鹿茸菇</Text>
        <Text className="brand-sub">{mode === 'admin' ? '管理后台 · 人员查询' : '员工移动工作台'}</Text>
      </View>

      <View className="tabs">
        <View className={`tab ${mode === 'login' ? 'on' : ''}`} onClick={() => switchMode('login')}>
          <Text>登录</Text>
        </View>
        <View className={`tab ${mode === 'register' ? 'on' : ''}`} onClick={() => switchMode('register')}>
          <Text>注册</Text>
        </View>
        <View className={`tab ${mode === 'admin' ? 'on' : ''}`} onClick={() => switchMode('admin')}>
          <Text>管理员</Text>
        </View>
      </View>

      <View className="form">
        {/* 注册：选择部门 */}
        {mode === 'register' ? (
          <View className="block">
            <Text className="label">① 选择部门</Text>
            {DEPARTMENTS.map((d) => (
              <View key={d.key} className={`dept ${dept === d.key ? 'on' : ''}`} onClick={() => setDept(d.key)}>
                <View className={`radio ${dept === d.key ? 'on' : ''}`}>
                  {dept === d.key ? <View className="dot" /> : null}
                </View>
                <Text>{d.label}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {/* ==================== 管理员 ==================== */}
        {mode === 'admin' ? (
          <>
            <View className="block">
              <View className="label-row">
                <Text className="label">① 姓名</Text>
                {picked ? (
                  <Text className="reselect" onClick={reselect}>
                    重选
                  </Text>
                ) : null}
              </View>
              <View className="input-row">
                <Input
                  className="input flex1"
                  value={nameQ}
                  disabled={!!picked}
                  placeholder="请输入姓名"
                  onInput={(e) => {
                    setErr(null);
                    setNameQ(String(e.detail.value || ''));
                  }}
                />
                <Text className="search-icon">{candLoading ? '…' : '🔍'}</Text>
              </View>

              {!picked && candidates.length ? (
                <View className="cand-box">
                  {candidates.map((c) => (
                    <View key={c.employeeId} className="cand-row" onClick={() => chooseCandidate(c)}>
                      <Text className="cand-name">{c.name}</Text>
                      <Text className="cand-pos">{c.position || '岗位未填写'}</Text>
                      <Text className="cand-phone">{c.phoneMasked || '—'}</Text>
                    </View>
                  ))}
                </View>
              ) : null}

              {candErr ? (
                <Text className="err">{candErr}</Text>
              ) : !picked && !candidates.length && nameQ.trim() && !candLoading ? (
                <Text className="hint">没有匹配的管理员，请核对姓名</Text>
              ) : null}

              {picked ? (
                <View className="picked-card">
                  <View className="picked-top">
                    <Text className="picked-name">{picked.name}</Text>
                    <Text className="picked-pos">{picked.position || '岗位未填写'}</Text>
                  </View>
                  <Text className="picked-phone">{picked.phoneMasked || '手机号未填写'}</Text>
                  {picked.accountName && picked.accountName !== picked.name ? (
                    <Text className="picked-account">后台账号 {picked.accountName}</Text>
                  ) : picked.roleLabel ? (
                    <Text className="picked-account">后台角色 {picked.roleLabel}</Text>
                  ) : null}
                </View>
              ) : null}
            </View>

            <View className="block">
              <Text className="label">② 登录密码</Text>
              <Input
                className={`input ${picked ? '' : 'input-off'}`}
                password
                disabled={!picked}
                value={adminPwd}
                placeholder={picked ? '请输入密码' : '请先选择姓名'}
                onInput={(e) => {
                  setErr(null);
                  setAdminPwd(String(e.detail.value || ''));
                }}
              />

              {err ? <Text className="err center">{err}</Text> : null}
              {!picked ? <Text className="hint">请先选择姓名</Text> : null}

              <View className={`btn ${busy ? 'busy' : ''} ${picked ? '' : 'btn-off'}`} onClick={submit}>
                <Text>{busy ? '请稍候…' : '登 录'}</Text>
              </View>
              <Text className="foot">请使用电脑后台的登录密码；仅「在职 + 管理岗」可登录</Text>
            </View>
          </>
        ) : null}

        {/* ==================== 员工登录 / 注册 ==================== */}
        {mode !== 'admin' ? (
          <>
            <View className="block">
              <Text className="label">
                {mode === 'register' ? '② 身份证号码（尾号 X 自动大写）' : '身份证号码'}
              </Text>
              <Input
                className={`input ${lookupState === 'miss' ? 'err-border' : ''}`}
                value={idCard}
                maxlength={18}
                placeholder="请输入 18 位身份证号"
                onInput={(e) => setIdCard(String(e.detail.value || '').replace(/\s/g, '').toUpperCase())}
              />
              {lookupState === 'loading' ? <Text className="hint">正在核对员工档案…</Text> : null}
              {lookupState === 'miss' ? <Text className="err">{lookupMsg || '无此员工'}</Text> : null}
              {mode === 'register' && lookupState === 'found' && person ? (
                <View className="fill">
                  <View className="fill-row"><Text className="fill-k">姓名</Text><Text className="fill-v">{person.name}</Text></View>
                  <View className="fill-row"><Text className="fill-k">电话</Text><Text className="fill-v">{person.phone || '—'}</Text></View>
                  <View className="fill-row"><Text className="fill-k">岗位</Text><Text className="fill-v">{person.position || '—'}</Text></View>
                  {lookupMsg ? <Text className="warn">{lookupMsg}</Text> : null}
                </View>
              ) : null}
            </View>

            <View className="block">
              <Text className="label">{mode === 'register' ? '③ 设置登录密码' : '登录密码'}</Text>
              <Input
                className="input"
                password
                value={password}
                placeholder="请输入密码"
                onInput={(e) => setPassword(String(e.detail.value || ''))}
              />
              {mode === 'register' ? (
                <>
                  <Text className="label mt">确认密码</Text>
                  <Input
                    className={`input ${confirm && confirm !== password ? 'err-border' : ''}`}
                    password
                    value={confirm}
                    placeholder="请再次输入密码"
                    onInput={(e) => setConfirm(String(e.detail.value || ''))}
                  />
                  {confirm && confirm !== password ? <Text className="err">两次输入的密码不一致</Text> : null}
                </>
              ) : null}
            </View>

            {mode === 'login' ? (
              <View className="checks">
                <View className="check" onClick={() => { const n = !savePassword; setSavePassword(n); if (!n) setAutoLogin(false); }}>
                  <View className={`box ${savePassword ? 'on' : ''}`}>{savePassword ? <Text className="tick">✓</Text> : null}</View>
                  <Text>保存密码</Text>
                </View>
                <View className="check" onClick={() => { const n = !autoLogin; setAutoLogin(n); if (n) setSavePassword(true); }}>
                  <View className={`box ${autoLogin ? 'on' : ''}`}>{autoLogin ? <Text className="tick">✓</Text> : null}</View>
                  <Text>自动登录</Text>
                </View>
              </View>
            ) : (
              <View className="check agree" onClick={() => setAgree((v) => !v)}>
                <View className={`box ${agree ? 'on' : ''}`}>{agree ? <Text className="tick">✓</Text> : null}</View>
                <Text>我已阅读并同意《用户协议》</Text>
              </View>
            )}

            {err ? <Text className="err center">{err}</Text> : null}

            <View className={`btn ${busy ? 'busy' : ''}`} onClick={submit}>
              <Text>{busy ? '请稍候…' : mode === 'login' ? '登 录' : '注 册'}</Text>
            </View>

            <Text className="foot">一个设备只能注册及登录一个账号</Text>
          </>
        ) : null}
      </View>
    </ScrollView>
  );
}
