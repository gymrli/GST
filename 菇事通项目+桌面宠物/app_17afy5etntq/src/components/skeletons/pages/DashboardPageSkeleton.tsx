import { Skeleton } from '@/components/ui/skeleton';

export const DashboardPageSkeleton: React.FC = () => {
  return (
    <div className="flex flex-col h-full bg-background overflow-hidden">
      <div className="shrink-0 border-b border-border bg-card px-4 py-3">
        <div className="flex items-center gap-3 flex-wrap">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-8 w-32 rounded-md" />
          <Skeleton className="h-8 w-24 rounded-md" />
          <Skeleton className="h-8 w-20 rounded-md" />
          <Skeleton className="h-6 w-20 rounded-md" />
          <Skeleton className="h-8 w-32 rounded-md" />
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 space-y-6">
        <section>
          <div className="flex items-center gap-2 mb-3">
            <Skeleton className="h-4 w-4" />
            <Skeleton className="h-4 w-28" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={`att-${i}`} className="rounded-lg border border-border bg-card p-4 flex items-center gap-4">
                <Skeleton className="h-12 w-12 rounded-xl" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-7 w-14" />
                  <Skeleton className="h-3 w-20" />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section>
          <div className="flex items-center gap-2 mb-3">
            <Skeleton className="h-4 w-4" />
            <Skeleton className="h-4 w-28" />
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={`phase-${i}`} className="rounded-lg border border-border bg-card p-4 flex items-center gap-4">
                <Skeleton className="h-12 w-12 rounded-xl" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3 w-24" />
                  <Skeleton className="h-7 w-20" />
                  <Skeleton className="h-3 w-28" />
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-lg border border-border bg-card p-4">
              <Skeleton className="h-4 w-48 mx-auto mb-3" />
              <div className="h-64">
                <div className="h-full flex items-end gap-2 px-2">
                  {Array.from({ length: 12 }).map((_, i) => (
                    <div key={`lt-${i}`} className="flex-1 flex flex-col items-center gap-1">
                      <Skeleton className="w-full rounded-t" style={{ height: `${25 + (i * 8) % 55}%` }} />
                      <Skeleton className="h-3 w-5" />
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="rounded-lg border border-border bg-card p-4">
              <Skeleton className="h-4 w-48 mx-auto mb-3" />
              <div className="h-64">
                <div className="h-full flex items-end gap-3 px-4">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div key={`bt-${i}`} className="flex-1 flex flex-col items-center gap-1">
                      <Skeleton className="w-full rounded-t" style={{ height: `${35 + (i * 11) % 50}%` }} />
                      <Skeleton className="h-3 w-4" />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section>
          <div className="flex items-center gap-2 mb-3">
            <Skeleton className="h-4 w-4" />
            <Skeleton className="h-4 w-28" />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-lg border border-border bg-card p-4">
              <Skeleton className="h-4 w-48 mx-auto mb-3" />
              <div className="h-56 flex items-center justify-center">
                <Skeleton className="h-44 w-44 rounded-full" />
              </div>
            </div>
            <div className="rounded-lg border border-border bg-card p-4">
              <Skeleton className="h-4 w-48 mx-auto mb-3" />
              <div className="h-56 flex items-end gap-2 px-4">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={`bc-${i}`} className="flex-1 flex flex-col items-center gap-1">
                    <Skeleton className="w-full rounded-t" style={{ height: `${40 + (i * 13) % 45}%` }} />
                    <Skeleton className="h-3 w-6" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};