import { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

interface AnnualBarChartProps {
  year: number;
  data: {
    phase1: number | null;
    phase2: number | null;
    phase3: number | null;
    phase4: number | null;
  };
}

const PHASE_NAMES = ['一阶段', '二阶段', '三阶段'];

const THEME_COLORS = [
  { bar: '#2F7BFF', light: 'rgba(47,123,255,0.15)' },
  { bar: '#A16CFF', light: 'rgba(161,108,255,0.15)' },
  { bar: '#FF6A7C', light: 'rgba(255,106,124,0.15)' },
];

/** 柱体内部旋转 90° 的数值标签（仅 value > 0 时显示） */
function RotatedValueLabel(props: {
  x?: number | string;
  y?: number | string;
  width?: number | string;
  height?: number | string;
  value?: number | string;
}) {
  const { x, y, width, height, value } = props;
  const num = typeof value === 'number' ? value : Number(value);
  if (!num || num <= 0) return null;
  const cx = (Number(x) || 0) + (Number(width) || 0) / 2;
  const cy = (Number(y) || 0) + (Number(height) || 0) / 2;
  return (
    <text
      x={cx}
      y={cy}
      transform={`rotate(-90 ${cx} ${cy})`}
      textAnchor="middle"
      dominantBaseline="central"
      fill="#fff"
      fontSize={18}
      fontWeight="bold"
    >
      {num.toLocaleString()}
    </text>
  );
}

/** 自定义 Tooltip：阶段名 + 彩色圆点 + 数值 */
function ChartTooltipContent({ active, payload }: { active?: boolean; payload?: Array<{ payload: { index: number; value: number } }> }) {
  if (!active || !payload || payload.length === 0) return null;
  const { index, value } = payload[0].payload;
  if (!value || value <= 0) return null;
  const colors = THEME_COLORS[index];
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        fontWeight: 500,
        background: 'rgba(255,255,255,0.95)',
        border: '1px solid #e8e8e8',
        borderRadius: 6,
        padding: '6px 10px',
        fontSize: 12,
        color: '#333',
      }}
    >
      <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: colors.bar }} />
      {`${PHASE_NAMES[index]}：${value.toLocaleString()} 袋`}
    </div>
  );
}

export default function AnnualBarChart({ year, data }: AnnualBarChartProps) {
  const chartData = useMemo(
    () =>
      PHASE_NAMES.map((name, index) => ({
        name,
        index,
        value: [data.phase1, data.phase2, data.phase3][index] ?? 0,
      })),
    [data]
  );

  const hasData = chartData.some((d) => d.value > 0);
  const maxVal = Math.max(...chartData.map((d) => d.value), 10);
  const yMax = Math.ceil(maxVal * 1.15);

  if (!hasData) {
    return (
      <div className="h-64 flex flex-col items-center justify-center text-xs text-muted-foreground gap-2">
        <div className="text-sm text-muted-foreground">{year}年无阶段产能数据</div>
        <div className="text-xs text-muted-foreground">请上传汇总表文件后查看</div>
      </div>
    );
  }

  return (
    <div className="relative" style={{ height: '280px', width: '100%' }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={chartData}
          margin={{ top: 10, right: 32, bottom: 34, left: 32 }}
        >
          <CartesianGrid vertical={false} stroke="#e8e8e8" strokeWidth={1} strokeDasharray="6 6" />
          <XAxis
            dataKey="name"
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 14, fill: '#333', fontWeight: 500 }}
            dy={10}
          />
          <YAxis hide domain={[0, yMax]} />
          <Tooltip
            content={<ChartTooltipContent />}
            cursor={{ fill: 'rgba(0,0,0,0.04)' }}
          />
          <Bar
            dataKey="value"
            barSize={56}
            radius={[18, 18, 0, 0]}
            isAnimationActive
            animationDuration={1400}
            animationEasing="ease-out"
          >
            <LabelList dataKey="value" content={<RotatedValueLabel />} />
            {chartData.map((d) => (
              <Cell key={d.name} fill={THEME_COLORS[d.index].bar} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      {/* 底部标题（保持原 ECharts title 位置：居中、贴近底部） */}
      <div
        className="pointer-events-none absolute inset-x-0 text-center text-sm font-bold text-[#1a1a1a]"
        style={{ bottom: 6 }}
      >
        {`${year}年 鹿茸菇阶段产能年度分析图`}
      </div>
    </div>
  );
}
