import { createContext, useContext, type ReactNode } from 'react';
import type { IEmployee, IAttendanceRecord } from '@/data/personnel';

export interface PersonnelContextType {
  employees: IEmployee[];
  setEmployees: React.Dispatch<React.SetStateAction<IEmployee[]>>;
  attendanceRecords: IAttendanceRecord[];
  setAttendanceRecords: React.Dispatch<React.SetStateAction<IAttendanceRecord[]>>;
}

export const PersonnelContext = createContext<PersonnelContextType | null>(null);

export const PersonnelProvider = ({ children, value }: { children: ReactNode; value: PersonnelContextType }) => (
  <PersonnelContext.Provider value={value}>{children}</PersonnelContext.Provider>
);

export const usePersonnelData = () => {
  const ctx = useContext(PersonnelContext);
  if (!ctx) throw new Error('usePersonnelData must be used within PersonnelProvider');
  return ctx;
};