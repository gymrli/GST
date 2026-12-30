import { AttStatus, EXCLUDED_FROM_PIECE_QTY, type Employee } from '@mogu/shared';
import { BusinessDataService, metricsOfRecord, pieceworkDate, round2 } from '../data/business-data.service';
import { currentDate, daysInMonth, pad2 } from '../common/date';

/**
 * 只读视图构造器
 * ------------------------------------------------------------------
 * 员工端（/api/overview、/api/attendance、/api/piecework）与
 * 管理员端（/api/admin/employees/:empId/...）返回结构必须 **完全一致**，
 * 因此把三个响应体的构造逻辑抽到这里，两侧只负责「确定主体是谁」。
 * 改动前请确认两端契约同步。
 */

/** 查询主体：谁的概览 / 考勤 / 计件 */
export interface Subject {
  empId: string;
  name: string;
  /** 展示用部门（员工端取 token 里的部门，管理员端取快照部门） */
  dept: string;
}

/** 首页概览（对应 GET /api/overview） */
export function buildOverview(data: BusinessDataService, s: Subject, m: string) {
  const emp = data.getEmployeeById(s.empId);
  const stats = data.monthStats(s.name, s.empId, m);
  const { anchorDate, metrics } = data.stageMetricsOfEmployee(s.name);

  return {
    serverTime: new Date().toISOString(),
    /** 当前内存索引对应的考勤快照上传时间（UTC ISO）；前端可展示为「数据截止」 */
    snapshotAt: data.getSnapshotTime('attendance'),
    latestProductionDate: anchorDate || data.getLatestProductionDate(),
    employee: {
      id: s.empId,
      name: s.name,
      department: s.dept,
      position: String(emp?.position || ''),
      /** 2026-12-15：管理员查询离职人员历史数据时，前端据此显示「已离职 · 日期」徽标 */
      resigned: data.isResigned(emp),
      resignationDate: String(emp?.resignationDate || '').trim(),
    },
    metrics,
    month: m,
    attendanceDays: stats.attendanceDays,
    overtimeHours: stats.overtimeHours,
    pieceworkWage: stats.pieceworkWage,
    pieceworkQty: stats.pieceworkQty,
    pieceworkUnit: stats.pieceworkUnit,
    attendanceBreakdown: stats.attendanceBreakdown,
    stageBreakdown: stats.stageBreakdown,
  };
}

/** 考勤整月（对应 GET /api/attendance） */
export function buildAttendanceMonth(data: BusinessDataService, empId: string, m: string) {
  const recs = data.attendanceMonth(empId, m);
  const today = currentDate();
  const total = daysInMonth(m);

  const days: Array<{
    date: string;
    status: AttStatus;
    overtimeHours: number;
    hasRecord: boolean;
    isFuture: boolean;
  }> = [];
  const summary = { full: 0, half: 0, rest: 0, leave: 0, absent: 0, presentDays: 0, overtimeHours: 0 };

  for (let d = 1; d <= total; d++) {
    const date = `${m}-${pad2(d)}`;
    const r = recs.get(date);
    const status: AttStatus = (r?.status || 'absent') as AttStatus;
    const ot = Number(r?.ot || 0);

    days.push({
      date,
      status,
      overtimeHours: ot,
      hasRecord: !!r,
      isFuture: date > today,
    });

    if (r) {
      summary[status] = (summary[status] || 0) + 1;
      if (status === 'full' || status === 'half') summary.presentDays++;
      summary.overtimeHours = Math.round((summary.overtimeHours + ot) * 100) / 100;
    }
  }

  return { month: m, snapshotAt: data.getSnapshotTime('attendance'), fullAttendDays: data.getFullAttendDays(m), days, summary };
}

/** 计件整月（对应 GET /api/piecework） */
export function buildPieceworkMonth(data: BusinessDataService, name: string, m: string) {
  const recs = data.pieceworkOfMonth(name, m);

  type Agg = {
    date: string;
    stageKey: string;
    label: string;
    unit: string;
    myQty: number;
    myWage: number;
    /** 采收用：当天所在小组 + 岗位，用于只取本组的组产量与人数 */
    groupId: string;
    harvestPart?: string;
  };
  const agg = new Map<string, Agg>();

  for (const r of recs) {
    const date = pieceworkDate(r);
    if (!date) continue;
    const groupId = String((r as any)?.groupId || '');
    for (const q of metricsOfRecord(r, data.getCustomZoneLabels())) {
      const key = `${date}|${q.key}`;
      const cur =
        agg.get(key) ||
        ({
          date,
          stageKey: q.key,
          label: q.label,
          unit: q.unit,
          myQty: 0,
          myWage: 0,
          groupId,
          harvestPart: q.harvestPart,
        } as Agg);
      if (!cur.groupId) cur.groupId = groupId;
      cur.myQty += q.qty;
      cur.myWage += q.wage;
      agg.set(key, cur);
    }
  }

  const rows = [...agg.values()]
    .map((v) => {
      /* 采收只取本人所在小组；其他阶段取当日该阶段的共享产量与计件人数 */
      const g = v.harvestPart
        ? data.groupOfHarvest(v.date, v.groupId, v.harvestPart)
        : data.groupOfDayStage(v.date, v.stageKey);
      return {
        date: v.date,
        stageKey: v.stageKey,
        label: v.label,
        unit: v.unit,
        myQty: round2(v.myQty),
        myWage: round2(v.myWage),
        groupQty: g.qty,
        groupPeople: g.people,
        groupId: v.groupId || undefined,
      };
    })
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.stageKey.localeCompare(b.stageKey)));

  /* ---- 汇总 ---- */
  const byStageMap = new Map<string, { label: string; unit: string; qty: number; wage: number }>();
  const unitQty = new Map<string, number>();
  let totalWage = 0;

  for (const r of rows) {
    totalWage += r.myWage;
    const s = byStageMap.get(r.stageKey) || {
      label: r.label,
      unit: r.unit,
      qty: 0,
      wage: 0,
    };
    s.qty += r.myQty;
    s.wage += r.myWage;
    s.unit = s.unit || r.unit;
    byStageMap.set(r.stageKey, s);

    if (!EXCLUDED_FROM_PIECE_QTY.includes(r.stageKey) && r.unit) {
      unitQty.set(r.unit, (unitQty.get(r.unit) || 0) + r.myQty);
    }
  }

  let unit = '';
  let totalQty = 0;
  if (unitQty.size) {
    const top = [...unitQty.entries()].sort((a, b) => b[1] - a[1])[0];
    unit = top[0];
    totalQty = top[1];
  }

  const days = new Set(rows.map((r) => r.date)).size;

  return {
    month: m,
    snapshotAt: data.getSnapshotTime('piecework'),
    rows,
    summary: {
      totalQty: round2(totalQty),
      totalUnit: unit || 'kg',
      totalWage: round2(totalWage),
      days,
      byStage: [...byStageMap.entries()]
        .map(([stageKey, v]) => ({
          stageKey,
          label: v.label,
          unit: v.unit,
          qty: round2(v.qty),
          wage: round2(v.wage),
        }))
        .sort((a, b) => b.qty - a.qty),
    },
  };
}

/**
 * 员工紧急信息（2026-12-15 新增，仅管理岗可查）
 * ------------------------------------------------------------------
 * 字段与电脑端「一键复制紧急信息」完全一致：
 *   员工姓名 / 联系电话 / 身份证号码 / 紧急联系人 / 紧急联系电话
 * 未填写的字段统一返回空串（前端展示与复制时输出「—」）。
 */
export function buildEmergencyInfo(emp: Employee) {
  const pick = (v: unknown) => String(v == null ? '' : v).trim();
  return {
    employeeId: pick(emp.id),
    name: pick(emp.name),
    position: pick(emp.position),
    department: pick(emp.department),
    phone: pick(emp.phone),
    idCard: pick(emp.idCard),
    emergencyContact: pick(emp.emergencyContact),
    emergencyPhone: pick(emp.emergencyPhone),
  };
}

/**
 * 绩效考核扣除（2026-12-18 新增）
 * ------------------------------------------------------------------
 * 员工端 GET /api/deductions 与管理员端
 * GET /api/admin/employees/:empId/deductions 返回结构完全一致：
 *   { month, snapshotAt, total, entries: [{ date, amount, reason? }] }
 * 数据来自电脑端 `perf_deduction_records` 快照（按月份 + 姓名），
 * 因此主体必须是**员工姓名**（不是工号）。
 */
export function buildDeductions(data: BusinessDataService, s: Subject, m: string) {
  const r = data.perfDeductionOfMonth(s.name, m);
  return {
    month: m,
    snapshotAt: data.getPerfSnapshotTime(),
    total: r.total,
    entries: r.entries,
  };
}

/**
 * 额外加班小时及对应日期（2026-12-30 口径调整）
 * ------------------------------------------------------------------
 * 员工端 GET /api/overtime 与管理员端
 * GET /api/admin/employees/:empId/overtime 返回结构完全一致：
 *   { month, mode, source, snapshotAt, totalHours, days: [{ date, hours, note? }] }
 * 口径：
 *   - 核算方式=包月 → 智能考勤当天 overtimeHours > 0 的日期；
 *   - 核算方式=计件/混合 → 电脑端「总工资核算 → 非计件计时录入」的记录；
 *   - 未设置 → 暂按智能考勤，`mode` 原样返回供前端提示。
 */
export function buildOvertime(data: BusinessDataService, s: Subject, m: string) {
  const r = data.overtimeOfMonth(s.name, s.empId, m);
  return {
    month: m,
    mode: r.mode,
    source: r.source,
    snapshotAt: r.snapshotAt,
    totalHours: r.totalHours,
    days: r.days,
  };
}
