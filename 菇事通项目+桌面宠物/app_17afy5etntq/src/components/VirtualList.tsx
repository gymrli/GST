import { useRef, useState, useCallback, useEffect } from 'react';

interface VirtualListProps<T> {
  items: T[];
  itemHeight: number;
  height: number;
  overscan?: number;
  renderItem: (item: T, index: number) => React.ReactNode;
  className?: string;
  onScroll?: (scrollTop: number) => void;
  /**
   * 表头（2026-11-06 新增）
   *
   * 渲染在**同一个滚动容器内**并吸附在顶部：横向滚动时表头与行天然同步，
   * 冻结列（sticky left）也以本容器为滚动视口，因此既能只保留一条横向滚动条，
   * 又能保证「表头固定 + 姓名列冻结」同时成立。
   */
  header?: React.ReactNode;
  /** 内容总宽（px）：表头与各数据行都按此宽度布局，缺省 = 容器宽度 */
  contentWidth?: number;
  /** 表头高度（px，默认 0）：仅用于计算可见行数 */
  headerHeight?: number;
}

export function VirtualList<T>({
  items,
  itemHeight,
  height,
  overscan = 5,
  renderItem,
  className = '',
  onScroll,
  header,
  contentWidth,
  headerHeight = 0,
}: VirtualListProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);

  const totalHeight = items.length * itemHeight;
  const viewport = Math.max(0, height - headerHeight);
  const startIndex = Math.max(0, Math.floor(scrollTop / itemHeight) - overscan);
  const endIndex = Math.min(
    items.length,
    Math.ceil((scrollTop + viewport) / itemHeight) + overscan
  );

  const visibleItems = items.slice(startIndex, endIndex);

  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const top = e.currentTarget.scrollTop;
      setScrollTop(top);
      onScroll?.(top);
    },
    [onScroll]
  );

  useEffect(() => {
    setScrollTop(0);
  }, [items.length]);

  /** 内容宽度：显式传值时表头与行同宽，否则撑满容器 */
  const contentStyle = contentWidth ? { width: contentWidth } : { width: '100%' };

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      style={{ height, overflow: 'auto', position: 'relative' }}
      className={className}
    >
      {header !== undefined && (
        <div style={{ position: 'sticky', top: 0, zIndex: 20, ...contentStyle }}>
          {header}
        </div>
      )}
      <div style={{ height: totalHeight, position: 'relative', ...contentStyle }}>
        {visibleItems.map((item, i) => (
          <div
            key={startIndex + i}
            style={{
              position: 'absolute',
              top: (startIndex + i) * itemHeight,
              left: 0,
              right: 0,
              height: itemHeight,
            }}
          >
            {renderItem(item, startIndex + i)}
          </div>
        ))}
      </div>
    </div>
  );
}
