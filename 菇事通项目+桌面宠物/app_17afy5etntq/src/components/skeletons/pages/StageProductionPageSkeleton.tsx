import { Skeleton } from '@/components/ui/skeleton';

export const StageProductionPageSkeleton: React.FC = () => {
  return (
    <div className="flex flex-col h-full bg-background">
      <div className="shrink-0 border-b border-border bg-card px-4">
        <div className="flex items-center gap-1 py-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={`phase-${i}`} className="h-9 w-32 rounded-md" />
          ))}
        </div>
      </div>

      <div className="shrink-0 border-b border-border bg-muted/30 px-4">
        <div className="flex items-center gap-1 py-1.5">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={`sub-${i}`} className="h-7 w-28 rounded-md" />
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-hidden p-4 space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={`pcard-${i}`} className="rounded-lg border border-border bg-card p-4 space-y-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-8 w-32" />
              <Skeleton className="h-3 w-40" />
            </div>
          ))}
        </div>

        <div className="border rounded-lg overflow-hidden">
          <div className="bg-muted/50">
            <div className="flex">
              {Array.from({ length: 7 }).map((_, i) => (
                <Skeleton key={`sh-${i}`} className="h-10 flex-1 rounded-none" />
              ))}
            </div>
          </div>
          {Array.from({ length: 5 }).map((_, row) => (
            <div key={`sr-${row}`} className="flex border-b last:border-0 border-border">
              {Array.from({ length: 7 }).map((_, col) => (
                <Skeleton key={`sc-${row}-${col}`} className="h-12 flex-1 rounded-none" />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};