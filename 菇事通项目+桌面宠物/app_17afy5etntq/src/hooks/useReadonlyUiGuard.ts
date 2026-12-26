/**
 * 只读会话的界面写入口禁用（2026-12-20 新增）
 * ------------------------------------------------------------------
 * 目标：只读查看期间，「新增 / 添加 / 编辑 / 删除 / 导入 / 上传 / 一键生成 /
 * 批量操作 / 保存 / 排序持久化」等按钮一律真正不可点（按钮 disabled），
 * 并在悬停时给出「为什么不能点」的简短说明；非 button 的写入口
 * （div/li 做的伪按钮）由捕获阶段的点击拦截兜住，点了直接给提示。
 *
 * 识别方式（宁可少禁一个，也不要误禁查询/导出）：
 *   1) 控件文字命中写操作关键词，且不含「下载/导出/查看/查询/刷新」等读取词；
 *   2) 纯图标按钮（无文字）命中铅笔 / 垃圾桶 / 加号 / 上传 / 保存等图标；
 *   3) 显式标注 data-ro-write 的元素（页面要精确控制时可加）；
 *   4) [data-ro-allow] 容器内的控件始终放行（如「获取数据 / 退出查看」操作条）。
 *
 * 说明：本 hook 只在只读会话下生效，正常账号完全不受影响。
 */

import { useEffect } from 'react';
import {
  canEditArea,
  isReadonlySession,
  markUserAction,
  notifyBlockedWrite,
  readonlyBlockTip,
} from '@/services/readonlyMode';

/** 写操作关键词（按钮文字包含任一即为写入口） */
const WRITE_WORDS = [
  '新增', '添加', '新建', '创建', '编辑', '修改', '删除', '移除', '清空',
  '保存', '提交', '导入', '上传', '生成', '批量', '重置', '恢复默认',
  '一键', '归档', '停用', '启用', '录入', '粘贴', '补录', '覆盖',
  '合并', '分配', '设为', '应用', '入库', '拆分',
];

/** 读取类关键词（命中则视为只读操作，不拦截） */
const READ_WORDS = [
  '下载', '导出', '打印', '预览', '查看', '查询', '搜索', '刷新', '获取',
  '复制', '筛选', '切换', '展开', '收起', '取消', '关闭', '返回', '打开',
  '加载', '显示', '隐藏', '选择', '全部', '详情',
];

/** 写操作图标（lucide 给 svg 打的 class，形如 lucide lucide-trash-2） */
const WRITE_ICON_CLASSES = [
  'lucide-plus', 'lucide-circle-plus', 'lucide-plus-circle',
  'lucide-pencil', 'lucide-pencil-line', 'lucide-square-pen',
  'lucide-edit', 'lucide-edit-2', 'lucide-edit-3',
  'lucide-trash', 'lucide-trash-2',
  'lucide-upload', 'lucide-file-up', 'lucide-save',
  'lucide-eraser', 'lucide-clipboard-paste', 'lucide-wand', 'lucide-wand-2',
];

const MARK_ATTR = 'data-ro-blocked';
const ALLOW_ATTR = 'data-ro-allow';
const TIP = () => readonlyBlockTip();

/** 取控件的可见文字（压缩空白，超长截断） */
function controlText(el: Element): string {
  const raw = (el.textContent || '').replace(/\s+/g, ' ').trim();
  return raw.length > 24 ? `${raw.slice(0, 24)}…` : raw;
}

function containsAny(text: string, words: string[]): boolean {
  return words.some((w) => text.includes(w));
}

/** 控件内是否有写操作图标（铅笔 / 垃圾桶 / 加号 / 上传 / 保存 …） */
function hasWriteIcon(el: Element): boolean {
  const svg = el.querySelector('svg');
  if (!svg) return false;
  const cls = svg.getAttribute('class') || '';
  return WRITE_ICON_CLASSES.some((c) => cls.split(/\s+/).includes(c));
}

/** 该控件是否需要拦截 */
function isWriteControl(el: Element): boolean {
  if (el.closest(`[${ALLOW_ATTR}]`)) return false;
  if (el.getAttribute(MARK_ATTR) === '1') return true;
  if (el.hasAttribute('data-ro-write')) return true;

  const text = controlText(el);
  if (text) {
    if (containsAny(text, READ_WORDS)) return false;
    if (containsAny(text, WRITE_WORDS)) return true;
    // 极短文字 + 写操作图标（如「加人」「存盘」）也算写入口
    if (text.length <= 4 && hasWriteIcon(el)) return true;
    // 有文字但不是写操作 → 不再按图标判定（避免「查看详情」配铅笔图标被误禁）
    return false;
  }

  // 纯图标按钮：按 svg class 判定
  return hasWriteIcon(el);
}

/** 可作为「控件」参与判定的标签/角色（避免把卡片容器当成按钮误拦） */
const CONTROL_SELECTOR = 'button, a, input, select, textarea, [role], [data-ro-write]';

/** 从点击目标向上找需要拦截的写控件（最多 4 层，避免误伤整页容器） */
function findWriteControl(start: Element | null): HTMLElement | null {
  let node: Element | null = start;
  let depth = 0;
  while (node && depth < 4) {
    if (node.hasAttribute(ALLOW_ATTR)) return null;
    if (node.matches(CONTROL_SELECTOR) && isWriteControl(node)) return node as HTMLElement;
    node = node.parentElement;
    depth += 1;
  }
  return null;
}

/** 给写控件打上禁用态（幂等；React 重渲染后可再次应用） */
function applyBlocked(el: HTMLElement): void {
  const tip = TIP();
  if (el.getAttribute(MARK_ATTR) !== '1') {
    el.setAttribute(MARK_ATTR, '1');
    el.setAttribute('aria-disabled', 'true');
    if (!el.dataset.roOrigTitle) el.dataset.roOrigTitle = el.getAttribute('title') || '';
    el.classList.add('cursor-not-allowed', 'opacity-50');
  }
  if (el.getAttribute('title') !== tip) el.setAttribute('title', tip);
  if (el instanceof HTMLButtonElement && !el.disabled) el.disabled = true;
  if (el instanceof HTMLInputElement) {
    // 勾选/文件/提交类直接禁用；文本数字类置只读（保留滚动与选中，便于查看）
    if (el.type === 'checkbox' || el.type === 'radio' || el.type === 'file' || el.type === 'submit') {
      if (!el.disabled) el.disabled = true;
    } else if (!el.readOnly) {
      el.readOnly = true;
    }
  }
  if (el instanceof HTMLTextAreaElement && !el.readOnly) el.readOnly = true;
  if (el instanceof HTMLSelectElement && !el.disabled) el.disabled = true;
}

/** 扫描并禁用当前 DOM 里尚未标记的写入口 */
function scanAndBlock(): void {
  const selector = [
    `button:not([${MARK_ATTR}])`,
    `[role="button"]:not([${MARK_ATTR}])`,
    `a:not([${MARK_ATTR}])`,
    `input[type="submit"]:not([${MARK_ATTR}])`,
    `[data-ro-write]:not([${MARK_ATTR}])`,
  ].join(',');
  try {
    document.body.querySelectorAll(selector).forEach((el) => {
      if (isWriteControl(el)) applyBlocked(el as HTMLElement);
    });
    /**
     * 数据表「表体」里的输入框 = 单元格编辑入口（阶段计件 / 计件 / 人员信息 …），
     * 只读期间一律置只读；表头里的筛选/搜索框在 thead，不受影响，保证还能筛选查看。
     */
    document.body
      .querySelectorAll(
        `tbody input:not([${MARK_ATTR}]), tbody textarea:not([${MARK_ATTR}]), tbody select:not([${MARK_ATTR}])`,
      )
      .forEach((el) => applyBlocked(el as HTMLElement));
    // 已标记的控件补一次禁用态（React 重渲染可能把 disabled/readOnly 复位）
    document.body.querySelectorAll(`[${MARK_ATTR}="1"]`).forEach((el) => applyBlocked(el as HTMLElement));
  } catch {
    /* 扫描失败不影响只读保护（存储层仍在拦截） */
  }
}

/**
 * 只读会话界面守卫：进入只读查看后挂载，退出（页面刷新）自动解除
 *
 * @param areaKey 当前所在功能模块（路由标识，如 personnel / attendance / stage-production）；
 *                在 READONLY_EDITABLE_AREAS 里被单独放行的模块不做任何禁用。
 */
export function useReadonlyUiGuard(areaKey?: string): void {
  useEffect(() => {
    if (!isReadonlySession()) return;
    // 该模块被配置为「只读期间仍可编辑」→ 不拦截其界面
    if (canEditArea(areaKey)) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleScan = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        scanAndBlock();
      }, 200);
    };

    // 首轮立即执行（等首屏渲染完成）
    scheduleScan();

    const observer = new MutationObserver(() => scheduleScan());
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });

    /** 捕获阶段拦截：伪按钮（div/li）点击、表单提交 */
    const onClickCapture = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (!target) return;
      if (target.closest(`[${ALLOW_ATTR}]`)) return;
      // 只读状态的单元格输入框：允许点击聚焦/选中复制（值已不可改），不弹提示
      const field = target.closest('input, textarea, select');
      if (field && field.getAttribute(MARK_ATTR) === '1') return;
      const control = findWriteControl(target);
      if (!control) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      applyBlocked(control);
      notifyBlockedWrite('界面操作', controlText(control) || '写操作按钮');
    };

    const onSubmitCapture = (e: Event) => {
      const form = e.target as Element | null;
      if (!form || !form.matches('form')) return;
      if (form.closest(`[${ALLOW_ATTR}]`)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      notifyBlockedWrite('界面操作', '表单提交');
    };

    /** 记录用户主动操作，供「被拦截的写入」决定是否弹提示 */
    const onUserAction = () => markUserAction();

    document.addEventListener('pointerdown', onUserAction, true);
    document.addEventListener('keydown', onUserAction, true);
    document.addEventListener('click', onClickCapture, true);
    document.addEventListener('submit', onSubmitCapture, true);

    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('pointerdown', onUserAction, true);
      document.removeEventListener('keydown', onUserAction, true);
      document.removeEventListener('click', onClickCapture, true);
      document.removeEventListener('submit', onSubmitCapture, true);
    };
  }, [areaKey]);
}

export default useReadonlyUiGuard;
