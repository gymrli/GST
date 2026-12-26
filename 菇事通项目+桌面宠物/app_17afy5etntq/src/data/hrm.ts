/**
 * HRM 人事管理 - 意向人才库数据类型定义
 */

export interface ITalent {
  id: string;
  name: string;
  gender: '男' | '女';
  phone: string;
  idCard: string;
  age: number;
  registerDate: string;
  handler: string;
  hireDate: string;
  address: string;
  householdAddress: string;
  emergencyContact: string;
  emergencyPhone: string;
  resignDate?: string;
  resignStatus: '在职' | '离职';
  remarks?: string;
  isHired: boolean;
  department: string;
  position: string;
  supervisor: string;
  bankAccount: string;
  bankName: string;
  isRegularEmployee: boolean;
  regularizationDate?: string;
  resignationProcessStatus: '未办理' | '已办理' | '办理中';
  employmentRecord?: string;
  attendanceMachineStatus?: '已录入' | '未录入';
  clockInStart?: string;
  clockInEnd?: string;
  /**
   * 自定义表头（表头设置里新增的列）的取值：{ 列 key: 值 }
   * 2026-10-17 新增，与 IEmployee.customValues 同口径。
   */
  customValues?: Record<string, string>;
}

export const HRM_TALENT_STORAGE_KEY = 'hrm_talent_data';

export const TALENT_EXCEL_HEADERS = [
  '序号',
  '姓名',
  '性别',
  '联系电话',
  '身份证号码',
  '年龄',
  '登记日期',
  '接洽人',
  '入职日期',
  '通讯地址',
  '户籍地址',
  '紧急联系人',
  '紧急联系电话',
  '是否转正',
  '转正时间',
  '离职日期',
  '离职状态',
  '备注',
  '是否已录用',
  '部门',
  '职位',
  '直属主管',
  '银行账号',
  '开户行',
  '离职手续办理状态',
  '用工备案',
  '考勤机录入',
  '打卡开始时间',
  '打卡结束时间',
];

export const INITIAL_TALENTS: ITalent[] = [];
// 原 4 条假人才（张晓明、李秀英、王建国、赵丽娜）已从源中删除，避免构建期填充。
// 该常量保留导出，仅供历史兼容与单元测试使用。