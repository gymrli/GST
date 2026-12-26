import { Skeleton } from '@/components/ui/skeleton';

interface ChartSkeletonProps {
  type?: 'bar' | 'line' | 'pie';
}

export const ChartSkeleton: React.FC<ChartSkeletonProps> = ({ type = 'bar' }) => {
  if (type === 'pie') {
    return (
      <div className="w-full flex items-center justify-center py-8">
        <div className="relative">
          <Skeleton className="h-48 w-48 rounded-full" />
          <div className="absolute inset-0 flex items-center justify-center">
            <Skeleton className="h-20 w-20 rounded-full bg-background" />
          </div>
        </div>
      </div>
    );
  }

  if (type === 'line') {
    return (
      <div className="w-full">
        <Skeleton className="h-6 w-48 mx-auto mb-4" />
        <div className="relative h-56 flex items-end gap-2 px-4">
          <div className="absolute inset-0 flex flex-col justify-between py-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={`grid-${i}`} className="h-px w-full" />
            ))}
          </div>
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={`bar-${i}`} className="flex-1 flex flex-col items-center gap-1">
              <Skeleton
                className="w-full rounded-t"
                style={{ height: `${30 + Math.random() * 60}%` }}
              />
              <Skeleton className="h-3 w-4" />
            </div>
          ))}
        </div>
        <div className="flex justify-center gap-4 mt-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={`legend-${i}`} className="flex items-center gap-1">
              <Skeleton className="h-3 w-3 rounded-full" />
              <Skeleton className="h-3 w-16" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      <Skeleton className="h-6 w-48 mx-auto mb-4" />
      <div className="relative h-56 flex items-end gap-3 px-4">
        <div className="absolute inset-0 flex flex-col justify-between py-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={`grid-${i}`} className="h-px w-full" />
          ))}
        </div>
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={`bar-${i}`} className="flex-1 flex flex-col items-center gap-1">
            <Skeleton
              className="w-full rounded-t"
              style={{ height: `${30 + Math.random() * 60}%` }}
            />
            <Skeleton className="h-3 w-4" />
          </div>
        ))}
      </div>
      <div className="flex justify-center gap-4 mt-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={`legend-${i}`} className="flex items-center gap-1">
            <Skeleton className="h-3 w-3 rounded-full" />
            <Skeleton className="h-3 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
};