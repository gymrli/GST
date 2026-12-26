/**
 * 整合数据服务
 *
 * 整合所有操作者的本地数据库，提供只读浏览和文件导出功能。
 * 仅供应用拥有者（管理员）使用，不可操作具体数据。
 */

import { loadEmployees } from '@/data/hrmService';
import { loadTalents } from '@/data/hrmService';
import { buildMergedDataset } from '@/services/stageDataService';

export interface ConsolidatedSnapshot {
  timestamp: string;
  employees: SimpleEmployee[];
  talents: SimpleTalent[];
  attendance: SimpleRecord[];
  stageProduction: SimpleRecord[];
  summary: {
    totalEmployees: number;
    totalTalents: number;
    totalAttendanceRecords: number;
    totalStageProductionRecords: number;
  };
}

export interface SimpleEmployee {
  id: string;
  name: string;
  department: string;
  position: string;
  status: string;
  hireDate?: string;
}

export interface SimpleTalent {
  id: string;
  name: string;
  position: string;
  source: string;
  status: string;
}

export interface SimpleRecord {
  id: string;
  date: string;
  type: string;
  value: string | number;
}

const OWNER_FLAG_KEY = 'is_app_owner';

export function isAppOwner(): boolean {
  try {
    return localStorage.getItem(OWNER_FLAG_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setAppOwner(flag: boolean): void {
  try {
    if (flag) {
      localStorage.setItem(OWNER_FLAG_KEY, 'true');
    } else {
      localStorage.removeItem(OWNER_FLAG_KEY);
    }
  } catch {
    // ignore
  }
}

/**
 * 获取整合数据快照
 *
 * 从所有本地存储（localStorage + IndexedDB）读取数据，
 * 汇总为一个完整的数据快照，供只读浏览和导出使用。
 */
export async function getConsolidatedSnapshot(): Promise<ConsolidatedSnapshot> {
  const employees = loadEmployees();
  const talents = loadTalents();

  let attendance: SimpleRecord[] = [];
  let stageProduction: SimpleRecord[] = [];

  try {
    const now = new Date();
    const dataset = await buildMergedDataset(now.getFullYear(), now.getMonth() + 1, { allMonths: true });

    if (dataset?.phase2) {
      const phase2Keys = Object.keys(dataset.phase2);
      attendance = phase2Keys.map((date, i) => {
        const data = dataset.phase2[date];
        return {
          id: `att_${i}`,
          date,
          type: '洁净区产能',
          value: data?.totalBags ?? 0,
        };
      });
    }

    if (dataset?.phase3) {
      const phase3Keys = Object.keys(dataset.phase3);
      stageProduction = phase3Keys.map((date, i) => {
        const data = dataset.phase3[date];
        return {
          id: `prod_${i}`,
          date,
          type: '三阶段产能',
          value: data?.totalBags ?? 0,
        };
      });
    }
  } catch {
    // ignore
  }

  return {
    timestamp: new Date().toISOString(),
    employees: employees.map((e) => ({
      id: e.id,
      name: e.name,
      department: e.department || '',
      position: e.position || '',
      status: e.resignationDate ? '已离职' : '在职',
      hireDate: e.hireDate,
    })),
    talents: talents.map((t) => ({
      id: t.id,
      name: t.name,
      position: (t as any).targetPosition || '',
      source: (t as any).source || '',
      status: (t as any).status || '待处理',
    })),
    attendance,
    stageProduction,
    summary: {
      totalEmployees: employees.length,
      totalTalents: talents.length,
      totalAttendanceRecords: attendance.length,
      totalStageProductionRecords: stageProduction.length,
    },
  };
}

/**
 * 将整合数据导出为 Excel 文件
 */
export async function exportConsolidatedToExcel(): Promise<Blob | null> {
  if (!isAppOwner()) {
    throw new Error('仅应用拥有者可导出数据');
  }

  const snapshot = await getConsolidatedSnapshot();

  try {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();

    if (snapshot.employees.length > 0) {
      const ws = XLSX.utils.json_to_sheet(
        snapshot.employees.map((e) => ({
          ID: e.id,
          姓名: e.name,
          部门: e.department,
          职位: e.position,
          状态: e.status,
          入职日期: e.hireDate || '',
        }))
      );
      XLSX.utils.book_append_sheet(wb, ws, '员工明细');
    }

    if (snapshot.talents.length > 0) {
      const ws = XLSX.utils.json_to_sheet(
        snapshot.talents.map((t) => ({
          ID: t.id,
          姓名: t.name,
          目标岗位: t.position,
          来源: t.source,
          状态: t.status,
        }))
      );
      XLSX.utils.book_append_sheet(wb, ws, '人才库');
    }

    if (snapshot.attendance.length > 0) {
      const ws = XLSX.utils.json_to_sheet(
        snapshot.attendance.map((a) => ({
          ID: a.id,
          日期: a.date,
          类型: a.type,
          详情: a.value,
        }))
      );
      XLSX.utils.book_append_sheet(wb, ws, '产能记录');
    }

    if (snapshot.stageProduction.length > 0) {
      const ws = XLSX.utils.json_to_sheet(
        snapshot.stageProduction.map((s) => ({
          ID: s.id,
          日期: s.date,
          类型: s.type,
          数值: s.value,
        }))
      );
      XLSX.utils.book_append_sheet(wb, ws, '阶段产能');
    }

    const summaryRows = [
      { 数据类型: '员工明细', 数量: snapshot.summary.totalEmployees },
      { 数据类型: '人才库', 数量: snapshot.summary.totalTalents },
      { 数据类型: '产能记录', 数量: snapshot.summary.totalAttendanceRecords },
      { 数据类型: '阶段产能', 数量: snapshot.summary.totalStageProductionRecords },
      { 数据类型: '导出时间', 数量: new Date(snapshot.timestamp).toLocaleString('zh-CN') },
    ];
    const summaryWs = XLSX.utils.json_to_sheet(summaryRows);
    XLSX.utils.book_append_sheet(wb, summaryWs, '数据概览');

    const excelBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    return new Blob([excelBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
  } catch (err) {
    console.error('[ConsolidatedData] Excel 导出失败:', err);
    return null;
  }
}

export async function downloadConsolidatedExcel(): Promise<void> {
  const blob = await exportConsolidatedToExcel();
  if (!blob) {
    throw new Error('导出失败');
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const date = new Date().toISOString().split('T')[0];
  a.href = url;
  a.download = `全部数据导出_${date}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
