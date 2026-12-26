/**
 * 项目实验室 —— Office 风格工具栏（Ribbon）
 *
 * 选项卡：开始 / 插入 / 页面布局 / 公式 / 数据 / 审阅 / 视图
 * 可实现项全量落地；依赖打印排版引擎 / 宏 / 图表渲染等暂不支持的功能以禁用态呈现并注明原因。
 * 只读（无编辑权或工作表已保护）时写操作禁用；视图类开关始终可用。
 */

import React, { useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownAZ,
  ArrowUpAZ,
  Bold,
  ClipboardPaste,
  Copy,
  Crosshair,
  DollarSign,
  Download,
  Eraser,
  Filter,
  Italic,
  ListPlus,
  Lock,
  LockOpen,
  PanelLeft,
  PanelTop,
  PaintBucket,
  Palette,
  Percent,
  Printer,
  Redo2,
  Scissors,
  Sigma,
  Table,
  Trash2,
  Type,
  Underline,
  Undo2,
} from 'lucide-react';
import type { CellStyle } from '@/services/projectLab/formulaEngine';
import { FUNCTION_CATEGORIES } from '@/services/projectLab/formulaEngine';
import { HIGHLIGHT_COLORS, type HighlightColorKey } from '@/services/projectLab/highlight';

export type NumFmt = NonNullable<CellStyle['numFmt']>;

export interface RibbonState {
  activeStyle: CellStyle | null;
  showGrid: boolean;
  frozenRow: boolean;
  frozenCol: boolean;
  showFormulas: boolean;
  zoom: number;
  /** 高亮行列开关（缺省开启） */
  highlightOn: boolean;
  /** 高亮行列颜色（缺省 julan 菊兰） */
  highlightColor: HighlightColorKey;
  locked: boolean;
  canUndo: boolean;
  canRedo: boolean;
  hasSelection: boolean;
  fullRowsSelected: boolean;
  fullColsSelected: boolean;
}

export interface RibbonActions {
  copy(cut: boolean): void;
  paste(): void;
  clearContents(): void;
  clearFormatting(): void;
  selectAll(): void;
  toggleBold(): void;
  toggleItalic(): void;
  toggleUnderline(): void;
  setFontSize(px: number): void;
  setColor(color: string | null): void;
  setBg(color: string | null): void;
  setAlign(a: 'left' | 'center' | 'right'): void;
  setNumFmt(f: NumFmt | null): void;
  insertRow(): void;
  insertCol(): void;
  deleteRow(): void;
  deleteCol(): void;
  addSheet(): void;
  sort(asc: boolean): void;
  dedupe(): void;
  showFilters(): void;
  autoSum(): void;
  insertFunction(name: string): void;
  toggleShowFormulas(): void;
  editNote(): void;
  removeNote(): void;
  toggleLock(): void;
  toggleGrid(): void;
  toggleFreeze(which: 'row' | 'col'): void;
  setZoom(z: number): void;
  /** 开关「高亮行列」 */
  toggleHighlight(): void;
  /** 选择「高亮行列」颜色（猩红 / 菊兰 / 浅绿，均 25%） */
  setHighlightColor(k: HighlightColorKey): void;
  exportCsv(): void;
  print(): void;
  undo(): void;
  redo(): void;
}

const FONT_COLORS = ['#0f1117', '#dc2626', '#ea580c', '#16a34a', '#0284c7', '#7c3aed', '#db2777', '#64748b'];
const BG_COLORS = ['#ffffff', '#fef3c7', '#dcfce7', '#dbeafe', '#fae8ff', '#fee2e2', '#e2e8f0', '#0f1117'];
const FONT_SIZES = [12, 14, 16, 18, 20];

function Btn({
  icon,
  label,
  title,
  active,
  disabled,
  onClick,
}: {
  icon?: React.ReactNode;
  label?: string;
  title: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={[
        'flex flex-col items-center justify-center gap-0.5 min-w-14 px-1.5 py-1 rounded text-2xs leading-tight border',
        active ? 'bg-primary/15 border-primary/40' : 'border-transparent',
        disabled ? 'opacity-40 cursor-not-allowed' : 'hover:bg-muted',
      ].join(' ')}
    >
      {icon}
      {label && <span className="text-muted-foreground">{label}</span>}
    </button>
  );
}

function Sep() {
  return <div className="mx-1 self-stretch border-l border-border" />;
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center px-1.5 py-0.5 border-r border-border last:border-r-0">
      <div className="flex items-center gap-0.5">{children}</div>
      <div className="text-2xs text-muted-foreground mt-0.5">{label}</div>
    </div>
  );
}

function ColorPicker({
  icon,
  title,
  colors,
  onPick,
  onClear,
  disabled,
}: {
  icon: React.ReactNode;
  title: string;
  colors: string[];
  onPick: (c: string) => void;
  onClear: () => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <Btn icon={icon} title={title} disabled={disabled} onClick={() => setOpen((o) => !o)} />
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-full z-50 mt-1 w-40 rounded-md border border-border bg-popover p-2 shadow-lg">
            <div className="grid grid-cols-4 gap-1">
              {colors.map((c) => (
                <button
                  key={c}
                  title={c}
                  onClick={() => {
                    onPick(c);
                    setOpen(false);
                  }}
                  className="h-6 rounded border border-border hover:ring-1 hover:ring-primary"
                  style={{ background: c }}
                />
              ))}
            </div>
            <button
              onClick={() => {
                onClear();
                setOpen(false);
              }}
              className="mt-1.5 w-full text-xs px-2 py-1 rounded border border-border hover:bg-muted"
            >
              自动 / 清除
            </button>
          </div>
        </>
      )}
    </div>
  );
}

const TABS = ['开始', '插入', '页面布局', '公式', '数据', '审阅', '视图'] as const;
type Tab = (typeof TABS)[number];

export default function Ribbon({
  state,
  actions,
  readOnly,
}: {
  state: RibbonState;
  actions: RibbonActions;
  readOnly: boolean;
}) {
  const [tab, setTab] = useState<Tab>('开始');
  const [fnCatOpen, setFnCatOpen] = useState(false);
  const st = state;
  const w = readOnly; // 写操作禁用
  const noSel = !st.hasSelection;

  const renderTab = () => {
    switch (tab) {
      case '开始':
        return (
          <div className="flex items-stretch">
            <Group label="剪贴板">
              <Btn icon={<ClipboardPaste className="size-4" />} label="粘贴" title="粘贴 (Ctrl+V)" disabled={w} onClick={actions.paste} />
              <Btn icon={<Copy className="size-4" />} label="复制" title="复制 (Ctrl+C)" disabled={noSel} onClick={() => actions.copy(false)} />
              <Btn icon={<Scissors />} label="剪切" title="剪切 (Ctrl+X)" disabled={w || noSel} onClick={() => actions.copy(true)} />
              <Btn icon={<Eraser />} label="清除" title="清除内容 (Delete)" disabled={w || noSel} onClick={actions.clearContents} />
            </Group>
            <Sep />
            <Group label="字体">
              <Btn icon={<Bold className="size-4" />} title="加粗" active={!!st.activeStyle?.b} disabled={w || noSel} onClick={actions.toggleBold} />
              <Btn icon={<Italic className="size-4" />} title="斜体" active={!!st.activeStyle?.i} disabled={w || noSel} onClick={actions.toggleItalic} />
              <Btn icon={<Underline className="size-4" />} title="下划线" active={!!st.activeStyle?.u} disabled={w || noSel} onClick={actions.toggleUnderline} />
              <div className="flex items-center">
                <select
                  title="字号"
                  disabled={w || noSel}
                  value={st.activeStyle?.fs ?? ''}
                  onChange={(e) => actions.setFontSize(Number(e.target.value))}
                  className="h-7 text-xs bg-background border border-border rounded px-1"
                >
                  <option value="" disabled>
                    字号
                  </option>
                  {FONT_SIZES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <ColorPicker
                icon={<Palette className="size-4" />}
                title="字体颜色"
                colors={FONT_COLORS}
                disabled={w || noSel}
                onPick={actions.setColor}
                onClear={() => actions.setColor(null)}
              />
              <ColorPicker
                icon={<PaintBucket className="size-4" />}
                title="填充颜色"
                colors={BG_COLORS}
                disabled={w || noSel}
                onPick={actions.setBg}
                onClear={() => actions.setBg(null)}
              />
            </Group>
            <Sep />
            <Group label="对齐方式">
              <Btn icon={<AlignLeft className="size-4" />} title="左对齐" active={st.activeStyle?.align === 'left'} disabled={w || noSel} onClick={() => actions.setAlign('left')} />
              <Btn icon={<AlignCenter className="size-4" />} title="居中" active={st.activeStyle?.align === 'center'} disabled={w || noSel} onClick={() => actions.setAlign('center')} />
              <Btn icon={<AlignRight className="size-4" />} title="右对齐" active={st.activeStyle?.align === 'right'} disabled={w || noSel} onClick={() => actions.setAlign('right')} />
            </Group>
            <Sep />
            <Group label="数字格式">
              <Btn label="常规" title="常规格式" active={!st.activeStyle?.numFmt || st.activeStyle?.numFmt === 'general'} disabled={w || noSel} onClick={() => actions.setNumFmt(null)} />
              <Btn label="000" title="千分位数值" active={st.activeStyle?.numFmt === 'number'} disabled={w || noSel} onClick={() => actions.setNumFmt('number')} />
              <Btn icon={<Percent className="size-4" />} title="百分比" active={st.activeStyle?.numFmt === 'percent'} disabled={w || noSel} onClick={() => actions.setNumFmt('percent')} />
              <Btn icon={<DollarSign className="size-4" />} title="货币 ¥" active={st.activeStyle?.numFmt === 'currency'} disabled={w || noSel} onClick={() => actions.setNumFmt('currency')} />
              <Btn icon={<Type className="size-4" />} label="文本" title="文本格式" active={st.activeStyle?.numFmt === 'text'} disabled={w || noSel} onClick={() => actions.setNumFmt('text')} />
            </Group>
            <Sep />
            <Group label="编辑">
              <Btn icon={<Sigma className="size-4" />} label="求和" title="自动求和（对活动格上方区域求和）" disabled={w || noSel} onClick={actions.autoSum} />
              <Btn label="全选" title="全选 (Ctrl+A)" disabled={noSel} onClick={actions.selectAll} />
              <Btn icon={<Undo2 className="size-4" />} label="撤销" title="撤销 (Ctrl+Z)" disabled={!st.canUndo} onClick={actions.undo} />
              <Btn icon={<Redo2 className="size-4" />} label="恢复" title="恢复 (Ctrl+Y)" disabled={!st.canRedo} onClick={actions.redo} />
            </Group>
          </div>
        );
      case '插入':
        return (
          <div className="flex items-stretch">
            <Group label="单元格">
              <Btn icon={<ListPlus className="size-4" />} label="插入行" title="在选区首行前插入一行" disabled={w || noSel} onClick={actions.insertRow} />
              <Btn icon={<ListPlus className="size-4" />} label="插入列" title="在选区首列前插入一列" disabled={w || noSel} onClick={actions.insertCol} />
            </Group>
            <Sep />
            <Group label="工作表">
              <Btn icon={<Table className="size-4" />} label="新工作表" title="新增工作表" disabled={w} onClick={actions.addSheet} />
            </Group>
            <Sep />
            <Group label="批注">
              <Btn label="新建批注" title="为活动单元格添加批注" disabled={w || noSel} onClick={actions.editNote} />
              <Btn icon={<Trash2 className="size-4" />} label="删批注" title="删除活动单元格批注" disabled={w || noSel} onClick={actions.removeNote} />
            </Group>
          </div>
        );
      case '页面布局':
        return (
          <div className="flex items-stretch">
            <Group label="导出与打印">
              <Btn icon={<Download className="size-4" />} label="导出 CSV" title="将当前工作表导出为 CSV 文件（值，不含样式）" onClick={actions.exportCsv} />
              <Btn icon={<Printer className="size-4" />} label="打印" title="打印当前表格区域" onClick={actions.print} />
            </Group>
            <Sep />
            <Group label="页面设置">
              <Btn label="纸张方向" title="暂不支持：打印排版引擎未接入，导出 CSV / 打印可用" disabled onClick={() => {}} />
              <Btn label="页边距" title="暂不支持：打印排版引擎未接入" disabled onClick={() => {}} />
              <Btn label="打印区域" title="暂不支持：可通过选区复制后粘贴至外部表格打印" disabled onClick={() => {}} />
            </Group>
          </div>
        );
      case '公式':
        return (
          <div className="flex items-stretch">
            <Group label="函数库">
              <div className="relative">
                <Btn
                  icon={<Sigma className="size-4" />}
                  label="插入函数"
                  title="从函数库选择函数插入"
                  disabled={w || noSel}
                  onClick={() => setFnCatOpen((o) => !o)}
                />
                {fnCatOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setFnCatOpen(false)} />
                    <div className="absolute left-0 top-full z-50 mt-1 max-h-72 overflow-auto w-56 rounded-md border border-border bg-popover p-2 shadow-lg">
                      {FUNCTION_CATEGORIES.map((cat) => (
                        <div key={cat.name} className="mb-1.5">
                          <div className="text-2xs text-muted-foreground mb-0.5">{cat.name}</div>
                          <div className="flex flex-wrap gap-1">
                            {cat.fns.map((fn) => (
                              <button
                                key={fn}
                                onClick={() => {
                                  actions.insertFunction(fn);
                                  setFnCatOpen(false);
                                }}
                                className="px-1.5 py-0.5 text-xs font-mono rounded border border-border hover:bg-muted"
                                title={`插入 ${fn}(`}
                              >
                                {fn}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
              <Btn icon={<Sigma className="size-4" />} label="自动求和" title="对活动格上方区域求和" disabled={w || noSel} onClick={actions.autoSum} />
            </Group>
            <Sep />
            <Group label="公式审核">
              <Btn
                label={st.showFormulas ? '显示值' : '显示公式'}
                title="在「显示公式 / 显示计算值」之间切换"
                active={st.showFormulas}
                onClick={actions.toggleShowFormulas}
              />
              <Btn label="错误检查" title="错误值以红色显示；循环引用返回 #CIRCULAR!（引擎内置，无需扫描）" disabled onClick={() => {}} />
              <Btn label="名称管理器" title="暂不支持：命名区域尚未实现" disabled onClick={() => {}} />
            </Group>
          </div>
        );
      case '数据':
        return (
          <div className="flex items-stretch">
            <Group label="排序">
              <Btn icon={<ArrowUpAZ className="size-4" />} label="升序" title="按活动列对选区行升序排序" disabled={w || noSel} onClick={() => actions.sort(true)} />
              <Btn icon={<ArrowDownAZ className="size-4" />} label="降序" title="按活动列对选区行降序排序" disabled={w || noSel} onClick={() => actions.sort(false)} />
            </Group>
            <Sep />
            <Group label="数据工具">
              <Btn icon={<Filter className="size-4" />} label="筛选" title="打开多维视图（分组 / 聚合 / 筛选）" onClick={actions.showFilters} />
              <Btn icon={<Eraser className="size-4" />} label="删除重复项" title="选区内按整行内容去重（保留首次出现）" disabled={w || noSel} onClick={actions.dedupe} />
              <Btn label="分列" title="暂不支持：文本分列向导未实现" disabled onClick={() => {}} />
              <Btn label="数据验证" title="暂不支持：数据验证规则未实现" disabled onClick={() => {}} />
            </Group>
          </div>
        );
      case '审阅':
        return (
          <div className="flex items-stretch">
            <Group label="批注">
              <Btn label="新建批注" title="为活动单元格添加 / 编辑批注" disabled={w || noSel} onClick={actions.editNote} />
              <Btn icon={<Trash2 className="size-4" />} label="删除批注" title="删除活动单元格批注" disabled={w || noSel} onClick={actions.removeNote} />
            </Group>
            <Sep />
            <Group label="保护">
              <Btn
                icon={st.locked ? <Lock className="size-4" /> : <LockOpen className="size-4" />}
                label={st.locked ? '取消保护' : '保护工作表'}
                title={st.locked ? '取消本表保护（恢复编辑）' : '保护本表（禁止编辑，仍有编辑权角色可解除）'}
                disabled={w && !st.locked}
                onClick={actions.toggleLock}
              />
              <Btn label="拼写检查" title="暂不支持：拼写检查引擎未接入" disabled onClick={() => {}} />
            </Group>
          </div>
        );
      case '视图':
        return (
          <div className="flex items-stretch">
            <Group label="显示">
              <Btn icon={<Table className="size-4" />} label={st.showGrid ? '网格线' : '网格线'} title="显示 / 隐藏网格线" active={st.showGrid} onClick={actions.toggleGrid} />
              <Btn
                label={st.showFormulas ? '显示值' : '显示公式'}
                title="在「显示公式 / 显示计算值」之间切换"
                active={st.showFormulas}
                onClick={actions.toggleShowFormulas}
              />
            </Group>
            <Sep />
            <Group label="高亮行列">
              <Btn
                icon={<Crosshair className="size-4" />}
                label="高亮行列"
                title="高亮活动单元格所在的整行与整列（默认开启；颜色可选 猩红 / 菊兰 / 浅绿，均 25%）"
                active={st.highlightOn}
                onClick={actions.toggleHighlight}
              />
              {HIGHLIGHT_COLORS.map((o) => {
                const on = st.highlightColor === o.key;
                return (
                  <button
                    key={o.key}
                    type="button"
                    title={`${o.name} 25%`}
                    aria-label={o.name}
                    aria-pressed={on}
                    disabled={!st.highlightOn}
                    onClick={() => actions.setHighlightColor(o.key)}
                    className={[
                      'flex flex-col items-center justify-center gap-0.5 px-1 py-1 rounded border text-2xs leading-tight',
                      on ? 'bg-primary/15 border-primary/40' : 'border-transparent hover:bg-muted',
                      st.highlightOn ? '' : 'opacity-40 cursor-not-allowed',
                    ].join(' ')}
                  >
                    {/* 色块按 25% 浓度预览，与实际单元格高亮一致 */}
                    <span
                      className="block w-5 h-3 rounded-sm border border-border"
                      style={{ background: `color-mix(in srgb, ${o.hex} 25%, var(--card))` }}
                    />
                    <span className="text-muted-foreground">{o.name}</span>
                  </button>
                );
              })}
            </Group>
            <Sep />
            <Group label="冻结窗格">
              <Btn icon={<PanelTop className="size-4" />} label="冻结首行" title="冻结 / 取消首行（表头行恒定冻结）" active={st.frozenRow} onClick={() => actions.toggleFreeze('row')} />
              <Btn icon={<PanelLeft className="size-4" />} label="冻结首列" title="冻结 / 取消首列（行号列恒定冻结）" active={st.frozenCol} onClick={() => actions.toggleFreeze('col')} />
            </Group>
            <Sep />
            <Group label="缩放">
              {[80, 100, 125, 150].map((z) => (
                <Btn key={z} label={`${z}%`} title={`缩放至 ${z}%`} active={st.zoom === z} onClick={() => actions.setZoom(z)} />
              ))}
            </Group>
          </div>
        );
    }
  };

  return (
    <div className="shrink-0 rounded-md border border-border bg-card overflow-hidden">
      <div className="flex items-end gap-0.5 px-1.5 pt-1 border-b border-border bg-muted/40">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={[
              'px-3 py-1 text-xs rounded-t border border-b-0',
              tab === t
                ? 'bg-card border-border text-foreground font-medium -mb-px'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            ].join(' ')}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="flex items-stretch px-1 py-1 overflow-x-auto">{renderTab()}</div>
    </div>
  );
}
