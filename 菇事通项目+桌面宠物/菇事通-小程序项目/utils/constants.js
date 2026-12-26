/** 与网页端 src/lib/constants.ts 保持一致（注册接口传 key） */
var DEPARTMENTS = [
  { key: 'lr_p1', label: '鹿茸菇生产部 · 一阶段', dbValue: '鹿茸菇生产部：一阶段' },
  { key: 'lr_p2', label: '鹿茸菇生产部 · 二阶段', dbValue: '鹿茸菇生产部：二阶段' },
  { key: 'lr_p3', label: '鹿茸菇生产部 · 三阶段', dbValue: '鹿茸菇生产部：三阶段' },
  { key: 'lr_p4', label: '鹿茸菇生产部 · 四阶段', dbValue: '鹿茸菇生产部：四阶段' }
];

var STAGE_LABELS = {
  harvest: { label: '鲜菇采收', unit: 'kg' },
  drying: { label: '烘干包装', unit: 'kg' },
  freshPack: { label: '移库转运', unit: '架' },
  phase1: { label: '装袋', unit: '袋' },
  phase2: { label: '接种', unit: '袋' },
  phase3: { label: '搔菌', unit: '袋' }
};

var OPINION_STATUS = {
  new: { label: '待处理', color: '#EF4444' },
  read: { label: '已查看', color: '#F59E0B' },
  processing: { label: '处理中', color: '#2563EB' },
  closed: { label: '已办结', color: '#16A34A' }
};

module.exports = {
  DEPARTMENTS: DEPARTMENTS,
  STAGE_LABELS: STAGE_LABELS,
  OPINION_STATUS: OPINION_STATUS
};
