/**
 * 项目实验室 · 图形制作 —— 存储（用户作用域 localStorage）
 *
 * 与 `projectLabStore`（表格）同构：
 *   - 一个用户作用域 key 存全部图形文档数组：`project_lab_diagrams_v1`
 *   - 写入 300ms debounce，并派发 `mogu-project-lab-diagram-change`
 *   - 该 key 已登记到 `userScopedStorage.USER_SCOPED_KEYS` 与 `userDataBackup`，
 *     随「上传/下载数据」按 id 合并（本地优先）
 *
 * 不引入第三方依赖。
 */

import { getUserScopedKey } from '../../userScopedStorage';
import {
  cloneDoc,
  createDoc,
  newId,
  normalizeDoc,
  nowIso,
  type DiagramDoc,
  type DiagramTemplateKey,
} from './model';

export const DIAGRAM_STORAGE_KEY = 'project_lab_diagrams_v1';
export const DIAGRAM_CHANGE_EVENT = 'mogu-project-lab-diagram-change';

function readAll(): DiagramDoc[] {
  try {
    const raw = localStorage.getItem(getUserScopedKey(DIAGRAM_STORAGE_KEY));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((x) => normalizeDoc(x)).filter((x): x is DiagramDoc => !!x);
  } catch {
    return [];
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pending: DiagramDoc[] | null = null;

function flushNow(): void {
  if (pending == null) return;
  try {
    localStorage.setItem(getUserScopedKey(DIAGRAM_STORAGE_KEY), JSON.stringify(pending));
  } catch { /* 配额 / 序列化失败忽略 */ }
  pending = null;
  try {
    window.dispatchEvent(new CustomEvent(DIAGRAM_CHANGE_EVENT));
  } catch { /* ignore */ }
}

function scheduleSave(list: DiagramDoc[]): void {
  pending = list;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushNow, 300);
}

/** 读取全部图形（首次为空时由页面决定是否创建默认） */
export function loadDiagrams(): DiagramDoc[] {
  return readAll();
}

/** 直接写出全部（debounce） */
export function saveDiagrams(list: DiagramDoc[]): void {
  scheduleSave(list);
}

/** 新建图形并落盘，返回新文档 */
export function createDiagram(name?: string, template: DiagramTemplateKey = 'org'): DiagramDoc {
  const doc = createDoc(name?.trim() || '未命名图形', template);
  const all = readAll();
  all.push(doc);
  scheduleSave(all);
  return doc;
}

/** 写入 / 更新单个图形（bump updatedAt） */
export function upsertDiagram(doc: DiagramDoc): void {
  const all = readAll();
  const idx = all.findIndex((d) => d.id === doc.id);
  const next: DiagramDoc = { ...doc, updatedAt: nowIso() };
  if (idx >= 0) all[idx] = next;
  else all.push(next);
  scheduleSave(all);
}

export function deleteDiagram(id: string): void {
  scheduleSave(readAll().filter((d) => d.id !== id));
}

/** 复制一份（名称加「副本」） */
export function duplicateDiagram(id: string): DiagramDoc | null {
  const all = readAll();
  const src = all.find((d) => d.id === id);
  if (!src) return null;
  const ts = nowIso();
  const copy: DiagramDoc = {
    ...cloneDoc(src),
    id: newId(),
    name: `${src.name} 副本`,
    createdAt: ts,
    updatedAt: ts,
  };
  all.push(copy);
  scheduleSave(all);
  return copy;
}

/** 立即落盘（卸载 / 切换模块前） */
export function flushDiagrams(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  flushNow();
}
