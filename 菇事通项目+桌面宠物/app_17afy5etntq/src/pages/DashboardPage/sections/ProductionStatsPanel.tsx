import { TrendingUp, AlertTriangle } from 'lucide-react';
import {
  PieChart, Pie, Cell, Tooltip, ResponsiveContainer,
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
} from 'recharts';
import { ReadOnlyGate } from '@/components/ReadOnlyGate';

const RADIAN = Math.PI / 180;

/** 扇区内部显示占比百分比（小扇区 <3% 不显示，避免文字重叠） */
function renderInsidePercentLabel({ cx, cy, midAngle, outerRadius, percent }: any) {
  if (!percent || percent <= 0) return null;
  const radius = outerRadius * 0.62;
  const x = cx + radius * Math.cos(-midAngle * RADIAN);
  const y = cy + radius * Math.sin(-midAngle * RADIAN);
  return (
    <text
      x={x}
      y={y}
      fill="#ffffff"
      textAnchor="middle"
      dominantBaseline="central"
      fontSize={12}
      fontWeight={600}
    >
      {(percent * 100).toFixed(1)}%
    </text>
  );
}

function fmt(n: number): string {
  return Number(n.toFixed(2)).toString();
}

interface ChartDataItem {
  name: string;
  value: number;
  color: string;
  id: string;
}

interface PieDataItem {
  name: string;
  value: number;
  color: string;
}

interface ProductionStatsPanelProps {
  totalOutput: number;
  chartData: ChartDataItem[];
  pieData: PieDataItem[];
  isDailyMode: boolean;
  anomalyCount: number;
  onJumpToVerify: () => void;
}

export default function ProductionStatsPanel({
  totalOutput,
  chartData,
  pieData,
  isDailyMode,
  anomalyCount,
  onJumpToVerify,
}: ProductionStatsPanelProps) {
  const PieTooltip = ({ active, payload }: any) => {
    if (active && payload && payload.length) {
      const data = payload[0];
      const percent = totalOutput > 0 ? ((data.value / totalOutput) * 100).toFixed(1) : '0.0';
      return (
        <div className="bg-card border border-border rounded-md shadow-sm px-3 py-2 text-xs">
          <div className="font-medium">{data.name}</div>
          <div className="text-muted-foreground">产量: {fmt(data.value)} kg</div>
          <div className="text-muted-foreground">占比: {percent}%</div>
        </div>
      );
    }
    return null;
  };

  const BarTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="bg-card border border-border rounded-md shadow-sm px-3 py-2 text-xs">
          <div className="font-medium">{label}</div>
          {payload.map((entry: any, idx: number) => (
            <div key={idx} className="text-muted-foreground">
              {entry.name}: {fmt(entry.value)} kg
            </div>
          ))}
        </div>
      );
    }
    return null;
  };

  return (
    <section>
      <div className="flex items-center gap-2 mb-3">
        <TrendingUp className="size-4 text-primary" />
        <h2 className="text-sm font-semibold text-foreground">产能信息</h2>
        <span className="text-xs text-muted-foreground">
          总产量: <span className="font-medium text-foreground">{fmt(totalOutput)}</span> kg
        </span>

        {isDailyMode && anomalyCount > 0 && (
          /* 跳转数据核对需要 piecework 页面权限：只读角色（如 Boos-OA）无该分组，直接隐藏（2026-09-19 需求二） */
          <ReadOnlyGate areaKey="piecework">
            <button
              onClick={onJumpToVerify}
              className="ml-auto inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-full bg-warning/10 text-warning border border-warning/25 hover:bg-warning/15 transition-colors"
            >
              <AlertTriangle className="size-3" />
              异常数据 {anomalyCount} 条
            </button>
          </ReadOnlyGate>
        )}
        {isDailyMode && anomalyCount === 0 && (
          <span className="ml-auto inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-full bg-success/10 text-success border border-success/25">
            数据一致
          </span>
        )}
        {!isDailyMode && (
          <span className="ml-auto text-xs text-muted-foreground">
            选择具体日期可查看数据核对结果
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-lg border border-border bg-card p-4">
          <h3 className="text-xs font-medium text-muted-foreground mb-2 text-center">
            各菇类产量占比
          </h3>
          {pieData.length > 0 ? (
            <div className="flex items-center h-64 gap-2">
              {/* 饼状图：扇区中间显示占比百分比 */}
              <div className="flex-1 h-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={pieData}
                      cx="50%"
                      cy="50%"
                      outerRadius={95}
                      paddingAngle={1}
                      dataKey="value"
                      labelLine={false}
                      label={renderInsidePercentLabel}
                    >
                      {pieData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip content={<PieTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              {/* 右侧图例：菇类名称 + 色卡（颜色取自基本设置的菇类色卡） */}
              <ul className="shrink-0 w-32 space-y-2 pr-1">
                {chartData.map((item) => (
                  <li key={item.id} className="flex items-center gap-2 min-w-0">
                    <span
                      className="size-3 rounded-sm shrink-0 border border-black/10"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="text-xs text-foreground truncate" title={item.name}>
                      {item.name}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="h-64 flex items-center justify-center text-xs text-muted-foreground">
              暂无产能数据
            </div>
          )}
        </div>

        <div className="rounded-lg border border-border bg-card p-4">
          <h3 className="text-xs font-medium text-muted-foreground mb-2 text-center">
            各菇类产量 (kg)
          </h3>
          {chartData.some((d) => d.value > 0) ? (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis dataKey="name" tick={{ fontSize: 12 }} axisLine={{ stroke: '#e5e7eb' }} />
                  <YAxis tick={{ fontSize: 12 }} axisLine={{ stroke: '#e5e7eb' }} />
                  <Tooltip content={<BarTooltip />} />
                  <Bar dataKey="value" name="产量(kg)" radius={[4, 4, 0, 0]}>
                    {chartData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-64 flex items-center justify-center text-xs text-muted-foreground">
              暂无产能数据
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 mt-4">
        {chartData.map((item, idx) => {
          const percent = totalOutput > 0
            ? ((item.value / totalOutput) * 100).toFixed(1)
            : '0.0';
          return (
            <div
              key={item.id}
              className="rounded-lg border border-border bg-card p-3 flex flex-col items-center text-center"
            >
              <div
                className="size-3 rounded-full mb-2"
                style={{ backgroundColor: item.color }}
              />
              <div className="text-sm font-semibold text-foreground">{item.name}</div>
              <div className="text-lg font-bold text-foreground mt-1">{fmt(item.value)}</div>
              <div className="text-2xs text-muted-foreground">kg</div>
              <div className="text-xs text-muted-foreground mt-1">{percent}%</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}