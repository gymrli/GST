/**
 * 部门常量（与 packages/shared 保持一致）
 * Expo 端刻意复制一份，避免 Metro 解析 workspace symlink 的坑。
 * 修改时请同步改 packages/shared/src/index.ts。
 */
export interface DeptOption {
  key: string;
  label: string;
  dbValue: string;
}

export const DEPARTMENTS: DeptOption[] = [
  { key: 'lr_p1', label: '鹿茸菇生产部 · 一阶段', dbValue: '鹿茸菇生产部：一阶段' },
  { key: 'lr_p2', label: '鹿茸菇生产部 · 二阶段', dbValue: '鹿茸菇生产部：二阶段' },
  { key: 'lr_p3', label: '鹿茸菇生产部 · 三阶段', dbValue: '鹿茸菇生产部：三阶段' },
  { key: 'lr_p4', label: '鹿茸菇生产部 · 四阶段', dbValue: '鹿茸菇生产部：四阶段' },
];
