import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import {
  AttendanceRecord,
  AttStatus,
  DATA_TYPES,
  Employee,
  EXCLUDED_FROM_PIECE_QTY,
  PieceworkRecord,
  STAGE_META,
} from '@mogu/shared';
import { PrismaService } from '../prisma/prisma.service';
import { padMonthKey } from '../common/date';

/**
 * 管理岗关键词（用户口径 2026-12-15 更新）：岗位名包含任一关键词即为管理岗。
 * 文员 / 经理 / 主管 / 厂长 —— 当前实测命中：生产文员、生产经理、鹿茸菇生产厂长。
 * 班长、切菇数据统计不算管理岗——不要放宽。
 */
export const ADMIN_POSITION_KEYWORDS = ['文员', '经理', '主管', '厂长'] as const;

/**
 * 「鹿茸菇生产部」的部门名（employees.department 的真实取值，2026-11-26 实测）。
 * ------------------------------------------------------------------
 * 数据源是李远灿（生产文员）上传的「鹿茸菇生产部模块-人员信息」快照，共 301 人
 * （在职 128），department 取值含子部门：
 *   - 「鹿茸菇生产部」                  管理岗 3 人（袁振强厂长/张华兵主管/李远灿文员）
 *   - 「鹿茸菇生产部：一阶段」          42 人
 *   - 「鹿茸菇生产部：二阶段」          14 人
 *   - 「鹿茸菇生产部：三阶段」          36 人
 *   - 「鹿茸菇生产部：四阶段」          152 人
 *   - （空）                           54 人
 * 除上述外（如生产部-双孢菇、综合管理部、电商、设备等）**不得**暴露给手机前端：
 *   - 员工只能看「鹿茸菇生产部」里自己的出勤/计件/工资；
 *   - 管理岗（生产文员等）可查阅「鹿茸菇生产部」模块人员信息里的**全部**人员（含子部门）。
 * 所有「返回人员名单」的方法（listAdmins / listActiveEmployees /
 * searchAdminCandidates / getActiveEmployeeById）都必须先过这一道部门过滤。
 * 判定统一走 isProductionDept()（前缀匹配，含「：一~四阶段」子部门）。
 */
export const PRODUCTION_DEPT = '鹿茸菇生产部' as const;

/** 绩效考核扣除记录的快照类型（电脑端「绩效考核扣除」录入后随上传同步） */
const PERF_DEDUCTION_TYPE = 'perf_deduction_records';

/** 非计件计时录入的快照类型（电脑端「总工资核算 → 非计件计时录入」，2026-12-05 起上传） */
const NON_PIECE_TIMED_TYPE = 'total_wage_non_piece_timed';

/** 工资核算方式（每人每月 piece/monthly/mixed）的快照类型 */
const CALC_MODES_TYPE = 'total_wage_calc_modes';

/**
 * 自定义计件分区定义快照（电脑端「阶段计件 → 新增自定义分区」上传，2026-11-12 起）
 * 结构：ICustomStageZone[] —— [{ key: 'custom_<毫秒>', label: '牛肝菌打包计件', ... }]
 * 计件记录里 stageKey 直接引用这里的 key；手机端若不加载它，界面会把 key 原样显示成
 * `custom_1797753587367`（2026-12-30 线上乱码问题）。
 */
const CUSTOM_STAGE_ZONES_TYPE = 'stage_custom_zones';

/** 单条绩效扣除明细（与电脑端 perfDeduction.ts 的 IDeductionEntry 一致） */
export interface PerfDeductionEntry {
  /** 发生日期 YYYY-MM-DD */
  date: string;
  /** 金额（元，正数） */
  amount: number;
  /** 事由内容；历史数据可能为空 */
  reason?: string;
}

/**
 * 业务快照加载器
 * ------------------------------------------------------------------
 * 数据源：client_data 中被「李远灿（lr_clerk）」反复上传的全量快照。
 * 考勤单条快照约 10MB / 8 万条，解析一次几百毫秒，因此：
 *   1. 每次请求先查一次「变化指纹」（**只查元数据，绝不碰 payload**）；
 *   2. 只有指纹变了才重新拉 payload 并重建索引；
 *   3. 索引常驻内存，查询 O(1)。
 *
 * ⚠️ 性能红线（2026-11-25 踩过）：`client_data.payload` 是 7~10MB 的 TEXT，
 * 任何 `WHERE payload <> '[]'` / `LENGTH(payload)` 之类的条件都会让 MySQL 把
 * 该类型全部历史快照（考勤 36 行 ≈ 278MB）读一遍，单次 4.3 秒。而这段逻辑挂在
 * 每个请求前面，等于给全站加了一个「隔两秒卡 4 秒」的定时炸弹。
 * 判断空快照请一律在内存里做（见 loadType）。
 */
@Injectable()
export class BusinessDataService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BusinessDataService.name);
  private readonly sourceUserId = String(process.env.DATA_SOURCE_USER_ID || '1');

  /** 内存索引 */
  private participants: Employee[] = [];
  private byEmpId = new Map<string, Employee>();
  private byIdCard = new Map<string, Employee>();
  private byName = new Map<string, Employee>();
  private attByEmp = new Map<string, Map<string, { status: AttStatus; ot: number }>>();
  private pwByName = new Map<string, PieceworkRecord[]>();
  private pwByDateStage = new Map<string, { qty: number; people: Set<string> }>();
  private productionDates: string[] = [];
  private productionDateSet = new Set<string>();
  /** 包月满勤天数按月映射（2026-11-27 起）：{ [YYYY-M]: 天数 }，来自快照字段 fullAttendDaysByMonth */
  private fullAttendDaysByMonth = new Map<string, number>();
  /** 绩效扣除：{ [YYYY-MM]: Map<姓名, {total, entries}> }，键已补零归一 */
  private perfByMonth = new Map<string, Map<string, { total: number; entries: PerfDeductionEntry[] }>>();
  /** 绩效扣除快照的上传时间（展示「数据截止」用） */
  private perfUploadedAt = '';
  /** 非计件计时录入：{ [YYYY-MM]: Map<姓名, Array<{date,hours,note}>> } */
  private nonPieceByMonth = new Map<string, Map<string, Array<{ date: string; hours: number; note: string }>>>();
  private nonPieceUploadedAt = '';
  /** 工资核算方式：{ [YYYY-MM]: Map<姓名, 'piece'|'monthly'|'mixed'> } */
  private calcModeByMonth = new Map<string, Map<string, string>>();
  /** 自定义计件分区 key → 显示名（如 custom_1797753587367 → 牛肝菌打包计件） */
  private customZoneLabels = new Map<string, string>();

  /** 每个数据类型的「变化指纹」：upload_time|maxId|行数，任一变化即认为有新快照 */
  private stamps: Record<string, string> = {};
  /** 每个数据类型最新快照的上传时间（对外展示「数据截止时间」用） */
  private uploadedAt: Record<string, string> = {};
  private loaded = false;
  private lastCheck = 0;
  /**
   * 查库节流（2026-11-25 二次调整：2 秒 → 默认 10 秒，可用 env 覆盖）
   * ----------------------------------------------------------------
   * 历史：15 秒 + 「后台刷新、本次仍返回旧数据」会造成文员刚上传、手机上第一次
   * 打开还是旧快照；于是改成 2 秒 + 「指纹变了就同步等刷新完成再返回」。
   *
   * 为什么现在敢放回 10 秒：原来每次查指纹要 4.3 秒（`payload <> '[]'` 逼 MySQL
   * 把该类型所有历史快照读一遍，考勤 36 行 ≈ 278MB），2 秒窗口意味着「只要间隔
   * 超过 2 秒，第一个请求就要白等 4.3 秒」——用户感知就是「点一下卡一下」。
   * 指纹查询改成纯元数据后只要 ~50ms，节流窗口不再是延迟来源，于是放回 10 秒，
   * 既把查库频率降到 1/5，又满足「上传后 15 秒内生效」的既有承诺。
   *
   * 调优入口：SNAPSHOT_CACHE_TTL（毫秒）。
   * ⚠️ 线上 .env 里这个值历史遗留写成 300000（5 分钟），那是当年「桶缓存」的语义，
   * 现在它直接决定「上传后多久能被手机看到」。产品承诺是 15 秒内生效，所以这里
   * 只接受 3~15 秒；超出范围一律回落 10 秒并打一条 warn，避免配错一个数就让
   * 全站数据变「隔五分钟才更新」。
   */
  private readonly checkInterval = (() => {
    const raw = Number(process.env.SNAPSHOT_CACHE_TTL);
    if (!Number.isFinite(raw) || raw === 0) return 10_000;
    if (raw < 3_000 || raw > 15_000) return 10_000;
    return raw;
  })();
  private refreshing: Promise<void> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /* ================= 刷新 ================= */

  /**
   * 进程启动后立即预热（2026-11-24 修「首次读取读到一半断开」）
   * --------------------------------------------------------------
   * 实测冷启动要读 9.7MB 考勤（约 7.9 万条）再建内存索引，耗时 20-29 秒。
   * 首个用户请求若踩在这个窗口里，会撞上客户端 15 秒超时并被中断 ——
   * 用户看到的就是「获取到一半断开」，第二次点又正常。
   * 这里在服务启动后主动跑一遍，把这段成本从「用户请求」挪到「服务启动」。
   */
  onApplicationBootstrap(): void {
    const raw = Number(process.env.SNAPSHOT_CACHE_TTL);
    if (Number.isFinite(raw) && raw !== 0 && (raw < 3_000 || raw > 15_000)) {
      this.logger.warn(`SNAPSHOT_CACHE_TTL=${raw}ms 超出 3000~15000 合理区间，已按 10000ms 处理`);
    }
    this.logger.log(`快照指纹检查间隔：${this.checkInterval}ms`);
    void this.warmUp();
  }

  private async warmUp(): Promise<void> {
    const t0 = Date.now();
    try {
      await this.ensureFresh(true);
      this.logger.log(`快照预热完成，耗时 ${Date.now() - t0}ms`);
    } catch (e: any) {
      this.logger.error(`快照预热失败：${e?.message || e}`);
    }
  }

  async ensureFresh(force = false): Promise<void> {
    if (this.loaded && !force && Date.now() - this.lastCheck < this.checkInterval) return;

    /* 统一走「先查指纹 → 有变化就重建 → 等重建结束再返回」。
     * 旧实现在已加载时 fire-and-forget 后台刷新并立刻返回旧数据，
     * 这正是「上传了新考勤，手机端仍显示上一版」的直接原因。 */
    return this.startRefresh();
  }

  private startRefresh(): Promise<void> {
    if (this.refreshing) return this.refreshing;

    this.refreshing = this.doRefresh()
      .catch((e) => this.logger.error(`快照刷新失败：${e?.message || e}`))
      .finally(() => {
        this.refreshing = null;
        this.lastCheck = Date.now();
      });
    return this.refreshing;
  }

  private async doRefresh(): Promise<void> {
    const { fp, at } = await this.readStamps();
    const allTypes = [DATA_TYPES.employees, DATA_TYPES.attendance, DATA_TYPES.piecework];
    const changed: string[] = [];

    for (const t of allTypes) {
      if (fp[t] !== this.stamps[t]) changed.push(t);
    }

    // 包月满勤天数：对象型设置快照，独立读取（不参与数组型快照的指纹比对）
    await this.loadFullAttendDays();
    // 绩效考核扣除：对象型业务快照（按月份 + 姓名），同样独立读取
    await this.loadPerfDeductions();
    // 非计件计时录入 + 工资核算方式：决定「额外加班」取哪一份数据
    await this.loadNonPieceTimed();
    await this.loadCalcModes();
    // 自定义计件分区名称：决定 custom_<时间戳> 这类 stageKey 的显示名
    await this.loadCustomStageZones();

    if (!changed.length && this.loaded) return;

    for (const t of changed) {
      if (!fp[t]) {
        this.resetType(t);
        this.stamps[t] = '';
        this.uploadedAt[t] = '';
        continue;
      }
      await this.loadType(t);
      this.stamps[t] = fp[t];
      this.uploadedAt[t] = at[t] || '';
    }

    if (changed.length) {
      this.loaded = true;
      const when = this.uploadedAt[DATA_TYPES.attendance];
      this.logger.log(
        `快照已更新：${changed.join(', ')} → 员工 ${this.participants.length} 人 / 生产日 ${this.productionDates.length} 天` +
          (when ? `（考勤快照时间 ${when}）` : ''),
      );
    }
  }

  private resetType(type: string) {
    if (type === DATA_TYPES.employees) {
      this.participants = [];
      this.byEmpId.clear();
      this.byIdCard.clear();
      this.byName.clear();
    } else if (type === DATA_TYPES.attendance) {
      this.attByEmp.clear();
    } else if (type === DATA_TYPES.piecework) {
      this.pwByName.clear();
      this.pwByDateStage.clear();
      this.productionDates = [];
      this.productionDateSet.clear();
    }
  }

  /**
   * 读取每个数据类型的「变化指纹」。
   * --------------------------------------------------------------
   * 2026-11-25：指纹由「只有 MAX(upload_time)」扩展为
   *     `upload_time | MAX(id) | 行数`
   * 原因：仅看时间戳时，同一秒内两次上传、或运维直接改 payload 后再补写
   * upload_time 的场景都会漏判，后端会一直用旧索引（表现为「改了不动」）。
   * MAX(id) 与行数能覆盖「新增快照行」这一常规路径。
   *
   * 2026-11-25 二次修正（**性能**，这一条比上面那条重要）：
   * 原来还带 `AND payload <> '[]'`，本意是跳过空快照。但 payload 是 7~10MB 的
   * TEXT，这个条件逼 MySQL 把该类型**所有历史快照**都读出来逐字节比较：
   * 考勤 36 行 ≈ 278MB，实测单次 4.28 秒。而它挂在**每个请求**前面（登录、
   * 每个只读接口的 ensureFresh 都调），于是「隔两秒点一下」就白等 4.3 秒。
   * 现在只查元数据（走 idx_cd_user / idx_cd_type，不碰 payload），实测 0.30 秒；
   * 空快照改由 loadType 在内存里跳过，语义不变。
   */
  private async readStamps(): Promise<{ fp: Record<string, string>; at: Record<string, string> }> {
    const rows = await this.prisma.$queryRawUnsafe<
      Array<{ data_type: string; ut: string | null; mid: number | null; c: number | bigint }>
    >(
      `SELECT data_type, MAX(upload_time) AS ut, MAX(id) AS mid, COUNT(*) AS c
         FROM client_data
        WHERE user_id = ?
          AND data_type IN (?, ?, ?)
        GROUP BY data_type`,
      this.sourceUserId,
      DATA_TYPES.employees,
      DATA_TYPES.attendance,
      DATA_TYPES.piecework,
    );
    const fp: Record<string, string> = {};
    const at: Record<string, string> = {};
    for (const r of rows) {
      if (!r.data_type) continue;
      const ut = String(r.ut || '');
      fp[r.data_type] = `${ut}|${Number(r.mid) || 0}|${Number(r.c) || 0}`;
      at[r.data_type] = ut;
    }
    return { fp, at };
  }

  /** 最新快照的上传时间（ISO，UTC）；没有快照时返回 null。用于前端显示「数据截止时间」 */
  getSnapshotTime(type: 'employees' | 'attendance' | 'piecework'): string | null {
    return this.uploadedAt[DATA_TYPES[type]] || null;
  }

  /**
   * 加载某类型的最新快照并重建索引。
   * --------------------------------------------------------------
   * 2026-11-25 二次修正（**性能**）：原来是一条
   *
   *   SELECT payload FROM client_data
   *    WHERE user_id=? AND data_type=? AND payload <> '[]'
   *    ORDER BY upload_time DESC, id DESC LIMIT 1
   *
   * `payload <> '[]'` 让 MySQL 先把该类型所有历史快照的 payload 全读出来做比较
   * （考勤 36 行 × ~7.7MB ≈ 278MB），实测 4.6 秒；服务重启/文员上传后的首次
   * 重建也就是这个量级，用户感知是「上传完第一下打开特别慢」。
   *
   * 现在拆成两步，都不碰「全部历史 payload」：
   *   1) 只查最近 5 个快照行的 id（纯元数据，快）；
   *   2) 按主键逐行读 payload，读到第一条非空就停（正常命中第 1 行，0.28 秒）。
   * 空快照（'[]'）仍然被跳过；连续 5 次空上传才会退化成 reset，与旧行为一致。
   */
  private async loadType(type: string): Promise<void> {
    const ids = await this.prisma.$queryRawUnsafe<Array<{ id: number | bigint }>>(
      `SELECT id
         FROM client_data
        WHERE user_id = ? AND data_type = ?
        ORDER BY upload_time DESC, id DESC
        LIMIT 5`,
      this.sourceUserId,
      type,
    );
    if (!ids.length) {
      this.resetType(type);
      return;
    }

    let text: string | null = null;
    for (const row of ids) {
      const rows = await this.prisma.$queryRawUnsafe<Array<{ payload: string }>>(
        `SELECT payload FROM client_data WHERE id = ? LIMIT 1`,
        Number(row.id),
      );
      const payload = rows[0]?.payload;
      // '[]' 是「文员上传了一次空数据」，不是有效快照：跳过它继续看上一版
      if (payload && payload !== '[]') {
        text = payload;
        break;
      }
    }

    if (!text) {
      this.resetType(type);
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      this.logger.error(`data_type=${type} 的 payload 不是合法 JSON，已跳过`);
      return;
    }
    if (!Array.isArray(parsed)) {
      this.logger.warn(`data_type=${type} 的 payload 不是数组，已跳过`);
      return;
    }

    if (type === DATA_TYPES.employees) this.buildEmployeeIndex(parsed as Employee[]);
    else if (type === DATA_TYPES.attendance) this.buildAttendanceIndex(parsed as AttendanceRecord[]);
    else if (type === DATA_TYPES.piecework) this.buildPieceworkIndex(parsed as PieceworkRecord[]);
  }

  /**
   * 读取「包月满勤天数」——来自电脑端「总工资核算-包月计件核算」的设置快照
   * `linggu_timed_calc_settings`（对象型，非数组）。
   * 结构：{ hourlyRate, fullAttendDays, fullAttendDaysByMonth, baseSalaries, ... }。
   *
   * 2026-11-27：满勤天数改按月存储。读取优先级：
   *   1) `fullAttendDaysByMonth`（{ "YYYY-M": 天数 }）—— 电脑端改造后的按月映射；
   *   2) 若没有按月映射（旧版电脑端上传的老快照），把单值 `fullAttendDays` 归属到
   *      该快照 `upload_time` 所在的月份，作为过渡兼容（至少「最近一个月」是对的）。
   * 两者都没有 → 返回 0，前端隐藏「本月包月应全勤」。
   */
  private async loadFullAttendDays(): Promise<void> {
    try {
      const rows = await this.prisma.$queryRawUnsafe<Array<{ payload: string; ut: string }>>(
        `SELECT payload, upload_time AS ut
           FROM client_data
          WHERE user_id = ? AND data_type = ?
          ORDER BY upload_time DESC, id DESC
          LIMIT 1`,
        this.sourceUserId,
        DATA_TYPES.lingguTimed,
      );
      if (!rows.length) return;
      const parsed = JSON.parse(rows[0].payload);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;

      const next = new Map<string, number>();

      const byMonth = parsed.fullAttendDaysByMonth;
      if (byMonth && typeof byMonth === 'object' && !Array.isArray(byMonth)) {
        for (const [k, val] of Object.entries(byMonth as Record<string, unknown>)) {
          if (!/^\d{4}-\d{1,2}$/.test(k)) continue;
          const n = Number(val);
          // 桌面端历史快照存在不补零的键（"2026-9"），入库统一补零，否则按月查询永远落空
          if (Number.isFinite(n) && n > 0) next.set(padMonthKey(k), n);
        }
      }

      // 过渡兼容：没有按月映射、只有单值时，把单值归属到快照上传时间所在月份
      if (next.size === 0) {
        const v = Number(parsed.fullAttendDays);
        const month = monthOfUploadTime(rows[0].ut);
        if (Number.isFinite(v) && v > 0 && month) next.set(month, v);
      }

      if (next.size) this.fullAttendDaysByMonth = next;
    } catch (e) {
      // 满勤天数读取失败不影响主流程（考勤/计件仍正常），只记录告警
      this.logger.warn(`读取包月满勤天数失败：${(e as any)?.message || e}`);
    }
  }

  /**
   * 某月的包月应满勤天数。
   * 严格按 `fullAttendDaysByMonth` 取该月值；查不到（该月未设置）返回 0，
   * 前端据此隐藏「本月包月应全勤」展示、回退到「全勤」。
   * 不再用「当前值」兜底：拿别的月的满勤天数顶替未设置的月份会误导员工。
   */
  getFullAttendDays(month?: string): number {
    if (!month) return 0;
    const m = this.fullAttendDaysByMonth.get(padMonthKey(month));
    return m !== undefined && m > 0 ? m : 0;
  }

  /**
   * 读取「绩效考核扣除记录」——电脑端 `perf_deduction_records` 快照（对象型）。
   * 结构：{ "YYYY-M": { 姓名: { total, entries: [{ date, amount, reason? }] } } }
   * 月份键是**不补零**的桌面端口径（"2026-9"），入库统一补零，否则按月查询永远落空。
   * 记录按**姓名**关联（与计件记录一致，没有工号），因此调用方需传入员工姓名。
   */
  private async loadPerfDeductions(): Promise<void> {
    try {
      const rows = await this.prisma.$queryRawUnsafe<Array<{ payload: string; ut: string }>>(
        `SELECT payload, upload_time AS ut
           FROM client_data
          WHERE user_id = ? AND data_type = ?
          ORDER BY upload_time DESC, id DESC
          LIMIT 1`,
        this.sourceUserId,
        PERF_DEDUCTION_TYPE,
      );
      if (!rows.length) {
        this.perfByMonth = new Map();
        this.perfUploadedAt = '';
        return;
      }
      const parsed = JSON.parse(rows[0].payload);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;

      const next = new Map<string, Map<string, { total: number; entries: PerfDeductionEntry[] }>>();
      for (const [monthKey, byName] of Object.entries(parsed as Record<string, unknown>)) {
        if (!/^\d{4}-\d{1,2}$/.test(monthKey)) continue;
        if (!byName || typeof byName !== 'object' || Array.isArray(byName)) continue;
        const key = padMonthKey(monthKey);
        const map = next.get(key) || new Map();

        for (const [rawName, rawPerson] of Object.entries(byName as Record<string, unknown>)) {
          const name = String(rawName || '').trim();
          if (!name || !rawPerson || typeof rawPerson !== 'object') continue;
          const person = rawPerson as Record<string, unknown>;

          const entries: PerfDeductionEntry[] = [];
          if (Array.isArray(person.entries)) {
            for (const item of person.entries) {
              if (!item || typeof item !== 'object') continue;
              const e = item as Record<string, unknown>;
              const date = String(e.date == null ? '' : e.date).trim();
              const amount = Number(e.amount);
              const reason = typeof e.reason === 'string' ? e.reason.trim() : '';
              if (!date || !(amount > 0)) continue;
              entries.push(reason ? { date, amount: round2(amount), reason } : { date, amount: round2(amount) });
            }
          }
          const declared = Number(person.total);
          const total = Number.isFinite(declared) && declared > 0 ? declared : entries.reduce((s, e) => s + e.amount, 0);

          const prev = map.get(name);
          // 同月出现两种月份键写法时（"2026-9" / "2026-09"），保留明细更完整的一份，避免金额被重复相加
          if (prev && (prev.entries.length >= entries.length)) continue;
          map.set(name, { total: round2(total), entries });
        }
        next.set(key, map);
      }

      this.perfByMonth = next;
      this.perfUploadedAt = String(rows[0].ut || '');
    } catch (e) {
      // 绩效扣除读取失败不影响考勤/计件主流程
      this.logger.warn(`读取绩效考核扣除记录失败：${(e as any)?.message || e}`);
    }
  }

  /** 绩效扣除快照的上传时间（ISO）；无快照返回 null */
  getPerfSnapshotTime(): string | null {
    return this.perfUploadedAt || null;
  }

  /** 某人某月的绩效考核扣除（总额 + 明细，按日期升序）；无记录返回 0/[] */
  perfDeductionOfMonth(name: string, month: string): { total: number; entries: PerfDeductionEntry[] } {
    const person = this.perfByMonth.get(padMonthKey(month))?.get(String(name || '').trim());
    if (!person) return { total: 0, entries: [] };
    return {
      total: round2(person.total),
      entries: [...person.entries].sort((a, b) => a.date.localeCompare(b.date)),
    };
  }

  /**
   * 读取「非计件计时录入」——电脑端 `total_wage_non_piece_timed` 快照（对象型）。
   * 结构：{ "YYYY-MM": [{ id, date, name, hours, note, ... }] }
   * 这是计件人员「额外加班」的唯一口径（员工本人与管理岗查询都走它）。
   */
  private async loadNonPieceTimed(): Promise<void> {
    try {
      const rows = await this.prisma.$queryRawUnsafe<Array<{ payload: string; ut: string }>>(
        `SELECT payload, upload_time AS ut
           FROM client_data
          WHERE user_id = ? AND data_type = ?
          ORDER BY upload_time DESC, id DESC
          LIMIT 1`,
        this.sourceUserId,
        NON_PIECE_TIMED_TYPE,
      );
      if (!rows.length) {
        this.nonPieceByMonth = new Map();
        this.nonPieceUploadedAt = '';
        return;
      }
      const parsed = JSON.parse(rows[0].payload);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;

      const next = new Map<string, Map<string, Array<{ date: string; hours: number; note: string }>>>();
      for (const [monthKey, list] of Object.entries(parsed as Record<string, unknown>)) {
        if (!/^\d{4}-\d{1,2}$/.test(monthKey) || !Array.isArray(list)) continue;
        const key = padMonthKey(monthKey);
        const map = next.get(key) || new Map();
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Record<string, unknown>;
          const name = String(rec.name || '').trim();
          const date = String(rec.date || '').trim();
          const hours = Number(rec.hours);
          if (!name || !date || !(hours > 0)) continue;
          const note = typeof rec.note === 'string' ? rec.note.trim() : '';
          const arr = map.get(name) || [];
          arr.push({ date, hours: round2(hours), note });
          map.set(name, arr);
        }
        next.set(key, map);
      }
      this.nonPieceByMonth = next;
      this.nonPieceUploadedAt = String(rows[0].ut || '');
    } catch (e) {
      this.logger.warn(`读取非计件计时录入失败：${(e as any)?.message || e}`);
    }
  }

  /** 读取「工资核算方式」——`total_wage_calc_modes`：{ "YYYY-M": { 姓名: 'piece'|'monthly'|'mixed' } } */
  private async loadCalcModes(): Promise<void> {
    try {
      const rows = await this.prisma.$queryRawUnsafe<Array<{ payload: string }>>(
        `SELECT payload FROM client_data WHERE user_id = ? AND data_type = ? ORDER BY upload_time DESC, id DESC LIMIT 1`,
        this.sourceUserId,
        CALC_MODES_TYPE,
      );
      if (!rows.length) {
        this.calcModeByMonth = new Map();
        return;
      }
      const parsed = JSON.parse(rows[0].payload);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;

      const next = new Map<string, Map<string, string>>();
      for (const [monthKey, byName] of Object.entries(parsed as Record<string, unknown>)) {
        if (!/^\d{4}-\d{1,2}$/.test(monthKey) || !byName || typeof byName !== 'object' || Array.isArray(byName)) continue;
        const key = padMonthKey(monthKey);
        const map = next.get(key) || new Map();
        for (const [name, mode] of Object.entries(byName as Record<string, unknown>)) {
          const n = String(name || '').trim();
          const v = String(mode || '').trim();
          if (n && (v === 'piece' || v === 'monthly' || v === 'mixed')) map.set(n, v);
        }
        next.set(key, map);
      }
      this.calcModeByMonth = next;
    } catch (e) {
      this.logger.warn(`读取工资核算方式失败：${(e as any)?.message || e}`);
    }
  }

  /** 某人某月的工资核算方式；未设置返回 '' */
  calcModeOf(name: string, month: string): '' | 'piece' | 'monthly' | 'mixed' {
    const v = this.calcModeByMonth.get(padMonthKey(month))?.get(String(name || '').trim());
    return v === 'piece' || v === 'monthly' || v === 'mixed' ? v : '';
  }

  /**
   * 读取「自定义计件分区定义」——`stage_custom_zones` 最新快照（数组型，体积极小）。
   * 结构：[{ key: 'custom_<毫秒时间戳>', label: '牛肝菌打包计件', section, mode, createdAt }]
   * 用途：计件记录 stageKey 为 custom_* 时，把 key 翻译成中文分区名展示。
   * 读不到 / 坏数据时清空映射（界面回退显示原始 key，不影响考勤计件主流程）。
   */
  private async loadCustomStageZones(): Promise<void> {
    try {
      const rows = await this.prisma.$queryRawUnsafe<Array<{ payload: string }>>(
        `SELECT payload FROM client_data WHERE user_id = ? AND data_type = ? ORDER BY upload_time DESC, id DESC LIMIT 1`,
        this.sourceUserId,
        CUSTOM_STAGE_ZONES_TYPE,
      );
      if (!rows.length) {
        this.customZoneLabels = new Map();
        return;
      }
      const parsed = JSON.parse(rows[0].payload);
      if (!Array.isArray(parsed)) return;
      const next = new Map<string, string>();
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const key = typeof rec.key === 'string' ? rec.key.trim() : '';
        const label = typeof rec.label === 'string' ? rec.label.trim() : '';
        if (key && label) next.set(key, label);
      }
      this.customZoneLabels = next;
    } catch (e) {
      this.logger.warn(`读取自定义计件分区失败：${(e as any)?.message || e}`);
    }
  }

  /** 自定义计件分区 key → 中文显示名（供 metricsOfRecord / 视图层翻译 stageKey） */
  getCustomZoneLabels(): Map<string, string> {
    return this.customZoneLabels;
  }

  /** 非计件计时录入快照的上传时间（ISO）；无快照返回 null */
  getNonPieceTimedSnapshotTime(): string | null {
    return this.nonPieceUploadedAt || null;
  }

  /**
   * 某人某月的额外加班（2026-12-30 口径调整）
   * ------------------------------------------------------------------
   * 核算方式 = 包月 → 取智能考勤当天 overtimeHours > 0 的日期；
   * 核算方式 = 计件 / 混合 → 取「总工资核算 → 非计件计时录入」的记录；
   * 未设置 → 暂按智能考勤（并在返回值里带 mode，前端提示口径）。
   * 非计件计时录入同一天可能多条，按日期合并小时、备注用「；」拼接。
   */
  overtimeOfMonth(name: string, empId: string, month: string): {
    mode: '' | 'piece' | 'monthly' | 'mixed';
    source: 'nonPieceTimed' | 'attendance';
    snapshotAt: string | null;
    totalHours: number;
    days: Array<{ date: string; hours: number; note?: string }>;
  } {
    const mode = this.calcModeOf(name, month);
    if (mode === 'piece' || mode === 'mixed') {
      const list = this.nonPieceByMonth.get(padMonthKey(month))?.get(String(name || '').trim()) || [];
      const byDate = new Map<string, { hours: number; notes: string[] }>();
      for (const rec of list) {
        const cur = byDate.get(rec.date) || { hours: 0, notes: [] };
        cur.hours += rec.hours;
        if (rec.note) cur.notes.push(rec.note);
        byDate.set(rec.date, cur);
      }
      const days = [...byDate.entries()]
        .map(([date, v]) => ({ date, hours: round2(v.hours), ...(v.notes.length ? { note: v.notes.join('；') } : {}) }))
        .sort((a, b) => a.date.localeCompare(b.date));
      return {
        mode,
        source: 'nonPieceTimed',
        snapshotAt: this.getNonPieceTimedSnapshotTime(),
        totalHours: round2(days.reduce((s, d) => s + d.hours, 0)),
        days,
      };
    }
    const r = this.overtimeDaysOfMonth(empId, month);
    return {
      mode,
      source: 'attendance',
      snapshotAt: this.getSnapshotTime('attendance'),
      totalHours: r.totalHours,
      days: r.days,
    };
  }

  /* ================= 建索引 ================= */

  private buildEmployeeIndex(list: Employee[]) {
    this.participants = [];
    this.byEmpId.clear();
    this.byIdCard.clear();
    this.byName.clear();

    for (const e of list) {
      if (!e || !e.id) continue;
      this.participants.push(e);
      this.byEmpId.set(String(e.id), e);
      if (e.name) this.byName.set(String(e.name).trim(), e);
      const card = this.normalizeIdCard(e.idCard);
      if (card && /^\d{17}[\dX]$/.test(card)) this.byIdCard.set(card, e);
    }
  }

  private buildAttendanceIndex(list: AttendanceRecord[]) {
    this.attByEmp.clear();
    for (const r of list) {
      if (!r || !r.employeeId || !r.date) continue;
      let m = this.attByEmp.get(r.employeeId);
      if (!m) {
        m = new Map();
        this.attByEmp.set(r.employeeId, m);
      }
      m.set(r.date, {
        status: (r.status || 'absent') as AttStatus,
        ot: Number(r.overtimeHours || 0),
      });
    }
  }

  private buildPieceworkIndex(list: PieceworkRecord[]) {
    this.pwByName.clear();
    this.pwByDateStage.clear();
    this.productionDateSet.clear();

    for (const r of list) {
      if (!r || !r.name) continue;
      const name = String(r.name).trim();
      if (!name) continue;

      const arr = this.pwByName.get(name);
      if (arr) arr.push(r);
      else this.pwByName.set(name, [r]);

      const d = pieceworkDate(r);
      if (!d) continue;
      this.productionDateSet.add(d);

      const gid = String(r.groupId || '');
      for (const m of metricsOfRecord(r, this.customZoneLabels)) {
        /* 组产量键：
         *  - 采收：当日 + 该小组 + 该岗位（不同小组不同产量，绝不能跨组合并）
         *  - 其他阶段：当日 + 阶段。主系统按「组」录入，同一生产日同阶段每行 quantity 相同，
         *    所以取最大值；早期用累加会把 11 个人的产量加 11 次，翻数倍。 */
        const key = m.harvestPart ? `${d}|${gid}|${m.harvestPart}` : `${d}|${m.key}`;
        let g = this.pwByDateStage.get(key);
        if (!g) {
          g = { qty: 0, people: new Set() };
          this.pwByDateStage.set(key, g);
        }
        const groupQty = Number(m.groupQty ?? m.qty) || 0;
        g.qty = Math.max(g.qty, groupQty);
        g.people.add(name);
      }
    }

    this.productionDates = [...this.productionDateSet].sort();
  }

  /* ================= 查询：员工 ================= */

  normalizeIdCard(v: unknown): string {
    return String(v == null ? '' : v)
      .replace(/\s/g, '')
      .toUpperCase();
  }

  /**
   * 按「部门 + 身份证」精确查人；部门为空/口径不符时返回 null。
   * --------------------------------------------------------------
   * 2026-11-26 兼容修正：手机端注册页历史上传的是「鹿茸菇生产部：一阶段~四阶段」
   * （带冒号+阶段后缀），但 employees 快照里 department 字段统一是「鹿茸菇生产部」
   * （阶段信息存在 customValues 自定义列里，不在 department）。原精确相等匹配
   * 导致员工永远匹配不上、走到 EMPLOYEE_DEPT_MISMATCH。
   * 现改为：只要员工 department 精确等于「鹿茸菇生产部」，就接受任意
   * 「鹿茸菇生产部」开头的部门选项；非生产部（双孢菇/综合管理部等）仍严格拒绝。
   */
  findEmployeeByDeptAndIdCard(deptDbValue: string, idCard: string): Employee | null {
    const card = this.normalizeIdCard(idCard);
    if (!/^\d{17}[\dX]$/.test(card)) return null;
    const e = this.byIdCard.get(card);
    if (!e) return null;
    const dept = String(e.department || '').trim();
    if (dept !== deptDbValue) {
      // 兼容「鹿茸菇生产部」系：员工在生产部、选项也以「鹿茸菇生产部」开头 → 通过
      const askedIsProduction = deptDbValue.startsWith(PRODUCTION_DEPT);
      if (!(dept === PRODUCTION_DEPT && askedIsProduction)) return null;
    }
    return e;
  }

  /** 身份证存在但部门不匹配时，返回该员工以便提示「你不在所选部门」 */
  findEmployeeByIdCard(idCard: string): Employee | null {
    const card = this.normalizeIdCard(idCard);
    if (!/^\d{17}[\dX]$/.test(card)) return null;
    return this.byIdCard.get(card) || null;
  }

  getEmployeeById(empId: string): Employee | null {
    return this.byEmpId.get(String(empId)) || null;
  }

  getNameIndex(): Map<string, Employee> {
    return this.byName;
  }

  /* ================= 在职 / 离职 / 管理员范围 ================= */

  /** 该员工是否已离职（resignationDate 有有效日期即离职） */
  isResigned(emp: Employee | null | undefined): boolean {
    return isEmployeeResigned(emp);
  }

  /** 是否在职：档案存在且未离职 */
  isActive(emp: Employee | null | undefined): boolean {
    return !!emp && !this.isResigned(emp);
  }

  /**
   * 是否管理岗：岗位名包含「文员」/「经理」/「主管」/「厂长」任一关键词（2026-12-15 新增经理）。
   * 注意：班长、切菇数据统计 **不算** 管理岗，不要放宽。
   * 本方法只看岗位文本，是否在职由调用方（isActive）另行判断。
   */
  isAdminPosition(position: unknown): boolean {
    const p = String(position == null ? '' : position).trim();
    if (!p) return false;
    return ADMIN_POSITION_KEYWORDS.some((k) => p.includes(k));
  }

  /**
   * 是否属于「鹿茸菇生产部」（2026-11-26 起含下属子部门）。
   * ------------------------------------------------------------------
   * department 的真实取值有两类：
   *   - 「鹿茸菇生产部」                           （管理岗 3 人，未细分阶段）
   *   - 「鹿茸菇生产部：一阶段 / 二阶段 / 三阶段 / 四阶段」（普通员工，按子部门细分）
   * 两者都属于「鹿茸菇生产部」模块的「人员信息」范围，管理岗（生产文员等）
   * 应能查阅**全部**这些人员（含子部门）。
   * 故改为前缀匹配：department 以「鹿茸菇生产部」开头即算生产部；
   * 其余部门（生产部-双孢菇/综合管理部/电商等）仍严格 false。
   */
  isProductionDept(dept: unknown): boolean {
    const d = String(dept == null ? '' : dept).trim();
    if (!d) return false;
    return d === PRODUCTION_DEPT || d.startsWith(PRODUCTION_DEPT + '：');
  }

  /** 是否「在职 + 管理岗」，即具备管理员资格 */
  isAdmin(emp: Employee | null | undefined): boolean {
    return this.isActive(emp) && this.isAdminPosition(emp?.position);
  }

  /**
   * 是否「在职 + 鹿茸菇生产部管理岗」—— 2026-11-26 起管理员的部门口径收紧：
   * 只有「鹿茸菇生产部」内的文员/厂长/主管（袁振强、张华兵、李远灿）才算管理岗，
   * 双孢菇厂长、技术主管、安全主管、采购主管等非生产部管理岗一律排除。
   */
  isProductionAdmin(emp: Employee | null | undefined): boolean {
    return this.isAdmin(emp) && this.isProductionDept(emp?.department);
  }

  /**
   * 是否「在职 + 鹿茸菇生产部班长」（2026-11-26 新增的受限查询角色）。
   * 班长岗位名含「班长」即命中；可查「本部门」人员名单与考勤，不能跨部门。
   * 注意：与 isProductionAdmin 互斥语义——文员/厂长/主管是 isAdmin（看全部），
   * 班长是 isTeamLeader（只看本部门），二者通过调用方分别判定。
   */
  isTeamLeader(emp: Employee | null | undefined): boolean {
    if (!emp) return false;
    if (!this.isActive(emp)) return false;
    if (!this.isProductionDept(emp?.department)) return false;
    const p = String(emp?.position || '').trim();
    return p.includes('班长');
  }

  /** 全部具备管理员资格的人（在职 + 鹿茸菇生产部管理岗）。实测应为 3 人 */
  listAdmins(): Employee[] {
    return this.participants.filter((e) => this.isProductionAdmin(e));
  }

  /** 管理员姓名联想：仅在「在职 + 管理岗」中按姓名片段模糊匹配；q 为空返回全部 */
  searchAdminCandidates(q?: string | null): Employee[] {
    const kw = String(q == null ? '' : q).trim();
    const list = this.listAdmins();
    if (!kw) return list;
    return list.filter((e) => String(e.name || '').trim().includes(kw));
  }

  /**
   * 鹿茸菇生产部人员名单，可按在职状态过滤（2026-12-15 新增 status）：
   *   - 'active'（默认）= 在职人员（原 listActiveEmployees 行为）；
   *   - 'resigned' = 已离职人员（管理员查询历史记录用，按离职日期倒序，最近离职在前）；
   *   - 'all' = 在职 + 离职。
   * q 非空按姓名片段过滤。所有结果都先过 isProductionDept 部门过滤。
   */
  listProductionEmployees(
    q?: string | null,
    status: 'active' | 'resigned' | 'all' = 'active',
  ): Employee[] {
    const kw = String(q == null ? '' : q).trim();
    let list = this.participants.filter((e) => {
      if (!this.isProductionDept(e.department)) return false;
      if (status === 'resigned') return this.isResigned(e);
      if (status === 'active') return this.isActive(e);
      return true;
    });
    if (kw) list = list.filter((e) => String(e.name || '').trim().includes(kw));
    if (status === 'resigned') {
      list = [...list].sort((a, b) =>
        String(b.resignationDate || '').localeCompare(String(a.resignationDate || '')),
      );
    }
    return list;
  }

  /** 在职人员名单（管理员可查范围，2026-11-26 起「鹿茸菇生产部」含下属一~四阶段子部门，实测 247 人在职）；q 非空按姓名片段过滤 */
  listActiveEmployees(q?: string | null): Employee[] {
    return this.listProductionEmployees(q, 'active');
  }

  /**
   * 按工号取「鹿茸菇生产部」员工（**含已离职**，2026-12-15 新增）。
   * 管理员查询离职人员的历史概览/考勤/计件时用这个；
   * 不存在 / 非鹿茸菇生产部 → null。是否允许访问离职人员由调用方按角色判定。
   */
  getProductionEmployeeById(empId: unknown): Employee | null {
    const key = String(empId == null ? '' : empId).trim();
    if (!key) return null;
    const e = this.byEmpId.get(key);
    return e && this.isProductionDept(e.department) ? e : null;
  }

  /** 按工号取「在职」员工；已离职、不存在、或非「鹿茸菇生产部」一律返回 null（班长查询入口用这个） */
  getActiveEmployeeById(empId: unknown): Employee | null {
    const e = this.getProductionEmployeeById(empId);
    return e && this.isActive(e) ? e : null;
  }

  /* ================= 查询：考勤 ================= */

  attendanceMonth(empId: string, month: string): Map<string, { status: AttStatus; ot: number }> {
    const all = this.attByEmp.get(String(empId));
    const out = new Map<string, { status: AttStatus; ot: number }>();
    if (!all) return out;
    for (const [date, v] of all) if (date.startsWith(month)) out.set(date, v);
    return out;
  }

  /**
   * 某人某月的「额外加班小时及对应日期」。
   * 口径：智能考勤里当天 overtimeHours > 0 的日期（按日期升序）。
   * 只有出勤但加班为 0 的日期不返回。
   */
  overtimeDaysOfMonth(empId: string, month: string): { days: Array<{ date: string; hours: number }>; totalHours: number } {
    const att = this.attendanceMonth(empId, month);
    const days: Array<{ date: string; hours: number }> = [];
    for (const [date, v] of att) {
      const hours = round2(Number(v.ot) || 0);
      if (hours > 0) days.push({ date, hours });
    }
    days.sort((a, b) => a.date.localeCompare(b.date));
    return { days, totalHours: round2(days.reduce((s, d) => s + d.hours, 0)) };
  }

  /* ================= 查询：计件 ================= */

  pieceworkOfMonth(name: string, month: string): PieceworkRecord[] {
    const all = this.pwByName.get(String(name).trim()) || [];
    return all.filter((r) => {
      const d = pieceworkDate(r);
      return d && d.startsWith(month);
    });
  }

  /**
   * 当日该阶段的「组产量 / 计件人数」（非采收阶段）。
   * 同一生产日同阶段的记录共享同一个产量，因此取该日最大值而不是累加。
   */
  groupOfDayStage(date: string, stageKey: string): { qty: number; people: number } {
    const g = this.pwByDateStage.get(`${date}|${stageKey}`);
    return g ? { qty: round2(g.qty), people: g.people.size } : { qty: 0, people: 0 };
  }

  /**
   * 采收（四阶段）的「小组产量 / 小组人数」。
   * 只统计**该员工当天所在小组**（groupId）的成员与产量，
   * 以前按「当日 + 岗位」合并全厂所有小组，产量和人数都偏大。
   */
  groupOfHarvest(date: string, groupId: string, part: string): { qty: number; people: number } {
    if (!groupId) return { qty: 0, people: 0 };
    const g = this.pwByDateStage.get(`${date}|${groupId}|${part}`);
    return g ? { qty: round2(g.qty), people: g.people.size } : { qty: 0, people: 0 };
  }

  getLatestProductionDate(): string | null {
    return this.productionDates.length ? this.productionDates[this.productionDates.length - 1] : null;
  }

  getProductionDates(): string[] {
    return this.productionDates;
  }

  /** 某员工有记录的日期（升序） */
  datesOfEmployee(name: string): string[] {
    const all = this.pwByName.get(String(name).trim()) || [];
    const s = new Set<string>();
    for (const r of all) {
      const d = pieceworkDate(r);
      if (d) s.add(d);
    }
    return [...s].sort();
  }

  /* ================= 聚合 ================= */

  /** 某员工某月的出勤/加班/计件汇总 */
  monthStats(name: string, empId: string, month: string) {
    const att = this.attendanceMonth(empId, month);
    let attendanceDays = 0;
    let overtimeHours = 0;
    let full = 0;
    let half = 0;
    let rest = 0;
    let leave = 0;
    let absent = 0;

    for (const [, v] of att) {
      if (v.status === 'full') {
        full++;
        attendanceDays++;
      } else if (v.status === 'half') {
        half++;
        attendanceDays++;
      } else if (v.status === 'rest') rest++;
      else if (v.status === 'leave') leave++;
      else if (v.status === 'absent') absent++;
      overtimeHours += v.ot;
    }

    const recs = this.pieceworkOfMonth(name, month);
    let totalWage = 0;
    const unitQty = new Map<string, number>();
    const stageAgg = new Map<string, { qty: number; wage: number; unit: string; label: string }>();

    for (const r of recs) {
      for (const m of metricsOfRecord(r, this.customZoneLabels)) {
        totalWage += m.wage;

        const sAgg = stageAgg.get(m.key) || { qty: 0, wage: 0, unit: m.unit, label: m.label };
        sAgg.qty += m.qty;
        sAgg.wage += m.wage;
        stageAgg.set(m.key, sAgg);

        if (!EXCLUDED_FROM_PIECE_QTY.includes(m.key) && m.unit) {
          unitQty.set(m.unit, (unitQty.get(m.unit) || 0) + m.qty);
        }
      }
    }

    // 跨阶段单位不同，取占比最大的单位作为「本月计件产量」的口径
    let unit = '';
    let qty = 0;
    if (unitQty.size === 1) {
      unit = [...unitQty.keys()][0];
      qty = [...unitQty.values()][0];
    } else if (unitQty.size > 1) {
      const top = [...unitQty.entries()].sort((a, b) => b[1] - a[1])[0];
      unit = top[0];
      qty = top[1];
    }

    return {
      month,
      attendanceDays,
      overtimeHours: round2(overtimeHours),
      pieceworkQty: round2(qty),
      pieceworkUnit: unit || 'kg',
      pieceworkWage: round2(totalWage),
      attendanceBreakdown: { full, half, rest, leave, absent },
      stageBreakdown: [...stageAgg.entries()]
        .map(([key, v]) => ({
          stageKey: key,
          label: v.label,
          unit: v.unit,
          qty: round2(v.qty),
          wage: round2(v.wage),
        }))
        .sort((a, b) => metricOrder(a.stageKey) - metricOrder(b.stageKey)),
    };
  }

  /** 首页各阶段产量：锚定「本人最近有记录的生产日」，环比上一个本人有记录的生产日 */
  stageMetricsOfEmployee(name: string) {
    const dates = this.datesOfEmployee(name);
    if (!dates.length) {
      return { anchorDate: this.getLatestProductionDate(), metrics: [] as Array<any> };
    }

    const anchor = dates[dates.length - 1];
    const prevDate = dates.length > 1 ? dates[dates.length - 2] : null;

    const all = this.pwByName.get(String(name).trim()) || [];
    const sumOn = (date: string | null) => {
      const m = new Map<string, { qty: number; unit: string; label: string }>();
      if (!date) return m;
      for (const r of all) {
        if (pieceworkDate(r) !== date) continue;
        for (const q of metricsOfRecord(r, this.customZoneLabels)) {
          const cur = m.get(q.key) || { qty: 0, unit: q.unit, label: q.label };
          cur.qty += q.qty;
          m.set(q.key, cur);
        }
      }
      return m;
    };

    const cur = sumOn(anchor);
    const prev = sumOn(prevDate);

    const metrics = [...cur.entries()]
      .map(([key, v]) => {
        const p = prev.get(key)?.qty ?? 0;
        return {
          stageKey: key,
          label: v.label,
          unit: v.unit,
          value: round2(v.qty),
          prevValue: round2(p),
          delta: p > 0 ? round4((v.qty - p) / p) : null,
          date: anchor.slice(5),
        };
      })
      .filter((x) => x.value > 0 || x.prevValue > 0)
      .sort((a, b) => metricOrder(a.stageKey) - metricOrder(b.stageKey));

    return { anchorDate: anchor, metrics };
  }
}

/* ================= 工具 ================= */

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * 从快照 upload_time 提取「YYYY-M」月份，用于旧版单值满勤天数的过渡归属。
 * 兼容 ISO（"2026-11-14T12:04:19.943Z"）与 MySQL 本地时间（"2026-11-14 12:04:19.943"）两种格式。
 */
export function monthOfUploadTime(ut: string | null | undefined): string | null {
  const s = String(ut ?? '').trim();
  if (!s) return null;
  const m = s.match(/^(\d{4})[-\/](\d{1,2})/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (!y || mo < 1 || mo > 12) return null;
  return `${y}-${String(mo).padStart(2, '0')}`;
}

/**
 * 解析离职日期字符串，支持：
 *   - YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
 *   - YYYY年MM月DD日
 *   - YYYYMMDD
 *   - 其他 Date 构造器可识别的格式
 * 返回 Date；无法解析（空串 / 无 / - / 乱码）返回 null。
 *
 * 口径复刻自主项目 G:\工作台源码\app_17afy5etntq\src\data\personnel.ts（第 195-218 行），
 * 为保证同一份快照在两个仓库得到完全相同的「在职/离职」结论，逻辑逐行对齐，改动前请同步两边。
 */
export function parseResignationDate(dateStr: unknown): Date | null {
  const s = String(dateStr == null ? '' : dateStr).trim();
  if (!s) return null;
  // 中文格式：YYYY年MM月DD日
  const cnMatch = s.match(/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?$/);
  if (cnMatch) {
    const d = new Date(Number(cnMatch[1]), Number(cnMatch[2]) - 1, Number(cnMatch[3]));
    if (!isNaN(d.getTime())) return d;
  }
  // 纯数字 YYYYMMDD
  const numMatch = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (numMatch) {
    const d = new Date(Number(numMatch[1]), Number(numMatch[2]) - 1, Number(numMatch[3]));
    if (!isNaN(d.getTime())) return d;
  }
  // YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
  const d = new Date(s.replace(/[/.]/g, '-'));
  if (!isNaN(d.getTime())) return d;
  // 兜底：原始字符串
  const d2 = new Date(s);
  if (!isNaN(d2.getTime())) return d2;
  return null;
}

/**
 * 离职判据（权威口径）：resignationDate 能被解析为有效日期 → 已离职。
 * 空串 / 无 / - / 非法格式 → 在职。
 * ⚠️ 不看该日期是否已过去（实测 0 人是未来日期，简化处理）。
 * ⚠️ resignationProcessStatus（未办理/已办理）只是手续状态，**不是**离职判据。
 */
export function isEmployeeResigned(emp: { resignationDate?: unknown } | null | undefined): boolean {
  return parseResignationDate(emp?.resignationDate) !== null;
}

export function pieceworkDate(r: PieceworkRecord): string | null {
  const y = Number(r?.year);
  const m = Number(r?.month);
  const d = Number(r?.day);
  if (!y || !m || !d) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/**
 * 一条计件记录可能对应多个「产量指标」。
 *  - 普通阶段（phase1/2/3、drying、freshPack）：quantity + unit
 *  - 鲜菇采收（harvest）：结构特殊，产量在 positionDetail 里，分
 *      鲜菇采收（kg）/ 鲜菇包装（件）/ 切根包装（件）三项
 *
 * ⚠️ 采收三个岗位的字段口径（2026-11-25 核对主系统与真实快照后确定）：
 *  - `positionDetail[x].yield` = **该岗位的组级产量**（同一小组同一天每行相同）
 *  - `positionDetail[x].qty`   = **个人分摊产量**（= 组级产量 ÷ 小组人数，主系统算工资用它）
 *  - `positionDetail[x].wage`  = 个人工资
 *  因此「个人产量」必须取 qty，早期版本取 yield 会把组产量当成个人产量（偏大 N 倍）。
 */
export interface MetricQty {
  key: string;
  label: string;
  unit: string;
  /** 个人产量 */
  qty: number;
  wage: number;
  /** 组级产量（采收=该岗位的组产量；其他阶段=当日该阶段共享产量，与个人相同） */
  groupQty?: number;
  /** 采收岗位名，用于按「日期 + 小组 + 岗位」定位组产量；非采收为空 */
  harvestPart?: string;
}

const HARVEST_PARTS: Array<{ name: string; unit: string }> = [
  { name: '鲜菇采收', unit: 'kg' },
  { name: '鲜菇包装', unit: '件' },
  // 2026-11-25 用户口径：切根包装按「件」采集（原写 kg 导致概览单位错误）
  { name: '切根包装', unit: '件' },
];

export function metricsOfRecord(r: any, customZoneLabels?: Map<string, string>): MetricQty[] {
  if (r?.stageKey === 'harvest' && r?.positionDetail && typeof r.positionDetail === 'object') {
    const out: MetricQty[] = [];
    for (const part of HARVEST_PARTS) {
      const v = r.positionDetail[part.name];
      if (!v) continue;
      const groupQty = Number(v.yield ?? 0);
      // 老数据可能没有 qty 字段：只有在 qty 完全缺失时才回退到 yield
      const qty =
        typeof v.qty === 'number' ? v.qty : v.qty == null ? groupQty : Number(v.qty);
      const wage = Number(v.wage ?? 0);
      if (qty > 0 || wage > 0) {
        out.push({
          key: `harvest:${part.name}`,
          label: part.name,
          unit: part.unit,
          qty,
          wage,
          groupQty,
          harvestPart: part.name,
        });
      }
    }
    if (out.length) return out;
  }

  const qty = Number(r?.quantity || 0);
  if (qty <= 0) return [];
  const meta = STAGE_META[r?.stageKey];
  /* freshPack（鲜菇包装计件）下有两个内置岗位：移库转运（架）/ 鲜菇包装（件），
   * 记录里 position 才是真正的业务标识，优先用它，避免二阶段叉车工被显示成「鲜菇包装」。 */
  const posLabel = String(r?.position || '').trim();

  /**
   * drying 是个「混合桶」：同一个 stageKey 里装了两块完全不同的业务
   * ----------------------------------------------------------------
   * 实测最新快照（id=2062）：
   *   下架机操作员 251 行，单位「袋」  → 采收下架计件（2,167,331 袋）
   *   烘干包装工 / 粉碎机器操作员 / 菇根搬运 / 叉车工 等 375 行，单位「kg」→ 烘干包装
   * 以前把整个 drying 都叫「烘干包装」，于是「下架机操作员」的产量被标成
   * 「烘干包装 679,129 袋」（单位还串了：袋和 kg 被算进同一行）。
   *
   * 现在按记录**自身的字段动态识别**，而不是给整个 stageKey 写死名字：
   *   1) 岗位名含「下架」→ 采收下架计件（主判据，最贴近业务）
   *   2) 否则单位为「袋」→ 同样算采收下架（兜住岗位名被改写的行）
   *   3) 其余（kg）→ 烘干包装
   * key 一并拆成 drying:unload / drying:pack，否则两块业务的产量会在
   * 「本月各阶段明细」里被加到一起（袋 + kg 相加，数没意义）。
   */
  if (r?.stageKey === 'drying') {
    const unitRaw = String(r?.unit || '');
    const isUnload = /下架/.test(posLabel) || unitRaw === '袋';
    return [
      {
        key: isUnload ? 'drying:unload' : 'drying:pack',
        label: isUnload ? '采收下架计件' : '烘干包装',
        unit: unitRaw || (isUnload ? '袋' : 'kg'),
        qty,
        wage: Number(r?.dailyWage || 0),
        groupQty: qty,
      },
    ];
  }

  /**
   * 自定义分区（custom_<时间戳>）不在 STAGE_META 里，必须用快照里的 label 兜底翻译，
   * 否则界面会把内部 key（如 custom_1797753587367）直接显示出来（2026-12-30 线上乱码）。
   */
  const label =
    r?.stageKey === 'freshPack' && posLabel
      ? posLabel
      : meta?.label ||
        (r?.stageKey ? customZoneLabels?.get(String(r.stageKey)) : '') ||
        String(r?.stageKey || '其他');
  return [
    {
      key: String(r?.stageKey || 'unknown'),
      label,
      unit: String(r?.unit || meta?.unit || ''),
      qty,
      wage: Number(r?.dailyWage || 0),
      groupQty: qty,
    },
  ];
}

const METRIC_ORDER = [
  'harvest:鲜菇采收',
  'harvest:鲜菇包装',
  'harvest:切根包装',
  'harvest',
  /* drying 拆成两块业务后的顺序（沿用原来的位置，见 metricsOfRecord 注释） */
  'drying:unload',
  'drying:pack',
  'drying',
  'freshPack',
  'phase1',
  'phase2',
  'phase3',
];

function metricOrder(key: string): number {
  const i = METRIC_ORDER.indexOf(key);
  return i < 0 ? 99 : i;
}

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function round4(n: number): number {
  return Math.round((Number(n) || 0) * 10000) / 10000;
}

function stageOrder(key: string): number {
  const order = ['harvest', 'drying', 'freshPack', 'phase1', 'phase2', 'phase3'];
  const i = order.indexOf(key);
  return i < 0 ? 99 : i;
}
