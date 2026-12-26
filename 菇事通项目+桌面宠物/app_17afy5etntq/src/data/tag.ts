// EXPORTS: IRatingConfig, RATING_CONFIGS
export interface IRatingConfig {
  /** 维度 key */
  key: 'laborIntensity' | 'environment' | 'adaptability' | 'importance'
  /** 维度中文名 */
  label: string
  /** 星级颜色（实心星填充色） */
  starColor: string
  /** 0星说明 */
  zeroLabel: string
  /** 描述（高星代表什么） */
  description: string
}

export const RATING_CONFIGS: IRatingConfig[] = [
  {
    key: 'laborIntensity',
    label: '劳动强度',
    starColor: '#f5222d',
    zeroLabel: '未评定/不适用',
    description: '星越多劳动强度越高',
  },
  {
    key: 'environment',
    label: '环境评定',
    starColor: '#52c41a',
    zeroLabel: '未评定/不适用',
    description: '星越多环境越好',
  },
  {
    key: 'adaptability',
    label: '人员适配性',
    starColor: '#1890ff',
    zeroLabel: '未评定/不适用',
    description: '星越多越容易适配',
  },
  {
    key: 'importance',
    label: '岗位重要性',
    starColor: '#faad14',
    zeroLabel: '未评定/不适用',
    description: '星越多岗位越重要',
  },
]
