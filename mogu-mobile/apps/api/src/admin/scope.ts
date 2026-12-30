/**
 * 管理岗查询范围（2026-12-18 用户口径）
 * ------------------------------------------------------------------
 * 岗位 → 可见范围：
 *   - 岗位名含「前段主管」 → 一至三阶段
 *   - 岗位名含「后段主管」 → 第四阶段
 *   - 其余岗位名含「主管」 → 本人所在车间/阶段（由 department 的阶段后缀推出）
 *   - 文员 / 厂长 → 全部
 *   - 经理 → 全部（沿用 2026-12-15 起的既有口径，用户本轮未要求收窄）
 *   - 班长 → 本部门在职（既有口径，另由 isTeamLeader 判定）
 *
 * 「本车间/阶段」的判定：employees.department 的真实取值形如
 *   「鹿茸菇生产部：一阶段 / 二阶段 / 三阶段 / 四阶段」
 * 只取「鹿茸菇生产部」前缀的部门；本部（没有阶段后缀）按部门精确匹配。
 */

/** 阶段中文序号（下标即阶段号，0 = 生产部本部/无阶段） */
export const STAGE_CN = ['', '一', '二', '三', '四'] as const;

/** 部门 → 阶段号：1/2/3/4；生产部本部或非生产部 → 0 */
export function stageOfDepartment(dept: unknown): 0 | 1 | 2 | 3 | 4 {
  const d = String(dept == null ? '' : dept).trim();
  if (!d) return 0;
  for (const n of [1, 2, 3, 4] as const) {
    if (
      d.includes(`${STAGE_CN[n]}阶段`) ||
      d.includes(`第${STAGE_CN[n]}阶段`) ||
      d.includes(`${n}阶段`)
    ) {
      return n;
    }
  }
  return 0;
}

export type AdminScope =
  | { kind: 'all'; label: string }
  | { kind: 'stages'; stages: Array<1 | 2 | 3 | 4>; label: string }
  | { kind: 'dept'; dept: string; label: string }
  | { kind: 'none'; label: string };

/**
 * 由岗位名 + 部门推出查询范围**定义**（纯函数，便于单测）。
 * 注意：是否在职、是否生产部由调用方先用 isProductionAdmin 判定。
 */
export function adminScopeOf(position: unknown, department: unknown): AdminScope {
  const p = String(position == null ? '' : position).trim();
  const d = String(department == null ? '' : department).trim();
  if (!p) return { kind: 'none', label: '未设置岗位' };

  // 前段/后段必须先于通用「主管」判断，否则会被「含主管」吞掉
  if (p.includes('前段主管')) {
    return { kind: 'stages', stages: [1, 2, 3], label: '前段主管（一~三阶段）' };
  }
  if (p.includes('后段主管')) {
    return { kind: 'stages', stages: [4], label: '后段主管（四阶段）' };
  }
  if (p.includes('文员') || p.includes('厂长') || p.includes('经理')) {
    return { kind: 'all', label: '全部' };
  }
  if (p.includes('主管')) {
    const s = stageOfDepartment(d);
    if (s) {
      return { kind: 'stages', stages: [s], label: `主管（${STAGE_CN[s]}阶段）` };
    }
    return { kind: 'dept', dept: d, label: '主管（本部）' };
  }
  return { kind: 'none', label: '无管理范围' };
}

/** 该范围是否允许查离职人员（管理岗可查历史；班长只能查本部门在职） */
export function scopeAllowsResigned(scope: AdminScope): boolean {
  return scope.kind === 'all' || scope.kind === 'stages';
}

/** 目标员工是否落在范围内（403 边界的唯一判定入口） */
export function scopeCovers(scope: AdminScope, emp: { department?: unknown }): boolean {
  const d = String(emp?.department == null ? '' : emp.department).trim();
  if (scope.kind === 'all') return true;
  if (scope.kind === 'stages') return scope.stages.includes(stageOfDepartment(d) as 1 | 2 | 3 | 4);
  if (scope.kind === 'dept') return !!scope.dept && d === scope.dept;
  return false;
}
