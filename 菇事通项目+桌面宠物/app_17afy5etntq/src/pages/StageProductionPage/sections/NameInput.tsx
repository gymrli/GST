import { useState, useMemo } from 'react';
import { Input } from '@/components/ui/input';

/**
 * 姓名输入（应用内统一样式联想，2026-09-22）：
 * 弃用原生 datalist——Windows 深色主题下原生下拉会按系统主题渲染成深色弹层，
 * 且与应用内下拉叠加成"双弹层"（用户截图反馈）。
 *
 * 行为：
 *  - 空输入聚焦：显示全部候选（最多 50 个，滚动选择，等效原 ▼ 全量列表）
 *  - 输入部分文字：模糊匹配候选（双向 includes，最多 10 个）
 *  - 输入已是完整人名：不弹联想（无冗余提示）
 *  - 点击候选项即回填；失焦自动收起
 */
export function NameInput({
  value,
  employeeNames,
  onChange,
  placeholder = '姓名（输入联想）',
}: {
  value: string;
  employeeNames: string[];
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState(value);

  const q = filter.trim();
  const suggestions = useMemo(() => {
    if (!q) return employeeNames.slice(0, 50);
    return employeeNames
      .filter(n => n !== q && (n.includes(q) || q.includes(n)))
      .slice(0, 10);
  }, [q, employeeNames]);

  const pick = (n: string) => {
    setFilter(n);
    onChange(n);
    setOpen(false);
  };

  return (
    <div className="relative flex-1 min-w-0">
      <Input
        value={value}
        onChange={e => {
          setFilter(e.target.value);
          onChange(e.target.value);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className="h-7 text-xs"
        placeholder={placeholder}
        // 2026-11-05：姓名框既没有 id/name，又长得很像「联系人姓名」，
        // Chrome/Edge 会在聚焦时弹出「保存的信息」浮层把联想列表整块遮住。
        // new-password 是各主流浏览器都认可的「不要自动填充」标记，比 off 更彻底。
        autoComplete="new-password"
        data-form-type="other"
        data-lpignore="true"
        data-1p-ignore=""
        spellCheck={false}
      />
      {open && suggestions.length > 0 && (
        <div className="absolute z-30 mt-0.5 min-w-[120px] max-h-40 overflow-auto bg-card border border-border rounded-md shadow-md">
          {suggestions.map(n => (
            <button
              key={n}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault(); // 阻止失焦，先完成回填
                pick(n);
              }}
              className="block w-full text-left px-2 py-1 text-xs hover:bg-muted truncate"
            >
              {n}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
