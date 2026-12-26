import { Skeleton } from '@/components/ui/skeleton';

interface TableSkeletonProps {
  columns?: number;
  rows?: number;
}

export const TableSkeleton: React.FC<TableSkeletonProps> = ({ columns = 6, rows = 5 }) => {
  return (
    <div className="w-full">
      <div className="border rounded-lg overflow-hidden">
        <div className="bg-muted/50">
          <div className="flex">
            {Array.from({ length: columns }).map((_, colIndex) => (
              <Skeleton
                key={`header-${colIndex}`}
                className="h-10 flex-1 rounded-none border-b border-border"
              />
            ))}
          </div>
        </div>
        <div>
          {Array.from({ length: rows }).map((_, rowIndex) => (
            <div
              key={`row-${rowIndex}`}
              className="flex border-b border-border last:border-0"
            >
              {Array.from({ length: columns }).map((_, colIndex) => (
                <Skeleton
                  key={`cell-${rowIndex}-${colIndex}`}
                  className="h-12 flex-1 rounded-none"
                  style={{
                    width: `${60 + Math.random() * 40}%`,
                  }}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};