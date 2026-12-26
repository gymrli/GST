import {
  calcDailyWageRaw,
  calcDownMachineWageRaw,
  calcFrontRecordWageRaw,
  calcHardShareWageRaw,
  calcPositionModeWageRaw,
  getStageConfigByKey,
  isDownMachinePosition,
  isHardSharePosition,
  isMultiHeadcountPosition,
  isSamePositionCore,
  roundMoney2,
  type AnyStagePieceworkRecord,
  type IStagePieceworkRecord,
  type IPositionPrice,
  type StageKey,
  type StagePositionPrices,
  type WageCalcMode,
  type WageFormula,
} from '@/data/stagePiecework';

/**
 * 岗位名称「双向查补」（2026-12-15）
 *
 * 背景：阶段计件工资按「岗位名称」精确匹配「岗位/单价设置」里的单价。
 * 在设置中修改岗位名称后，当月历史记录里仍存着旧岗位名：
 *   - 表格的岗位下拉找不到该名称 → 只看到人名、岗位列空白；
 *   - 工资按岗位单价计算时取不到配置 → 工资算成 0。
 *
 * 双向查补口径：
 *   ① 改名方向（旧岗位名 → 新岗位名）：同一条岗位配置（id 相同）本次保存改了名称，
 *      历史记录中岗位名等于旧名的行直接改成新名；
 *   ② 人员方向（默认人员 → 岗位名）：记录岗位名为空、或不是当前生效岗位名时，
 *      按其姓名在「岗位配置 → 默认人员」名单中反查所属岗位，命中唯一岗位即补全岗位名。
 *
 * 补全后同步重算这些行的 dailyWage（单人/共享/一岗多人/下架机/小组行口径与阶段计件表一致）。
 */

export interface IPositionBackfillUpdate {
  recordId: string;
  stageKey: StageKey;
  name: string;
  year: number;
  month: number;
  day: number;
  oldPosition: string;
  newPosition: string;
  /** rename=岗位改名同步；default-worker=按岗位默认人员补全 */
  source: 'rename' | 'default-worker';
}

export interface IPositionBackfillSkip {
  recordId: string;
  stageKey: StageKey;
  name: string;
  year: number;
  month: number;
  day: number;
  oldPosition: string;
  /** ambiguous=命中多个岗位默认人员；unmatched=未命中任何岗位默认人员 */
  reason: 'ambiguous' | 'unmatched';
}

export interface IPositionBackfillPlan {
  updates: IPositionBackfillUpdate[];
  skipped: IPositionBackfillSkip[];
}

/** 从改名前/改名后的配置中识别「同一 id 改了名称」的映射：`${stageKey}::${oldName}` → newName */
export function detectPositionRenames(
  before: StagePositionPrices | undefined,
  after: StagePositionPrices | undefined,
): Map<string, string> {
  const map = new Map<string, string>();
  if (!before || !after) return map;
  const stageKeys = new Set<string>([...Object.keys(before), ...Object.keys(after)]);
  for (const stageKey of stageKeys) {
    const beforeList = (before as Record<string, IPositionPrice[] | undefined>)[stageKey] || [];
    const afterList = (after as Record<string, IPositionPrice[] | undefined>)[stageKey] || [];
    if (!Array.isArray(beforeList) || !Array.isArray(afterList)) continue;
    const beforeById = new Map(beforeList.map(p => [p.id, p]));
    for (const p of afterList) {
      const old = beforeById.get(p.id);
      if (!old) continue;
      const oldName = String(old.name || '').trim();
      const newName = String(p.name || '').trim();
      if (oldName && newName && oldName !== newName) {
        map.set(`${stageKey}::${oldName}`, newName);
      }
    }
  }
  return map;
}

/**
 * 生成查补计划（纯函数，不改入参）。
 *
 * @param params.year / params.month 只处理该月的记录
 * @param params.stageKey 可选，只处理该阶段；不传则处理全部阶段（鲜菇采收除外，其工资字段结构不同）
 * @param params.before 改名前配置（识别改名；手动查补可不传）
 * @param params.after 当前生效配置（新岗位名 / 默认人员名单）
 */
export function planPositionBackfill(params: {
  records: AnyStagePieceworkRecord[];
  year: number;
  month: number;
  after: StagePositionPrices;
  before?: StagePositionPrices;
  stageKey?: StageKey;
}): IPositionBackfillPlan {
  const { records, year, month, after, before, stageKey } = params;
  const updates: IPositionBackfillUpdate[] = [];
  const skipped: IPositionBackfillSkip[] = [];
  const renameMap = detectPositionRenames(before, after);
  const validNamesByStage = new Map<string, Set<string>>();

  const getStageList = (key: string): IPositionPrice[] => {
    const list = (after as Record<string, IPositionPrice[] | undefined>)[key];
    return Array.isArray(list) ? list : [];
  };
  const getValidNames = (key: string): Set<string> => {
    let set = validNamesByStage.get(key);
    if (!set) {
      set = new Set(getStageList(key).map(p => String(p.name || '').trim()).filter(Boolean));
      validNamesByStage.set(key, set);
    }
    return set;
  };

  for (const raw of records) {
    if (raw.stageKey === 'harvest') continue; // 鲜菇采收记录结构不同，不在本查补范围
    if (raw.year !== year || raw.month !== month) continue;
    if (stageKey && raw.stageKey !== stageKey) continue;
    const r = raw as IStagePieceworkRecord;
    const list = getStageList(r.stageKey);
    if (list.length === 0) continue;
    const validNames = getValidNames(r.stageKey);
    const oldPos = String(r.position || '').trim();
    // 岗位名有效 → 不需要补
    if (oldPos && validNames.has(oldPos)) continue;

    const baseInfo = {
      recordId: r.id,
      stageKey: r.stageKey,
      name: r.name,
      year: r.year,
      month: r.month,
      day: r.day,
      oldPosition: oldPos,
    };

    // ① 改名方向：旧岗位名 → 本次保存的新岗位名
    const renamed = oldPos ? renameMap.get(`${r.stageKey}::${oldPos}`) : undefined;
    if (renamed && validNames.has(renamed)) {
      updates.push({ ...baseInfo, newPosition: renamed, source: 'rename' });
      continue;
    }

    // ② 人员方向：按「岗位默认人员」名单匹配姓名
    const worker = String(r.name || '').trim();
    const candidates = worker
      ? list.filter(p => (p.defaultWorkers || []).some(w => String(w || '').trim() === worker))
      : [];
    if (candidates.length === 1) {
      const newPos = String(candidates[0].name || '').trim();
      if (newPos && newPos !== oldPos) {
        updates.push({ ...baseInfo, newPosition: newPos, source: 'default-worker' });
      }
      continue;
    }
    if (candidates.length > 1) {
      // 命中多个岗位的默认人员：若旧岗位名与其中一个核心词一致（如改名后的近似名）则取它，否则不猜
      const prefer = oldPos
        ? candidates.find(p => isSamePositionCore(p.name, oldPos))
        : undefined;
      if (prefer) {
        const newPos = String(prefer.name || '').trim();
        if (newPos && newPos !== oldPos) {
          updates.push({ ...baseInfo, newPosition: newPos, source: 'default-worker' });
        }
      } else {
        skipped.push({ ...baseInfo, reason: 'ambiguous' });
      }
      continue;
    }
    skipped.push({ ...baseInfo, reason: 'unmatched' });
  }

  return { updates, skipped };
}

/** 计算补全后行的日工资（与阶段计件表 recalc 口径一致） */
function calcPatchedRowWage(
  r: IStagePieceworkRecord,
  prices: StagePositionPrices,
  attend: Map<string, number>,
  wageCalcMode: WageCalcMode,
  wageFormula: WageFormula,
): number {
  if (r.isOnLeave) return 0;
  const posCfg = (prices[r.stageKey] || []).find(p => p.name === r.position);
  if (!posCfg) return 0;

  // 小组行：r.quantity 已是个人均分后的产量，直接按单价核算
  if (r.groupId) {
    return roundMoney2(calcDailyWageRaw(r.quantity, r.position, r.stageKey, prices, r.unit, r.unitPrice));
  }

  const k = `${r.stageKey}|${r.year}-${r.month}-${r.day}|${r.position}`;
  const attendCount = attend.get(k) || 0;

  if (isDownMachinePosition(r.position)) {
    return roundMoney2(calcDownMachineWageRaw({
      quantity: r.quantity,
      positionName: r.position,
      stageKey: r.stageKey,
      prices,
      recordUnit: r.unit,
      attendCount,
    }));
  }

  const section = getStageConfigByKey(r.stageKey).section;
  if (section === 'front') {
    return roundMoney2(calcFrontRecordWageRaw({
      quantity: r.quantity,
      positionName: r.position,
      stageKey: r.stageKey,
      prices,
      recordUnit: r.unit,
      attendCount,
      overridePrice: r.unitPrice,
    }));
  }

  if (wageCalcMode === 'position' && isMultiHeadcountPosition(posCfg)) {
    return roundMoney2(calcPositionModeWageRaw({
      quantity: r.quantity,
      positionName: r.position,
      stageKey: r.stageKey,
      prices,
      recordUnit: r.unit,
      attendCount,
      formula: wageFormula,
    }));
  }

  if (isHardSharePosition(posCfg)) {
    return roundMoney2(calcHardShareWageRaw({
      quantity: r.quantity,
      positionName: r.position,
      stageKey: r.stageKey,
      prices,
      recordUnit: r.unit,
      attendCount,
      overridePrice: r.unitPrice,
    }));
  }

  return roundMoney2(calcDailyWageRaw(r.quantity, r.position, r.stageKey, prices, r.unit, r.unitPrice));
}

/**
 * 执行查补计划：回填岗位名称并重算受影响行的日工资。
 * 没有需要补的记录时原样返回入参引用（幂等）。
 */
export function applyPositionBackfill(
  records: AnyStagePieceworkRecord[],
  plan: IPositionBackfillPlan,
  after: StagePositionPrices,
  opts?: { wageCalcMode?: WageCalcMode; wageFormula?: WageFormula },
): AnyStagePieceworkRecord[] {
  if (plan.updates.length === 0) return records;
  const updateById = new Map(plan.updates.map(u => [u.recordId, u]));

  // 第一步：先写回岗位名（出勤人数需按补全后的岗位统计）
  const patched: AnyStagePieceworkRecord[] = records.map(raw => {
    if (raw.stageKey === 'harvest') return raw;
    const u = updateById.get(raw.id);
    if (!u) return raw;
    return { ...(raw as IStagePieceworkRecord), position: u.newPosition };
  });

  // 统计涉及阶段/日期/岗位的非调休出勤人数
  const attend = new Map<string, number>();
  for (const raw of patched) {
    if (raw.stageKey === 'harvest') continue;
    const r = raw as IStagePieceworkRecord;
    if (r.isOnLeave) continue;
    const k = `${r.stageKey}|${r.year}-${r.month}-${r.day}|${r.position}`;
    attend.set(k, (attend.get(k) || 0) + 1);
  }

  const wageCalcMode = opts?.wageCalcMode ?? 'person';
  const wageFormula = opts?.wageFormula ?? 'v2';

  // 第二步：重算被补全行的日工资
  return patched.map(raw => {
    if (raw.stageKey === 'harvest') return raw;
    const u = updateById.get(raw.id);
    if (!u) return raw;
    const r = raw as IStagePieceworkRecord;
    return {
      ...r,
      dailyWage: calcPatchedRowWage(r, after, attend, wageCalcMode, wageFormula),
    };
  });
}
