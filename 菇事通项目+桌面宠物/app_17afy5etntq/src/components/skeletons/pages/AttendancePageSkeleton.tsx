import { Skeleton } from '@/components/ui/skeleton';

export const AttendancePageSkeleton: React.FC = () => {
  return (
    <div className="flex flex-col h-full bg-background">
      <div className="shrink-0 px-6 py-4 border-b border-border bg-card">
        <div className="flex items-center justify-between">
          <div>
            <Skeleton className="h-7 w-40 mb-2" />
            <Skeleton className="h-4 w-72" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-9 w-24 rounded-md" />
            <Skeleton className="h-9 w-28 rounded-md" />
            <Skeleton className="h-9 w-24 rounded-md" />
          </div>
        </div>
      </div>

      <div className="shrink-0 px-6 py-3 border-b border-border bg-card">
        <div className="grid grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={`stat-${i}`} className="rounded-lg border border-border bg-card p-4 flex items-center gap-4">
              <Skeleton className="h-12 w-12 rounded-xl" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-7 w-16" />
                <Skeleton className="h-3 w-24" />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="shrink-0 px-6 py-3 border-b border-border bg-card">
        <div className="flex items-center gap-3 flex-wrap">
          <Skeleton className="h-9 w-40 rounded-md" />
          <Skeleton className="h-9 w-28 rounded-md" />
          <Skeleton className="h-9 w-20 rounded-md" />
          <Skeleton className="h-9 w-24 rounded-md" />
          <Skeleton className="h-9 w-24 rounded-md" />
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        <div className="min-w-[1200px] p-4">
          <div className="border rounded-lg overflow-hidden">
            <div className="bg-muted sticky top-0 z-10">
              <div className="flex">
                {Array.from({ length: 12 }).map((_, i) => (
                  <Skeleton key={`ah-${i}`} className="h-10 flex-1 rounded-none" />
                ))}
              </div>
            </div>
            {Array.from({ length: 8 }).map((_, row) => (
              <div key={`ar-${row}`} className="flex border-b last:border-0 border-border">
                {Array.from({ length: 12 }).map((_, col) => (
                  <Skeleton
                    key={`ac-${row}-${col}`}
                    className="h-11 flex-1 rounded-none"
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};