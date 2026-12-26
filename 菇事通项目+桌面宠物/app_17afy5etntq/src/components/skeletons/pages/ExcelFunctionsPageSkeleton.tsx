import { Skeleton } from '@/components/ui/skeleton';

export const ExcelFunctionsPageSkeleton: React.FC = () => {
  return (
    <div className="flex flex-col h-full bg-background">
      <div className="shrink-0 border-b border-border bg-card px-4 py-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Skeleton className="h-8 w-8 rounded-md" />
            <div>
              <Skeleton className="h-5 w-36 mb-1" />
              <Skeleton className="h-3 w-48" />
            </div>
          </div>
          <Skeleton className="h-7 w-24 rounded-md" />
        </div>
      </div>

      <div className="shrink-0 border-b border-border bg-card px-4 py-2">
        <div className="flex items-center gap-2">
          <Skeleton className="h-9 w-full max-w-md rounded-md" />
        </div>
        <div className="flex items-center gap-1.5 mt-2 flex-wrap">
          {Array.from({ length: 7 }).map((_, i) => (
            <Skeleton key={`cat-${i}`} className="h-7 w-20 rounded-md" />
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 max-w-[1600px] mx-auto">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={`func-${i}`}
              className="rounded-md border overflow-hidden bg-card space-y-2"
            >
              <div className="flex items-center justify-between px-3 py-2">
                <div className="flex items-center gap-2">
                  <Skeleton className="h-4 w-16 rounded" />
                  <Skeleton className="h-4 w-24" />
                </div>
                <div className="flex gap-1">
                  <Skeleton className="h-6 w-6 rounded" />
                  <Skeleton className="h-6 w-6 rounded" />
                </div>
              </div>
              <div className="px-3 pb-2">
                <Skeleton className="h-8 w-full rounded border" />
              </div>
              <div className="px-3 pb-2">
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-4/5 mt-1" />
              </div>
              <div className="px-3 pb-3">
                <Skeleton className="h-4 w-full rounded border" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};