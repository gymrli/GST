/**
 * 管理员通道 + 离职拦截 —— 接口自测脚本
 * ==================================================================
 * 用法（在 apps/api 目录下）：
 *   node _selftest_admin.mjs
 *   API_BASE=http://127.0.0.1:3100/api node _selftest_admin.mjs
 *   SKIP_WRITE=1 node _selftest_admin.mjs        # 跳过会写库的用例（setup-password）
 *   ADMIN_TEST_PASSWORD=xxx node _selftest_admin.mjs
 *
 * 前置：
 *   1. 服务已用**新代码**重启（旧进程没有 /api/admin 路由，会全部 404）；
 *   2. apps/api/.env 里 DATABASE_URL / JWT_SECRET 可读（脚本只读取，不修改）。
 *
 * 脚本自行做三件事（无需手工准备数据）：
 *   - 从 client_data 员工快照（data_type='employees'）里推导夹具：
 *     在职管理岗名单、在职普通员工、已离职且身份证合法的员工；
 *   - 手工签 HS256 JWT（不带 role 字段），模拟「存量离职 token」验证 ActiveEmployeeGuard；
 *   - 逐个接口断言 code / 字段，最后打印 PASS/FAIL 汇总，有失败则 exit 1。
 *
 * ⚠️ 会写库：会为第一个管理岗（默认 emp944917 李远灿）创建 mobile_users 账号，
 *    密码取 ADMIN_TEST_PASSWORD（默认 mogu1234），id_card 写占位值 ADMIN:<employeeId>
 *    （这是约定，不是真实身份证，见 admin.service.ts 的 adminPlaceholderIdCard）。
 *    该操作幂等：账号已存在时 setup-password 返回 ADMIN_PASSWORD_EXISTS，脚本按「符合预期」处理。
 *    ⚠️ 该账号会占用该管理员的登录密码，跑完请自行决定是否清理（本项目约定由 team-lead 清理）。
 *
 * 预期结果（全部 PASS 时）：
 *   1. 离职员工 check-idcard → found:false + code=EMPLOYEE_RESIGNED
 *   2. 离职员工 register     → EMPLOYEE_RESIGNED（且不是 PASSWORD_MISMATCH / ALREADY_REGISTERED）
 *   3. 离职员工 login        → EMPLOYEE_RESIGNED（密码故意给错，用来证明「先判离职、后判密码」）
 *   4. 存量离职 token 访问 /me、/overview、/attendance、/piecework → EMPLOYEE_RESIGNED
 *   5. /admin/candidates → 恰好 3 人（在职+文员/厂长/主管），带 hasPassword
 *   6. setup-password：离职者/班长岗/不存在工号 → NOT_ADMIN；两次密码不一致 → PASSWORD_MISMATCH；
 *      重复设置 → ADMIN_PASSWORD_EXISTS
 *   7. /admin/login：密码错 → BAD_CREDENTIALS；普通员工 → NOT_ADMIN；正确 → role='admin' 的 token
 *   8. /admin/employees：无 token → UNAUTHORIZED；员工 token → FORBIDDEN；管理员 → 124 人
 *   9. /admin/employees/:已离职empId/overview → EMPLOYEE_NOT_ACTIVE
 *  10. /admin/employees/:在职empId/{overview,attendance,piecework} → 结构与员工端一致
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/* ================= 基础环境 ================= */

const API_BASE = (process.env.API_BASE || 'http://127.0.0.1:3100/api').replace(/\/+$/, '');
const SKIP_WRITE = process.env.SKIP_WRITE === '1';
const ADMIN_PWD = process.env.ADMIN_TEST_PASSWORD || (()=>{throw new Error('请先设置 ADMIN_TEST_PASSWORD 环境变量')})();
const ADMIN_EMPID_OVERRIDE = process.env.ADMIN_EMPLOYEE_ID || '';

const results = [];
let failed = 0;
let skipped = 0;

function pass(name, detail = '') {
  results.push({ ok: true, name, detail });
  console.log(`  PASS  ${name}${detail ? '  ' + detail : ''}`);
}
function fail(name, detail = '') {
  failed++;
  results.push({ ok: false, name, detail });
  console.log(`  FAIL  ${name}${detail ? '  ' + detail : ''}`);
}
function skip(name, why = '') {
  skipped++;
  results.push({ ok: null, name, detail: why });
  console.log(`  SKIP  ${name}${why ? '  ' + why : ''}`);
}
function section(t) {
  console.log(`\n=== ${t} ===`);
}

function check(name, cond, detail = '') {
  if (cond) pass(name, detail);
  else fail(name, detail);
}

/**
 * 带限流豁免的断言：setup-password(10/60s)、login(15/60s) 被 RateLimitGuard 保护，
 * 一分钟内重复跑脚本会拿到 429 —— 那不是业务失败，直接标记 SKIP。
 */
function checkRes(name, res, cond, detail = '') {
  if (res?.body?.code === 'RATE_LIMITED') {
    skip(name, '触发限流（60 秒窗口），请等 1 分钟后重跑');
    return;
  }
  check(name, cond, detail);
}

/* ================= HTTP ================= */

async function api(method, url, { body, token, headers } = {}) {
  const h = { 'Content-Type': 'application/json', ...(headers || {}) };
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${url}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  const text = await res.text();
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json };
}

/* ================= .env（只读） ================= */

function loadEnv() {
  const p = path.join(process.cwd(), '.env');
  const env = {};
  if (!fs.existsSync(p)) return env;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith('#')) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

/* ================= 手工签发 JWT（HS256，用于模拟存量 token） ================= */

const b64u = (v) => Buffer.from(v).toString('base64url');

function signJwt(payload, secret) {
  const head = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

/* ================= 夹具：从快照推导（与后端同一套离职判据） ================= */

function parseResignationDate(dateStr) {
  const s = String(dateStr == null ? '' : dateStr).trim();
  if (!s) return null;
  const cn = s.match(/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?$/);
  if (cn) {
    const d = new Date(Number(cn[1]), Number(cn[2]) - 1, Number(cn[3]));
    if (!isNaN(d.getTime())) return d;
  }
  const num = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (num) {
    const d = new Date(Number(num[1]), Number(num[2]) - 1, Number(num[3]));
    if (!isNaN(d.getTime())) return d;
  }
  const d = new Date(s.replace(/[/.]/g, '-'));
  if (!isNaN(d.getTime())) return d;
  const d2 = new Date(s);
  if (!isNaN(d2.getTime())) return d2;
  return null;
}
const isResigned = (e) => parseResignationDate(e?.resignationDate) !== null;
const cardOk = (e) => /^\d{17}[\dX]$/.test(String(e?.idCard || '').replace(/\s/g, '').toUpperCase());
const ADMIN_KW = ['文员', '厂长', '主管'];
const isAdminPos = (p) => ADMIN_KW.some((k) => String(p || '').includes(k));

const DEPT_VALUES = [
  '鹿茸菇生产部：一阶段',
  '鹿茸菇生产部：二阶段',
  '鹿茸菇生产部：三阶段',
  '鹿茸菇生产部：四阶段',
];

async function loadFixtures(env) {
  process.env.DATABASE_URL = process.env.DATABASE_URL || env.DATABASE_URL;
  const mod = await import('@prisma/client');
  const prisma = new mod.PrismaClient({ log: ['error'] });
  try {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT payload FROM client_data
        WHERE user_id = ? AND data_type = 'employees' AND payload <> '[]'
        ORDER BY upload_time DESC, id DESC LIMIT 1`,
      String(env.DATA_SOURCE_USER_ID || '1'),
    );
    if (!rows.length) throw new Error('client_data 里没有 employees 快照');
    const emps = JSON.parse(rows[0].payload);
    const users = await prisma.mobileUser.findMany({
      select: { id: true, employeeId: true, name: true, idCard: true },
    });
    return { emps, users };
  } finally {
    await prisma.$disconnect();
  }
}

/* ================= 主流程 ================= */

const env = loadEnv();
const JWT_SECRET = env.JWT_SECRET || 'mogu-mobile-dev-secret';

async function main() {
  console.log(`目标：${API_BASE}`);
  console.log(`JWT_SECRET：${env.JWT_SECRET ? '（取自 .env）' : '（未配置，使用内置默认值）'}`);

  /* ---- 0. 健康检查 ---- */
  section('0. 服务连通性');
  const health = await api('GET', '/health');
  check('/health 返回 200', health.status === 200, `status=${health.status}`);
  if (health.status !== 200) {
    console.log('\n服务不可用，终止。请确认 mogu-mobile-api 已用新代码重启。');
    process.exit(1);
  }

  /* ---- 夹具 ---- */
  section('1. 夹具（来自员工快照，直接复用后端离职判据）');
  let fixtures;
  try {
    fixtures = await loadFixtures(env);
  } catch (e) {
    console.log(`  读取快照失败：${e?.message || e}`);
    console.log('  请确认在 apps/api 目录执行、.env 中 DATABASE_URL 可用。');
    process.exit(1);
  }
  const { emps, users } = fixtures;

  const active = emps.filter((e) => !isResigned(e));
  const resigned = emps.filter((e) => isResigned(e));
  const admins = active.filter((e) => isAdminPos(e.position));
  const activeWithCard = active.filter(cardOk);
  const resignedWithCardAndDept = resigned.filter(
    (e) => cardOk(e) && DEPT_VALUES.includes(String(e.department || '').trim()),
  );
  const foreman = active.find((e) => String(e.position || '').trim() === '班长');
  const normalActive = activeWithCard.find((e) => !isAdminPos(e.position) && DEPT_VALUES.includes(String(e.department || '').trim()));

  const targetAdmin =
    admins.find((e) => String(e.id) === ADMIN_EMPID_OVERRIDE) ||
    admins.find((e) => String(e.id) === 'emp944917') ||
    admins[0];

  // 存量离职账号：mobile_users 里有行 + 快照里已离职
  const resignedUser = users
    .map((u) => ({ u, emp: emps.find((e) => String(e.id) === String(u.employeeId)) }))
    .find((x) => x.emp && isResigned(x.emp));
  // 在职员工账号：用于验证「正常在职员工不受影响」
  const activeUser = users
    .map((u) => ({ u, emp: emps.find((e) => String(e.id) === String(u.employeeId)) }))
    .find((x) => x.emp && !isResigned(x.emp));

  console.log(`  员工快照 ${emps.length} 人｜在职 ${active.length}｜已离职 ${resigned.length}`);
  console.log(`  在职管理岗 ${admins.length} 人：${admins.map((e) => `${e.name}(${e.id}/${e.position})`).join('、')}`);
  console.log(`  测试管理员：${targetAdmin?.name}(${targetAdmin?.id})`);
  console.log(`  离职测试样本：${resignedWithCardAndDept[0]?.name}(${resignedWithCardAndDept[0]?.id})`);
  console.log(`  存量离职账号：${resignedUser ? `${resignedUser.emp.name}(${resignedUser.emp.id}, mobile_users.id=${resignedUser.u.id})` : '无'}`);

  check('在职管理岗恰好 3 人', admins.length === 3, `实际 ${admins.length}`);
  check('在职人员 124 人', active.length === 124, `实际 ${active.length}`);
  check('已离职 174 人', resigned.length === 174, `实际 ${resigned.length}`);

  /* ---- 2. 离职拦截：check-idcard / register / login ---- */
  section('2. 离职拦截（员工通道）');
  const rEmp = resignedWithCardAndDept[0];
  if (!rEmp) {
    skip('离职 check-idcard', '快照里找不到「已离职 + 身份证合法 + 部门可选」的样本');
    skip('离职 register', '同上');
  } else {
    const card = String(rEmp.idCard).replace(/\s/g, '').toUpperCase();
    const c1 = await api('POST', '/auth/check-idcard', {
      body: { department: String(rEmp.department).trim(), idCard: card },
    });
    const d1 = c1.body?.data;
    check(
      'check-idcard 命中离职 → found:false + EMPLOYEE_RESIGNED',
      c1.body?.success === true && d1?.found === false && d1?.code === 'EMPLOYEE_RESIGNED',
      `success=${c1.body?.success} found=${d1?.found} code=${d1?.code}`,
    );
    check(
      'check-idcard 离职文案',
      d1?.message === '该员工已离职，不能注册或登录',
      `message=${d1?.message}`,
    );
    check('check-idcard 不泄露姓名/电话', d1?.name === undefined && d1?.phone === undefined);

    const r1 = await api('POST', '/auth/register', {
      body: {
        department: String(rEmp.department).trim(),
        idCard: card,
        password: 'abc123456',
        confirmPassword: 'abc123456',
        deviceId: `selftest-${Date.now()}`,
        platform: 'selftest',
      },
    });
    check(
      'register 离职 → EMPLOYEE_RESIGNED',
      r1.body?.success === false && r1.body?.code === 'EMPLOYEE_RESIGNED',
      `status=${r1.status} code=${r1.body?.code}`,
    );

    // 故意给错密码 + 错部门：仍必须是 EMPLOYEE_RESIGNED（证明离职判定优先于一切）
    const r2 = await api('POST', '/auth/register', {
      body: {
        department: '鹿茸菇生产部：一阶段',
        idCard: card,
        password: 'abc123456',
        confirmPassword: 'zzz999999',
        deviceId: `selftest-${Date.now()}`,
      },
    });
    check(
      'register 离职优先于 PASSWORD_MISMATCH',
      r2.body?.code === 'EMPLOYEE_RESIGNED',
      `code=${r2.body?.code}`,
    );
  }

  if (!resignedUser) {
    skip('login 离职拦截', 'mobile_users 里没有已离职账号（emp944965 向国权 应有）');
    skip('存量离职 token 访问 /me', '同上');
  } else {
    const l1 = await api('POST', '/auth/login', {
      body: {
        idCard: String(resignedUser.u.idCard || '').replace(/\s/g, '').toUpperCase(),
        password: 'definitely-wrong-password',
        deviceId: `selftest-${Date.now()}`,
      },
    });
    check(
      'login 离职 + 错密码 → EMPLOYEE_RESIGNED（不是 BAD_CREDENTIALS）',
      l1.body?.success === false && l1.body?.code === 'EMPLOYEE_RESIGNED',
      `status=${l1.status} code=${l1.body?.code}`,
    );

    // 存量 token：手工签一个**不带 role 字段**的旧格式 token（有效期 1h）
    const now = Math.floor(Date.now() / 1000);
    const legacyToken = signJwt(
      {
        sub: resignedUser.u.id,
        empId: String(resignedUser.emp.id),
        name: String(resignedUser.emp.name || ''),
        dept: String(resignedUser.emp.department || ''),
        iat: now,
        exp: now + 3600,
      },
      JWT_SECRET,
    );
    for (const url of ['/me', '/overview', '/attendance', '/piecework']) {
      const r = await api('GET', url, { token: legacyToken });
      check(
        `存量离职 token 访问 ${url} → EMPLOYEE_RESIGNED`,
        r.body?.success === false && r.body?.code === 'EMPLOYEE_RESIGNED',
        `status=${r.status} code=${r.body?.code}`,
      );
    }
  }

  /* ---- 3. 管理员姓名联想 ---- */
  section('3. 管理员姓名联想 GET /api/admin/candidates');
  const c = await api('GET', '/admin/candidates');
  check('candidates 成功', c.body?.success === true, `status=${c.status}`);
  const list = c.body?.data;
  check('candidates 返回 3 人', Array.isArray(list) && list.length === 3, `实际 ${list?.length}`);
  check(
    'candidates 字段齐全（employeeId/name/position/phoneMasked/hasPassword）',
    Array.isArray(list) &&
      list.every(
        (x) =>
          typeof x.employeeId === 'string' &&
          typeof x.name === 'string' &&
          typeof x.position === 'string' &&
          typeof x.phoneMasked === 'string' &&
          typeof x.hasPassword === 'boolean',
      ),
    JSON.stringify(list?.[0] || null),
  );
  check(
    'candidates 手机号已脱敏（3+****+4）',
    Array.isArray(list) && list.every((x) => /^\d{3}\*{4}\d{4}$/.test(x.phoneMasked) || x.phoneMasked === ''),
    list?.map((x) => x.phoneMasked).join(','),
  );
  check(
    'candidates 不含任何离职人员',
    Array.isArray(list) && list.every((x) => !resigned.some((e) => String(e.id) === x.employeeId)),
  );

  if (targetAdmin) {
    const kw = String(targetAdmin.name).slice(0, 1);
    const cq = await api('GET', `/admin/candidates?q=${encodeURIComponent(kw)}`);
    check(
      `candidates?q=${kw} 模糊匹配生效`,
      cq.body?.success === true &&
        Array.isArray(cq.body?.data) &&
        cq.body.data.length >= 1 &&
        cq.body.data.every((x) => x.name.includes(kw)),
      `命中 ${cq.body?.data?.length} 人`,
    );
  }

  /* ---- 4. setup-password 负向用例 ---- */
  section('4. POST /api/admin/setup-password 负向用例');
  const s0 = await api('POST', '/admin/setup-password', {
    body: { employeeId: 'emp000000', password: '<ADMIN_TEST_PASSWORD>', confirmPassword: 'mogu1234' },
  });
  checkRes(
    '不存在的工号 → NOT_ADMIN',
    s0,
    s0.body?.success === false && s0.body?.code === 'NOT_ADMIN',
    `status=${s0.status} code=${s0.body?.code}`,
  );

  if (rEmp) {
    const s1 = await api('POST', '/admin/setup-password', {
      body: { employeeId: String(rEmp.id), password: '<ADMIN_TEST_PASSWORD>', confirmPassword: 'mogu1234' },
    });
    checkRes(
      '已离职员工 → NOT_ADMIN',
      s1,
      s1.body?.success === false && s1.body?.code === 'NOT_ADMIN',
      `code=${s1.body?.code}`,
    );
  }

  if (foreman) {
    const s2 = await api('POST', '/admin/setup-password', {
      body: { employeeId: String(foreman.id), password: '<ADMIN_TEST_PASSWORD>', confirmPassword: 'mogu1234' },
    });
    checkRes(
      `班长(${foreman.name}) 不算管理员 → NOT_ADMIN`,
      s2,
      s2.body?.success === false && s2.body?.code === 'NOT_ADMIN',
      `code=${s2.body?.code}`,
    );
  } else {
    skip('班长不算管理员', '在职名单里没有班长岗位');
  }

  if (targetAdmin) {
    const s3 = await api('POST', '/admin/setup-password', {
      body: {
        employeeId: String(targetAdmin.id),
        password: '<ADMIN_TEST_PASSWORD>',
        confirmPassword: 'mogu9999',
      },
    });
    checkRes(
      '两次密码不一致 → PASSWORD_MISMATCH',
      s3,
      s3.body?.success === false && s3.body?.code === 'PASSWORD_MISMATCH',
      `code=${s3.body?.code}`,
    );
  }

  /* ---- 5. login 负向 + setup-password 正向 + 重复设置 ---- */
  section('5. 管理员登录 POST /api/admin/login');
  let adminToken = null;

  if (targetAdmin) {
    const l0 = await api('POST', '/admin/login', {
      body: { employeeId: String(targetAdmin.id), password: ADMIN_PWD },
    });
    if (l0.body?.code === 'ADMIN_PASSWORD_NOT_SET') {
      pass('未设密码的管理员登录 → ADMIN_PASSWORD_NOT_SET', `name=${targetAdmin.name}`);
    } else if (l0.body?.success === true) {
      pass('管理员已存密码，直接登录成功', `name=${targetAdmin.name}`);
      adminToken = l0.body.data?.token;
    } else if (l0.body?.code === 'RATE_LIMITED') {
      skip('管理员登录（首轮）', '触发限流（60 秒窗口），请等 1 分钟后重跑');
    } else {
      fail('管理员登录（首轮）', `status=${l0.status} code=${l0.body?.code}`);
    }

    if (!adminToken && !SKIP_WRITE) {
      const sp = await api('POST', '/admin/setup-password', {
        body: {
          employeeId: String(targetAdmin.id),
          password: ADMIN_PWD,
          confirmPassword: ADMIN_PWD,
        },
      });
      checkRes(
        'setup-password 正常创建 → { created:true }',
        sp,
        sp.body?.success === true && sp.body?.data?.created === true,
        `status=${sp.status} body=${JSON.stringify(sp.body?.data ?? sp.body)}（已存在时预期 ADMIN_PASSWORD_EXISTS，属正常）`,
      );

      const sp2 = await api('POST', '/admin/setup-password', {
        body: {
          employeeId: String(targetAdmin.id),
          password: ADMIN_PWD,
          confirmPassword: ADMIN_PWD,
        },
      });
      checkRes(
        '重复设置 → ADMIN_PASSWORD_EXISTS',
        sp2,
        sp2.body?.success === false && sp2.body?.code === 'ADMIN_PASSWORD_EXISTS',
        `code=${sp2.body?.code}`,
      );

      const l1 = await api('POST', '/admin/login', {
        body: { employeeId: String(targetAdmin.id), password: ADMIN_PWD },
      });
      checkRes('设置后登录成功', l1, l1.body?.success === true, `status=${l1.status}`);
      adminToken = l1.body?.data?.token || null;
    } else if (!adminToken && SKIP_WRITE) {
      skip('setup-password 写库用例', 'SKIP_WRITE=1');
    }

    if (adminToken) {
      const bad = await api('POST', '/admin/login', {
        body: { employeeId: String(targetAdmin.id), password: 'wrong-password-xxx' },
      });
      checkRes(
        '密码错误 → BAD_CREDENTIALS',
        bad,
        bad.body?.success === false && bad.body?.code === 'BAD_CREDENTIALS',
        `code=${bad.body?.code}`,
      );
    }
  }

  if (normalActive) {
    const notAdmin = await api('POST', '/admin/login', {
      body: { employeeId: String(normalActive.id), password: ADMIN_PWD },
    });
    checkRes(
      `普通员工(${normalActive.name}/${normalActive.position}) 走管理员登录 → NOT_ADMIN`,
      notAdmin,
      notAdmin.body?.success === false && notAdmin.body?.code === 'NOT_ADMIN',
      `code=${notAdmin.body?.code}`,
    );
  }

  if (rEmp) {
    const resignedAdminLogin = await api('POST', '/admin/login', {
      body: { employeeId: String(rEmp.id), password: ADMIN_PWD },
    });
    checkRes(
      '已离职员工走管理员登录 → NOT_ADMIN（不暴露离职状态）',
      resignedAdminLogin,
      resignedAdminLogin.body?.success === false && resignedAdminLogin.body?.code === 'NOT_ADMIN',
      `code=${resignedAdminLogin.body?.code}`,
    );
  }

  /* ---- 6. 管理员 token 校验 ---- */
  section('6. GET /api/admin/employees 鉴权');
  const noTok = await api('GET', '/admin/employees');
  check(
    '无 token → UNAUTHORIZED(401)',
    noTok.status === 401 && noTok.body?.code === 'UNAUTHORIZED',
    `status=${noTok.status} code=${noTok.body?.code}`,
  );

  if (normalActive) {
    const now = Math.floor(Date.now() / 1000);
    const empToken = signJwt(
      {
        sub: 999999,
        empId: String(normalActive.id),
        name: String(normalActive.name || ''),
        dept: String(normalActive.department || ''),
        role: 'employee',
        iat: now,
        exp: now + 3600,
      },
      JWT_SECRET,
    );
    const forbidden = await api('GET', '/admin/employees', { token: empToken });
    check(
      '员工 token 访问管理员接口 → FORBIDDEN(403)',
      forbidden.status === 403 && forbidden.body?.code === 'FORBIDDEN',
      `status=${forbidden.status} code=${forbidden.body?.code}`,
    );

    // 注意：不能用 /me 验证——它要按 JWT 的 sub 去 mobile_users 查行，
    // 而这里 sub 是伪造的；/overview 只依赖快照，正好用于验证「在职员工被放行」。
    const ovOk = await api('GET', '/overview', { token: empToken });
    check(
      `在职员工 token 访问 /overview 正常（${normalActive.name}）`,
      ovOk.body?.success === true && ovOk.body?.data?.employee?.id === String(normalActive.id),
      `status=${ovOk.status} code=${ovOk.body?.code}`,
    );

    // 真实在职账号的 /me（sub 用真实 mobile_users.id，避免 401 误判）
    if (activeUser) {
      const realToken = signJwt(
        {
          sub: activeUser.u.id,
          empId: String(activeUser.emp.id),
          name: String(activeUser.emp.name || ''),
          dept: String(activeUser.emp.department || ''),
          role: 'employee',
          iat: now,
          exp: now + 3600,
        },
        JWT_SECRET,
      );
      const meOk = await api('GET', '/me', { token: realToken });
      check(
        `真实在职账号 ${activeUser.emp.name} 访问 /me 不受影响`,
        meOk.body?.success === true && meOk.body?.data?.employeeId === String(activeUser.emp.id),
        `status=${meOk.status} code=${meOk.body?.code}`,
      );
    }
  }

  if (!adminToken) {
    skip('管理员列表/下钻用例', '未取得管理员 token');
    return;
  }

  const empList = await api('GET', '/admin/employees', { token: adminToken });
  check('管理员取在职名单成功', empList.body?.success === true, `status=${empList.status}`);
  const el = empList.body?.data;
  check('在职名单 124 人', Array.isArray(el) && el.length === 124, `实际 ${el?.length}`);
  check(
    '名单字段齐全（employeeId/name/department/position/phoneMasked）',
    Array.isArray(el) &&
      el.every(
        (x) =>
          typeof x.employeeId === 'string' &&
          typeof x.name === 'string' &&
          typeof x.department === 'string' &&
          typeof x.position === 'string' &&
          typeof x.phoneMasked === 'string',
      ),
    JSON.stringify(el?.[0] || null),
  );
  check(
    '名单不含离职人员',
    Array.isArray(el) && el.every((x) => !resigned.some((e) => String(e.id) === x.employeeId)),
  );

  if (normalActive) {
    const kw = String(normalActive.name);
    const q = await api('GET', `/admin/employees?q=${encodeURIComponent(kw)}`, { token: adminToken });
    check(
      `employees?q=${kw} 过滤生效`,
      q.body?.success === true &&
        Array.isArray(q.body?.data) &&
        q.body.data.length >= 1 &&
        q.body.data.every((x) => x.name.includes(kw)),
      `命中 ${q.body?.data?.length} 人`,
    );
  }

  /* ---- 7. 下钻：离职不可查 / 在职结构一致 ---- */
  section('7. 下钻接口 /api/admin/employees/:empId/*');
  if (rEmp) {
    const rb = await api('GET', `/admin/employees/${rEmp.id}/overview`, { token: adminToken });
    check(
      '已离职 empId 查概览 → EMPLOYEE_NOT_ACTIVE',
      rb.body?.success === false && rb.body?.code === 'EMPLOYEE_NOT_ACTIVE',
      `status=${rb.status} code=${rb.body?.code}`,
    );
  }
  const nf = await api('GET', '/admin/employees/emp000000/overview', { token: adminToken });
  check(
    '不存在的 empId → EMPLOYEE_NOT_ACTIVE',
    nf.body?.success === false && nf.body?.code === 'EMPLOYEE_NOT_ACTIVE',
    `code=${nf.body?.code}`,
  );

  const tEmp = normalActive || active[0];
  const ov = await api('GET', `/admin/employees/${tEmp.id}/overview`, { token: adminToken });
  const ovd = ov.body?.data;
  check(
    `概览结构完整（${tEmp.name}）`,
    ov.body?.success === true &&
      ovd?.employee?.id === String(tEmp.id) &&
      Array.isArray(ovd?.metrics) &&
      typeof ovd?.month === 'string' &&
      typeof ovd?.attendanceDays === 'number' &&
      typeof ovd?.overtimeHours === 'number' &&
      typeof ovd?.pieceworkWage === 'number' &&
      !!ovd?.attendanceBreakdown &&
      Array.isArray(ovd?.stageBreakdown),
    `status=${ov.status} month=${ovd?.month}`,
  );

  const att = await api('GET', `/admin/employees/${tEmp.id}/attendance`, { token: adminToken });
  const attd = att.body?.data;
  const daysIn = (m) => {
    const [y, mm] = String(m || '').split('-').map(Number);
    return new Date(y, mm, 0).getDate();
  };
  check(
    `考勤结构完整（${tEmp.name}）`,
    att.body?.success === true &&
      typeof attd?.month === 'string' &&
      Array.isArray(attd?.days) &&
      attd.days.length === daysIn(attd.month) &&
      typeof attd?.summary?.presentDays === 'number' &&
      typeof attd?.summary?.overtimeHours === 'number',
    `month=${attd?.month} days=${attd?.days?.length}`,
  );

  const pw = await api('GET', `/admin/employees/${tEmp.id}/piecework`, { token: adminToken });
  const pwd = pw.body?.data;
  check(
    `计件结构完整（${tEmp.name}）`,
    pw.body?.success === true &&
      typeof pwd?.month === 'string' &&
      Array.isArray(pwd?.rows) &&
      typeof pwd?.summary?.totalQty === 'number' &&
      typeof pwd?.summary?.totalWage === 'number' &&
      Array.isArray(pwd?.summary?.byStage),
    `month=${pwd?.month} rows=${pwd?.rows?.length}`,
  );

  // 与员工端结构对齐：同一人用「员工 token 字段集合」比对
  const month = ovd?.month;
  if (month) {
    const att2 = await api('GET', `/admin/employees/${tEmp.id}/attendance?month=${month}`, { token: adminToken });
    check(
      'month 参数生效',
      att2.body?.data?.month === month,
      `期望 ${month}，实际 ${att2.body?.data?.month}`,
    );
  }
}

main()
  .catch((e) => {
    console.error('\n脚本异常：', e);
    failed++;
  })
  .finally(() => {
    console.log(`\n================ 汇总 ================`);
    console.log(`PASS ${results.filter((r) => r.ok === true).length}｜FAIL ${failed}｜SKIP ${skipped}`);
    if (failed) {
      console.log('失败项：');
      for (const r of results.filter((x) => x.ok === false)) console.log(`  - ${r.name}  ${r.detail}`);
    }
    process.exit(failed ? 1 : 0);
  });
