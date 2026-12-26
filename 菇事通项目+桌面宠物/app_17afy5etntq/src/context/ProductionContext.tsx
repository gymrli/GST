import { createContext, useContext, type ReactNode } from 'react';
import type {
  IPieceworkRecord,
  IMushroomConfig,
  IShiftConfig,
  IRoomProductionConfig,
  INumberConfig,
} from '@/data/personnel';

export interface ProductionContextType {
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
}

export const ProductionContext = createContext<ProductionContextType | null>(null);

export const ProductionProvider = ({ children, value }: { children: ReactNode; value: ProductionContextType }) => (
  <ProductionContext.Provider value={value}>{children}</ProductionContext.Provider>
);

export const useProductionData = () => {
  const ctx = useContext(ProductionContext);
  if (!ctx) throw new Error('useProductionData must be used within ProductionProvider');
  return ctx;
};