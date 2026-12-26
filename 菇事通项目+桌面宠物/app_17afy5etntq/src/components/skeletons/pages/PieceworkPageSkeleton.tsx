import { Skeleton } from '@/components/ui/skeleton';

export const PieceworkPageSkeleton: React.FC = () => {
  return (
    <div className="flex flex-col h-full bg-background">
      <div className="shrink-0 border-b border-border bg-card px-4">
        <div className="flex items-center gap-1 py-2 flex-wrap">
          {Array.from({ length: 7 }).map((_, i) => (
            <Skeleton key={`tab-${i}`} className="h-7 w-24 rounded-md" />
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-hidden p-4 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={`pc-${i}`} className="rounded-lg border border-border bg-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-4 w-12" />
              </div>
              <Skeleton className="h-8 w-40" />
              <Skeleton className="h-3 w-full" />
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="border rounded-lg p-4 space-y-3">
            <Skeleton className="h-5 w-48" />
            <div className="h-48 flex items-end gap-2 px-2">
              {Array.from({ length: 10 }).map((_, i) => (
                <Skeleton
                  key={`pb-${i}`}
                  className="flex-1 rounded-t"
                  style={{ height: `${30 + (i * 7) % 60}%` }}
                />
              ))}
            </div>
          </div>
          <div className="border rounded-lg p-4 space-y-3">
            <Skeleton className="h-5 w-48" />
            <div className="flex items-center justify-center h-48">
              <Skeleton className="h-36 w-36 rounded-full" />
            </div>
          </div>
        </div>

        <div className="border rounded-lg overflow-hidden">
          <div className="bg-muted/50">
            <div className="flex">
              {Array.from({ length: 9 }).map((_, i) => (
                <Skeleton key={`ph-${i}`} className="h-10 flex-1 rounded-none" />
              ))}
            </div>
          </div>
          {Array.from({ length: 5 }).map((_, row) => (
            <div key={`pr-${row}`} className="flex border-b last:border-0 border-border">
              {Array.from({ length: 9 }).map((_, col) => (
                <Skeleton key={`pc-${row}-${col}`} className="h-11 flex-1 rounded-none" />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};