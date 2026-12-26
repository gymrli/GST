import { createContext, useContext, type ReactNode } from 'react';
import type { IEmployee, IAttendanceRecord } from '@/data/personnel';

export interface BsmContextType {
  bsmEmployees: IEmployee[];
  setBsmEmployees: React.Dispatch<React.SetStateAction<IEmployee[]>>;
  bsmAttendanceRecords: IAttendanceRecord[];
  setBsmAttendanceRecords: React.Dispatch<React.SetStateAction<IAttendanceRecord[]>>;
}

export const BsmContext = createContext<BsmContextType | null>(null);

export const BsmProvider = ({ children, value }: { children: ReactNode; value: BsmContextType }) => (
  <BsmContext.Provider value={value}>{children}</BsmContext.Provider>
);

export const useBsmData = () => {
  const ctx = useContext(BsmContext);
  if (!ctx) throw new Error('useBsmData must be used within BsmProvider');
  return ctx;
};