import { useState, useEffect, useCallback } from 'react';
import {
  Cloud,
  RefreshCw,
  Users,
  Building2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  KeyRound,
  Eye,
  EyeOff,
  RotateCcw,
  Zap,
  FileText,
  ShieldCheck,
  XCircle,
  Crown,
  Download,
  Database,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { toast } from 'sonner';
import {
  loadDingTalkConfig,
  saveDingTalkConfig,
  DEFAULT_DINGTALK_CONFIG,
  type DingTalkConfig,
} from '@/config/dingtalk';
import {
  mapDingTalkUsersToEmployees,
  mergeEmployees,
  type IDingTalkDept,
  type IDingTalkUser,
  type SyncReport,
} from '@/services/dingtalkMapping';
import { usePersonnelData } from '@/context/PersonnelContext';
import { saveEmployees as persistEmployees } from '@/data/hrmService';
import {
  isAppOwner,
  setAppOwner,
  getConsolidatedSnapshot,
  downloadConsolidatedExcel,
  type ConsolidatedSnapshot,
} from '@/services/consolidatedData';

const LAST_SYNC_KEY = 'dingtalk_last_sync_report';

type Strategy = 'overwrite' | 'merge' | 'skip';

interface StoredSyncReport extends SyncReport {
  timestamp: string;
}

function maskSecret(secret: string, show: boolean): string {
  if (show) return secret;
  if (!secret) return '';
  if (secret.length <= 8) return '•'.repeat(secret.length);
  return secret.slice(0, 4) + '•'.repeat(Math.max(0, secret.length - 8)) + secret.slice(-4);
}

export default function DingTalkAdminPanel() {
  const [config, setConfig] = useState<DingTalkConfig>(() => loadDingTalkConfig());
  const [showSecret, setShowSecret] = useState(false);
  const [testing, setTesting] = useState(false);
  const [tokenValid, setTokenValid] = useState<boolean | null>(null);
  const [tokenStatus, setTokenStatus] = useState<string>('未连接');

  // 冲突策略默认不由系统决定，必须由用户在 UI 上显式选择
  const [strategy, setStrategy] = useState<Strategy | ''>('');
  const [syncingDepts, setSyncingDepts] = useState(false);
  const [syncingUsers, setSyncingUsers] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);

  const [lastReport, setLastReport] = useState<StoredSyncReport | null>(() => {
    try {
      const raw = localStorage.getItem(LAST_SYNC_KEY);
      return raw ? (JSON.parse(raw) as StoredSyncReport) : null;
    } catch {
      return null;
    }
  });

  const [deptList, setDeptList] = useState<IDingTalkDept[]>([]);
  const [userList, setUserList] = useState<IDingTalkUser[]>([]);

  // 应用拥有者模式
  const [ownerMode, setOwnerMode] = useState<boolean>(() => isAppOwner());
  const [consolidatedData, setConsolidatedData] = useState<ConsolidatedSnapshot | null>(null);
  const [loadingConsolidated, setLoadingConsolidated] = useState(false);
  const [exportingData, setExportingData] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(LAST_SYNC_KEY);
      if (raw) {
        setLastReport(JSON.parse(raw));
      }
    } catch {
      // ignore
    }
  }, []);

  const persistReport = useCallback((report: SyncReport) => {
    const stored: StoredSyncReport = {
      ...report,
      timestamp: new Date().toISOString(),
    };
    try {
      localStorage.setItem(LAST_SYNC_KEY, JSON.stringify(stored));
      setLastReport(stored);
    } catch {
      // ignore
    }
  }, []);

  const handleToggleEnabled = useCallback((checked: boolean) => {
    const updated = { ...config, enabled: checked };
    setConfig(updated);
    saveDingTalkConfig(updated);
  }, [config]);

  const handleResetSecret = useCallback(() => {
    const updated = { ...config, clientSecret: DEFAULT_DINGTALK_CONFIG.clientSecret };
    setConfig(updated);
    saveDingTalkConfig(updated);
    toast.success('ClientSecret 已重置为默认值');
  }, [config]);

  const getDingTalkAPI = useCallback(() => {
    return (window as any).electronAPI?.dingtalk;
  }, []);

  const handleTestConnection = useCallback(async () => {
    const api = getDingTalkAPI();
    if (!api) {
      toast.error('钉钉 API 不可用，请确认 Electron 环境');
      setTokenValid(false);
      setTokenStatus('API 不可用');
      return;
    }

    setTesting(true);
    setTokenValid(null);
    setTokenStatus('测试中...');

    try {
      const result = await api.isTokenValid();
      if (result?.success && result.valid) {
        setTokenValid(true);
        setTokenStatus('已就绪');
        toast.success('钉钉连接测试成功，Token 获取正常');
      } else {
        setTokenValid(false);
        setTokenStatus('未连接');
        toast.error(result?.error || '连接测试失败，请检查配置');
      }
    } catch (err: any) {
      setTokenValid(false);
      setTokenStatus('未连接');
      toast.error(err?.message || '连接测试失败');
    } finally {
      setTesting(false);
    }
  }, [getDingTalkAPI]);

  const handleSyncDepartments = useCallback(async () => {
    const api = getDingTalkAPI();
    if (!api) {
      toast.error('钉钉 API 不可用');
      return;
    }

    setSyncingDepts(true);
    setDeptList([]);

    const loadingId = 'sync-depts';
    toast.loading('正在获取部门列表...', { id: loadingId });

    try {
      const result = await api.listDepartments();
      if (result?.success) {
        const depts = result.data || [];
        setDeptList(depts);
        toast.success(`已获取 ${depts.length} 个部门`, { id: loadingId });
      } else {
        toast.error(result?.error || '部门同步失败', { id: loadingId });
      }
    } catch (err: any) {
      toast.error(err?.message || '部门同步异常', { id: loadingId });
    } finally {
      setSyncingDepts(false);
    }
  }, [getDingTalkAPI]);

  const handleSyncUsers = useCallback(async () => {
    const api = getDingTalkAPI();
    if (!api) {
      toast.error('钉钉 API 不可用');
      return;
    }

    if (deptList.length === 0) {
      toast.warning('请先同步部门列表');
      return;
    }

    setSyncingUsers(true);
    setUserList([]);

    const loadingId = 'sync-users';
    toast.loading('正在同步人员...', { id: loadingId });

    try {
      const allUsers: IDingTalkUser[] = [];
      const seenIds = new Set<string>();
      let failedCount = 0;

      for (const dept of deptList) {
        let cursor: number | undefined = 0;
        let hasMore = true;

        while (hasMore) {
          const result = await api.listUsers(dept.id, cursor, 50);
          if (!result?.success) {
            failedCount++;
            toast.error(`部门 ${dept.name} 人员获取失败`, { id: loadingId });
            break;
          }

          const page = result.data;
          if (!page) break;

          for (const user of page.list) {
            if (!user.userid || seenIds.has(user.userid)) continue;
            seenIds.add(user.userid);
            if (user.active === false) continue;
            allUsers.push(user);
          }

          hasMore = page.has_more;
          cursor = hasMore ? page.next_cursor : undefined;
        }
      }

      setUserList(allUsers);

      const report: SyncReport = {
        added: allUsers.length,
        updated: 0,
        skipped: 0,
        failed: failedCount,
        depts: deptList,
        users: allUsers,
        errors: failedCount > 0 ? [`${failedCount} 个部门人员获取失败`] : [],
      };
      persistReport(report);

      toast.success(
        `人员同步完成：新增 ${allUsers.length}，失败 ${failedCount}`,
        { id: loadingId }
      );
    } catch (err: any) {
      toast.error(err?.message || '人员同步异常', { id: loadingId });
    } finally {
      setSyncingUsers(false);
    }
  }, [getDingTalkAPI, deptList, persistReport]);

  const { employees, setEmployees } = usePersonnelData();

  const handleSyncAll = useCallback(async () => {
    const api = getDingTalkAPI();
    if (!api) {
      toast.error('钉钉 API 不可用');
      return;
    }

    if (!config.enabled) {
      toast.warning('请先启用钉钉集成');
      return;
    }

    if (!strategy) {
      toast.warning('请先选择冲突处理策略');
      return;
    }

    setSyncingAll(true);

    const loadingId = 'sync-all';
    toast.loading('开始一键同步全部数据...', { id: loadingId });

    try {
      const result = await api.syncOrganization(strategy);
      if (result?.success) {
        const rawReport = result.data;
        if (rawReport) {
          setDeptList(rawReport.depts);
          setUserList(rawReport.users);

          // 依据用户选择的策略在前端执行真实合并，得到准确的 added/updated/skipped 计数。
          const incomingEmployees = mapDingTalkUsersToEmployees(rawReport.users, rawReport.depts);
          const { result: merged, added, updated, skipped } = mergeEmployees(
            employees,
            incomingEmployees,
            strategy,
          );

          // 写回系统员工库，同时持久化到本地存储
          setEmployees(merged);
          try {
            persistEmployees(merged);
          } catch {
            // 不阻塞主流程
          }

          const report: SyncReport = {
            ...rawReport,
            added,
            updated,
            skipped,
          };
          persistReport(report);

          toast.success(
            `同步完成：新增 ${added}，更新 ${updated}，跳过 ${skipped}，失败 ${rawReport.failed}`,
            { id: loadingId },
          );
        } else {
          toast.success('同步完成', { id: loadingId });
        }
      } else {
        toast.error(result?.error || '同步失败', { id: loadingId });
      }
    } catch (err: any) {
      toast.error(err?.message || '同步异常', { id: loadingId });
    } finally {
      setSyncingAll(false);
    }
  }, [getDingTalkAPI, config.enabled, strategy, persistReport, employees, setEmployees]);

  const formatTimestamp = (iso: string): string => {
    try {
      const d = new Date(iso);
      return d.toLocaleString('zh-CN', { hour12: false });
    } catch {
      return iso;
    }
  };

  const handleToggleOwnerMode = useCallback((checked: boolean) => {
    setOwnerMode(checked);
    setAppOwner(checked);
    if (checked) {
      toast.success('已开启应用拥有者模式，可浏览和导出所有数据');
    } else {
      setConsolidatedData(null);
      toast.info('已关闭应用拥有者模式');
    }
  }, []);

  const handleLoadConsolidatedData = useCallback(async () => {
    if (!ownerMode) {
      toast.warning('请先开启应用拥有者模式');
      return;
    }
    setLoadingConsolidated(true);
    try {
      const data = await getConsolidatedSnapshot();
      setConsolidatedData(data);
      toast.success(`数据加载完成：${data.summary.totalEmployees} 名员工、${data.summary.totalTalents} 个人才`);
    } catch (err: any) {
      toast.error(err?.message || '数据加载失败');
    } finally {
      setLoadingConsolidated(false);
    }
  }, [ownerMode]);

  const handleExportData = useCallback(async () => {
    if (!ownerMode) {
      toast.warning('请先开启应用拥有者模式');
      return;
    }
    setExportingData(true);
    try {
      await downloadConsolidatedExcel();
      toast.success('数据导出成功');
    } catch (err: any) {
      toast.error(err?.message || '数据导出失败');
    } finally {
      setExportingData(false);
    }
  }, [ownerMode]);

  return (
    <div className="space-y-6 max-w-4xl mx-auto pb-8">
      <Card>
        <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
            <Cloud className="h-5 w-5 text-primary" />
          </div>
          <div className="flex-1">
            <CardTitle className="text-base">钉钉集成配置</CardTitle>
            <p className="text-sm text-muted-foreground mt-0.5">
              管理钉钉企业应用配置，用于部门/人员数据同步
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">
              {config.enabled ? '已启用' : '已禁用'}
            </span>
            <Switch
              checked={config.enabled}
              onCheckedChange={handleToggleEnabled}
            />
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
                Client ID
              </label>
              <Input value={config.clientId} readOnly className="bg-muted/50" />
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
                Client Secret
              </label>
              <div className="flex gap-2">
                <Input
                  value={maskSecret(config.clientSecret, showSecret)}
                  readOnly
                  className="bg-muted/50 flex-1"
                />
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => setShowSecret((v) => !v)}
                  title={showSecret ? '隐藏密钥' : '显示密钥'}
                >
                  {showSecret ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={handleResetSecret}
                  title="重置为默认值"
                >
                  <RotateCcw className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-muted-foreground" />
                Agent ID
              </label>
              <Input value={config.agentId} readOnly className="bg-muted/50" />
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-muted-foreground" />
                PC 首页地址
              </label>
              <Input value={config.pcHomeUrl} readOnly className="bg-muted/50" />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
            <Crown className="h-5 w-5 text-primary" />
          </div>
          <div className="flex-1">
            <CardTitle className="text-base">应用拥有者 · 数据管理</CardTitle>
            <p className="text-sm text-muted-foreground mt-0.5">
              开启后可整合浏览所有操作者数据，仅支持只读浏览和文件导出
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">
              {ownerMode ? '已开启' : '未开启'}
            </span>
            <Switch
              checked={ownerMode}
              onCheckedChange={handleToggleOwnerMode}
            />
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {ownerMode ? (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <Button
                  variant="outline"
                  onClick={handleLoadConsolidatedData}
                  disabled={loadingConsolidated}
                  className="flex items-center justify-start gap-2 h-auto py-3"
                >
                  {loadingConsolidated ? (
                    <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                  ) : (
                    <Database className="h-4 w-4 shrink-0" />
                  )}
                  <div className="text-left">
                    <div className="font-medium">加载全部数据</div>
                    <div className="text-xs text-muted-foreground">
                      从所有本地存储整合读取
                    </div>
                  </div>
                </Button>
                <Button
                  onClick={handleExportData}
                  disabled={exportingData}
                  className="flex items-center justify-start gap-2 h-auto py-3"
                >
                  {exportingData ? (
                    <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                  ) : (
                    <Download className="h-4 w-4 shrink-0" />
                  )}
                  <div className="text-left">
                    <div className="font-medium">导出全部数据</div>
                    <div className="text-xs opacity-80">
                      生成 Excel 文件下载
                    </div>
                  </div>
                </Button>
              </div>

              {consolidatedData && (
                <div className="rounded-lg border p-4 space-y-3">
                  <div className="text-sm font-medium">数据概览</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="rounded-lg border p-3 text-center">
                      <div className="text-xl font-semibold text-info">
                        {consolidatedData.summary.totalEmployees}
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">员工</div>
                    </div>
                    <div className="rounded-lg border p-3 text-center">
                      <div className="text-xl font-semibold text-primary">
                        {consolidatedData.summary.totalTalents}
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">人才</div>
                    </div>
                    <div className="rounded-lg border p-3 text-center">
                      <div className="text-xl font-semibold text-success">
                        {consolidatedData.summary.totalAttendanceRecords}
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">考勤</div>
                    </div>
                    <div className="rounded-lg border p-3 text-center">
                      <div className="text-xl font-semibold text-warning">
                        {consolidatedData.summary.totalStageProductionRecords}
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">阶段产能</div>
                    </div>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    最后更新：{formatTimestamp(consolidatedData.timestamp)}
                  </div>
                </div>
              )}

              <div className="rounded-lg border bg-muted/30 p-3">
                <div className="text-xs text-muted-foreground space-y-1">
                  <p>• 拥有者模式下可整合浏览所有操作者数据</p>
                  <p>• 数据为只读模式，不可编辑</p>
                  <p>• 支持导出 Excel 文件，包含完整数据</p>
                  <p>• 开启状态会保存在本地浏览器中</p>
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-lg border border-dashed p-6 text-center">
              <Crown className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
              <p className="text-sm text-muted-foreground">
                开启拥有者模式后，可整合浏览所有操作者数据并导出
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
            <Zap className="h-5 w-5 text-primary" />
          </div>
          <div className="flex-1">
            <CardTitle className="text-base">连接测试</CardTitle>
            <p className="text-sm text-muted-foreground mt-0.5">
              验证钉钉应用凭证是否有效
            </p>
          </div>
          <div className="flex items-center gap-2">
            {tokenValid === true && (
              <Badge variant="default" className="gap-1">
                <CheckCircle2 className="h-3 w-3" />
                {tokenStatus}
              </Badge>
            )}
            {tokenValid === false && (
              <Badge variant="destructive" className="gap-1">
                <XCircle className="h-3 w-3" />
                {tokenStatus}
              </Badge>
            )}
            {tokenValid === null && (
              <Badge variant="secondary" className="gap-1">
                <AlertCircle className="h-3 w-3" />
                {tokenStatus}
              </Badge>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={handleTestConnection}
              disabled={testing}
            >
              {testing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              {testing ? '测试中...' : '测试连接'}
            </Button>
          </div>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
            <RefreshCw className="h-5 w-5 text-primary" />
          </div>
          <div className="flex-1">
            <CardTitle className="text-base">数据同步</CardTitle>
            <p className="text-sm text-muted-foreground mt-0.5">
              从钉钉同步部门和人员数据到本地系统
            </p>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <label className="text-sm font-medium whitespace-nowrap">冲突策略 <span className="text-destructive">*</span></label>
            <Select
              value={strategy}
              onValueChange={(v: Strategy) => setStrategy(v)}
            >
              <SelectTrigger className="w-[200px]">
                <SelectValue placeholder="请选择冲突处理策略" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="overwrite">覆盖 (overwrite)</SelectItem>
                <SelectItem value="merge">合并 (merge)</SelectItem>
                <SelectItem value="skip">跳过 (skip)</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {strategy
                ? `当前选择：${strategy === 'overwrite' ? '覆盖（钉钉数据优先）' : strategy === 'merge' ? '合并（钉钉仅填空字段）' : '跳过（保留本地）'}`
                : '请先选择冲突策略，系统不会替您决定默认值'}
            </p>
          </div>

          <Separator />

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Button
              variant="outline"
              onClick={handleSyncDepartments}
              disabled={syncingDepts}
              className="flex items-center justify-start gap-2 h-auto py-3"
            >
              {syncingDepts ? (
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              ) : (
                <Building2 className="h-4 w-4 shrink-0" />
              )}
              <div className="text-left">
                <div className="font-medium">同步部门</div>
                <div className="text-xs text-muted-foreground">
                  {deptList.length > 0 ? `已获取 ${deptList.length} 个` : '获取组织架构'}
                </div>
              </div>
            </Button>

            <Button
              variant="outline"
              onClick={handleSyncUsers}
              disabled={syncingUsers || deptList.length === 0}
              className="flex items-center justify-start gap-2 h-auto py-3"
            >
              {syncingUsers ? (
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              ) : (
                <Users className="h-4 w-4 shrink-0" />
              )}
              <div className="text-left">
                <div className="font-medium">同步人员</div>
                <div className="text-xs text-muted-foreground">
                  {userList.length > 0
                    ? `已获取 ${userList.length} 人`
                    : deptList.length === 0
                      ? '请先同步部门'
                      : '获取人员列表'}
                </div>
              </div>
            </Button>

            <Button
              onClick={handleSyncAll}
              disabled={syncingAll || !config.enabled || !strategy}
              className="flex items-center justify-start gap-2 h-auto py-3"
              title={!strategy ? '请先选择冲突策略' : ''}
            >
              {syncingAll ? (
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              ) : (
                <Zap className="h-4 w-4 shrink-0" />
              )}
              <div className="text-left">
                <div className="font-medium">一键同步全部</div>
                <div className="text-xs opacity-80">
                  {!config.enabled ? '请先启用钉钉' : !strategy ? '请先选择冲突策略' : '使用所选策略全量同步'}
                </div>
              </div>
            </Button>
          </div>
        </CardContent>
      </Card>

      {lastReport && (
        <Card>
          <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
              <FileText className="h-5 w-5 text-primary" />
            </div>
            <div className="flex-1">
              <CardTitle className="text-base">最近同步报告</CardTitle>
              <p className="text-sm text-muted-foreground mt-0.5">
                {formatTimestamp(lastReport.timestamp)}
              </p>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-lg border p-3 text-center">
                <div className="text-2xl font-semibold text-success">
                  {lastReport.added}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">新增</div>
              </div>
              <div className="rounded-lg border p-3 text-center">
                <div className="text-2xl font-semibold text-info">
                  {lastReport.updated}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">更新</div>
              </div>
              <div className="rounded-lg border p-3 text-center">
                <div className="text-2xl font-semibold text-muted-foreground">
                  {lastReport.skipped}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">跳过</div>
              </div>
              <div className="rounded-lg border p-3 text-center">
                <div
                  className={`text-2xl font-semibold ${lastReport.failed > 0 ? 'text-destructive' : 'text-muted-foreground'}`}
                >
                  {lastReport.failed}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">失败</div>
              </div>
            </div>

            {lastReport.errors && lastReport.errors.length > 0 && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
                <div className="text-sm font-medium text-destructive mb-1 flex items-center gap-1.5">
                  <AlertCircle className="h-4 w-4" />
                  错误信息
                </div>
                <ul className="text-xs text-destructive/80 space-y-1 max-h-32 overflow-y-auto">
                  {lastReport.errors.map((err, idx) => (
                    <li key={idx} className="flex items-start gap-1">
                      <span>•</span>
                      <span>{err}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="text-xs text-muted-foreground">
              部门数: {lastReport.depts?.length || 0} · 人员数: {lastReport.users?.length || 0}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}