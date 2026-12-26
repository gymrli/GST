#!/usr/bin/env node
/**
 * 钉钉出勤接入验证脚本（2026-12-13）
 *
 * 目的：**不依赖客户端打包**，直接验证「钉钉接入是否成功、能否取到人员出勤列表」。
 * 输出：姓名 | 出勤状态（出勤 / 未打卡）| 打卡时间 | 所属钉钉部门
 *
 * 用法：
 *   node scripts/dingtalk-attendance-check.mjs
 *   node scripts/dingtalk-attendance-check.mjs --date 2026-12-12 --dept 生产部-鹿茸菇
 *   node scripts/dingtalk-attendance-check.mjs --start 07:00 --end 08:00
 *
 * 说明：
 *   - 密钥从 electron/secrets.ts 读取（单一来源，不在本脚本里再写一份字面量）；
 *     也可用环境变量 DINGTALK_CLIENT_ID / DINGTALK_CLIENT_SECRET 覆盖。
 *   - 走 **undici fetch**（Node 内置），不要用 Node 的 https 模块：
 *     实测 https 模块请求 oapi.dingtalk.com/topapi/* 必现 tengine HTTP 500。
 *   - 权限不足时会明确打印缺失的 scope 与申请链接。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

/* ---------------- 参数 ---------------- */
function parseArgs(argv) {
  const args = { date: today(), dept: '生产部-鹿茸菇', start: '07:00:00', end: '08:00:00' };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--date') args.date = argv[++i];
    else if (a === '--dept') args.dept = argv[++i];
    else if (a === '--start') args.start = argv[++i];
    else if (a === '--end') args.end = argv[++i];
    else if (a === '--help' || a === '-h') args.help = true;
  }
  return args;
}
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/* ---------------- 凭据 ---------------- */
function loadCredentials() {
  const envId = process.env.DINGTALK_CLIENT_ID;
  const envSecret = process.env.DINGTALK_CLIENT_SECRET;
  if (envId && envSecret) return { clientId: envId, clientSecret: envSecret };
  const secretsPath = path.join(ROOT, 'electron', 'secrets.ts');
  const src = fs.readFileSync(secretsPath, 'utf-8');
  const id = src.match(/DINGTALK_CLIENT_ID\s*=\s*'([^']+)'/)?.[1];
  const secret = src.match(/DINGTALK_CLIENT_SECRET\s*=\s*'([^']+)'/)?.[1];
  if (!id || !secret) throw new Error(`无法从 ${secretsPath} 读取钉钉凭据`);
  return { clientId: id, clientSecret: secret };
}

/* ---------------- 钉钉调用 ---------------- */
const OAPI = 'https://oapi.dingtalk.com';
let TOKEN = '';

async function call(api, body) {
  const url = `${OAPI}/${api}?access_token=${encodeURIComponent(TOKEN)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch {
    throw new Error(`${api} 返回非 JSON（HTTP ${res.status}）：${text.slice(0, 200)}`);
  }
  if (json.errcode !== 0) {
    const err = new Error(
      `${api} 失败 errcode=${json.errcode} sub_code=${json.sub_code ?? '-'} : ${json.sub_msg || json.errmsg}`,
    );
    err.raw = json;
    throw err;
  }
  return json;
}

/** 递归拉全部部门（topapi/v2/department/listsub） */
async function listAllDepartments(rootId = 1) {
  const all = [];
  const visited = new Set();
  const queue = [String(rootId)];
  while (queue.length) {
    const id = queue.shift();
    if (visited.has(id)) continue;
    visited.add(id);
    const sub = await call('topapi/v2/department/listsub', { dept_id: Number(id) });
    // ⚠️ listsub 的 result 实际是**数组**（每项含 dept_id / name / parent_id），
    //    少数环境才返回 { dept_id_list }。两种形态都要兼容。
    const raw = sub?.result;
    let list = [];
    if (Array.isArray(raw)) {
      list = raw;
    } else if (raw && typeof raw === 'object') {
      const ids = raw.dept_id_list || [];
      if (!ids.length) continue;
      const batch = await call('topapi/v2/department/batchget', { dept_id_list: ids });
      list = batch?.result?.list || [];
    }
    for (const r of list) {
      const dept = {
        id: String(r.dept_id ?? ''),
        name: String(r.name ?? ''),
        parent_id: String(r.parent_id ?? '0'),
      };
      all.push(dept);
      if (dept.id) queue.push(dept.id);
    }
  }
  return all;
}

/** 拉部门成员（topapi/v2/user/list） */
async function listDeptUsers(deptId) {
  const users = [];
  let cursor = 0;
  let hasMore = true;
  while (hasMore) {
    const res = await call('topapi/v2/user/list', { dept_id: Number(deptId), cursor, size: 50 });
    const list = res?.result?.list || [];
    for (const u of list) {
      users.push({ userid: String(u.userid ?? ''), name: String(u.name ?? '') });
    }
    hasMore = !!res?.result?.has_more;
    cursor = res?.result?.next_cursor ?? cursor + 1;
  }
  return users;
}

/** 拉打卡详情（attendance/listRecord），每批 50 人 */
async function listPunchRecords(userIds, workDate) {
  const map = new Map();
  for (let i = 0; i < userIds.length; i += 50) {
    const chunk = userIds.slice(i, i + 50);
    let offset = 0;
    for (let page = 0; page < 40; page++) {
      const res = await call('attendance/listRecord', {
        userIds: chunk,
        checkDateFrom: `${workDate} 00:00:00`,
        checkDateTo: `${workDate} 23:59:59`,
        offset,
        limit: 50,
      });
      const rows = res?.recordresult || [];
      for (const row of rows) {
        const uid = String(row.userId ?? row.userid ?? '');
        if (!uid) continue;
        const t = extractPunchTime(row);
        if (!t) continue;
        const arr = map.get(uid) || [];
        if (!arr.includes(t)) arr.push(t);
        map.set(uid, arr);
      }
      if (rows.length < 50) break;
      offset += 50;
    }
  }
  return map;
}

/**
 * 取打卡时刻：**userCheckTime 才是时间**（毫秒时间戳）；
 * timeResult 是打卡结果枚举（Normal/Late/NotSigned…），不是时间。
 */
function extractPunchTime(row) {
  const ts = row.userCheckTime ?? row.user_check_time;
  if (ts !== undefined && ts !== null && ts !== '') {
    const n = Number(ts);
    if (Number.isFinite(n) && n > 0) {
      const d = new Date(n);
      if (!Number.isNaN(d.getTime())) {
        const p = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Shanghai', hour12: false,
          hour: '2-digit', minute: '2-digit', second: '2-digit',
        }).formatToParts(d);
        const get = (t) => p.find((x) => x.type === t)?.value ?? '00';
        return `${get('hour') === '24' ? '00' : get('hour')}:${get('minute')}:${get('second')}`;
      }
    }
  }
  const m = String(row.timeResult ?? '').match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (m) return `${String(m[1]).padStart(2, '0')}:${m[2]}:${m[3] || '00'}`;
  return null;
}

const toSec = (t) => {
  const m = String(t).match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0) : 0;
};

const normalize = (s) => String(s || '')
  .replace(/[\s　]/g, '')
  .replace(/[\-\u2010-\u2015\u2212]/g, '')
  .replace(/[_\u00b7\u2022\u3001:：]/g, '');

function pickDept(depts, wanted) {
  const w = normalize(wanted);
  return (
    depts.find((d) => d.name === wanted)
    || depts.find((d) => normalize(d.name) === w)
    || depts.filter((d) => normalize(d.name).includes(w) || w.includes(normalize(d.name)))
      .sort((a, b) => normalize(a.name).length - normalize(b.name).length)[0]
  );
}

/* ---------------- 主流程 ---------------- */
async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log('用法: node scripts/dingtalk-attendance-check.mjs [--date yyyy-MM-dd] [--dept 部门名] [--start HH:mm:ss] [--end HH:mm:ss]');
    return;
  }

  const { clientId, clientSecret } = loadCredentials();
  console.log(`AppKey : ${clientId}`);
  console.log(`日期   : ${args.date}`);
  console.log(`部门   : ${args.dept}`);
  console.log(`打卡窗 : ${args.start} ~ ${args.end}（闭开区间）\n`);

  // 1) access_token
  const tk = await (await fetch(
    `${OAPI}/gettoken?appkey=${encodeURIComponent(clientId)}&appsecret=${encodeURIComponent(clientSecret)}`,
  )).json();
  if (tk.errcode !== 0 || !tk.access_token) {
    console.error(`❌ 获取 access_token 失败：errcode=${tk.errcode} ${tk.errmsg}`);
    process.exit(1);
  }
  TOKEN = tk.access_token;
  console.log('✅ access_token 获取成功\n');

  try {
    // 2) 部门树
    const depts = await listAllDepartments(1);
    console.log(`✅ 部门列表：${depts.length} 个`);

    const target = pickDept(depts, args.dept);
    if (!target) {
      console.error(`❌ 找不到部门「${args.dept}」，钉钉现有部门：`);
      depts.forEach((d) => console.log(`   - ${d.name} (id=${d.id})`));
      process.exit(1);
    }
    console.log(`✅ 命中部门：${target.name} (id=${target.id})`);

    // 3) 目标部门 + 下级部门
    const children = new Map();
    for (const d of depts) {
      const arr = children.get(d.parent_id) || [];
      arr.push(d);
      children.set(d.parent_id, arr);
    }
    const scope = [target];
    const queue = [target.id];
    const seen = new Set([target.id]);
    while (queue.length) {
      const cur = queue.shift();
      for (const c of children.get(cur) || []) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        scope.push(c);
        queue.push(c.id);
      }
    }
    console.log(`✅ 统计范围：${scope.map((d) => d.name).join('、')}\n`);

    // 4) 人员
    const people = new Map();
    for (const d of scope) {
      const users = await listDeptUsers(d.id);
      for (const u of users) {
        if (!u.userid || people.has(u.userid)) continue;
        people.set(u.userid, { userid: u.userid, name: u.name, deptName: d.name });
      }
    }
    console.log(`✅ 部门人员：${people.size} 人`);

    // 5) 打卡
    const punchMap = await listPunchRecords(Array.from(people.keys()), args.date);
    const startSec = toSec(args.start);
    const endSec = toSec(args.end);

    const rows = Array.from(people.values()).map((p) => {
      const times = (punchMap.get(p.userid) || []).sort();
      const present = times.some((t) => {
        const s = toSec(t);
        return s >= startSec && s < endSec;
      });
      return { ...p, present, punchTimes: times };
    });
    rows.sort((a, b) => a.deptName.localeCompare(b.deptName) || a.name.localeCompare(b.name, 'zh-CN'));

    // 6) 输出
    console.log('\n================ 出勤列表 ================');
    console.log('姓名\t\t出勤状态\t打卡时间\t\t\t钉钉部门');
    for (const r of rows) {
      const status = r.present ? '出勤' : '未打卡';
      console.log(
        `${r.name}\t\t${status}\t${r.punchTimes.join('、') || '-'}\t\t\t${r.deptName}`,
      );
    }
    const presentCount = rows.filter((r) => r.present).length;
    console.log('===========================================');
    console.log(`共 ${rows.length} 人，判定出勤 ${presentCount} 人，未打卡 ${rows.length - presentCount} 人`);
    console.log('\n（请人工复核后，在客户端「文字识别录入考勤」里用该名单确认录入考勤表）');
  } catch (e) {
    console.error(`\n❌ 调用失败：${e.message}`);
    const msg = e.raw?.sub_msg || e.raw?.errmsg || '';
    const m = String(msg).match(/https:\/\/open-dev\.dingtalk\.com\/[^\s，,、"']+/g);
    if (m) {
      console.error('\n请在钉钉开发者后台为该应用开通以下权限（用应用所属企业的管理员账号登录）：');
      m.forEach((u) => console.error(`   ${u}`));
    }
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
