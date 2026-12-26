import { Skeleton } from '@/components/ui/skeleton';

export const EmployeeManagementSkeleton: React.FC = () => {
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
            <Skeleton className="h-9 w-20 rounded-md" />
            <Skeleton className="h-9 w-20 rounded-md" />
          </div>
        </div>
      </div>

      <div className="shrink-0 px-6 py-4 bg-card">
        <div className="grid grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-gradient-to-br from-info to-info">
            <div className="flex items-center gap-4">
              <Skeleton className="h-12 w-12 rounded-full bg-white/20" />
              <div className="space-y-2">
                <Skeleton className="h-4 w-24 bg-white/30" />
                <Skeleton className="h-8 w-12 bg-white/30" />
              </div>
            </div>
          </div>
          <div className="p-4 rounded-xl bg-gradient-to-br from-primary to-primary">
            <div className="flex items-center gap-4 mb-2">
              <Skeleton className="h-12 w-12 rounded-full bg-white/20" />
              <div className="space-y-2">
                <Skeleton className="h-4 w-20 bg-white/30" />
                <Skeleton className="h-8 w-20 bg-white/30" />
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={`dept-${i}`} className="h-5 w-20 rounded-md bg-white/20" />
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="shrink-0 px-6 py-3 border-t border-border bg-card">
        <div className="flex flex-wrap items-center gap-3">
          <Skeleton className="h-9 w-28 rounded-md" />
          <Skeleton className="h-9 w-72 rounded-md" />
          <Skeleton className="h-9 w-64 rounded-md" />
          <Skeleton className="h-9 w-20 rounded-md" />
          <Skeleton className="h-9 w-20 rounded-md" />
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        <div className="min-w-[2000px]">
          <div className="bg-muted/50">
            <div className="flex">
              {Array.from({ length: 16 }).map((_, i) => (
                <Skeleton key={`eh-${i}`} className="h-10 flex-1 rounded-none" />
              ))}
            </div>
          </div>
          {Array.from({ length: 6 }).map((_, row) => (
            <div key={`er-${row}`} className="flex border-b last:border-0 border-border">
              {Array.from({ length: 16 }).map((_, col) => (
                <Skeleton
                  key={`ec-${row}-${col}`}
                  className="h-12 flex-1 rounded-none"
                  style={{ width: `${40 + ((row * 6 + col) % 6) * 10}%` }}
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
          <Skeleton className="h-4 w-12" />
          <Skeleton className="h-8 w-20 rounded-md" />
        </div>
      </div>
    </div>
  );
};