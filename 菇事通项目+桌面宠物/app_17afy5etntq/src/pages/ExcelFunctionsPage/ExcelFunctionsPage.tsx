import { useState, useMemo } from 'react';
import { EXCEL_FUNCTIONS, FUNCTION_CATEGORIES, type IExcelFunction } from './excelFunctionsData';
import { PageHeader } from '@/components/layout/PageHeader';
import { Search, Copy, Lightbulb, FunctionSquare, BookOpen } from 'lucide-react';
import { toast } from 'sonner';

/** 分类颜色配置 */
const CATEGORY_STYLES: Record<string, { bg: string; text: string; border: string; tag: string }> = {
  all: { bg: 'bg-muted', text: 'text-foreground/85', border: 'border-border', tag: 'bg-muted text-muted-foreground border-border' },
  math: { bg: 'bg-info/10', text: 'text-info', border: 'border-info/25', tag: 'bg-info/15 text-info border-info/25' },
  condition: { bg: 'bg-warning/10', text: 'text-warning', border: 'border-warning/25', tag: 'bg-warning/15 text-warning border-warning/25' },
  lookup: { bg: 'bg-success/10', text: 'text-success', border: 'border-success/25', tag: 'bg-success/15 text-success border-success/25' },
  text: { bg: 'bg-primary/10', text: 'text-primary', border: 'border-primary/25', tag: 'bg-primary/15 text-primary border-primary/25' },
  date: { bg: 'bg-primary/10', text: 'text-primary', border: 'border-primary/25', tag: 'bg-primary/15 text-primary border-primary/25' },
  composite: { bg: 'bg-info/10', text: 'text-info', border: 'border-info/25', tag: 'bg-info/15 text-info border-info/25' },
};

export default function ExcelFunctionsPage() {
  const [activeCategory, setActiveCategory] = useState('all');
  const [searchKeyword, setSearchKeyword] = useState('');
  const [expandedFunc, setExpandedFunc] = useState<string | null>(null);

  // 按分类+关键词筛选
  const filteredFunctions = useMemo(() => {
    let result: IExcelFunction[] = EXCEL_FUNCTIONS;
    if (activeCategory !== 'all') {
      result = result.filter((f) => f.category === activeCategory);
    }
    if (searchKeyword.trim()) {
      const kw = searchKeyword.trim().toLowerCase();
      result = result.filter(
        (f) =>
          f.name.toLowerCase().includes(kw) ||
          f.description.toLowerCase().includes(kw) ||
          f.syntax.toLowerCase().includes(kw) ||
          f.scenario.toLowerCase().includes(kw)
      );
    }
    return result;
  }, [activeCategory, searchKeyword]);

  // 各分类数量统计
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: EXCEL_FUNCTIONS.length };
    FUNCTION_CATEGORIES.forEach((c) => {
      if (c.id !== 'all') {
        counts[c.id] = EXCEL_FUNCTIONS.filter((f) => f.category === c.id).length;
      }
    });
    return counts;
  }, []);

  const handleCopy = (text: string, label: string) => {
    navigator.clipboard.writeText(text).then(() => {
      toast.success(`已复制${label}`);
    }).catch(() => {
      toast.error('复制失败');
    });
  };

  const toggleExpand = (name: string) => {
    setExpandedFunc((prev) => (prev === name ? null : name));
  };

  return (
    <div className="flex flex-col h-full bg-background">
      <PageHeader
        title="常用 Excel 函数"
        subtitle="常用函数与复合型公式速查 · 语法 · 示例 · 应用场景"
        icon={<FunctionSquare className="size-5" />}
        tone="brand"
        meta={(
          <span className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-white/15">
            <BookOpen className="size-3" />
            共 {EXCEL_FUNCTIONS.length} 个函数
          </span>
        )}
      />

      {/* 搜索栏 */}
      <div className="shrink-0 border-b border-border bg-card px-4 py-2">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <input
              type="text"
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              placeholder="搜索函数名、说明、应用场景..."
              className="w-full pl-9 pr-3 h-9 text-sm border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          {searchKeyword && (
            <button
              onClick={() => setSearchKeyword('')}
              className="px-2.5 h-9 text-xs text-muted-foreground border rounded-md hover:bg-muted transition-colors"
            >清除</button>
          )}
        </div>

        {/* 分类标签 */}
        <div className="flex items-center gap-1.5 mt-2 flex-wrap">
          {FUNCTION_CATEGORIES.map((cat) => {
            const style = CATEGORY_STYLES[cat.id] || CATEGORY_STYLES.all;
            const isActive = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                onClick={() => setActiveCategory(cat.id)}
                title={cat.description}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                  isActive
                    ? `${style.tag} font-semibold`
                    : 'bg-background text-muted-foreground border-border hover:bg-muted'
                }`}
              >
                {cat.name}
                <span className={`text-2xs px-1 rounded ${isActive ? 'bg-white/50' : 'bg-muted'}`}>
                  {categoryCounts[cat.id] || 0}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 函数卡片列表 */}
      <div className="flex-1 overflow-auto p-4">
        {filteredFunctions.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
            <Search className="size-10 mb-3 opacity-30" />
            <p className="text-sm">未找到匹配的函数</p>
            <p className="text-xs mt-1">尝试更换关键词或切换分类</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 max-w-[1600px] mx-auto">
            {filteredFunctions.map((func) => {
              const style = CATEGORY_STYLES[func.category] || CATEGORY_STYLES.all;
              const isExpanded = expandedFunc === func.name;
              const catName = FUNCTION_CATEGORIES.find((c) => c.id === func.category)?.name || '';

              return (
                <div
                  key={func.name}
                  className={`rounded-md border ${style.border} ${style.bg} overflow-hidden transition-all hover:shadow-sm`}
                >
                  {/* 函数标题行 */}
                  <div
                    className="flex items-center justify-between px-3 py-2 cursor-pointer"
                    onClick={() => toggleExpand(func.name)}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`shrink-0 inline-flex items-center px-1.5 py-0.5 text-2xs font-medium rounded ${style.tag} border`}>
                        {catName}
                      </span>
                      <h3 className={`text-sm font-semibold ${style.text} truncate`}>{func.name}</h3>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={(e) => { e.stopPropagation(); handleCopy(func.example, func.name + ' 示例'); }}
                        className="p-1 text-muted-foreground hover:text-primary transition-colors"
                        title="复制示例公式"
                      >
                        <Copy className="size-3.5" />
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); handleCopy(func.syntax, func.name + ' 语法'); }}
                        className="p-1 text-muted-foreground hover:text-primary transition-colors"
                        title="复制语法"
                      >
                        <FunctionSquare className="size-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* 语法区 */}
                  <div className="px-3 pb-2">
                    <div className="bg-white/70 rounded border border-border/60 px-2.5 py-1.5">
                      <code className="text-xs font-mono text-foreground break-all">{func.syntax}</code>
                    </div>
                  </div>

                  {/* 简要说明 */}
                  <div className="px-3 pb-2">
                    <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">{func.description}</p>
                  </div>

                  {/* 展开详情 */}
                  {isExpanded && (
                    <div className="px-3 pb-3 space-y-2 border-t border-border/40 pt-2">
                      {/* 说明全文 */}
                      <div>
                        <div className="text-2xs font-medium text-muted-foreground mb-0.5">函数说明</div>
                        <p className="text-xs text-foreground leading-relaxed">{func.description}</p>
                      </div>

                      {/* 示例公式 */}
                      <div>
                        <div className="flex items-center justify-between mb-0.5">
                          <span className="text-2xs font-medium text-muted-foreground">使用示例</span>
                          <button
                            onClick={() => handleCopy(func.example, '示例公式')}
                            className="inline-flex items-center gap-1 text-2xs text-primary hover:underline"
                          >
                            <Copy className="size-2.5" />复制公式
                          </button>
                        </div>
                        <div className="bg-foreground rounded px-2.5 py-1.5">
                          <code className="text-xs font-mono text-success break-all">{func.example}</code>
                        </div>
                      </div>

                      {/* 返回效果 */}
                      <div>
                        <div className="text-2xs font-medium text-muted-foreground mb-0.5">示例效果</div>
                        <div className="bg-card rounded border border-border/60 px-2.5 py-1.5">
                          <span className="text-xs text-foreground">{func.result}</span>
                        </div>
                      </div>

                      {/* 应用场景 */}
                      <div>
                        <div className="flex items-center gap-1 mb-0.5">
                          <Lightbulb className="size-3 text-warning" />
                          <span className="text-2xs font-medium text-muted-foreground">应用场景</span>
                        </div>
                        <p className="text-xs text-foreground leading-relaxed pl-4">{func.scenario}</p>
                      </div>
                    </div>
                  )}

                  {/* 折叠态提示 */}
                  {!isExpanded && (
                    <button
                      onClick={() => toggleExpand(func.name)}
                      className="w-full text-center text-2xs text-muted-foreground hover:text-foreground py-1 border-t border-border/40 transition-colors"
                    >
                      点击查看示例与应用场景 ↓
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
