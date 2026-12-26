import { useState, useMemo, lazy, Suspense, useCallback } from 'react';
import { Users, UserCircle, CalendarCheck, ScanLine } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { useAppData } from '@/components/Layout';
import { usePersonnelData } from '@/context/PersonnelContext';
import PersonStatusRecognitionDialog, { type PersonInfoApply } from '@/components/hrm/PersonStatusRecognitionDialog';
import { toast } from 'sonner';
import {
  type IEmployee,
  createEmployeeId,
  employeeIdCardKey,
  employeePhoneKey,
  employeeNameDeptKey,
} from '@/data/personnel';
import { calculateAgeFromIdCard, calculateGenderFromIdCard } from '@/data/hrmService';
import { PLACEHOLDER_PHONE, PLACEHOLDER_ID_CARD } from '@/services/personStatusParser';
import { formatDateYmd } from '@/lib/dateFormat';
import { ModuleRefreshButton } from '@/components/ModuleRefreshButton';
import { PageHeader } from '@/components/layout/PageHeader';
import { useModuleRefresh } from '@/hooks/useModuleRefresh';

const EmployeeDetail = lazy(() => import('./sections/EmployeeDetail'));
const EmployeeArchive = lazy(() => import('./sections/EmployeeArchive'));
const LeaveAttendance = lazy(() => import('./sections/LeaveAttendance'));

const TAB_CONFIG = [
  { key: 'detail', label: '人员明细', icon: Users, description: '管理企业所有在职及离职人员信息，支持增删改查与Excel导入导出' },
  { key: 'archive', label: '员工档案', icon: UserCircle, description: '以卡片形式浏览员工档案，支持按姓名搜索' },
  { key: 'attendance', label: '假勤统计', icon: CalendarCheck, description: '查看员工出勤、加班、请假等假勤统计数据' },
];

const TAB_SKELETON = (
  <div className="flex items-center justify-center h-40 animate-pulse bg-muted/30 rounded-lg text-muted-foreground text-sm">
    加载中...
  </div>
);

export default function PersonnelPage() {
  const [activeTab, setActiveTab] = useState('detail');
  const { department } = useAppData();
  // 当前部门的人员数据（Layout 已按部门注入不同 Provider）
  const { employees, setEmployees } = usePersonnelData();
  const [statusRecogOpen, setStatusRecogOpen] = useState(false);
  /**
   * 模块级刷新：只重建当前 Tab 的派生视图（假勤统计的月度汇总、人员明细的分组计数等），
   * 通过给 Suspense 换 key 让子组件按当前 employees / attendance_records 重新挂载计算。
   * 不调用任何 set*Records，因此不会写回、不会上传、不会改动任何一条人员或考勤记录。
   */
  const { tick: refreshTick, refresh: handleModuleRefresh } = useModuleRefresh();

  /**
   * 人员状态识别结果应用（2026-10-23 脱岗口径）：
   * - 入职 → 写入入职日期、清空离职/脱岗日期（恢复在职）
   * - 离职 → 只写入离职日期，脱岗日期清空（不填入）
   * - 脱岗 → 备注追加「脱岗」，并自动写入离职日期 + 脱岗日期（两者同口径）；
   *   工资核算据此显示「脱岗」且所有数据为 0
   */
  const handleApplyStatusUpdates = useCallback(
    (updates: {
      employeeId: string;
      name: string;
      status: string;
      date?: string;
      create?: boolean;
      /** 重复进厂：原档案第一次进厂时间，写入备注（2026-12-17） */
      firstHireDate?: string;
    }[]) => {
      // 新增建档（状态识别里的「勾选新增」）
      const creates = updates.filter((u) => u.create && u.name);
      const byId = new Map(
        updates.filter((u) => u.employeeId).map((u) => [u.employeeId, u]),
      );
      const today = formatDateYmd(new Date());
      let changed = 0;
      setEmployees((prev) => {
        const next = prev.map((emp) => {
          const u = byId.get(emp.id);
          if (!u) return emp;
          changed += 1;
          const patch: Partial<IEmployee> = {};
          if (u.status === '入职') {
            patch.hireDate = u.date || emp.hireDate;
            patch.resignationDate = undefined;
            patch.absenceDate = undefined;
          } else if (u.status === '离职') {
            patch.resignationDate = u.date || today;
            // 只显示离职日期：非脱岗人员不得残留脱岗日期（否则工资会被清零）
            patch.absenceDate = undefined;
          } else if (u.status === '脱岗') {
            const resignDate = u.date || today;
            const remark = emp.remarks?.includes('脱岗') ? emp.remarks : `${emp.remarks || ''} 脱岗`.trim();
            patch.remarks = remark;
            patch.resignationDate = resignDate;
            patch.absenceDate = resignDate;
            patch.resignationProcessStatus = '未办理';
          }
          // 重复进厂处置：把第一次进厂时间写入备注（不覆盖已有备注）
          if (u.firstHireDate) {
            const first = String(u.firstHireDate).slice(0, 10);
            if (first) {
              const base = patch.remarks ?? emp.remarks ?? '';
              const tag = `第一次进厂时间：${first}`;
              if (!base.includes(tag)) {
                patch.remarks = `${base ? `${base}；` : ''}重复进厂（${tag}）`;
              }
            }
          }
          return { ...emp, ...patch };
        });
        // 新增人员（占位电话/身份证，后续补齐）
        creates.forEach((u) => {
          next.push({
            id: createEmployeeId(next.map((e) => e.id)),
            name: u.name,
            gender: '男',
            phone: PLACEHOLDER_PHONE,
            idCard: PLACEHOLDER_ID_CARD,
            age: 0,
            department: department === 'bsm' ? '双孢菇生产部' : '鹿茸菇生产部',
            position: '',
            supervisor: '',
            hireDate: u.date || today,
            education: '',
            address: '',
            householdAddress: '',
            bankAccount: '',
            bankName: '',
            resignationProcessStatus: '未办理',
            emergencyContact: '',
            emergencyPhone: '',
            isRegularEmployee: false,
            remarks: '',
          });
        });
        return next;
      });
      toast.success(`已更新 ${changed} 名人员状态${creates.length > 0 ? `，新增 ${creates.length} 名人员` : ''}（${department === 'bsm' ? '双孢菇生产部' : '鹿茸菇生产部'}）`);
    },
    [setEmployees, department]
  );

  /**
   * 人员信息应用（2026-11-29）：
   *  - 已建档：只补空缺字段（电话 / 身份证 / 住址 / 性别），不覆盖已有内容；
   *  - 未建档：按新增人员处理（身份证可反推年龄/性别）。
   */
  const handleApplyPersonInfo = useCallback(
    (records: PersonInfoApply[]) => {
      let updated = 0;
      let added = 0;
      const today = formatDateYmd(new Date());
      setEmployees((prev) => {
        const next = [...prev];
        const indexById = new Map(next.map((e, i) => [e.id, i]));
        records.forEach((r) => {
          if (r.employeeId) {
            const idx = indexById.get(r.employeeId);
            if (idx === undefined) return;
            const emp = next[idx];
            const patch: Partial<IEmployee> = { ...emp };
            if (r.phone && !emp.phone) patch.phone = r.phone;
            if (r.address && !emp.address) patch.address = r.address;
            if (r.gender && !emp.gender) patch.gender = r.gender;
            if (r.idCard && !emp.idCard) {
              patch.idCard = r.idCard;
              const g = calculateGenderFromIdCard(r.idCard);
              const a = calculateAgeFromIdCard(r.idCard);
              if (g) patch.gender = g;
              if (a !== null) patch.age = a;
            }
            next[idx] = patch as IEmployee;
            updated += 1;
          } else {
            // 同一人已存在（例如同一批里「状态识别」刚建档）→ 只补空缺字段，避免重复建档
            // 身份口径：身份证 > 电话 > 姓名+主部门（占位符不参与）
            const idcKey = employeeIdCardKey(r);
            const phoneKey = employeePhoneKey(r);
            const nameKey = employeeNameDeptKey({
              name: r.name,
              department: department === 'bsm' ? '双孢菇生产部' : '鹿茸菇生产部',
            });
            const existingIdx = next.findIndex((e) => {
              if (idcKey && employeeIdCardKey(e) === idcKey) return true;
              if (phoneKey && employeePhoneKey(e) === phoneKey) return true;
              return !!nameKey && employeeNameDeptKey(e) === nameKey;
            });
            if (existingIdx >= 0) {
              const emp = next[existingIdx];
              const patch: Partial<IEmployee> = { ...emp };
              if (r.phone && !emp.phone) patch.phone = r.phone;
              if (r.address && !emp.address) patch.address = r.address;
              if (r.idCard && !emp.idCard) {
                patch.idCard = r.idCard;
                const g = calculateGenderFromIdCard(r.idCard);
                const a = calculateAgeFromIdCard(r.idCard);
                if (g) patch.gender = g;
                if (a !== null) patch.age = a;
              }
              next[existingIdx] = patch as IEmployee;
              updated += 1;
              return;
            }
            const g = r.idCard ? calculateGenderFromIdCard(r.idCard) : null;
            const a = r.idCard ? calculateAgeFromIdCard(r.idCard) : null;
            next.push({
              id: createEmployeeId(next.map((e) => e.id)),
              name: r.name,
              gender: r.gender || g || '男',
              phone: r.phone || '',
              idCard: r.idCard || '',
              age: a ?? 0,
              department: department === 'bsm' ? '双孢菇生产部' : '鹿茸菇生产部',
              position: '',
              supervisor: '',
              hireDate: today,
              education: '',
              address: r.address || '',
              householdAddress: '',
              bankAccount: '',
              bankName: '',
              resignationProcessStatus: '未办理',
              emergencyContact: '',
              emergencyPhone: '',
              isRegularEmployee: false,
              remarks: '',
            });
            added += 1;
          }
        });
        return next;
      });
      toast.success(`人员信息已应用：更新 ${updated} 名，新增 ${added} 名`);
    },
    [setEmployees, department]
  );

  const currentTab = useMemo(
    () => TAB_CONFIG.find((t) => t.key === activeTab),
    [activeTab]
  );

  const deptLabel = useMemo(
    () => (department === 'bsm' ? '双孢菇生产部' : '鹿茸菇生产部'),
    [department]
  );

  return (
    <div className="flex flex-col h-full bg-background">
      <PageHeader
        title="人员信息"
        deptLabel={deptLabel}
        subtitle={currentTab?.description}
        icon={<Users className="size-5" />}
        tone="brand"
        refresh={<ModuleRefreshButton moduleLabel="人员信息" onRefresh={handleModuleRefresh} />}
        primary={(
          <Button
            variant="outline"
            className="gap-1.5 shrink-0"
            onClick={() => setStatusRecogOpen(true)}
          >
            <ScanLine className="size-4" />
            人员状态识别
          </Button>
        )}
        tabs={(
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
            <TabsList className="grid w-fit grid-cols-3">
              {TAB_CONFIG.map((tab) => {
                const Icon = tab.icon;
                return (
                  <TabsTrigger key={tab.key} value={tab.key} className="gap-1.5">
                    <Icon className="size-4" />
                    <span>{tab.label}</span>
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </Tabs>
        )}
      />

      <div className="flex-1 overflow-hidden">
        <Suspense fallback={TAB_SKELETON} key={`${activeTab}-${refreshTick}`}>
          {activeTab === 'detail' && <EmployeeDetail />}
          {activeTab === 'archive' && <EmployeeArchive />}
          {activeTab === 'attendance' && <LeaveAttendance />}
        </Suspense>
      </div>

      {/* 人员状态文字识别（接入当前生产部人员数据） */}
      <PersonStatusRecognitionDialog
        open={statusRecogOpen}
        onOpenChange={setStatusRecogOpen}
        employees={employees}
        onApply={handleApplyStatusUpdates}
        onApplyInfo={handleApplyPersonInfo}
      />
    </div>
  );
}
