import { Skeleton } from '@/components/ui/skeleton';

interface PageSkeletonProps {
  height?: string;
  children?: React.ReactNode;
}

export const PageSkeleton: React.FC<PageSkeletonProps> = ({ height, children }) => {
  return (
    <div className="flex flex-col h-full bg-background">
      <div className="flex-1 overflow-auto p-4 space-y-4" style={{ minHeight: height }}>
        {children ?? (
          <>
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-4 w-96" />
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4">
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
            </div>
            <Skeleton className="h-64 w-full mt-4" />
          </>
        )}
      </div>
    </div>
  );
};