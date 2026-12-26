/**
 * 用户角色与权限系统
 *
 * 角色编码与服务器端（D:\app-server\routes\auth.js ROLES）严格对齐：
 *   - admin        管理员：所有权限
 *   - sub_admin    子管理员：所有权限
 *   - programmer   程序员：后台权限管理 + 所有前端预览/编辑权限（全量放行）
 *   - user         普通用户：基础功能
 *   - lr_clerk     鹿茸菇生产文员：鹿茸菇生产部（2026-09-19 新口径，去掉综合分析）
 *   - sp_clerk     双孢菇生产文员：双孢菇生产部 + 综合分析（2026-09-19 新口径，去掉生产监测）
 *   - hr_dept      人事部：HRM管理
 *   - labor_dept   劳务部：HRM管理
 *
 * 自定义角色（服务器 custom_roles 表，如 boos_oa）不在静态映射内：
 *   显示名优先使用服务器返回的 role_name。
 *
 * 权限语义（2026-10-15 后端权威化改造）：
 *   1) 服务器下发 permissions（custom_roles.permissions）非空时为【唯一判定源】：
 *      「后端改了角色权限，前端立即生效」。旧版对 lr_clerk / sp_clerk /
 *      lr_manager / bsm_manager 强制以静态表为上限的硬夹逼分支已删除，
 *      这四个角色不再被静态表封顶。
 *   2) permissions 为空 / 未下发（离线、后台未配置）时，回退静态 ROLE_PERMISSIONS 表；
 *   3) 未知角色（不在静态表内）且无 permissions → 仅基础分组
 *      （FALLBACK_BASE_GROUPS = 综合分析 + 生产监测），fail-closed；
 *   4) admin / sub_admin / programmer 为【全量放行角色】，不受 permissions 约束，
 *      保持全量可见与可编辑（programmer「程序运维」于 2026-10-16 补齐，此前被漏掉，
 *      与 auth.js 中 ADMIN_PANEL_ROLES / ROLES.PROGRAMMER 的设计承诺不一致）；
 *   5) lr_manager / bsm_manager 为【硬只读角色】：无条件无编辑权 —— 无论 permissions
 *      是否下发、也无论服务端是否显式配置 edit: true，hasAreaEditPermission 一律返回 false。
 *      如需「可配置编辑权」的生产管理角色，请新建自定义角色（自定义角色不在
 *      READONLY_STATIC_ROLES 内，完全受服务端控制）。
 *
 * 组内项与组的从属关系（防「组开了、项没了」）：
 *   某 area 未在服务端单独配置时，其可见性跟随【所属分组的整体可见性】
 *   （hasAreaPermission 回退到 hasGroupPermission），而非各自为政。
 *
 * 硬只读角色（主动设计，非兜底）：
 *   - lr_manager  鹿茸菇生产管理
 *   - bsm_manager 双孢菇生产管理
 *   两者分组可见、页面内编辑一律 deny（详见 hasAreaEditPermission）。
 *
 * 历史兼容：旧版前端编码 bsm_clerk/hr/labor 自动映射到服务器编码。
 *
 * 生产监测（production-monitor）为只读看板，默认所有角色可见（随分组判定）。
 */

/** 服务器端内置角色编码 */
export type UserRole =
  | 'admin'
  | 'sub_admin'
  | 'user'
  | 'lr_clerk'
  | 'sp_clerk'
  | 'hr_dept'
  | 'labor_dept'
  | 'lr_manager'    // 鹿茸菇生产管理（只读）
  | 'bsm_manager';  // 双孢菇生产管理（只读）

/** 历史遗留编码 → 服务器编码 的映射 */
const LEGACY_ROLE_ALIASES: Record<string, UserRole> = {
  bsm_clerk: 'sp_clerk',
  hr: 'hr_dept',
  labor: 'labor_dept',
};

/** 导航分组标识 */
export type NavGroupId =
  | 'lr_production'      // 鹿茸菇生产部
  | 'bsm_production'     // 双孢菇生产部
  | 'analysis'           // 综合分析
  | 'hrm'                // HRM管理
  | 'production_monitor' // 生产监测
  | 'lab'               // 实验室（2026-10-16 新增，2026-10-17 由「项目实验室」更名；含项目实验室 + 表格函数）
  | 'purchase'          // 耗材申购（2026-12-06 新增：生产/仓库/行政申购，可自定义归属）
  | 'company_notice'    // 企业通知（2026-12-07 新增：通知骨架 + 手机号变更审批）
  | 'settings';         // 设置（2026-12-07 新增：账号安全 / 手机 / 通知 / 协议）

/** 内置角色显示名称 */
export const ROLE_LABELS: Record<string, string> = {
  admin: '管理员',
  sub_admin: '子管理员',
  user: '普通用户',
  lr_clerk: '鹿茸菇生产文员',
  sp_clerk: '双孢菇生产文员',
  hr_dept: '人事部',
  labor_dept: '劳务部',
  lr_manager: '鹿茸菇生产管理',
  bsm_manager: '双孢菇生产管理',
  programmer: '程序员',
};

/**
 * 各角色允许访问的导航分组
 * 生产监测为只读看板，所有角色均可查看
 *
 * 2026-10-16：除「普通用户(user)」外，所有内置角色追加 'lab'（项目实验室）。
 * 说明：该表是**离线/后台漏配时的静态兜底**，服务端 permissions 非空时仍以服务端为准。
 * 自定义角色（boos_oa / sbg_bz / lrg_bz / sbg_oa_gly / lrg_oa_gly 等）不在本表内，
 * 其 lab 权限由 custom_roles.permissions 下发。
 */
export const ROLE_PERMISSIONS: Record<UserRole, NavGroupId[]> = {
  admin: ['lr_production', 'bsm_production', 'analysis', 'hrm', 'production_monitor', 'lab', 'purchase'],
  sub_admin: ['lr_production', 'bsm_production', 'analysis', 'hrm', 'production_monitor', 'lab', 'purchase'],
  user: ['lr_production', 'bsm_production', 'production_monitor', 'purchase'],
  lr_clerk: ['lr_production', 'production_monitor', 'lab', 'purchase'],     // 仅：鹿茸菇生产部 + 生产监测（2026-09-19 新口径，去掉综合分析）
  sp_clerk: ['bsm_production', 'analysis', 'lab', 'purchase'],              // 仅：双孢菇生产部 + 综合分析（2026-09-19 新口径，去掉生产监测）
  hr_dept: ['hrm', 'production_monitor', 'lab', 'purchase'],
  labor_dept: ['hrm', 'production_monitor', 'lab', 'purchase'],
  // 只读管理角色：组内页面编辑一律 deny（hasAreaEditPermission 控制）
  lr_manager: ['lr_production', 'production_monitor', 'lab', 'purchase'],   // 仅：鹿茸菇生产部 + 生产监测（2026-09-19 需求一）
  bsm_manager: ['bsm_production', 'analysis', 'lab', 'purchase'],           // 仅：双孢菇生产部 + 综合分析（2026-09-19 需求一）
};

/**
 * 未知角色且无服务器 permissions 时的兜底可见分组（fail-closed 基线）。
 * 生产管理类分组默认隐藏，杜绝"后台关了、前端还在"的状态（NFR-3）。
 */
export const FALLBACK_BASE_GROUPS: NavGroupId[] = ['analysis', 'production_monitor'];

/** 静态只读角色（查看/监测专用，永远无编辑权；boos_oa 不在静态表本就 deny，无需列出） */
const READONLY_STATIC_ROLES: ReadonlySet<string> = new Set(['lr_manager', 'bsm_manager']);

/**
 * 全量放行角色：不受 permissions 约束，前端全量可见 + 全量可编辑。
 * 与后端 auth.js 的 ADMIN_PANEL_ROLES 严格对齐（admin / sub_admin / programmer）。
 *
 * 2026-10-16 补：此前仅 admin / sub_admin 在此放行，programmer「程序运维」
 * 被漏掉 —— 导致该账号在 mogu 里只能看到兜底分组，而 auth.js:26 明确承诺
 * 「programmer = 后台权限管理 + 所有前端预览/编辑权限」。现补齐。
 */
const FULL_ACCESS_ROLES: ReadonlySet<string> = new Set(['admin', 'sub_admin', 'programmer']);

/** 是否全量放行角色（admin / sub_admin / programmer） */
function isFullAccessRole(canonical: string): boolean {
  return FULL_ACCESS_ROLES.has(canonical);
}

/*
 * 注：旧版 STATIC_TABLE_CEILING_ROLES 硬夹逼常量（lr_clerk / sp_clerk /
 * lr_manager / bsm_manager 以静态表为不可突破上限）已在 2026-10-15
 * 「后端权威化」改造中删除：该四角色现以服务端 permissions 为准。
 */

/** 判定角色是否为管理员（admin）；sub_admin 不算 admin 但在全量放行分支中单独处理 */
export function isAdminRole(role: string | undefined | null): boolean {
  return normalizeRole(role) === 'admin';
}

/** permissions 是否为「非空对象」（空对象/ null / undefined 均视为未下发） */
function hasNonEmptyPermissions(
  permissions?: RolePermissionMap | null,
): permissions is RolePermissionMap {
  return !!permissions
    && typeof permissions === 'object'
    && Object.keys(permissions).length > 0;
}

/**
 * 判断角色是否有权限访问指定导航分组（fail-closed 语义）
 *
 * 判定顺序：
 *   1) admin / sub_admin → 全量放行；
 *   2) permissions 非空 → 服务端为唯一判定源：
 *      - 分组内任一 area 已配置且 desktop 可见（desktop.view 缺省按 web.view，未指定 → 放行）→ 可见；
 *      - 分组内 area 全部未配置 → 静态内置角色回退静态表（防服务器漏配），
 *        未知角色 → false（fail-closed，不再默认放行）；
 *   3) permissions 未下发/为空：
 *      - 静态表命中 → includes(groupId)；
 *      - 静态表未命中（未知角色）→ FALLBACK_BASE_GROUPS.includes(groupId)。
 *
 * @param permissions 服务器返回的动态权限（custom_roles.permissions）：
 *   { "<area_key>": { web: {view,edit}, desktop: {...}, mobile: {...} } }
 */
export function hasGroupPermission(
  role: UserRole | string | undefined,
  groupId: NavGroupId,
  permissions?: RolePermissionMap | null,
): boolean {
  if (!role) return true; // 未登录用户默认显示所有（后续可改为仅显示部分）
  const canonical = normalizeRole(role);
  if (isFullAccessRole(canonical)) return true;

  /**
   * 2026-12-07：设置 / 企业通知属于「个人与公共信息」入口，不参与业务功能区权限裁剪。
   * 所有已登录账号（含自定义角色）都应能看到；其中手机号审批区在页面内按角色二次限制。
   */
  if (groupId === 'settings' || groupId === 'company_notice') return true;

  // 动态权限非空时为唯一判定源（fail-closed）
  if (hasNonEmptyPermissions(permissions)) {
    const areas = NAV_GROUP_AREAS[groupId] || [];
    const configured = areas.filter((a) => permissions[a]);
    if (configured.length > 0) {
      return configured.some((a) => {
        const v = desktopViewAllowed(permissions[a]);
        return v === undefined ? true : v; // 有配置但未指定 view → 放行
      });
    }
    // 分组内页面均未在服务器配置：
    //   静态内置角色回退静态映射（防服务器漏配）；
    //   未知角色（如 boos_oa）→ 拒绝（根治"后台关了、前端还在"）
    const allowed = ROLE_PERMISSIONS[canonical as UserRole];
    if (allowed) return allowed.includes(groupId);
    return false;
  }

  // permissions 未下发/为空：静态表命中按静态表；未知角色仅保留基础分组
  const allowed = ROLE_PERMISSIONS[canonical as UserRole];
  if (!allowed) return FALLBACK_BASE_GROUPS.includes(groupId);
  return allowed.includes(groupId);
}

/** 定位某 area_key 所属的导航分组（用于「项未配置时跟随组」的判定）；找不到返回 null */
function areaToGroup(areaKey: string): NavGroupId | null {
  for (const [groupId, areas] of Object.entries(NAV_GROUP_AREAS)) {
    if (areas.includes(areaKey)) return groupId as NavGroupId;
  }
  return null;
}

/**
 * 单个功能区页面是否有权访问（供页面级控制使用，fail-closed 语义与分组判定一致）
 *
 * 判定顺序：
 *   1) admin / sub_admin → true；
 *   2) 服务端已明确配置该 area（permissions[areaKey] 存在）→ 以服务端为准
 *      （desktop.view 缺省按 web.view；未指定 view → 放行）；
 *   3) 该 area 未在服务端单独配置（或 permissions 为空）→ 跟随其【所属分组的
 *      整体可见性】（hasGroupPermission），避免「组开了、项没了」；
 *      找不到所属分组 → false（fail-closed）。
 *
 * 注：旧版对静态口径角色的硬夹逼分支（拦截直连 URL 越权）已删除：
 *     服务端 permissions 非空时即以此为准（后端改了权限前端立即生效）。
 */
export function hasAreaPermission(
  role: UserRole | string | undefined,
  areaKey: string,
  permissions?: RolePermissionMap | null,
): boolean {
  if (!role) return true;
  const canonical = normalizeRole(role);
  if (isFullAccessRole(canonical)) return true;

  // 服务端已明确配置该页面 → 以服务端为准
  if (hasNonEmptyPermissions(permissions) && permissions[areaKey]) {
    const v = desktopViewAllowed(permissions[areaKey]);
    return v === undefined ? true : v;
  }

  // 未单独配置（含 permissions 为空）→ 跟随所属分组可见性（fail-closed）
  const groupId = areaToGroup(areaKey);
  if (!groupId) return false;
  return hasGroupPermission(role, groupId, permissions);
}

/** 读取编辑权限：优先 desktop.edit，缺省按 web.edit；均未指定返回 undefined */
function desktopEditAllowed(perm: AreaPermissionEntry | undefined): boolean | undefined {
  if (!perm) return undefined;
  if (perm.desktop && typeof perm.desktop.edit === 'boolean') return perm.desktop.edit;
  if (perm.web && typeof perm.web.edit === 'boolean') return perm.web.edit;
  return undefined;
}

/**
 * 判断某导航分组是否「可编辑」（组内任一已配置 area 的 edit===true 才算 true）
 *
 * 供 hasAreaEditPermission 兜底：某 area 未在服务端单独配置 edit 时，跟随
 * 「所属分组的编辑权」，避免「组可编辑、组内个别项却不可编辑」的割裂。
 *
 * @returns 组内存在任一已配置 area 且其 edit===true → true；否则 false（fail-closed）
 */
export function hasGroupEditPermission(
  role: string | undefined | null,
  groupId: NavGroupId,
  permissions?: RolePermissionMap | null,
): boolean {
  if (!role) return false;
  const canonical = normalizeRole(role);
  if (isFullAccessRole(canonical)) return true;
  if (!hasNonEmptyPermissions(permissions)) return false; // 无服务端配置 → 由调用方走静态兜底

  const areas = NAV_GROUP_AREAS[groupId] || [];
  for (const a of areas) {
    if (permissions[a] && desktopEditAllowed(permissions[a]) === true) return true;
  }
  return false;
}

/**
 * 单页面 edit 判定（只读模式统一出口，供 usePermission / ReadOnlyGate 使用）
 *
 * 判定顺序：
 *   1) admin / sub_admin → true；
 *   2) 只读静态角色（lr_manager / bsm_manager）→ 一律 false（只读监测角色；
 *      服务端即便下发 permissions 也不放行编辑，杜绝经静态表兜底的 fail-open，QA-P3③）；
 *   3) permissions 非空（服务端权威）：
 *      - 已配置该 area 且指定了 edit（未指定则视为未配置）→ desktop.edit 优先，缺省 web.edit；
 *      - 未配置 / 未指定 edit → 回退【所属分组的编辑权】hasGroupEditPermission（组内任一
 *        已配置 area edit===true 才可编辑）；找不到所属分组 → false（fail-closed）；
 *   4) permissions 为空（离线 / 无配置兜底）：静态内置角色 → 静态表分组命中即可编辑；
 *      未知角色 → false。
 *
 * 禁止按角色名硬编码放行；所有编辑入口统一经本函数（或 usePermission().canEdit）判定。
 */
export function hasAreaEditPermission(
  role: string | undefined | null,
  areaKey: string,
  permissions?: RolePermissionMap | null,
): boolean {
  if (!role) return false;
  const canonical = normalizeRole(role);
  if (isFullAccessRole(canonical)) return true;

  // 只读静态角色（lr_manager / bsm_manager）：任何情况均无编辑权。
  // permissions 非空时不再回退静态分组表（修复 QA-P3③ 的 fail-open）；
  // permissions 为空时同样 deny。
  if (READONLY_STATIC_ROLES.has(canonical)) return false;

  // 服务端权威：permissions 非空时以服务端配置为准
  if (hasNonEmptyPermissions(permissions)) {
    if (permissions[areaKey]) {
      const e = desktopEditAllowed(permissions[areaKey]);
      if (e !== undefined) return e;
    }
    // 该 area 未配置 / 未指定 edit → 跟随所属分组的编辑权（防「组可编辑、组内项丢失」）
    const groupId = areaToGroup(areaKey);
    if (!groupId) return false;
    return hasGroupEditPermission(canonical, groupId, permissions);
  }

  // permissions 为空 → 离线 / 无配置兜底：静态表分组命中即可编辑
  for (const [groupId, areas] of Object.entries(NAV_GROUP_AREAS)) {
    if (areas.includes(areaKey)) {
      const allowed = ROLE_PERMISSIONS[canonical as UserRole];
      if (!allowed) return false;
      return allowed.includes(groupId as NavGroupId);
    }
  }
  return false;
}

/**
 * 导航分组 ↔ 功能区页面（area_key，与服务器 custom_roles.permissions 的 key 一致）
 * 必须与 Layout.tsx 的 NAV_GROUPS 逐项对齐：
 * lr_production 6 项（含 total-wage / attendance-query / task-memo）、
 * bsm_production 5（2026-12-12 起含 bsm-attendance-query / bsm-task-memo）、analysis 1（dashboard，表格函数 2026-10-16 迁出）、hrm 2、
 * production_monitor 3（含 digital-manage / opinion-box）、lab 2（project-lab + excel-functions）、
 * purchase 1、company_notice 1、settings 1。
 *
 * 2026-10-17：lab 组在导航上的显示名由「项目实验室」改为「实验室」（独立模块），
 * groupId 与 area key 均未变，权限配置无需迁移；后台 reg-codes.html 的
 * MENU_STRUCTURE 已同步补上 lab 组（此前表格函数错挂在「综合分析」下）。
 */
export const NAV_GROUP_AREAS: Record<NavGroupId, string[]> = {
  lr_production: ['personnel', 'attendance', 'stage-production', 'total-wage', 'attendance-reward', 'attendance-query', 'task-memo'],
  // 2026-12-12：双孢菇生产部新增「出勤查询 / 任务记录」（复刻鹿茸菇，数据各自隔离）。
  // 未在服务端单独授权时按 bsm_production 分组可见性兜底（areaToGroup 需能反查到本组）。
  bsm_production: ['bsm-personnel', 'bsm-attendance', 'piecework', 'bsm-attendance-query', 'bsm-task-memo'],
  analysis: ['dashboard'],
  hrm: ['hrm-talent', 'hrm-employee'],
  production_monitor: ['production-monitor', 'digital-manage', 'opinion-box'],
  lab: ['project-lab', 'excel-functions'],
  // 2026-12-06 新增：耗材申购（单页模块；服务端 function_areas 需登记 'purchase' 才能给自定义角色授权）
  // 2026-12-15：「生产耗材 / 劳保耗材」导出快捷入口已移除，权限只留 purchase 一项
  purchase: ['purchase'],
  // 2026-12-07 新增：企业通知 / 设置（个人与公共入口，不受业务权限裁剪）
  company_notice: ['company-notice'],
  // 2026-12-20 新增：AI 助手（个人工具入口，默认所有登录账号可见；
  // 服务端可用 area key 'ai-assistant' 单独配置 view/edit，显式配置优先于本分组兜底）
  settings: ['settings', 'ai-assistant'],
};

/** 读取桌面端可见性：优先 desktop.view，缺省时按 web.view */
function desktopViewAllowed(perm: AreaPermissionEntry | undefined): boolean | undefined {
  if (!perm) return undefined;
  if (perm.desktop && typeof perm.desktop.view === 'boolean') return perm.desktop.view;
  if (perm.web && typeof perm.web.view === 'boolean') return perm.web.view;
  return undefined;
}

/** 服务器端权限结构类型（custom_roles.permissions） */
export interface AreaPermissionEntry {
  web?: { view?: boolean; edit?: boolean };
  desktop?: { view?: boolean; edit?: boolean };
  mobile?: { view?: boolean; edit?: boolean };
}
export type RolePermissionMap = Record<string, AreaPermissionEntry>;

/**
 * 规范化角色编码：历史编码映射到服务器编码
 * 返回服务器内置编码，或原始的自定义角色 key
 */
export function normalizeRole(role: string | undefined | null): string {
  if (!role) return 'admin';
  const normalized = role.toLowerCase().replace(/[\s-]/g, '_');
  if (LEGACY_ROLE_ALIASES[normalized]) return LEGACY_ROLE_ALIASES[normalized];
  return normalized;
}

/**
 * 从用户对象中解析角色
 * 内置角色返回规范编码；自定义角色原样返回
 */
export function parseRole(role: string | undefined | null): string {
  return normalizeRole(role);
}

/**
 * 获取角色的中文显示名称
 * 优先级：服务器返回的 role_name > 内置映射 > 原始角色编码（自定义角色）
 */
export function getRoleLabel(role: string | undefined | null, roleName?: string | null): string {
  if (roleName && roleName.trim()) return roleName.trim();
  const canonical = normalizeRole(role);
  return ROLE_LABELS[canonical] || canonical;
}
