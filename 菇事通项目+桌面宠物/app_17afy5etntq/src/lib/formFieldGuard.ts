/**
 * 表单字段兜底（2026-11-05）
 *
 * 现象：
 *  1) 网页端在「姓名」等文本框中点击时，浏览器弹出「保存的信息 / 管理个人信息」浮层，
 *     把应用内的姓名联想列表整块遮住；
 *  2) DevTools 报 15 条警告：「A form field element should have an id or name attribute」。
 *
 * 原因：这些 <input> 既没有 id 也没有 name，浏览器把它判定为「可自动填充字段」，
 *      于是走个人信息的自动填充候选；DevTools 也会就此提示。
 *
 * 处理：在 DOM 层给所有没有 id/name 的 input/textarea/select 补一个稳定唯一的 id，
 *      并默认关掉自动填充（密码框保留密码管理器语义）。
 *      组件层（ui/input.tsx、ui/textarea.tsx）已各自补齐，这里兜住历史遗留的原生写法，
 *      保证整站不再出现这两类问题。
 *
 * 2026-11-11 追加（DevTools「No label associated with a form field」警告）：
 *      历史上不少地方用 <label>标题</label><input/> 的写法但没写 htmlFor，
 *      浏览器/DevTools 会报 label 未与表单控件关联。
 *      这里给「没有 for、内部也没有控件」的 <label> 自动关联到：
 *        ① 紧邻的下一个兄弟里的第一个控件；② 或同一父容器内唯一的控件。
 *      自动补 for + 控件 id（缺 id 时先补 mogu-field-N），不改变任何视觉/交互。
 *      组件层（ui/label.tsx 无 htmlFor 时渲染 span）保持不变，这里只兜原生写法。
 */

const FIELD_SELECTOR = 'input, textarea, select';
const ORPHAN_LABEL_SELECTOR = 'label:not([for])';

let seq = 0;

function patchField(el: Element): void {
  const field = el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

  // 1) 补齐 id（有 name 也算，浏览器与 DevTools 都认）
  if (!field.id && !field.getAttribute('name')) {
    seq += 1;
    field.id = `mogu-field-${seq}`;
  }

  // 2) 默认关闭浏览器自动填充；密码框保持「当前密码」语义，避免影响密码管理器
  if (!field.hasAttribute('autocomplete')) {
    const type = (field as HTMLInputElement).type;
    field.setAttribute('autocomplete', type === 'password' ? 'current-password' : 'off');
  }

  // 3) 通行做法：告知主流密码管理器/自动填充扩展跳过这些业务字段
  if (!field.hasAttribute('data-form-type')) field.setAttribute('data-form-type', 'other');
}

function isField(el: Element | null): el is HTMLElement {
  return !!el && el.matches(FIELD_SELECTOR);
}

/** 元素自身或其子孙中的第一个表单控件 */
function firstFieldWithin(el: Element | null): HTMLElement | null {
  if (!el) return null;
  if (isField(el)) return el;
  return (el.querySelector(FIELD_SELECTOR) as HTMLElement | null) ?? null;
}

/**
 * 给未关联控件的 <label> 自动补 for（2026-11-11）
 *
 * 跳过两种已合法的情况：
 *   - 已有 for（调用方自己关联）；
 *   - label 内部嵌了控件（<label><input/></label>，浏览器按嵌套关联）。
 */
function patchLabel(label: Element): void {
  if (label.hasAttribute('for')) return;
  if (label.querySelector(FIELD_SELECTOR)) return;

  // ① 紧邻的下一个兄弟（含其子孙）里的第一个控件
  let target = firstFieldWithin(label.nextElementSibling);

  // ② 同一父容器内只有一个控件 → 直接关联
  if (!target) {
    const scope = label.parentElement;
    const controls = scope ? scope.querySelectorAll(FIELD_SELECTOR) : null;
    if (controls && controls.length === 1) target = controls[0] as HTMLElement;
  }

  if (!target) return;
  if (!target.id) {
    seq += 1;
    target.id = `mogu-field-${seq}`;
  }
  label.setAttribute('for', target.id);
}

function scan(root: ParentNode): void {
  if (root instanceof Element) {
    if (root.matches(FIELD_SELECTOR)) patchField(root);
    if (root.matches(ORPHAN_LABEL_SELECTOR)) patchLabel(root);
    root.querySelectorAll(FIELD_SELECTOR).forEach(patchField);
    root.querySelectorAll(ORPHAN_LABEL_SELECTOR).forEach(patchLabel);
    return;
  }
  root.querySelectorAll?.(FIELD_SELECTOR).forEach(patchField);
  root.querySelectorAll?.(ORPHAN_LABEL_SELECTOR).forEach(patchLabel);
}

export function installFormFieldGuard(): void {
  if (typeof window === 'undefined' || typeof MutationObserver === 'undefined') return;

  const flag = '__moguFormFieldGuardInstalled';
  if ((window as unknown as Record<string, unknown>)[flag]) return;
  (window as unknown as Record<string, unknown>)[flag] = true;

  const pending: Element[] = [];
  let flushScheduled = false;

  const flush = () => {
    flushScheduled = false;
    const nodes = pending.splice(0, pending.length);
    for (const node of nodes) scan(node);
  };

  const schedule = () => {
    if (flushScheduled) return;
    flushScheduled = true;
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush);
    else setTimeout(flush, 16);
  };

  const start = () => {
    scan(document);

    const mo = new MutationObserver(records => {
      for (const rec of records) {
        rec.addedNodes.forEach(node => {
          if (node.nodeType === 1) pending.push(node as Element);
        });
      }
      if (pending.length > 0) schedule();
    });

    mo.observe(document.body, { childList: true, subtree: true });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}
