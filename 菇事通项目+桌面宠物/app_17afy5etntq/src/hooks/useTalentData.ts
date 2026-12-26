import { useState, useEffect, useCallback } from 'react';
import { ITalent } from '../data/hrm';
import { useDataRestoreListener } from './useDataRestoreListener';
import { usePageActivation } from './usePageActive';
import {
  loadTalents,
  saveTalents,
  addTalent as addTalentService,
  updateTalent as updateTalentService,
  deleteTalent as deleteTalentService,
  getTalentStats,
} from '../data/hrmService';

export function useTalentData() {
  const [talents, setTalents] = useState<ITalent[]>([]);
  const [stats, setStats] = useState({ total: 0, active: 0, resigned: 0 });

  const refresh = useCallback(() => {
    const data = loadTalents();
    setTalents(data);
    setStats(getTalentStats());
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // 「下载数据」还原后重新读取人才库（底层 localStorage 已被整体替换）
  useDataRestoreListener(refresh);
  // 2026-11-06 Keep-Alive：页面不再随路由卸载，从后台切回时重新读取本地库
  // （另一页可能已改动，如「员工管理」退回人才库 / 人才库转入员工）
  usePageActivation(refresh);

  const addTalent = useCallback((data: Omit<ITalent, 'id'>) => {
    const newTalent = addTalentService(data);
    setTalents((prev) => {
      const next = [...prev, newTalent];
      saveTalents(next);
      return next;
    });
    setStats(getTalentStats());
    return newTalent;
  }, []);

  const updateTalent = useCallback((id: string, data: Partial<ITalent>) => {
    const updated = updateTalentService(id, data);
    if (updated) {
      setTalents((prev) => {
        const next = prev.map((t) => (t.id === id ? updated : t));
        saveTalents(next);
        return next;
      });
      setStats(getTalentStats());
    }
    return updated;
  }, []);

  const deleteTalent = useCallback((id: string) => {
    const success = deleteTalentService(id);
    if (success) {
      setTalents((prev) => {
        const next = prev.filter((t) => t.id !== id);
        saveTalents(next);
        return next;
      });
      setStats(getTalentStats());
    }
    return success;
  }, []);

  return {
    talents,
    stats,
    addTalent,
    updateTalent,
    deleteTalent,
    refresh,
  };
}