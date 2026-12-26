import { useState, useEffect, useCallback } from 'react';
import { type ITalent } from '../data/hrm';
import { type IEmployee } from '../data/personnel';
import { useDataRestoreListener } from './useDataRestoreListener';
import { usePageActivation } from './usePageActive';
import {
  loadEmployees,
  saveEmployees,
  addEmployeeFromTalent as addEmployeeFromTalentService,
  addEmployee as addEmployeeService,
  updateEmployee as updateEmployeeService,
  deleteEmployee as deleteEmployeeService,
  removeEmployeeByIdCard as removeEmployeeByIdCardService,
  getEmployeeStats,
} from '../data/hrmService';

export function useEmployeeData() {
  const [employees, setEmployees] = useState<IEmployee[]>([]);
  const [stats, setStats] = useState({ total: 0, active: 0, resigned: 0 });

  const refresh = useCallback(() => {
    const data = loadEmployees();
    setEmployees(data);
    setStats(getEmployeeStats());
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // 「下载数据」还原后重新读取员工库（底层 localStorage 已被整体替换）
  useDataRestoreListener(refresh);
  // 2026-11-06 Keep-Alive：页面不再随路由卸载，从后台切回时重新读取本地库
  // （另一页可能已改动，如「员工管理」退回人才库 / 人才库转入员工）
  usePageActivation(refresh);

  const addEmployeeFromTalent = useCallback((talent: ITalent) => {
    const newEmployee = addEmployeeFromTalentService(talent);
    setEmployees((prev) => {
      const next = [...prev, newEmployee];
      saveEmployees(next);
      return next;
    });
    setStats(getEmployeeStats());
    return newEmployee;
  }, []);

  const addEmployee = useCallback((emp: Omit<IEmployee, 'id'>) => {
    const newEmployee = addEmployeeService(emp);
    setEmployees((prev) => {
      const next = [...prev, newEmployee];
      saveEmployees(next);
      return next;
    });
    setStats(getEmployeeStats());
    return newEmployee;
  }, []);

  const updateEmployee = useCallback((id: string, data: Partial<IEmployee>) => {
    const updated = updateEmployeeService(id, data);
    if (updated) {
      setEmployees((prev) => {
        const next = prev.map((e) => (e.id === id ? updated : e));
        saveEmployees(next);
        return next;
      });
      setStats(getEmployeeStats());
    }
    return updated;
  }, []);

  const deleteEmployee = useCallback((id: string) => {
    const success = deleteEmployeeService(id);
    if (success) {
      setEmployees((prev) => {
        const next = prev.filter((e) => e.id !== id);
        saveEmployees(next);
        return next;
      });
      setStats(getEmployeeStats());
    }
    return success;
  }, []);

  const removeEmployeeByIdCard = useCallback((idCard: string) => {
    const success = removeEmployeeByIdCardService(idCard);
    if (success) {
      setEmployees((prev) => {
        const next = prev.filter((e) => e.idCard !== idCard);
        saveEmployees(next);
        return next;
      });
      setStats(getEmployeeStats());
    }
    return success;
  }, []);

  return {
    employees,
    stats,
    addEmployeeFromTalent,
    addEmployee,
    updateEmployee,
    deleteEmployee,
    removeEmployeeByIdCard,
    refresh,
  };
}