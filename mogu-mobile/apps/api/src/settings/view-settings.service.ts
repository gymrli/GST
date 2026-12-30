import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * 员工查阅权限开关（2026-11-29）
 * ------------------------------------------------------------------
 * 管理员在手机端/小程序「我的 → 查阅权限设置」里控制员工端能看到哪些内容。
 * 全表只有一行（id=1），5 个布尔开关，默认全部开启（保持历史行为）。
 *
 * 为什么用原生 SQL 建表而不加 Prisma model：
 * 线上是 `tsc` 构建 + 直接跑 dist，不走 `prisma generate / db push`；
 * 加 model 会让部署多一步且容易漏，故这里用 `CREATE TABLE IF NOT EXISTS` 自愈。
 */
export interface ViewSettings {
  /** 个人产量（概览产量卡、计件「个人产量」列、本月产量） */
  personalOutput: boolean;
  /** 小组产量（计件「小组产量」列） */
  groupOutput: boolean;
  /** 人数（计件「人数」列） */
  headcount: boolean;
  /** 计件工资（概览参考工资、计件工资列/汇总） */
  pieceworkWage: boolean;
  /** 历史出勤记录（关闭后只能查当月考勤） */
  attendanceHistory: boolean;
}

export const DEFAULT_VIEW_SETTINGS: ViewSettings = {
  personalOutput: true,
  groupOutput: true,
  headcount: true,
  pieceworkWage: true,
  attendanceHistory: true,
};

/** 前端字段名 → 数据库列名 */
const COLUMNS: Array<[keyof ViewSettings, string]> = [
  ['personalOutput', 'personal_output'],
  ['groupOutput', 'group_output'],
  ['headcount', 'headcount'],
  ['pieceworkWage', 'piecework_wage'],
  ['attendanceHistory', 'attendance_history'],
];

@Injectable()
export class ViewSettingsService implements OnModuleInit {
  private readonly logger = new Logger(ViewSettingsService.name);
  /** 设置极少变动，读一次缓存到进程内存；写入时同步更新缓存 */
  private cache: ViewSettings | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    try {
      await this.prisma.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS mobile_view_settings (
           id INT NOT NULL PRIMARY KEY,
           personal_output TINYINT(1) NOT NULL DEFAULT 1,
           group_output TINYINT(1) NOT NULL DEFAULT 1,
           headcount TINYINT(1) NOT NULL DEFAULT 1,
           piecework_wage TINYINT(1) NOT NULL DEFAULT 1,
           attendance_history TINYINT(1) NOT NULL DEFAULT 1,
           updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
         ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      );
      await this.prisma.$executeRawUnsafe(`INSERT IGNORE INTO mobile_view_settings (id) VALUES (1)`);
    } catch (e: any) {
      this.logger.error(`初始化 mobile_view_settings 失败：${e?.message || e}`);
    }
  }

  /** 读取当前设置；表异常时回落到「全开」，保证员工端不因设置表故障而看不到数据 */
  async get(): Promise<ViewSettings> {
    if (this.cache) return this.cache;
    try {
      const rows = await this.prisma.$queryRawUnsafe<any[]>(
        `SELECT * FROM mobile_view_settings WHERE id = 1 LIMIT 1`,
      );
      const r = rows?.[0];
      this.cache = r
        ? {
            personalOutput: Number(r.personal_output) !== 0,
            groupOutput: Number(r.group_output) !== 0,
            headcount: Number(r.headcount) !== 0,
            pieceworkWage: Number(r.piecework_wage) !== 0,
            attendanceHistory: Number(r.attendance_history) !== 0,
          }
        : { ...DEFAULT_VIEW_SETTINGS };
    } catch (e: any) {
      this.logger.error(`读取查阅权限设置失败，按全部放开处理：${e?.message || e}`);
      this.cache = { ...DEFAULT_VIEW_SETTINGS };
    }
    return this.cache;
  }

  /** 局部更新：只接受 5 个已知字段的布尔值，其余忽略 */
  async update(patch: Partial<ViewSettings>): Promise<ViewSettings> {
    const next = { ...(await this.get()) };
    for (const [key] of COLUMNS) {
      const v = (patch as any)?.[key];
      if (typeof v === 'boolean') next[key] = v;
    }
    const values = COLUMNS.map(([key]) => (next[key] ? 1 : 0));
    await this.prisma.$executeRawUnsafe(
      `UPDATE mobile_view_settings
          SET personal_output = ?, group_output = ?, headcount = ?, piecework_wage = ?, attendance_history = ?
        WHERE id = 1`,
      ...values,
    );
    this.cache = next;
    return next;
  }
}
