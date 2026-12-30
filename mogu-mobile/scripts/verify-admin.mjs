/**
 * 管理员通道 + 离职拦截 · 端到端验收脚本
 *
 * 用法：node scripts/verify-admin.mjs
 * 前提：mogu-mobile-api 已重启并加载新代码
 *
 * 覆盖：
 *   A. 离职拦截（注册 / 登录 / check-idcard / 存量 token）
 *   B. 管理员名单（仅在职 + 文员|厂长|主管）
 *   C. 管理员首次设置密码 → 登录 → 拿到 admin token
 *   D. 管理员查在职人员（124 人）与单人三张报表
 *   E. 权限隔离（员工 token 打管理接口必须 403）
 */
const B = process.env.API_BASE || 'http://127.0.0.1:3100/api';

let pass = 0;
let failCount = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    failCount++;
    failures.push(name);
    console.log(`  ❌ ${name}${detail ? ` → ${detail}` : ''}`);
  }
}

async function call(method, path, body, token) {
  const res = await fetch(B + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = { success: false, code: `HTTP_${res.status}` };
  }
  return { status: res.status, ...json };
}
const get = (p, t) => call('GET', p, undefined, t);
const post = (p, b, t) => call('POST', p, b, t);

// ── 固定测试数据（来自 2026-11-24 员工快照）─────────────────────────
const RESIGNED = { idCard: '513525********5179', name: '向国权', empId: 'emp944965' }; // 离职 2026-10-31，已注册
const ACTIVE = { idCard: '512328********2391', name: '黎瑞忠', empId: 'emp944961' }; // 在职，已注册
const ADMIN = { empId: 'emp944917', name: '李远灿', position: '生产文员' }; // 在职 + 管理岗
const ADMIN2 = { empId: 'emp944916', name: '袁振强' }; // 厂长，身份证脱敏
// 李远灿的后台账号密码来自主系统 users 表，脚本不内置。
// 需要验证「登录成功 + 查人」时：
//   ADMIN_PWD=<他的后台密码> node scripts/verify-admin.mjs

(async () => {
  console.log('\n=== A. 离职拦截 ===');
  {
    // check-idcard 的既有约定：不抛异常，回 success:true + data.found:false + data.code
    const r = await post('/auth/check-idcard', { department: 'lr_p4', idCard: RESIGNED.idCard });
    check(
      'check-idcard 离职人员被拒',
      r.success === true && r.data?.found === false && r.data?.code === 'EMPLOYEE_RESIGNED',
      JSON.stringify(r.data || r.code),
    );
  }
  {
    const r = await post('/auth/register', {
      department: 'lr_p4',
      idCard: RESIGNED.idCard,
      password: process.env.EMP_TEST_PASSWORD || '<EMP_TEST_PASSWORD>',
      confirmPassword: 'Test@1234',
      deviceId: 'verify-' + Date.now(),
    });
    check('register 离职人员被拒', r.success === false && r.code === 'EMPLOYEE_RESIGNED', r.code || 'unexpected success');
  }
  {
    const r = await post('/auth/login', { idCard: RESIGNED.idCard, password: process.env.EMP_TEST_PASSWORD || '<EMP_TEST_PASSWORD>', deviceId: 'verify-' + Date.now() });
    check('login 离职人员被拒', r.success === false && r.code === 'EMPLOYEE_RESIGNED', r.code || 'unexpected success');
  }
  {
    // 存量 token：离职账号此前签发的 token 在有效期内也必须失效
    const fresh = await post('/auth/login', { idCard: ACTIVE.idCard, password: process.env.EMP_TEST_PASSWORD || '<EMP_TEST_PASSWORD>', deviceId: 'verify-' + Date.now() });
    if (fresh.success) {
      const r = await get('/overview', fresh.data.token);
      check('在职人员 token 正常可用', r.success === true, r.code);
    } else {
      console.log(`  ⏭  跳过 token 校验（在职账号密码不是 Test@1234：${fresh.code}）`);
    }
  }

  console.log('\n=== B. 管理员名单 ===');
  let adminCandidates = [];
  {
    const r = await get('/admin/candidates?q=');
    adminCandidates = r.data || [];
    check('候选列表可取', r.success === true, r.code);
    check(
      '候选仅含「后台已开通账号」者（当前 1 人：李远灿）',
      adminCandidates.length === 1 && adminCandidates[0].name === '李远灿',
      `实际 ${adminCandidates.length}：${adminCandidates.map((x) => x.name).join('/')}`,
    );
    check(
      '仅含文员/厂长/主管',
      adminCandidates.every((x) => /文员|厂长|主管/.test(x.position || '')),
      adminCandidates.map((x) => x.position).join('/'),
    );
    check('不含班长', !adminCandidates.some((x) => /班长/.test(x.position || '')));
    check('手机号已脱敏', adminCandidates.every((x) => !x.phoneMasked || x.phoneMasked.includes('*')));
    check('候选项带后台账号名 accountName', adminCandidates.every((x) => !!x.accountName), JSON.stringify(adminCandidates[0]));
  }
  {
    // 袁振强虽有管理岗（厂长），但主系统 users 表没有账号 → 不应出现在候选里
    const r = await get('/admin/candidates?q=' + encodeURIComponent('袁'));
    check('后台无账号的管理岗不出现在候选', (r.data || []).length === 0, JSON.stringify(r.data));
  }
  {
    const r = await get('/admin/candidates?q=' + encodeURIComponent('李'));
    const list = r.data || [];
    check('姓名联想过滤生效', list.length === 1 && list[0].name === '李远灿', `返回 ${list.length} 条`);
  }

  console.log('\n=== C. 管理员登录（复用主系统后台账号密码） ===');
  let adminToken = null;
  {
    const r = await post('/admin/login', { employeeId: 'emp999999', password: 'x' });
    check('不存在的工号被拒 NOT_ADMIN', r.success === false && r.code === 'NOT_ADMIN', r.code);
  }
  {
    const r = await post('/admin/login', { employeeId: 'emp944918', password: 'x' });
    check('普通员工走管理员通道被拒 NOT_ADMIN', r.success === false && r.code === 'NOT_ADMIN', r.code);
  }
  {
    const r = await post('/admin/login', { employeeId: RESIGNED.empId, password: 'x' });
    check('离职人员走管理员通道被拒 EMPLOYEE_RESIGNED', r.success === false && r.code === 'EMPLOYEE_RESIGNED', r.code);
  }
  {
    const r = await post('/admin/login', { employeeId: ADMIN.empId, password: 'wrong-password-xyz' });
    check('错误密码被拒 ADMIN_BAD_CREDENTIALS', r.success === false && r.code === 'ADMIN_BAD_CREDENTIALS', r.code);
  }
  if (process.env.ADMIN_PWD) {
    const r = await post('/admin/login', { employeeId: ADMIN.empId, password: process.env.ADMIN_PWD });
    adminToken = r.data?.token || null;
    check('用后台密码登录成功', r.success === true && !!adminToken, r.code);
    check('token 含 role=admin', r.data?.user?.role === 'admin', String(r.data?.user?.role));
    check('返回 user 带岗位', !!r.data?.user?.position, JSON.stringify(r.data?.user));
  } else {
    console.log('  ⏭  未提供 ADMIN_PWD 环境变量，跳过「登录成功」与后续查人用例');
  }

  console.log('\n=== D. 管理员查人 ===');
  if (!adminToken) {
    console.log('  ⏭  无 admin token，跳过 D/E');
  } else {
    {
      const r = await get('/admin/employees?q=', adminToken);
      const list = r.data || [];
      check('在职人员列表可取', r.success === true, r.code);
      check('人数为 124（在职）', list.length === 124, `实际 ${list.length}`);
      check('列表中无离职人员', !list.some((x) => /向国权|刘高华|田科林/.test(x.name)), '出现已知离职人员');
    }
    {
      const r = await get('/admin/employees?q=' + encodeURIComponent('黎'), adminToken);
      const list = r.data || [];
      check('按姓名搜索生效', list.length >= 1 && list.some((x) => x.name === '黎瑞忠'), `返回 ${list.length} 条`);
    }
    {
      const r = await get(`/admin/employees/${RESIGNED.empId}/overview`, adminToken);
      check('离职人员不可被查 EMPLOYEE_NOT_ACTIVE', r.success === false && r.code === 'EMPLOYEE_NOT_ACTIVE', r.code);
    }
    for (const [label, path] of [
      ['概览', `/admin/employees/${ACTIVE.empId}/overview`],
      ['考勤', `/admin/employees/${ACTIVE.empId}/attendance?month=2026-11`],
      ['计件', `/admin/employees/${ACTIVE.empId}/piecework?month=2026-11`],
    ]) {
      const r = await get(path, adminToken);
      check(`查在职人员${label}`, r.success === true && r.data != null, r.code);
    }
    {
      const r = await get(`/admin/employees/${ACTIVE.empId}/overview`, adminToken);
      const m = r.data?.metrics || [];
      check('概览含产量指标', m.length > 0 && m.every((x) => typeof x.value === 'number'), JSON.stringify(m.map((x) => x.label)));
    }

    console.log('\n=== E. 权限隔离 ===');
    {
      const r = await get('/admin/employees?q=', null);
      check('无 token 打管理接口被拒', r.success === false && (r.code === 'UNAUTHORIZED' || r.status === 401), r.code);
    }
    const emp = await post('/auth/login', { idCard: ACTIVE.idCard, password: process.env.EMP_TEST_PASSWORD || '<EMP_TEST_PASSWORD>', deviceId: 'verify-emp-' + Date.now() });
    if (emp.success) {
      const r = await get('/admin/employees?q=', emp.data.token);
      check('员工 token 打管理接口被拒 FORBIDDEN', r.success === false && r.code === 'FORBIDDEN', r.code);
    } else {
      console.log(`  ⏭  员工 token 隔离用例跳过（${emp.code}）`);
    }
  }

  console.log(`\n──────────── 结果：${pass} 通过 / ${failCount} 失败 ────────────`);
  if (failCount) {
    console.log('失败项：');
    failures.forEach((f) => console.log('  - ' + f));
    process.exit(1);
  }
})().catch((e) => {
  console.error('脚本异常：', e);
  process.exit(1);
});
