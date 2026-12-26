/**
 * 阶段计件 ·「检测计件」结果弹窗（2026-11-13 通用版）
 *
 * 供除「鲜菇采收计件」以外的全部计件分区使用（采收有专用弹窗，含组别/切根产量口径）。
 * 两块名单：
 *   ① 已出勤但无产量：该分区岗位对应的在职人员，当日出勤/半天，但产量与工资均为 0；
 *   ② 未出勤但有产量：当日调休/请假/缺勤/无记录（含档案查无此人），却拿到了产量或工资。
 *
 * 纯展示：不改任何数据，仅提示人工核对。
 */

import { AlertTriangle, CheckCircle2, ClipboardCheck } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { IStageCheckHit, IStageCheckResult } from '@/services/stagePieceCheck';

interface StagePieceCheckDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  result: IStageCheckResult | null;
}

/** 产量/工资明细文案，如「装袋工 1200 / ¥240.00」 */
function breakdownText(r: IStageCheckHit): string {
  if (r.breakdown.length === 0) return '—';
  return r.breakdown
    .map((b) => {
      const parts: string[] = [];
      if (b.qty > 0) parts.push(String(b.qty));
      if (b.wage > 0) parts.push(`¥${b.wage.toFixed(2)}`);
      return `${b.position} ${parts.join(' / ') || '0'}`;
    })
    .join('；');
}

function HitTable({ rows, withYield }: { rows: IStageCheckHit[]; withYield?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full text-xs">
        <thead className="bg-muted">
          <tr className="border-b border-border">
            <th className="px-2 py-1.5 text-left font-semibold text-foreground w-10">序号</th>
            <th className="px-2 py-1.5 text-left font-semibold text-foreground">姓名</th>
            <th className="px-2 py-1.5 text-left font-semibold text-foreground">入职日期</th>
            <th className="px-2 py-1.5 text-left font-semibold text-foreground">档案岗位</th>
            <th className="px-2 py-1.5 text-left font-semibold text-foreground">当日考勤</th>
            <th className="px-2 py-1.5 text-left font-semibold text-foreground">计件岗位</th>
            {withYield ? (
              <th className="px-2 py-1.5 text-right font-semibold text-foreground">当日产量 / 工资</th>
            ) : (
              <th className="px-2 py-1.5 text-left font-semibold text-foreground">说明</th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr
              key={`${r.name}-${i}`}
              className={`border-b border-border/40 last:border-0 ${i % 2 === 1 ? 'bg-muted/20' : ''}`}
            >
              <td className="px-2 py-1.5 text-muted-foreground tabular-nums">{i + 1}</td>
              <td className="px-2 py-1.5 text-foreground font-medium">{r.name}</td>
              <td className="px-2 py-1.5 text-foreground tabular-nums">{r.hireDate || '—'}</td>
              <td className="px-2 py-1.5 text-muted-foreground">{r.position || '—'}</td>
              <td className="px-2 py-1.5 text-foreground">{r.attendanceLabel}</td>
              <td className="px-2 py-1.5 text-muted-foreground">
                {r.positions.length > 0 ? (
                  <>
                    {r.positions.join('、')}
                    {r.hasGroupRow && (
                      <span className="ml-1 text-2xs text-primary">（小组行）</span>
                    )}
                  </>
                ) : (
                  '—'
                )}
              </td>
              {withYield ? (
                <td className="px-2 py-1.5 text-foreground text-right tabular-nums">
                  <div className="font-medium">
                    {r.totalQty > 0 ? String(r.totalQty) : '0'}
                    {r.dailyWage > 0 ? ` / ¥${r.dailyWage.toFixed(2)}` : ''}
                  </div>
                  <div className="text-2xs text-muted-foreground whitespace-normal">{breakdownText(r)}</div>
                </td>
              ) : (
                <td className="px-2 py-1.5 text-muted-foreground">{r.note || '—'}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function StagePieceCheckDialog({ open, onOpenChange, result }: StagePieceCheckDialogProps) {
  const noYield = result?.attendedNoYield ?? [];
  const withYield = result?.absentWithYield ?? [];
  const cross = result?.crossModule ?? [];
  const total = noYield.length + withYield.length + cross.length;
  const participants = result?.participantCount ?? 0;
  const noArchive = result?.noArchiveCount ?? 0;
  const skippedInactive = result?.skippedInactiveCount ?? 0;
  const scope = result?.scopePositions ?? [];
  const stageLabel = result?.stageLabel ?? '计件';
  /**
   * ② 占当日参与人数比例过高（>50% 且 ≥5 人）时提示：
   * 多为考勤记录与人员档案未对齐（id 不一致 / 姓名写法不同）。
   */
  const suspicious = participants >= 5 && withYield.length > participants * 0.5;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[960px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <ClipboardCheck className="size-4 text-primary" />
            {stageLabel} · 检测计件
          </DialogTitle>
          <DialogDescription className="text-xs">
            {result?.dateKey || ''}：智能考勤与{stageLabel}当日记录逐人比对。
            {scope.length > 0 ? (
              <>
                {' '}比对范围 = 该分区岗位（
                <span className="font-semibold text-foreground">{scope.join('、')}</span>
                {result?.scopeFromRows ? '，取自当日记录' : ''}）对应的在职人员；
              </>
            ) : (
              <> 该分区尚未配置岗位，仅检测「未出勤但有产量」；</>
            )}
            {' '}当日比对 <span className="font-semibold text-foreground">{result?.checkedWorkerCount ?? 0}</span> 人、
            计件参与 <span className="font-semibold text-foreground">{participants}</span> 人。仅提示核对，不修改任何数据。
          </DialogDescription>
        </DialogHeader>

        {(suspicious || noArchive > 0 || skippedInactive > 0) && (
          <div className="space-y-1.5">
            {suspicious && (
              <div className="rounded-md border border-warning/25 bg-warning/10 px-3 py-2 text-2xs text-warning">
                ⚠「未出勤但有产量」占当日计件参与人数（{participants} 人）比例异常偏高，
                多为考勤记录与人员档案未对齐（考勤员工 id 与档案 id 不一致、姓名写法不同）。
                建议先核对人员信息与考勤同步。
              </div>
            )}
            {noArchive > 0 && (
              <div className="rounded-md border border-warning/25 bg-warning/10 px-3 py-2 text-2xs text-warning">
                ⚠ 有 <span className="font-semibold">{noArchive}</span> 人在人员档案中查不到姓名，
                已按「无考勤记录」列入 ②，请确认是否为离职人员或姓名写法不一致。
              </div>
            )}
            {skippedInactive > 0 && (
              <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-2xs text-muted-foreground">
                <span className="font-semibold text-foreground">{skippedInactive}</span> 人当日不在职（未入职/已离职）但有产量，未计入名单。
              </div>
            )}
          </div>
        )}

        <div className="space-y-4 max-h-[65vh] overflow-y-auto pr-1">
          {total === 0 ? (
            <div className="flex items-center gap-2 rounded-md border border-success/25 bg-success/10 px-3 py-4 text-sm text-success">
              <CheckCircle2 className="size-4" />
              未发现异常：当日出勤与{stageLabel}产量一致。
            </div>
          ) : (
            <>
              <section>
                <div className="flex items-center gap-2 mb-2 flex-wrap">
                  <AlertTriangle className="size-3.5 text-destructive" />
                  <span className="text-sm font-semibold text-foreground">① 已出勤但无产量</span>
                  <span className="text-2xs px-1.5 py-0.5 rounded bg-destructive/10 text-destructive border border-destructive/25">
                    {noYield.length} 人
                  </span>
                  <span className="text-2xs text-muted-foreground">
                    当日出勤（出勤/半天）的岗位人员，产量与工资均为 0
                  </span>
                </div>
                {noYield.length === 0 ? (
                  <div className="text-xs text-muted-foreground px-2 py-2">无</div>
                ) : (
                  <HitTable rows={noYield} />
                )}
              </section>

              <section>
                <div className="flex items-center gap-2 mb-2 flex-wrap">
                  <AlertTriangle className="size-3.5 text-warning" />
                  <span className="text-sm font-semibold text-foreground">② 未出勤但有产量</span>
                  <span className="text-2xs px-1.5 py-0.5 rounded bg-warning/10 text-warning border border-warning/25">
                    {withYield.length} 人
                  </span>
                  <span className="text-2xs text-muted-foreground">
                    当日调休/请假/缺勤/无考勤记录，却在该分区拿到了产量或工资
                  </span>
                </div>
                {withYield.length === 0 ? (
                  <div className="text-xs text-muted-foreground px-2 py-2">无</div>
                ) : (
                  <HitTable rows={withYield} withYield />
                )}
              </section>
              <section>
                <div className="flex items-center gap-2 mb-2 flex-wrap">
                  <AlertTriangle className="size-3.5 text-info" />
                  <span className="text-sm font-semibold text-foreground">③ 跨模块重复（同一天出现在 ≥2 个模块）</span>
                  <span className="text-2xs px-1.5 py-0.5 rounded bg-info/10 text-info border border-info/25">
                    {cross.length} 人
                  </span>
                  <span className="text-2xs text-muted-foreground">
                    同一人同一天不应在两个车间重复计件；勾了「外包」的行不参与判定
                  </span>
                </div>
                {cross.length === 0 ? (
                  <div className="text-xs text-muted-foreground px-2 py-2">无</div>
                ) : (
                  <div className="overflow-x-auto rounded-md border border-border">
                    <table className="w-full text-xs">
                      <thead className="bg-muted">
                        <tr className="border-b border-border">
                          <th className="px-2 py-1.5 text-left font-semibold text-foreground w-10">序号</th>
                          <th className="px-2 py-1.5 text-left font-semibold text-foreground">姓名</th>
                          <th className="px-2 py-1.5 text-left font-semibold text-foreground">档案岗位</th>
                          <th className="px-2 py-1.5 text-right font-semibold text-foreground">本模块行数</th>
                          <th className="px-2 py-1.5 text-left font-semibold text-foreground">同时在</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cross.map((r, i) => (
                          <tr
                            key={`${r.name}-${i}`}
                            className={`border-b border-border/40 last:border-0 ${i % 2 === 1 ? 'bg-muted/20' : ''}`}
                          >
                            <td className="px-2 py-1.5 text-muted-foreground tabular-nums">{i + 1}</td>
                            <td className="px-2 py-1.5 text-foreground font-medium">{r.name}</td>
                            <td className="px-2 py-1.5 text-muted-foreground">{r.position || '—'}</td>
                            <td className="px-2 py-1.5 text-right tabular-nums text-foreground">{r.selfRows}</td>
                            <td className="px-2 py-1.5 text-muted-foreground whitespace-normal">
                              {r.others.map((o) => (
                                <span key={o.stageKey} className="inline-block mr-2">
                                  <b className="text-foreground">{o.stageLabel}</b>
                                  <span className="ml-1 text-2xs">
                                    {o.rows} 行
                                    {o.qty > 0 ? ` · ${o.qty}` : ''}
                                    {o.wage > 0 ? ` · ¥${o.wage.toFixed(2)}` : ''}
                                  </span>
                                </span>
                              ))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
