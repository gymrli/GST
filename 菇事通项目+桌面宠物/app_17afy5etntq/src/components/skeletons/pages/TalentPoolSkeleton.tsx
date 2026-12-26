import { Skeleton } from '@/components/ui/skeleton';

export const TalentPoolSkeleton: React.FC = () => {
  return (
    <div className="flex flex-col h-full bg-background">
      <div className="shrink-0 px-6 py-4 border-b border-border bg-card">
        <div className="flex items-center justify-between">
          <div>
            <Skeleton className="h-7 w-32 mb-2" />
            <Skeleton className="h-4 w-56" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-9 w-24 rounded-md" />
            <Skeleton className="h-9 w-24 rounded-md" />
            <Skeleton className="h-9 w-24 rounded-md" />
            <Skeleton className="h-9 w-20 rounded-md" />
          </div>
        </div>
      </div>

      <div className="shrink-0 px-6 py-4 bg-card">
        <div className="grid grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={`ts-${i}`}
              className="p-4 rounded-xl bg-gradient-to-br from-info to-info"
            >
              <div className="flex items-center gap-4">
                <Skeleton className="h-12 w-12 rounded-full bg-white/20" />
                <div className="space-y-2">
                  <Skeleton className="h-4 w-16 bg-white/30" />
                  <Skeleton className="h-8 w-12 bg-white/30" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="shrink-0 px-6 py-3 border-t border-border bg-card">
        <div className="flex flex-wrap items-center gap-3">
          <Skeleton className="h-9 w-72 rounded-md" />
          <Skeleton className="h-9 w-28 rounded-md" />
          <Skeleton className="h-9 w-28 rounded-md" />
          <Skeleton className="h-9 w-28 rounded-md" />
          <Skeleton className="h-9 w-20 rounded-md" />
          <Skeleton className="h-9 w-20 rounded-md" />
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        <div className="min-w-[1800px]">
          <div className="bg-muted/50">
            <div className="flex">
              {Array.from({ length: 14 }).map((_, i) => (
                <Skeleton key={`th-${i}`} className="h-10 flex-1 rounded-none" />
              ))}
            </div>
          </div>
          {Array.from({ length: 6 }).map((_, row) => (
            <div key={`tr-${row}`} className="flex border-b last:border-0 border-border">
              {Array.from({ length: 14 }).map((_, col) => (
                <Skeleton
                  key={`tc-${row}-${col}`}
                  className="h-12 flex-1 rounded-none"
                  style={{ width: `${40 + ((row * 5 + col) % 6) * 10}%` }}
                />
              ))}
            </div>
          ))}
        </div>
      </div>

      <div className="shrink-0 px-6 py-2 border-t border-border bg-card flex items-center justify-between">
        <Skeleton className="h-4 w-48" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-20 rounded-md" />
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-8 w-20 rounded-md" />
        </div>
      </div>
    </div>
  );
};