import { createContext, useContext } from 'react';
import type {
  IEmployee,
  IAttendanceRecord,
  IPieceworkRecord,
  IMushroomConfig,
  IShiftConfig,
  IRoomProductionConfig,
  INumberConfig,
} from '@/data/personnel';

export interface AppDataContextType {
  employees: IEmployee[];
  setEmployees: React.Dispatch<React.SetStateAction<IEmployee[]>>;
  attendanceRecords: IAttendanceRecord[];
  setAttendanceRecords: React.Dispatch<React.SetStateAction<IAttendanceRecord[]>>;
  pieceworkRecords: IPieceworkRecord[];
  setPieceworkRecords: React.Dispatch<React.SetStateAction<IPieceworkRecord[]>>;
  mushroomConfig: IMushroomConfig;
  setMushroomConfig: React.Dispatch<React.SetStateAction<IMushroomConfig>>;
  shiftConfig: IShiftConfig;
  setShiftConfig: React.Dispatch<React.SetStateAction<IShiftConfig>>;
  roomProductionConfig: IRoomProductionConfig;
  setRoomProductionConfig: React.Dispatch<React.SetStateAction<IRoomProductionConfig>>;
  numberConfig: INumberConfig;
  setNumberConfig: React.Dispatch<React.SetStateAction<INumberConfig>>;
  refreshData: () => void;
  /** 双孢菇生产部独立员工数据 */
  bsmEmployees: IEmployee[];
  setBsmEmployees: React.Dispatch<React.SetStateAction<IEmployee[]>>;
  /** 双孢菇生产部独立考勤数据 */
  bsmAttendanceRecords: IAttendanceRecord[];
  setBsmAttendanceRecords: React.Dispatch<React.SetStateAction<IAttendanceRecord[]>>;
  /**
   * 鹿茸菇考勤数据是否已完成从 IndexedDB（SSOT）加载。
   * false 期间为加载态：考勤 UI 禁止编辑，防止启动覆盖窗口造成数据丢失。
   */
  attendanceReady: boolean;
  /** 双孢菇考勤数据是否已完成加载（同上） */
  bsmAttendanceReady: boolean;
  /** 当前数据所属部门标识：'lr' 鹿茸菇 | 'bsm' 双孢菇 */
  department: 'lr' | 'bsm';
}

export const AppDataContext = createContext<AppDataContextType | null>(null);

export const useAppData = () => {
  const ctx = useContext(AppDataContext);
  if (!ctx) throw new Error('useAppData must be used within AppDataContext');
  return ctx;
};

export { usePersonnelData } from './PersonnelContext';
export { useProductionData } from './ProductionContext';
export { useBsmData } from './BsmContext';