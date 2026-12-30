import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BusinessDataService } from '../data/business-data.service';
import { JwtAuthGuard, AuthUser } from '../auth/jwt-auth.guard';
import { ActiveEmployeeGuard } from '../auth/active-employee.guard';
import { CurrentUser } from '../auth/current-user.decorator';

/**
 * 员工本人工资条（2026-12-24 新增）
 * ------------------------------------------------------------------
 * 数据来源：电脑端「总工资核算 → 工资条」由文员发布到 payslip_batches / payslip_items
 * （与扫码查询共用同一套表），不是实时总工资核算。
 *
 *   GET /api/payslip/my?month=YYYY-MM
 *     返回 months（已下发的月份列表，倒序）+ current（所选月份本人工资条）
 *     主体只取 token 里的 empId，服务端不接受前端传入姓名/工号；
 *     匹配顺序：employee_key → 姓名 + 手机号后 4 位 → 姓名唯一匹配。
 *     表不存在（还没发布过工资条）时返回空列表，不报错。
 */

interface PayslipLine {
  label: string;
  value: string;
  group?: string;
}

interface PayslipBatchRow {
  id: number;
  month: string;
  title: string | null;
  columns_json: string | null;
  created_at: Date | string | null;
  updated_at: Date | string | null;
}

interface PayslipItemRow {
  id: number;
  month: string;
  employee_key: string;
  name: string;
  emp_no: string;
  department: string;
  position: string;
  phone_tail: string;
  items_json: string | null;
  total_amount: string | null;
}

function safeParseArray(raw: unknown): any[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function normName(v: unknown): string {
  return String(v == null ? '' : v).replace(/[\s\u3000]/g, '');
}

function tail4(v: unknown): string {
  const digits = String(v == null ? '' : v).replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : '';
}

function toIso(v: Date | string | null | undefined): string {
  if (!v) return '';
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

function isMonth(s: unknown): s is string {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s || ''));
}

@Controller()
@UseGuards(JwtAuthGuard, ActiveEmployeeGuard)
export class PayslipController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: BusinessDataService,
  ) {}

  @Get('payslip/my')
  async myPayslip(@CurrentUser() u: AuthUser, @Query('month') month?: string) {
    const empty = { months: [] as any[], current: null as any, reason: 'not_published' };

    let batches: PayslipBatchRow[];
    try {
      batches = await this.prisma.$queryRawUnsafe<PayslipBatchRow[]>(
        `SELECT id, month, title, columns_json, created_at, updated_at
         FROM payslip_batches ORDER BY month DESC, id DESC`,
      );
    } catch {
      // 表尚未创建（还没发布过工资条）
      return empty;
    }
    if (!Array.isArray(batches) || batches.length === 0) return empty;

    const months = batches.map((b) => ({
      month: b.month,
      title: b.title || '',
      publishedAt: toIso(b.updated_at || b.created_at),
    }));

    const wantMonth = isMonth(month) ? month : '';
    const batch = wantMonth ? batches.find((b) => b.month === wantMonth) : batches[0];
    if (!batch) {
      return { months, current: null, reason: 'not_published' };
    }

    await this.data.ensureFresh();
    const emp = this.data.getEmployeeById(String(u.empId));
    const name = normName(emp?.name || u.name || '');
    const phoneTail = tail4(emp?.phone);

    let rows: PayslipItemRow[] = [];
    try {
      const cols = `id, month, employee_key, name, emp_no, department, position, phone_tail, items_json, total_amount`;

      rows = await this.prisma.$queryRawUnsafe<PayslipItemRow[]>(
        `SELECT ${cols} FROM payslip_items WHERE batch_id = ? AND employee_key = ? LIMIT 5`,
        batch.id,
        String(u.empId),
      );

      if (rows.length === 0 && name && phoneTail.length === 4) {
        const byPhone = await this.prisma.$queryRawUnsafe<PayslipItemRow[]>(
          `SELECT ${cols} FROM payslip_items WHERE batch_id = ? AND phone_tail = ? LIMIT 10`,
          batch.id,
          phoneTail,
        );
        const hit = byPhone.filter((r) => normName(r.name) === name);
        if (hit.length === 1) rows = hit;
      }

      if (rows.length === 0 && name) {
        const all = await this.prisma.$queryRawUnsafe<PayslipItemRow[]>(
          `SELECT ${cols} FROM payslip_items WHERE batch_id = ? LIMIT 600`,
          batch.id,
        );
        const hit = all.filter((r) => normName(r.name) === name);
        if (hit.length === 1) rows = hit;
      }
    } catch {
      rows = [];
    }

    if (rows.length === 0) {
      return { months, current: null, reason: 'not_found' };
    }

    const row = rows[0];
    const items: PayslipLine[] = safeParseArray(row.items_json)
      .map((it) => ({
        label: String(it?.label || ''),
        value: it?.value == null ? '' : String(it.value),
        group: String(it?.group || ''),
      }))
      .filter((it) => it.label);

    return {
      months,
      current: {
        month: batch.month,
        title: batch.title || '',
        publishedAt: toIso(batch.updated_at || batch.created_at),
        name: row.name || '',
        empNo: row.emp_no || '',
        department: row.department || '',
        position: row.position || '',
        columns: safeParseArray(batch.columns_json),
        items,
        total: row.total_amount == null ? '' : String(row.total_amount),
      },
      reason: '',
    };
  }
}
