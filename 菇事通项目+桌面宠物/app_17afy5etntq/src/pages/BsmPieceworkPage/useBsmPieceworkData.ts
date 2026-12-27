/**
 * 双孢菇产能数据 · 页面级数据 Hook
 *
 * 把 5 个页签共用的状态收敛到一处：参数 / 每日采收 / 组别 / 入库 / 手工列 / 列显隐。
 * 页面挂载时一次性从存储层读入，页签之间只做派生计算（切页签不重读、不丢状态）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppData } from '@/components/Layout';
import {
  bsmHarvestRecordId,
  bsmWageManualId,
  DEFAULT_BSM_PIECEWORK_PARAMS,
  parseBsmGroupFromDepartment,
  type IBsmHarvestRecord,
  type IBsmNewHireOverride,
  type IBsmNewHirePolicySettings,
  type IBsmPieceworkParams,
  type IBsmWageManual,
  type IBsmWarehouseMonth,
  type IBsmWorkerMeta,
} from '@/data/bsmPiecework';
import type { IAttendanceRecord, IEmployee } from '@/data/personnel';
import {
  monthRange,
  resolveBsmRowScope,
  toYmd,
  type BsmRowScope,
} from '@/services/bsmPieceworkCalc';
import {
  flushBsmHarvestRecords,
  loadBsmColVisibility,
  loadBsmHarvestRecords,
  loadBsmMonthOverride,
  loadBsmNewHireOverrides,
  loadBsmNewHirePolicy,
  loadBsmParams,
  loadBsmWageManual,
  loadBsmWarehouseMonths,
  loadBsmWorkerMeta,
  saveBsmColVisibility,
  saveBsmMonthOverride,
  saveBsmNewHireOverrides,
  saveBsmNewHirePolicy,
  saveBsmParams,
  saveBsmWageManual,
  saveBsmWarehouseMonths,
  saveBsmWorkerMeta,
  scheduleBsmHarvestSave,
} from '@/services/bsmPieceworkStore';

/** 当月在职（入职 ≤ 月末 且 未在月初前离职）—— 双孢菇产能数据的行范围 */
export function isBsmActiveInMonth(emp: IEmployee, month: string): boolean {
  const { start, end } = monthRange(month);
  if (!start) return true;
  const hire = toYmd(emp.hireDate);
  if (hire && hire > end) return false;
  const resign = toYmd(emp.resignationDate || emp.absenceDate || '');
  if (resign && resign <= start) return false;
  return true;
}

/** 列表行：员工 + 行范围（active 在职 / resigned 当月离职 / history 之前的离职但有当月记录） */
export interface IBsmWorkerRow {
  emp: IEmployee;
  scope: BsmRowScope;
}

export interface IBsmPieceworkDataApi {
  month: string;
  setMonth: (month: string) => void;

  params: IBsmPieceworkParams;
  updateParams: (next: IBsmPieceworkParams) => void;
  resetParams: () => void;

  records: IBsmHarvestRecord[];
  recordsLoaded: boolean;
  /** 设置某人某天的品种产量（空对象 = 删除该天记录） */
  setDayQuantities: (date: string, employeeId: string, quantities: Record<string, number>) => void;
  /** 清空某天全部记录（返回被清除的条数） */
  clearDay: (date: string) => number;
  /** 把 fromDate 的记录复制到 toDate（返回复制的条数） */
  copyDay: (fromDate: string, toDate: string) => number;
  /** 合并导入（同主键覆盖） */
  mergeRecords: (incoming: IBsmHarvestRecord[]) => void;

  workerMeta: Record<string, IBsmWorkerMeta>;
  setGroupNo: (employeeId: string, groupNo: string) => void;
  /**
   * 组别（employeeId → 组别）：
   * 优先取「人员信息 › 子部门」（department 冒号后的部分），没有子部门时才回退手工组别。
   * 页面展示与排序一律读这张表，不要直接读 workerMeta。
   */
  groupByEmployee: Record<string, string>;

  warehouseMonths: Record<string, IBsmWarehouseMonth>;
  setWarehouseMonth: (month: string, data: IBsmWarehouseMonth) => void;

  monthOverride: Record<string, number>;
  setMonthOverride: (month: string, tons: number | null) => void;

  wageManual: Record<string, IBsmWageManual>;
  setWageManualField: (month: string, employeeId: string, patch: Partial<IBsmWageManual>) => void;

  /** 新人政策设置（一期/二期天数；与工资表 E/F、H/K、出勤明细、阶段徽标、政策名单联动） */
  newHirePolicy: IBsmNewHirePolicySettings;
  updateNewHirePolicy: (next: IBsmNewHirePolicySettings) => void;
  /** 按人手动修正（转正状态 / 政策内状态；'auto' = 跟随自动） */
  newHireOverrides: Record<string, IBsmNewHireOverride>;
  setNewHireOverride: (employeeId: string, patch: Partial<IBsmNewHireOverride>) => void;

  colVisibility: Record<string, boolean>;
  setColVisible: (key: string, visible: boolean) => void;

  /**
   * 工资 / 出勤页行集：在职在前（组别 → 姓名升序），当月离职在后（离职日期降序）。
   * 不含「之前的离职」人员（历史离职者不参与当月工资与出勤）。
   */
  employees: IEmployee[];
  /**
   * 每日采收行集：在职（升序）→ 当月离职（名字标红）→ 之前的离职
   * （仅当月有采收记录时出现，只读，用于查询历史采收数据）。
   */
  workerRows: IBsmWorkerRow[];
  /** employeeId → 行范围（active 在职 / resigned 当月离职 / history 之前的离职） */
  scopeByEmployee: Record<string, BsmRowScope>;
  attendance: IAttendanceRecord[];
}

export function useBsmPieceworkData(): IBsmPieceworkDataApi {
  const { bsmEmployees, bsmAttendanceRecords } = useAppData();

  const [month, setMonthState] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });

  const [params, setParamsState] = useState<IBsmPieceworkParams>(() => loadBsmParams());
  const [records, setRecordsState] = useState<IBsmHarvestRecord[]>([]);
  const [recordsLoaded, setRecordsLoaded] = useState(false);
  const recordsRef = useRef<IBsmHarvestRecord[]>([]);
  recordsRef.current = records;

  const [workerMeta, setWorkerMetaState] = useState<Record<string, IBsmWorkerMeta>>(() => loadBsmWorkerMeta());
  const [warehouseMonths, setWarehouseMonthsState] = useState<Record<string, IBsmWarehouseMonth>>(() => loadBsmWarehouseMonths());
  const [monthOverride, setMonthOverrideState] = useState<Record<string, number>>(() => loadBsmMonthOverride());
  const [wageManual, setWageManualState] = useState<Record<string, IBsmWageManual>>(() => loadBsmWageManual());
  const [colVisibility, setColVisibilityState] = useState<Record<string, boolean>>(() => loadBsmColVisibility());
  const [newHirePolicy, setNewHirePolicyState] = useState<IBsmNewHirePolicySettings>(() => loadBsmNewHirePolicy());
  const [newHireOverrides, setNewHireOverridesState] = useState<Record<string, IBsmNewHireOverride>>(() =>
    loadBsmNewHireOverrides(),
  );

  // 每日采收记录在 IndexedDB：异步读入；卸载前 flush 未落盘改动
  useEffect(() => {
    let alive = true;
    void loadBsmHarvestRecords().then((list) => {
      if (!alive) return;
      setRecordsState(list);
      setRecordsLoaded(true);
    });
    return () => {
      alive = false;
      flushBsmHarvestRecords();
    };
  }, []);

  const setMonth = useCallback((next: string) => {
    flushBsmHarvestRecords();
    setMonthState(next);
  }, []);

  const updateParams = useCallback((next: IBsmPieceworkParams) => {
    setParamsState(next);
    saveBsmParams(next);
  }, []);

  const resetParams = useCallback(() => {
    const next = { ...DEFAULT_BSM_PIECEWORK_PARAMS };
    setParamsState(next);
    saveBsmParams(next);
  }, []);

  /** 写入新记录数组：同步 state + 防抖落盘 */
  const commitRecords = useCallback((next: IBsmHarvestRecord[]) => {
    setRecordsState(next);
    scheduleBsmHarvestSave(next);
  }, []);

  const setDayQuantities = useCallback(
    (date: string, employeeId: string, quantities: Record<string, number>) => {
      const id = bsmHarvestRecordId(employeeId, date);
      const cleaned: Record<string, number> = {};
      for (const [rateId, kg] of Object.entries(quantities || {})) {
        const n = Number(kg);
        if (Number.isFinite(n) && n > 0) cleaned[rateId] = n;
      }
      const list = recordsRef.current;
      const idx = list.findIndex((r) => r.id === id);
      if (Object.keys(cleaned).length === 0) {
        if (idx < 0) return;
        const next = list.slice();
        next.splice(idx, 1);
        commitRecords(next);
        return;
      }
      if (idx >= 0) {
        const next = list.slice();
        next[idx] = { ...list[idx], quantities: cleaned };
        commitRecords(next);
      } else {
        commitRecords([...list, { id, employeeId, date, quantities: cleaned }]);
      }
    },
    [commitRecords],
  );

  const clearDay = useCallback(
    (date: string) => {
      const list = recordsRef.current;
      const kept = list.filter((r) => r.date !== date);
      const removed = list.length - kept.length;
      if (removed > 0) commitRecords(kept);
      return removed;
    },
    [commitRecords],
  );

  const copyDay = useCallback(
    (fromDate: string, toDate: string) => {
      if (!fromDate || !toDate || fromDate === toDate) return 0;
      const list = recordsRef.current;
      const source = list.filter((r) => r.date === fromDate);
      if (source.length === 0) return 0;
      const existing = new Set(list.filter((r) => r.date === toDate).map((r) => r.id));
      const copied: IBsmHarvestRecord[] = [];
      for (const r of source) {
        const id = bsmHarvestRecordId(r.employeeId, toDate);
        if (existing.has(id)) continue;
        copied.push({ id, employeeId: r.employeeId, date: toDate, quantities: { ...r.quantities } });
      }
      if (copied.length === 0) return 0;
      commitRecords([...list, ...copied]);
      return copied.length;
    },
    [commitRecords],
  );

  const mergeRecords = useCallback(
    (incoming: IBsmHarvestRecord[]) => {
      if (!incoming || incoming.length === 0) return;
      const map = new Map<string, IBsmHarvestRecord>();
      for (const r of recordsRef.current) map.set(r.id, r);
      for (const r of incoming) map.set(r.id, r);
      commitRecords([...map.values()]);
    },
    [commitRecords],
  );

  const setGroupNo = useCallback((employeeId: string, groupNo: string) => {
    setWorkerMetaState((prev) => {
      const next = { ...prev };
      const trimmed = groupNo.trim();
      if (!trimmed) delete next[employeeId];
      else next[employeeId] = { ...(prev[employeeId] || {}), groupNo: trimmed };
      saveBsmWorkerMeta(next);
      return next;
    });
  }, []);

  const setWarehouseMonth = useCallback((m: string, data: IBsmWarehouseMonth) => {
    setWarehouseMonthsState((prev) => {
      const next = { ...prev, [m]: data };
      saveBsmWarehouseMonths(next);
      return next;
    });
  }, []);

  const setMonthOverride = useCallback((m: string, tons: number | null) => {
    setMonthOverrideState((prev) => {
      const next = { ...prev };
      if (tons === null || !Number.isFinite(tons)) delete next[m];
      else next[m] = tons;
      saveBsmMonthOverride(next);
      return next;
    });
  }, []);

  const setWageManualField = useCallback(
    (m: string, employeeId: string, patch: Partial<IBsmWageManual>) => {
      setWageManualState((prev) => {
        const key = bsmWageManualId(m, employeeId);
        const merged: IBsmWageManual = { ...(prev[key] || {}), ...patch };
        const next = { ...prev, [key]: merged };
        saveBsmWageManual(next);
        return next;
      });
    },
    [],
  );

  const setColVisible = useCallback((key: string, visible: boolean) => {
    setColVisibilityState((prev) => {
      const next = { ...prev, [key]: visible };
      saveBsmColVisibility(next);
      return next;
    });
  }, []);

  const updateNewHirePolicy = useCallback((next: IBsmNewHirePolicySettings) => {
    setNewHirePolicyState(next);
    saveBsmNewHirePolicy(next);
  }, []);

  /** 按人修正：'auto' = 跟随自动（不落库）；两项都回到 auto 时删除整条 */
  const setNewHireOverride = useCallback((employeeId: string, patch: Partial<IBsmNewHireOverride>) => {
    setNewHireOverridesState((prev) => {
      const cur: IBsmNewHireOverride = { ...(prev[employeeId] || {}), ...patch };
      if (cur.regularized === 'auto') delete cur.regularized;
      if (cur.inPolicy === 'auto') delete cur.inPolicy;
      const next = { ...prev };
      if (!cur.regularized && !cur.inPolicy) delete next[employeeId];
      else next[employeeId] = cur;
      saveBsmNewHireOverrides(next);
      return next;
    });
  }, []);

  /**
   * 组别：优先「人员信息 › 子部门」（如「双孢菇生产部：101」→ 101），
   * 没有子部门时才用「参数与班组」里的手工组别兜底。
   */
  const groupByEmployee = useMemo(() => {
    const map: Record<string, string> = {};
    for (const e of bsmEmployees || []) {
      const fromDept = parseBsmGroupFromDepartment(e.department);
      const manual = (workerMeta[e.id]?.groupNo || '').trim();
      const g = fromDept || manual;
      if (g) map[e.id] = g;
    }
    return map;
  }, [bsmEmployees, workerMeta]);

  /**
   * 行范围与排序（2026-12-27 人工核查反馈）：
   *   - 在职（active）在前，按「默认排序」（组别 → 姓名 升序）；
   *   - 当月离职（resigned）随后，同样按默认排序（每日采收页名字标红）；
   *   - 之前的离职（history）：仅当月有采收记录时出现，用于查询历史采收数据（每日采收页只读）。
   * 工资 / 出勤页只取 active + resigned（history 不参与当月工资）。
   */
  const workerRows = useMemo<IBsmWorkerRow[]>(() => {
    const recordedIds = new Set<string>();
    for (const r of records) {
      if (r.date && r.date.startsWith(month)) recordedIds.add(r.employeeId);
    }
    const active: IEmployee[] = [];
    const resigned: IEmployee[] = [];
    const history: IEmployee[] = [];
    for (const emp of bsmEmployees || []) {
      const scope = resolveBsmRowScope(emp, month, recordedIds.has(emp.id));
      if (!scope) continue;
      if (scope === 'active') active.push(emp);
      else if (scope === 'resigned') resigned.push(emp);
      else history.push(emp);
    }
    const byGroupThenName = (a: IEmployee, b: IEmployee) => {
      const ga = groupByEmployee[a.id] || '';
      const gb = groupByEmployee[b.id] || '';
      if (ga !== gb) return ga.localeCompare(gb, 'zh-Hans-CN', { numeric: true });
      return a.name.localeCompare(b.name, 'zh-Hans-CN');
    };
    // 在职块与离职块都用「默认排序」（组别 → 姓名），离职块整体排在在职块之后（图2 反馈）
    active.sort(byGroupThenName);
    resigned.sort(byGroupThenName);
    history.sort(byGroupThenName);
    return [
      ...active.map((emp) => ({ emp, scope: 'active' as const })),
      ...resigned.map((emp) => ({ emp, scope: 'resigned' as const })),
      ...history.map((emp) => ({ emp, scope: 'history' as const })),
    ];
  }, [bsmEmployees, month, records, groupByEmployee]);

  const scopeByEmployee = useMemo(() => {
    const map: Record<string, BsmRowScope> = {};
    for (const row of workerRows) map[row.emp.id] = row.scope;
    return map;
  }, [workerRows]);

  /** 工资 / 出勤行集：在职 + 当月离职（不含 history） */
  const employees = useMemo(
    () => workerRows.filter((r) => r.scope !== 'history').map((r) => r.emp),
    [workerRows],
  );

  return {
    month,
    setMonth,
    params,
    updateParams,
    resetParams,
    records,
    recordsLoaded,
    setDayQuantities,
    clearDay,
    copyDay,
    mergeRecords,
    workerMeta,
    setGroupNo,
    groupByEmployee,
    warehouseMonths,
    setWarehouseMonth,
    monthOverride,
    setMonthOverride,
    wageManual,
    setWageManualField,
    newHirePolicy,
    updateNewHirePolicy,
    newHireOverrides,
    setNewHireOverride,
    colVisibility,
    setColVisible,
    employees,
    workerRows,
    scopeByEmployee,
    attendance: bsmAttendanceRecords || [],
  };
}
