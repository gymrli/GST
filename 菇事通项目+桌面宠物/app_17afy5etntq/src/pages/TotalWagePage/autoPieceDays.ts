/**
 * 自动采集：其他阶段计件日（2026-10-22 需求）
 *
 * 背景
 *   总工资核算中「包月 / 计时」人员，若当天在其他阶段有计件产量，则该日的出勤与加班
 *   不应再计入包月计时的出勤天数，而应显示为「计件」，天数与超时小时转入出勤信息栏，
 *   核算方式自动按「混合」处理。
 *
 * 口径
 *   - **本阶段**：人员所属部门经 `productionStageOf` 归口后的阶段名（部门名中「：」之后的部分）；
 *   - **其他阶段**：计件记录所属阶段的显示名（去掉「计件」后缀）与本阶段不一致；
 *   - **有计件产量**：非调休，且该记录存在产量/金额
 *     （鲜菇采收看批次一/批次二/包装件数/各岗位产量，其余阶段看 quantity 或 dailyWage）；
 *   - 无法判断本人阶段（部门为空）时，任一模阶段的计件日都视为「其他阶段计件日」。
 *
 * 纯函数，无副作用；阶段显示名由调用方传入（缺省读取自定义名称存储）。
 */
import type { IEmployee } from '@/data/personnel';
import {
  getAllStagePieceworkConfigs,
  isHarvestRecord,
  isPhase3GroupPositionDisabled,
  isRecordExcludedFromPieceWage,
  loadHarvestGroups,
  positionPricesForMonth,
  type AnyStagePieceworkRecord,
  type StageKey,
} from '@/data/stagePiecework';
import { loadPhase3Groups } from '@/data/stagePhase3Groups';
import { productionStageOf } from '@/services/performanceSettings';
import {
  getStageDisplayName,
  loadStagePieceworkNames,
  type StagePieceworkNames,
} from '@/services/stagePieceworkNames';

/** 阶段名归一化：去括号补充说明、去「计件」后缀、去空白 */
export function normalizeStageLabel(label: string | undefined): string {
  return String(label ?? '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/计件/g, '')
    .replace(/\s+/g, '')
    .trim();
}

/** 取阶段键对应的归一化阶段名 */
export function stageLabelOf(stageKey: StageKey, names?: StagePieceworkNames): string {
  return normalizeStageLabel(getStageDisplayName(stageKey, names ?? {}));
}

/** 该计件记录当日是否有产量（调休/全 0 视为无） */
export function hasPieceOutput(r: AnyStagePieceworkRecord): boolean {
  if (r.isOnLeave) return false;
  if (isHarvestRecord(r)) {
    if ((Number(r.batchPrimaryTotalYield) || 0) > 0) return true;
    if ((Number(r.batchSecondaryTotalYield) || 0) > 0) return true;
    if ((Number(r.freshPackPieces) || 0) > 0) return true;
    if ((Number(r.freshPackSecondaryPieces) || 0) > 0) return true;
    if (r.positionYields) {
      for (const v of Object.values(r.positionYields)) {
        if ((Number(v) || 0) > 0) return true;
      }
    }
    // 批次二（下班后）岗位产量同样视为当日有计件产出（2026-11-05）
    if (r.positionSecondaryYields) {
      for (const v of Object.values(r.positionSecondaryYields)) {
        if ((Number(v) || 0) > 0) return true;
      }
    }
    return false;
  }
  return (Number(r.quantity) || 0) > 0 || (Number(r.dailyWage) || 0) > 0;
}

export interface IAutoPieceDayParams {
  year: number;
  month: number;
  employees: IEmployee[];
  stageRecords: AnyStagePieceworkRecord[];
  /** 阶段自定义显示名（缺省读取本地存储） */
  names?: StagePieceworkNames;
  /**
   * 是否包含「本阶段」计件日（默认 false，2026-10-23 新增）
   *
   * - false：只采集其他阶段计件日（自动扣除包月计时用）；
   * - true：采集**任意阶段**（含本人所属阶段）有计件产量的日期，供停产日判定使用
   *   （停产日有计件记录 → 该日按计件核算）。
   */
  includeOwnStage?: boolean;
}

/**
 * 采集计件日。
 *
 * @returns 姓名 → 日号集合（默认仅其他阶段；`includeOwnStage` 时含本阶段）
 */
export function collectAutoPieceDays(p: IAutoPieceDayParams): Map<string, Set<number>> {
  const { year, month, employees, stageRecords } = p;
  const names = p.names ?? loadStagePieceworkNames();
  const includeOwnStage = p.includeOwnStage === true;
  const totalDays = new Date(year, month, 0).getDate();

  // 姓名 → 本人所属阶段（同名以先录入者为准）
  const ownStageByName = new Map<string, string>();
  for (const e of employees) {
    const nm = (e.name || '').trim();
    if (!nm || ownStageByName.has(nm)) continue;
    ownStageByName.set(nm, normalizeStageLabel(productionStageOf(e.department)));
  }

  // 阶段键 → 归一化阶段名
  const labelByStage = new Map<StageKey, string>();
  for (const c of getAllStagePieceworkConfigs()) {
    labelByStage.set(c.key, stageLabelOf(c.key, names));
  }

  const prices = positionPricesForMonth(year, month);
  const groups = loadHarvestGroups();
  const phase3 = loadPhase3Groups();

  const out = new Map<string, Set<number>>();
  for (const r of stageRecords) {
    if (r.year !== year || r.month !== month) continue;
    const day = Number(r.day);
    if (!Number.isFinite(day) || day < 1 || day > totalDays) continue;
    const nm = (r.name || '').trim();
    if (!nm) continue;
    // 2026-12-21：勾选「不参与工资核算（不参与本人计件工资）」的记录不参与任何工资核算，
    // 不再占用包月计时日、不再影响停产日判定
    if (isRecordExcludedFromPieceWage(r, prices, groups, phase3) || isPhase3GroupPositionDisabled(r, phase3)) continue;
    if (!hasPieceOutput(r)) continue;

    const own = ownStageByName.get(nm) ?? '';
    const recStage = labelByStage.get(r.stageKey) ?? normalizeStageLabel(r.stageKey);
    // 本阶段计件不触发（只有「其他阶段」的计件产量才占用包月计时日）；停产日判定时需含本阶段
    if (!includeOwnStage && own && recStage && own === recStage) continue;

    let set = out.get(nm);
    if (!set) { set = new Set<number>(); out.set(nm, set); }
    set.add(day);
  }
  return out;
}
