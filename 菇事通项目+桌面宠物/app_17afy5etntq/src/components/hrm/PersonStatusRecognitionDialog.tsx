import { useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { FileText, ScanLine, CheckCircle2, UserPlus, TriangleAlert, Copy } from 'lucide-react';
import { toast } from 'sonner';
import {
  parseStatusReport,
  buildStatusUpdates,
  parsePersonRecords,
  detectDuplicateEntry,
  type PersonStatus,
  type StatusUpdate,
  type ParsedPersonRecord,
  type DuplicateEntryRow,
  PLACEHOLDER_PHONE,
  PLACEHOLDER_ID_CARD,
} from '@/services/personStatusParser';
import { type IEmployee } from '@/data/personnel';
import { formatDateYmd } from '@/lib/dateFormat';

/** 人员信息应用项（2026-11-29） */
export interface PersonInfoApply {
  /** 命中的员工 id；空串 = 新增 */
  employeeId: string;
  name: string;
  phone: string;
  address: string;
  idCard: string;
  gender?: '男' | '女';
}

interface PersonStatusRecognitionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employees: IEmployee[];
  /** 应用更新：根据 employeeId + status + date 修改员工档案；带 create 的走新增 */
  onApply: (
    updates: {
      employeeId: string;
      name: string;
      status: PersonStatus;
      date?: string;
      create?: boolean;
      /** 重复进厂：原档案的第一次进厂时间，写入备注（2026-12-17） */
      firstHireDate?: string;
    }[]
  ) => void;
  /** 应用人员信息（2026-11-29：姓名/电话/住址/身份证/性别，任意顺序识别） */
  onApplyInfo?: (records: PersonInfoApply[]) => void;
}

const STATUS_COLORS: Record<PersonStatus, string> = {
  入职: 'bg-success/15 text-success',
  离职: 'bg-destructive/15 text-destructive',
  脱岗: 'bg-warning/15 text-warning',
  请假: 'bg-info/15 text-info',
  在岗: 'bg-muted text-foreground/85',
  重复进厂员工: 'bg-warning/15 text-warning',
};

/** 识别时的档案快照（含身份证/电话/入职日期），用于「重复进厂」判定与第一次进厂时间回显 */
interface EmployeeSnapshot {
  id: string;
  name: string;
  department?: string;
  phone?: string;
  idCard?: string;
  resignationDate?: string;
  hireDate?: string;
}

export default function PersonStatusRecognitionDialog({
  open,
  onOpenChange,
  employees,
  onApply,
  onApplyInfo,
}: PersonStatusRecognitionDialogProps) {
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState<StatusUpdate[] | null>(null);
  /** 人员信息识别结果（2026-11-29） */
  const [infoRows, setInfoRows] = useState<Array<ParsedPersonRecord & { employeeId: string; action: string; duplicate?: boolean }> | null>(null);
  const [reportDate, setReportDate] = useState('');
  /** 被勾选「新增人员」的行下标（仅 canCreate 的行可勾） */
  const [createIndexes, setCreateIndexes] = useState<Set<number>>(new Set());
  /**
   * 识别时的档案快照（2026-12-12）
   *
   * 用户口径：「识别人员信息时-快照缓存现有的人员信息-检索识别是否存在重复身份证号码」。
   * 快照只在点「开始识别」时取一次，之后即使页面上有人改了档案，
   * 本次识别结果也按当时的档案判定，避免同一批数据前后判定不一致。
   */
  const snapshotRef = useRef<EmployeeSnapshot[]>([]);

  /**
   * 重复进厂检测结果（2026-12-13 新增）
   *
   * 「重复进厂检测」按钮独立于「开始识别」：先把「谁是重复进厂 / 重复录入」单独查出来，
   * 再继续做人员信息识别（顺序：先检测 → 后识别）。
   */
  const [dupRows, setDupRows] = useState<DuplicateEntryRow[] | null>(null);
  const [dupChecked, setDupChecked] = useState(false);
  /** 勾选的重复人员下标（默认全选），由人工决定「更新状态」或「暂不处理」 */
  const [dupSelected, setDupSelected] = useState<Set<number>>(new Set());
  /** 「暂不处理」生成的可复制清单 */
  const [skipReport, setSkipReport] = useState('');

  const handleRecognize = () => {
    if (!text.trim()) {
      toast.error('请先粘贴日报文本');
      return;
    }
    // 2026-12-17 新流程：先做重复进厂检测并展示名单，再继续人员信息/状态识别
    handleDuplicateCheck();
  };

  /**
   * 识别主体（2026-12-13 抽出，供「开始识别」与「重复进厂检测」共用）
   *
   * 顺序：重复进厂检测 → 人员信息识别 → 人员状态识别
   */
  const runRecognition = () => {
    // 0) 快照现有档案（身份证查重口径固定在这一刻）
    const snapshot: EmployeeSnapshot[] = employees.map((e) => ({
      id: e.id,
      name: e.name,
      department: e.department,
      phone: e.phone,
      idCard: e.idCard,
      resignationDate: e.resignationDate,
      hireDate: e.hireDate,
    }));
    snapshotRef.current = snapshot;
    const idCards = new Set<string>();
    for (const e of snapshot) {
      const idc = String(e.idCard || '').trim().toUpperCase();
      // 占位星号不算身份证
      if (idc && !/^[\s*·•\-—_]+$/.test(idc)) idCards.add(idc);
    }

    // 人员信息识别（姓名/电话/住址/身份证/性别，顺序任意）
    const infoRecords = parsePersonRecords(text);
    // 姓名 → 身份证：给「状态识别」按身份证判重复进厂用（日报行一般不带身份证）
    const idCardByName = new Map<string, string>();
    for (const r of infoRecords) {
      const idc = String(r.idCard || '').trim().toUpperCase();
      if (idc && !/^[\s*·•\-—_]+$/.test(idc)) idCardByName.set(r.name, idc);
    }

    const seenInfoIdCard = new Map<string, string>(); // 身份证 → 首次出现的姓名（本批内部重复）
    setInfoRows(
      infoRecords.map((r) => {
        const emp = snapshot.find(
          (e) =>
            (r.idCard && e.idCard && String(e.idCard).trim().toUpperCase() === String(r.idCard).trim().toUpperCase()) ||
            (r.phone && e.phone && e.phone === r.phone) ||
            e.name === r.name,
        );
        const idc = String(r.idCard || '').trim().toUpperCase();
        const validIdc = !!idc && !/^[\s*·•\-—_]+$/.test(idc);

        // 新增候选，但身份证已在档案里 → 重复进厂员工（不新增）
        if (!emp && validIdc && idCards.has(idc)) {
          const dup = snapshot.find((e) => String(e.idCard || '').trim().toUpperCase() === idc);
          return {
            ...r,
            employeeId: '',
            duplicate: true,
            action: dup ? `身份证与档案中「${dup.name}」重复（重复进厂员工）` : '身份证与现有档案重复（重复进厂员工）',
          };
        }
        // 本批粘贴内容内部身份证重复（同一个人出现两次，姓名写法不同）
        if (!emp && validIdc) {
          const first = seenInfoIdCard.get(idc);
          if (first && first !== r.name) {
            return { ...r, employeeId: '', duplicate: true, action: `与本批「${first}」身份证重复` };
          }
          seenInfoIdCard.set(idc, r.name);
        }
        return {
          ...r,
          employeeId: emp?.id || '',
          action: emp ? '补充空缺字段' : '新增人员',
        };
      }),
    );

    const report = parseStatusReport(text);
    setReportDate(report.reportDate);
    if (report.events.length === 0) {
      if (infoRecords.length === 0) toast.warning('未识别到人员状态或人员信息，请检查文本格式');
      else toast.success(`识别到 ${infoRecords.length} 条人员信息`);
      setParsed([]);
      return;
    }
    const updates = buildStatusUpdates(report.events, snapshot, { idCardByName });
    setParsed(updates);
    // 新增候选默认全勾（状态日报里的新入职，一般就是要建档的人）
    const next = new Set<number>();
    updates.forEach((u, i) => {
      if (u.canCreate) next.add(i);
    });
    setCreateIndexes(next);

    const dupCount = updates.filter((u) => u.status === '重复进厂员工').length;
    if (dupCount > 0) {
      toast.warning(
        `识别到 ${report.events.length} 条人员状态，其中 ${dupCount} 人身份证已在档案中，已标记「重复进厂员工」，未自动建档`,
      );
    } else {
      toast.success(
        `识别到 ${report.events.length} 条人员状态${infoRecords.length > 0 ? `、${infoRecords.length} 条人员信息` : ''}${report.reportDate ? `（日报日期 ${report.reportDate}）` : ''}`,
      );
    }
  };

  /**
   * 重复进厂检测（2026-12-13 新增按钮）
   *
   * 用户口径：**先进行重复进厂检测，再进行人员信息识别**。
   * 检测对象 = 文本里能识别出的全部人员（优先取「人员信息」里的姓名/身份证/电话；
   * 没有人员信息时退回状态日报里的人名）。
   */
  const handleDuplicateCheck = () => {
    if (!text.trim()) {
      toast.error('请先粘贴日报文本');
      return;
    }

    // 快照现有档案（查重口径固定在这一刻）
    const snapshot: EmployeeSnapshot[] = employees.map((e) => ({
      id: e.id,
      name: e.name,
      department: e.department,
      phone: e.phone,
      idCard: e.idCard,
      resignationDate: e.resignationDate,
      hireDate: e.hireDate,
    }));
    snapshotRef.current = snapshot;

    // 1) 组装待检测人员：优先人员信息（带身份证/电话），否则用状态日报的人名
    const infoRecords = parsePersonRecords(text);
    const statusReport = parseStatusReport(text);
    const candidates: Array<{ name: string; idCard?: string; phone?: string }> = [];
    if (infoRecords.length > 0) {
      for (const r of infoRecords) {
        candidates.push({ name: r.name, idCard: r.idCard, phone: r.phone });
      }
    } else {
      const seen = new Set<string>();
      for (const ev of statusReport.events) {
        if (!ev.name || seen.has(ev.name)) continue;
        seen.add(ev.name);
        candidates.push({ name: ev.name });
      }
    }

    // 2) 检测
    const rows = detectDuplicateEntry(candidates, snapshot);
    setDupRows(rows);
    setDupChecked(true);
    setDupSelected(new Set(rows.map((_, i) => i)));
    setSkipReport('');

    const confirmed = rows.filter((r) => r.level === 'confirmed' || r.level === 'confirmed_batch').length;
    const reentry = rows.filter((r) => r.level === 'suspected_reentry').length;
    const dupEntry = rows.filter((r) => r.level === 'suspected_dup_entry').length;

    if (rows.length === 0) {
      toast.success(`重复进厂检测完成：未发现重复（共核对 ${candidates.length} 人），继续进行人员信息识别`);
    } else {
      toast.warning(
        `重复进厂检测完成：确认重复 ${confirmed} 人 · 疑似二次进厂 ${reentry} 人 · 疑似重复录入 ${dupEntry} 人，继续进行人员信息识别`,
      );
    }

    // 3) 先检测后识别 → 继续做人员信息识别
    runRecognition();
  };

  const toggleCreate = (index: number) => {
    setCreateIndexes((prev) => {
      const nextSet = new Set(prev);
      if (nextSet.has(index)) nextSet.delete(index);
      else nextSet.add(index);
      return nextSet;
    });
  };

  /** 复制文本（优先 Clipboard API，失败回退 execCommand） */
  const copyText = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      return true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = content;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        return true;
      } catch {
        return false;
      }
    }
  };

  const toggleDupSelect = (index: number) => {
    setDupSelected((prev) => {
      const nextSet = new Set(prev);
      if (nextSet.has(index)) nextSet.delete(index);
      else nextSet.add(index);
      return nextSet;
    });
  };

  /**
   * 重复人员处置 ①：更新状态（2026-12-17）
   * 按识别结果更新在职状态与入职时间，并把原档案的入职日期作为「第一次进厂时间」写入备注。
   */
  const handleUpdateDuplicates = () => {
    if (!dupRows || dupSelected.size === 0) {
      toast.error('请先勾选需要处理的重复人员');
      return;
    }
    const updates: {
      employeeId: string;
      name: string;
      status: PersonStatus;
      date?: string;
      firstHireDate?: string;
    }[] = [];
    const missed: string[] = [];

    dupRows.forEach((row, index) => {
      if (!dupSelected.has(index)) return;
      if (!row.matchedEmployeeId) {
        missed.push(row.name);
        return;
      }
      // 状态与日期以本次识别结果为准；识别不到状态时按「入职」处理（重复进厂=二次入职）
      const hit = parsed?.find((u) => u.name === row.name);
      const status = (hit && hit.status !== '重复进厂员工' ? hit.status : '入职') as PersonStatus;
      const date = hit?.date || reportDate || formatDateYmd(new Date());
      updates.push({
        employeeId: row.matchedEmployeeId,
        name: row.name,
        status,
        date,
        firstHireDate: row.matchedHireDate,
      });
    });

    if (updates.length === 0) {
      toast.error(
        missed.length > 0
          ? `${missed.join('、')} 在档案中查不到可更新的记录，无法更新状态`
          : '没有可更新的人员',
      );
      return;
    }

    onApply(updates);
    const handledIndexes = dupSelected;
    const rest = dupRows.filter((_, i) => !handledIndexes.has(i));
    setDupRows(rest);
    setDupSelected(new Set(rest.map((_, i) => i)));
    toast.success(
      `已更新 ${updates.length} 人的在职状态，第一次进厂时间已写入备注`
      + (missed.length > 0 ? `；${missed.length} 人档案查无记录，未处理` : ''),
    );
  };

  /**
   * 重复人员处置 ②：暂不处理（2026-12-17）
   * 生成可复制清单：重复进厂-姓名-电话-身份证号码-第一次入职时间；不改动档案。
   */
  const handleSkipDuplicates = () => {
    if (!dupRows || dupSelected.size === 0) {
      toast.error('请先勾选需要处理的重复人员');
      return;
    }
    const lines = dupRows
      .filter((_, i) => dupSelected.has(i))
      .map((row) =>
        [
          '重复进厂',
          row.name || '-',
          row.phone || '-',
          row.idCard || '-',
          String(row.matchedHireDate || '').slice(0, 10) || '未填',
        ].join('-'),
      );
    const content = lines.join('\n');
    setSkipReport(content);

    const rest = dupRows.filter((_, i) => !dupSelected.has(i));
    setDupRows(rest);
    setDupSelected(new Set(rest.map((_, i) => i)));
    void copyText(content).then((copied) => {
      toast.success(
        copied
          ? `已生成 ${lines.length} 条「暂不处理」清单并复制到剪贴板`
          : `已生成 ${lines.length} 条「暂不处理」清单，可手动复制`,
      );
    });
  };

  const handleApply = () => {
    if (!parsed) return;
    // 2026-12-17：重复进厂人员不走「应用更新」，必须在重复人员名单里单独处置
    const valid = parsed.filter((u) => u.employeeId && u.status !== '重复进厂员工');
    const creates = parsed
      .map((u, i) => ({ u, i }))
      .filter(({ u, i }) => !u.employeeId && u.canCreate && createIndexes.has(i))
      .map(({ u }) => ({
        employeeId: '',
        name: u.name,
        status: u.status,
        date: u.date,
        create: true,
      }));
    const infoApplies: PersonInfoApply[] = (infoRows || [])
      .filter((r) => !r.duplicate)
      .map((r) => ({
        employeeId: r.employeeId,
        name: r.name,
        phone: r.phone,
        address: r.address,
        idCard: r.idCard,
        gender: r.gender,
      }));

    if (valid.length === 0 && creates.length === 0 && infoApplies.length === 0) {
      toast.error('没有可更新或可新增的员工记录');
      return;
    }

    if (valid.length > 0 || creates.length > 0) {
      onApply([
        ...valid.map((u) => ({
          employeeId: u.employeeId,
          name: u.name,
          status: u.status,
          date: u.date,
        })),
        ...creates,
      ]);
    }
    if (infoApplies.length > 0 && onApplyInfo) {
      onApplyInfo(infoApplies);
    }
    const parts: string[] = [];
    if (valid.length > 0) parts.push(`更新 ${valid.length} 名`);
    if (creates.length > 0) parts.push(`新增 ${creates.length} 名`);
    if (infoApplies.length > 0) parts.push(`人员信息 ${infoApplies.length} 条`);
    toast.success(`${parts.join('，')}已应用`);
    setParsed(null);
    setInfoRows(null);
    setText('');
    setReportDate('');
    setCreateIndexes(new Set());
    setDupRows(null);
    setDupChecked(false);
    setDupSelected(new Set());
    setSkipReport('');
    onOpenChange(false);
  };

  const handleClose = () => {
    setParsed(null);
    setInfoRows(null);
    setText('');
    setReportDate('');
    setCreateIndexes(new Set());
    setDupRows(null);
    setDupChecked(false);
    setDupSelected(new Set());
    setSkipReport('');
    onOpenChange(false);
  };

  const createCount = parsed
    ? parsed.filter((u, i) => !u.employeeId && u.canCreate && createIndexes.has(i)).length
    : 0;
  const infoCount = infoRows?.filter((r) => !r.duplicate).length ?? 0;
  const canApply =
    (parsed && parsed.some((u) => u.employeeId && u.status !== '重复进厂员工')) ||
    createCount > 0 ||
    infoCount > 0;

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-[720px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScanLine className="size-4" /> 人员状态文字识别
          </DialogTitle>
          <DialogDescription>
            粘贴「双孢菇人员日报」「鹿茸菇人员日报」等文本，系统<strong className="font-medium">先做重复进厂检测</strong>并展示名单，
            再识别姓名与状态（入职/离职/脱岗/请假/在岗）以更新员工档案。
            重复人员（身份证一致 / 同名且电话一致 / 同名已离职 / 同名在职）不会自动建档、也不会被「应用更新」自动处理：
            勾选后可选「更新状态」（更新在职状态与入职时间，并把第一次进厂时间写入备注）
            或「暂不处理」（生成「重复进厂-姓名-电话-身份证号码-第一次入职时间」清单，可直接复制）。
            未重复进厂的人员按原字段识别正常新增/补充。同名但双方身份证都有效且不一致时视为同名不同人，不判重复。
            日报里的新入职人员若档案中没有，可勾选「新增」直接建档：带姓名与入职日期，电话以 {PLACEHOLDER_PHONE}、身份证以 {PLACEHOLDER_ID_CARD} 占位，后续补齐。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-xs font-medium text-muted-foreground flex items-center gap-1">
              <FileText className="size-3.5" /> 日报文本
            </label>
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={`粘贴日报文本，例如：\n张三 入职 2026-10-01\n李四 离职 2026-10-15\n王五 脱岗`}
              rows={8}
              className="font-mono text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={handleRecognize} className="gap-1.5">
              <ScanLine className="size-4" /> 开始识别
            </Button>
            {/* 2026-12-13 新增：先做重复进厂检测，再做人员信息识别 */}
            <Button onClick={handleDuplicateCheck} variant="outline" className="gap-1.5">
              <TriangleAlert className="size-4" /> 重复进厂检测
            </Button>
            <span className="text-2xs text-muted-foreground">
              「重复进厂检测」= 先查重（身份证一致 / 同名已离职 / 同名在职），再继续人员信息识别
            </span>
          </div>

          {/* 重复进厂检测结果 + 人工处置（2026-12-17 新流程） */}
          {dupChecked && (
            <div className="rounded-md border border-warning/25 overflow-hidden">
              <div className="px-3 py-2 bg-warning/10 text-xs font-medium border-b border-warning/25 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <TriangleAlert className="size-3.5" /> 重复进厂检测结果
                </span>
                <span className="text-warning">
                  {dupRows && dupRows.length > 0 ? `发现 ${dupRows.length} 人` : '未发现重复'}
                </span>
              </div>
              {dupRows && dupRows.length > 0 ? (
                <>
                  <div className="max-h-[240px] overflow-y-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-muted/30 sticky top-0">
                        <tr>
                          <th className="w-10 px-2 py-2 text-left font-medium">勾选</th>
                          <th className="px-3 py-2 text-left font-medium">姓名</th>
                          <th className="px-3 py-2 text-left font-medium">电话</th>
                          <th className="px-3 py-2 text-left font-medium">身份证号码</th>
                          <th className="px-3 py-2 text-left font-medium">第一次入职时间</th>
                          <th className="px-3 py-2 text-left font-medium">判定</th>
                          <th className="px-3 py-2 text-left font-medium">判定依据</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dupRows.map((r, i) => (
                          <tr key={`${r.name}-${i}`} className="border-t border-border/60">
                            <td className="px-2 py-2">
                              <Checkbox
                                checked={dupSelected.has(i)}
                                onCheckedChange={() => toggleDupSelect(i)}
                                aria-label={`选择重复人员 ${r.name}`}
                              />
                            </td>
                            <td className="px-3 py-2">{r.name}</td>
                            <td className="px-3 py-2 font-mono">{r.phone || '-'}</td>
                            <td className="px-3 py-2 font-mono">{r.idCard || '-'}</td>
                            <td className="px-3 py-2 text-muted-foreground">
                              {String(r.matchedHireDate || '').slice(0, 10) || '未填'}
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className={
                                  r.level === 'confirmed' || r.level === 'confirmed_batch'
                                    ? 'inline-flex rounded bg-destructive/15 px-1.5 py-0.5 text-destructive'
                                    : r.level === 'suspected_reentry'
                                      ? 'inline-flex rounded bg-warning/15 px-1.5 py-0.5 text-warning'
                                      : 'inline-flex rounded bg-warning/15 px-1.5 py-0.5 text-warning'
                                }
                              >
                                {r.levelLabel}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-muted-foreground">
                              {r.reason}
                              {r.matchedName && (
                                <span className="block text-2xs">
                                  命中档案：{r.matchedName}
                                  {r.matchedDepartment ? `（${r.matchedDepartment}）` : ''}
                                  {r.matchedResignationDate
                                    ? ` 离职 ${String(r.matchedResignationDate).slice(0, 10)}`
                                    : ''}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="border-t border-warning/25 bg-warning/10 px-3 py-2 flex flex-wrap items-center gap-2">
                    <span className="text-2xs text-warning">
                      已勾选 {dupSelected.size} 人，请选择处置方式（不会自动建档、也不会自动删除）：
                    </span>
                    <Button
                      size="sm"
                      className="h-7 text-xs"
                      onClick={handleUpdateDuplicates}
                      disabled={dupSelected.size === 0}
                    >
                      更新状态（{dupSelected.size}）
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={handleSkipDuplicates}
                      disabled={dupSelected.size === 0}
                    >
                      暂不处理（生成清单）
                    </Button>
                  </div>
                  <div className="border-t border-warning/25 px-3 py-2 text-2xs leading-relaxed text-warning">
                    更新状态：按识别结果更新在职状态与入职时间，并把第一次进厂时间写入备注；
                    暂不处理：生成「重复进厂-姓名-电话-身份证号码-第一次入职时间」清单，可直接复制。
                  </div>
                </>
              ) : (
                <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                  未发现重复进厂 / 重复录入人员
                </div>
              )}
              {skipReport && (
                <div className="border-t border-warning/25 px-3 py-2 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-2xs font-medium text-warning">暂不处理清单（可复制）</span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-2xs"
                      onClick={() => {
                        void copyText(skipReport).then((copied) => {
                          if (copied) toast.success('已复制到剪贴板');
                          else toast.error('复制失败，请手动选择复制');
                        });
                      }}
                    >
                      <Copy className="size-3" /> 复制
                    </Button>
                  </div>
                  <textarea
                    readOnly
                    value={skipReport}
                    className="w-full h-20 rounded border border-warning/25 bg-card px-2 py-1 font-mono text-2xs text-warning"
                  />
                </div>
              )}
            </div>
          )}

          {parsed && (
            <div className="rounded-md border border-border overflow-hidden">
              <div className="px-3 py-2 bg-muted/50 text-xs font-medium border-b border-border flex items-center justify-between">
                <span>识别结果（{parsed.length} 条）</span>
                <span className="flex items-center gap-2">
                  {parsed.some((u) => u.status === '重复进厂员工') && (
                    <span className="rounded bg-warning/15 px-1.5 py-0.5 text-2xs font-normal text-warning">
                      重复进厂员工 {parsed.filter((u) => u.status === '重复进厂员工').length} 人
                    </span>
                  )}
                  {reportDate && <span className="text-muted-foreground">日报日期：{reportDate}</span>}
                </span>
              </div>
              <div className="max-h-[260px] overflow-y-auto">
                {parsed.length === 0 ? (
                  <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                    未识别到人员状态
                  </div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-muted/30 sticky top-0">
                      <tr>
                        <th className="w-16 px-3 py-2 text-left font-medium">新增</th>
                        <th className="px-3 py-2 text-left font-medium">姓名</th>
                        <th className="px-3 py-2 text-left font-medium">状态</th>
                        <th className="px-3 py-2 text-left font-medium">日期</th>
                        <th className="px-3 py-2 text-left font-medium">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parsed.map((u, i) => {
                        const canCreate = !u.employeeId && !!u.canCreate;
                        return (
                          <tr key={i} className="border-t border-border/60">
                            <td className="px-3 py-2">
                              {canCreate ? (
                                <Checkbox
                                  checked={createIndexes.has(i)}
                                  onCheckedChange={() => toggleCreate(i)}
                                  aria-label={`新增 ${u.name}`}
                                />
                              ) : (
                                <span className="text-muted-foreground">-</span>
                              )}
                            </td>
                            <td className="px-3 py-2">{u.name}</td>
                            <td className="px-3 py-2">
                              <span className={`inline-flex rounded px-1.5 py-0.5 ${STATUS_COLORS[u.status]}`}>
                                {u.status}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-muted-foreground">{u.date || '-'}</td>
                            <td className="px-3 py-2">
                              {u.employeeId ? (
                                <span className="text-success flex items-center gap-1">
                                  <CheckCircle2 className="size-3" /> {u.action}
                                </span>
                              ) : canCreate ? (
                                <span className="text-primary flex items-center gap-1">
                                  <UserPlus className="size-3" /> {u.action}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">{u.action}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
              {/* 重复进厂提示（2026-12-17）：重复人员不在「应用更新」里处理 */}
              {parsed.some((u) => u.status === '重复进厂员工') && (() => {
                const dupRows = parsed.filter((u) => u.status === '重复进厂员工');
                const blocked = dupRows.filter((u) => !u.employeeId).length;
                return (
                  <div className="border-t border-warning/25 bg-warning/10 px-3 py-2 text-2xs leading-relaxed text-warning">
                    ⚠ 发现 {dupRows.length} 名
                    <span className="mx-1 rounded bg-warning/15 px-1 py-0.5 font-medium">重复进厂员工</span>
                    （身份证 / 电话与现有档案一致）。
                    「应用更新」不会处理这些人，请在上方<strong className="font-medium">重复进厂检测结果</strong>
                    里勾选后选择「更新状态」或「暂不处理」。
                    {blocked > 0 && <>另有 {blocked} 人姓名在档案中查不到但身份证重复，<strong className="font-medium">不会自动建档</strong>，请核对身份证或原档案是否录错姓名。</>}
                  </div>
                );
              })()}
            </div>
          )}

          {/* 人员信息识别（2026-11-29）：姓名/电话/住址/身份证/性别，任意顺序、任意分隔符 */}
          {infoRows && infoRows.length > 0 && (
            <div className="rounded-md border border-border overflow-hidden">
              <div className="px-3 py-2 bg-muted/50 text-xs font-medium border-b border-border flex items-center justify-between">
                <span>人员信息识别（{infoRows.length} 条）</span>
                <span className="text-muted-foreground">模板：姓名 电话 住址 身份证号码 性别（顺序任意）</span>
              </div>
              <div className="max-h-[240px] overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="bg-muted/30 sticky top-0">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">姓名</th>
                      <th className="px-3 py-2 text-left font-medium">电话</th>
                      <th className="px-3 py-2 text-left font-medium">住址</th>
                      <th className="px-3 py-2 text-left font-medium">身份证号码</th>
                      <th className="px-3 py-2 text-left font-medium">性别</th>
                      <th className="px-3 py-2 text-left font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {infoRows.map((r, i) => (
                      <tr key={`${r.name}-${i}`} className="border-t border-border/60">
                        <td className="px-3 py-2">{r.name}</td>
                        <td className="px-3 py-2 font-mono">{r.phone || '-'}</td>
                        <td className="px-3 py-2 max-w-[160px] truncate" title={r.address}>{r.address || '-'}</td>
                        <td className="px-3 py-2 font-mono">{r.idCard || '-'}</td>
                        <td className="px-3 py-2">{r.gender || '-'}</td>
                        <td className="px-3 py-2">
                          {r.employeeId ? (
                            <span className="text-success flex items-center gap-1">
                              <CheckCircle2 className="size-3" /> {r.action}
                            </span>
                          ) : r.duplicate ? (
                            <span className="text-warning flex items-center gap-1">
                              <TriangleAlert className="size-3" /> {r.action}
                            </span>
                          ) : (
                            <span className="text-primary flex items-center gap-1">
                              <UserPlus className="size-3" /> {r.action}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={handleClose}>关闭</Button>
          <Button onClick={handleApply} disabled={!canApply}>
            应用更新{createCount > 0 ? `（新增 ${createCount} 人）` : ''}{infoCount > 0 ? `（信息 ${infoCount} 条）` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
