import { Skeleton } from '@/components/ui/skeleton';

export const BsmPersonnelPageSkeleton: React.FC = () => {
  return (
    <div className="flex flex-col h-full bg-background">
      <div className="shrink-0 px-6 py-4 border-b border-border bg-card">
        <div className="flex items-center justify-between">
          <div>
            <Skeleton className="h-7 w-44 mb-2" />
            <Skeleton className="h-4 w-64" />
          </div>
        </div>
      </div>

      <div className="shrink-0 px-6 pt-4 bg-card">
        <div className="flex gap-2">
          <Skeleton className="h-9 w-24 rounded-md" />
          <Skeleton className="h-9 w-24 rounded-md" />
          <Skeleton className="h-9 w-24 rounded-md" />
        </div>
      </div>

      <div className="flex-1 overflow-hidden p-4 space-y-4">
        <div className="grid grid-cols-12 gap-4">
          <div className="col-span-3 space-y-3">
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-10 w-full rounded-md" />
            <Skeleton className="h-10 w-full rounded-md" />
            <Skeleton className="h-10 w-full rounded-md" />
          </div>
          <div className="col-span-9">
            <div className="border rounded-lg overflow-hidden">
              <div className="bg-muted/50">
                <div className="flex">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <Skeleton key={`bh-${i}`} className="h-10 flex-1 rounded-none" />
                  ))}
                </div>
              </div>
              {Array.from({ length: 6 }).map((_, row) => (
                <div key={`br-${row}`} className="flex border-b last:border-0 border-border">
                  {Array.from({ length: 8 }).map((_, col) => (
                    <Skeleton key={`bc-${row}-${col}`} className="h-12 flex-1 rounded-none" />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};