/**
 * 《菇事通手机端用户协议》正文与版本信息
 * ------------------------------------------------------------------
 * 生效日期不写死：**自动取员工注册当天**（用户 2026-11-25 明确要求）。
 * 注册页在挂载时取一次「今天」，跨零点提交也不会出现「协议日期差一天」。
 */

export const PROTOCOL_TITLE = '《菇事通手机端用户协议》';
export const PROTOCOL_VERSION = 'V1.0';

export interface ProtocolSection {
  heading: string;
  /** 条目；strong=true 为原文中加粗强调的整条 */
  items: Array<{ text: string; strong?: boolean }>;
}

export const PROTOCOL_INTRO =
  '欢迎使用“菇事通”。本系统是公司内部用于生产管理、考勤、产能统计及薪酬查询的专用平台。';

export const PROTOCOL_ACCEPT_NOTE = '您点击“同意”或登录使用即视为接受本协议全部约定。';

export const PROTOCOL_SECTIONS: ProtocolSection[] = [
  {
    heading: '一、使用范围',
    items: [
      { text: '1. 本系统仅限本公司在职员工因本职工作使用，不得用于其他用途。' },
      {
        text: '2. 可通过手机浏览器、App、微信或钉钉内嵌页等使用，功能包括出勤查询、计件薪酬、公告及表单填报。',
      },
    ],
  },
  {
    heading: '二、账号规则',
    items: [
      { text: '1. 使用本人身份证号码注册登录，不得转借、共用或出租。', strong: true },
      { text: '2. 妥善保管登录密码，因保管不善造成的后果由本人承担。' },
      { text: '3. 离职、调岗或账号被收回后，公司有权关闭权限，本人不得再登录。' },
      { text: '4. 发现账号异常，立即告知管理人员。' },
    ],
  },
  {
    heading: '三、行为规范',
    items: [
      {
        text: '不得使用任何手段录入或篡改数据、攻击或干扰系统、批量爬取数据、冒用他人身份登入系统、发布违规信息。若发现考勤、产量、工时有误；须走正规流程申请更正。',
      },
    ],
  },
  {
    heading: '四、薪酬保密',
    items: [
      { text: '1. 计件薪酬仅限本人查看，不得查看、询问、打探他人计件薪酬。', strong: true },
      { text: '2. 禁止跨岗位、跨班组、跨部门打听、对比、议论工资。', strong: true },
      {
        text: '3. 本人工资严禁对外泄露：不得截屏、拍照、录屏，不得转发至微信群、朋友圈、短视频平台等，不得以晒工资、比待遇方式传播。',
        strong: true,
      },
      { text: '4. 系统内所有数据均为公司保密信息，不得复制、导出、打印或带离工作场景。' },
      { text: '5. 离职后保密义务继续有效。', strong: true },
    ],
  },
  {
    heading: '五、数据与信息',
    items: [
      {
        text: '所有数据仅用于内部管理、工资核算、绩效考核与生产分析；公司依法保护个人信息，不向无关第三方泄露。',
      },
      { text: '不得在系统留存无关个人敏感信息。' },
    ],
  },
  {
    heading: '六、知识产权',
    items: [
      {
        text: '系统界面、代码、数据库、报表模板等知识产权归公司所有；使用中形成的生产数据与报表归公司所有。',
      },
    ],
  },
  {
    heading: '七、服务与免责',
    items: [
      {
        text: '公司可对功能、页面、数据口径进行升级调整并公告告知。因不可抗力、网络或设备故障、系统升级导致的延迟、中断、丢失，公司协助补救但不承担间接损失。因本人操作不当造成的后果由本人承担。',
      },
    ],
  },
  {
    heading: '八、违约责任',
    items: [
      {
        text: '违反薪酬保密或行为规范条款的，公司可给予警告、通报批评、取消权限、绩效考核、调岗直至解除劳务合同；造成损失的有权要求赔偿，涉嫌违法犯罪的移送有关机关处理。',
      },
    ],
  },
  {
    heading: '九、协议变更与终止',
    items: [
      {
        text: '公司可修订本协议并在系统内公布，继续使用即视为接受；违反协议或规章制度的，公司可中止或终止服务、收回权限。离职后保密及知识产权条款继续有效。',
      },
    ],
  },
  {
    heading: '十、法律适用',
    items: [
      { text: '适用中华人民共和国法律；争议先协商，协商不成可向公司所在地有管辖权的人民法院起诉。' },
    ],
  },
  {
    heading: '十一、其他',
    items: [
      {
        text: '未尽事宜按国家法律法规及公司规章制度执行；与规章制度不一致的，以更严格的保密及管理要求为准。',
      },
      { text: '本协议解释权归公司所有。' },
    ],
  },
];

/** 把日期格式化成「2026 年 11 月 25 日」 */
export function formatDateCN(d: Date = new Date()): string {
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

/**
 * 协议生效日期 / 同意日期。
 * 传入 Date（注册页在挂载时取的「今天」）或 ISO 字符串均可。
 *
 * 2026-12-11：**不再回退成「今天」**。
 * 以前没有日期时返回当天，导致已注册用户每次打开协议都显示成打开当天的日期。
 * 现在取不到就返回空串，由调用方决定是否显示（宁可空白，也不能伪造日期）。
 */
export function protocolEffectiveDate(dateLike?: Date | string | null): string {
  if (!dateLike) return '';
  const d = dateLike instanceof Date ? dateLike : new Date(dateLike);
  if (isNaN(d.getTime())) return '';
  return formatDateCN(d);
}
