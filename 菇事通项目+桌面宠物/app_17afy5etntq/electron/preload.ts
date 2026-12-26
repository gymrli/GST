import { contextBridge, ipcRenderer } from 'electron';

type CellWriteOp = {
  address: string;
  value: string | number | null;
  type?: 'string' | 'number';
};

type WritePreserveFormatOptions = {
  filePath: string;
  operations: Array<{
    sheetName: string;
    cells: CellWriteOp[];
    appendRows?: Array<Array<string | number | null>>;
  }>;
  retry?: boolean;
  retryIntervalMs?: number;
  timeoutMs?: number;
};

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  // 暴露 resourcesPath 供渲染进程访问打包资源路径
  resourcesPath: ipcRenderer.invoke('get-resources-path'),
  uninstall: () => ipcRenderer.invoke('app-uninstall'),
  // 服务器管理 - Vite 开发服务器
  startServer: () => ipcRenderer.invoke('server-start'),
  stopServer: () => ipcRenderer.invoke('server-stop'),
  getServerStatus: () => ipcRenderer.invoke('server-status'),
  // 服务器管理 - 更新服务器
  startUpdateServer: () => ipcRenderer.invoke('update-server-start'),
  stopUpdateServer: () => ipcRenderer.invoke('update-server-stop'),
  getUpdateServerStatus: () => ipcRenderer.invoke('update-server-status'),
  getLocalIP: () => ipcRenderer.invoke('get-local-ip'),
  // 本地文件操作
  saveDataFile: (options: { defaultName: string; data: string; filters?: { name: string; extensions: string[] }[] }) =>
    ipcRenderer.invoke('save-data-file', options),
  readDataFile: () => ipcRenderer.invoke('read-data-file'),
  // .mogubak 备份包导出/导入（二进制 zip，Uint8Array 走 structured clone；
  // savePath 传入时静默直写，用于导入前自动兜底备份，不弹对话框）
  saveBackupFile: (options: { defaultName: string; data: Uint8Array; savePath?: string }) =>
    ipcRenderer.invoke('export-backup-file', options),
  importBackupFile: () => ipcRenderer.invoke('import-backup-file'),
  // 全量备份（2026-12-20）：默认主文件夹 / 选择主文件夹 / 写入加密备份包
  fullBackupDefaultFolder: () => ipcRenderer.invoke('full-backup-default-folder'),
  fullBackupPickFolder: (options?: { defaultPath?: string }) =>
    ipcRenderer.invoke('full-backup-pick-folder', options),
  fullBackupWriteFile: (options: {
    folderPath: string;
    subFolder: string;
    fileName: string;
    data: Uint8Array;
  }) => ipcRenderer.invoke('full-backup-write-file', options),
  downloadClientLogs: () => ipcRenderer.invoke('download-client-logs'),
  // Excel 文件操作（读写已有文件）
  selectExcelFile: () => ipcRenderer.invoke('select-excel-file'),
  selectExcelFiles: () => ipcRenderer.invoke('select-excel-files'),
  readExcelFile: (options: { filePath: string }) => ipcRenderer.invoke('read-excel-file', options),
  writeExcelFile: (options: { filePath: string; data: string; retry?: boolean; retryIntervalMs?: number; timeoutMs?: number }) => ipcRenderer.invoke('write-excel-file', options),
  writeExcelPreserveFormat: (options: WritePreserveFormatOptions) => ipcRenderer.invoke('write-excel-preserve-format', options),
  openFile: (filePath: string) => ipcRenderer.invoke('open-file', filePath),
  // Excel 文件另存为（弹出系统保存对话框）
  saveExcelAs: (options: { data: string; defaultName?: string }) =>
    ipcRenderer.invoke('save-excel-as', options),
  // 自动更新
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  // 系统空闲秒数（后台静默上传判定「用户是否离开电脑」）
  getSystemIdleSeconds: () => ipcRenderer.invoke('system-idle-seconds'),
  // 系统通知（设置 → 消息通知）
  notify: (options: { title: string; body: string }) => ipcRenderer.invoke('system-notify', options),
  // === Token 鉴权接口 ===
  getAuthToken: () => ipcRenderer.invoke('get-auth-token'),
  refreshAuthToken: () => ipcRenderer.invoke('refresh-auth-token'),
  verifyStartupSecret: (secret: string) => ipcRenderer.invoke('verify-startup-secret', secret),
  // 更新服务器地址配置（供局域网其他客户端使用）
  getUpdateServerURL: () => ipcRenderer.invoke('get-update-server-url'),
  setUpdateServerURL: (url: string) => ipcRenderer.invoke('set-update-server-url', url),
  // 下载客户端安装包
  downloadClient: (options: { url: string; fileName: string }) =>
    ipcRenderer.invoke('download-client', options),
  onClientDownloadProgress: (callback: (event: any, data: any) => void) => {
    ipcRenderer.on('client-download-progress', (e, data) => callback(e, data));
  },
  removeClientDownloadListeners: () => {
    ipcRenderer.removeAllListeners('client-download-progress');
  },
  onUpdateMessage: (callback: (event: any, channel: string, data?: any) => void) => {
    ipcRenderer.on('update-available', (e, data) => callback(e, 'update-available', data));
    ipcRenderer.on('update-not-available', (e, data) => callback(e, 'update-not-available', data));
    ipcRenderer.on('download-progress', (e, data) => callback(e, 'download-progress', data));
    ipcRenderer.on('update-downloaded', (e, data) => callback(e, 'update-downloaded', data));
    ipcRenderer.on('update-error', (e, data) => callback(e, 'update-error', data));
  },
  removeUpdateListeners: () => {
    ipcRenderer.removeAllListeners('update-available');
    ipcRenderer.removeAllListeners('update-not-available');
    ipcRenderer.removeAllListeners('download-progress');
    ipcRenderer.removeAllListeners('update-downloaded');
    ipcRenderer.removeAllListeners('update-error');
  },
  // 菜单消息监听
  onMenuMessage: (callback: (event: any, channel: string) => void) => {
    ipcRenderer.on('menu-help', (e) => callback(e, 'menu-help'));
    ipcRenderer.on('menu-about', (e) => callback(e, 'menu-about'));
    ipcRenderer.on('menu-login', (e) => callback(e, 'menu-login'));
    ipcRenderer.on('menu-theme', (e) => callback(e, 'menu-theme'));
    // 顶部「设置」菜单由主进程发送 menu-settings，此前未注册 → 点击无任何反应
    ipcRenderer.on('menu-settings', (e) => callback(e, 'menu-settings'));
    ipcRenderer.on('menu-upload-user-data', (e) => callback(e, 'menu-upload-user-data'));
    ipcRenderer.on('menu-download-user-data', (e) => callback(e, 'menu-download-user-data'));
  },
  /**
   * 菜单消息监听清理
   * 每次 onMenuMessage 都会追加新的 ipcRenderer 监听，组件重挂/StrictMode 双挂载
   * 会造成同一频道多份回调（帮助、关于等弹窗重复弹出），必须在 effect 清理里摘除。
   */
  removeMenuListeners: () => {
    ipcRenderer.removeAllListeners('menu-help');
    ipcRenderer.removeAllListeners('menu-about');
    ipcRenderer.removeAllListeners('menu-login');
    ipcRenderer.removeAllListeners('menu-theme');
    ipcRenderer.removeAllListeners('menu-settings');
    ipcRenderer.removeAllListeners('menu-upload-user-data');
    ipcRenderer.removeAllListeners('menu-download-user-data');
  },
  // 打开外部 URL（用于 OAuth 授权等，避免 window.open 编码问题）
  openExternal: (url: string) => ipcRenderer.invoke('open-external', url),
  // HTTP 代理（绕过 CORS 限制，用于腾讯文档 API 等外部请求）
  httpProxy: (options: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    body?: string;
  }) => ipcRenderer.invoke('http-proxy', options),
  // 追加写入日志文件（用于腾讯文档写入诊断）
  appendLogFile: (options: { message: string; logFile?: string }) =>
    ipcRenderer.invoke('append-log-file', options),
  // === 独立悬浮窗口（人员出勤查询 / 待完成任务备忘录） ===  // 新建系统级窗口（可拖到桌面任意位置、可置顶），重复打开时复用并聚焦已有窗口
  floatWindow: {
    open: (options: {
      key: string;
      title?: string;
      width?: number;
      height?: number;
      minWidth?: number;
      minHeight?: number;
      route?: string;
    }) => ipcRenderer.invoke('float-window-open', options),
    // 以下操作均作用于「发起调用的那个窗口」（主进程按 sender 定位）
    closeSelf: () => ipcRenderer.invoke('float-window-self-action', 'close'),
    minimizeSelf: () => ipcRenderer.invoke('float-window-self-action', 'minimize'),
    setAlwaysOnTop: (value: boolean) =>
      ipcRenderer.invoke('float-window-self-action', 'set-always-on-top', value),
  },
  // === 内置 AI 助手：流式对话（主进程转发，绕过浏览器跨域限制） ===
  aiChat: {
    start: (options: { id: string; url: string; headers?: Record<string, string>; body: string }) =>
      ipcRenderer.invoke('ai-chat-start', options),
    abort: (id: string) => ipcRenderer.invoke('ai-chat-abort', id),
    onEvent: (
      callback: (payload: {
        id: string;
        type: 'delta' | 'reasoning' | 'done' | 'error';
        content?: string;
        error?: string;
        status?: number;
      }) => void
    ) => {
      const listener = (_event: unknown, payload: any) => callback(payload);
      ipcRenderer.on('ai-chat-event', listener);
      return () => {
        ipcRenderer.removeListener('ai-chat-event', listener);
      };
    },
  },
  // === 微信群只读取数（考勤 → 加班批量识别 → 从微信群获取） ===
  // 一次性调用本机脚本抓取群消息；不常驻、不开端口、不存密钥。
  wechat: {
    fetchGroupMessages: (options?: { group?: string; count?: number; todayOnly?: boolean }) =>
      ipcRenderer.invoke('wechat-fetch-group-messages', options || {}),
  },
  // 钉钉集成
  dingtalk: {    isTokenValid: () => ipcRenderer.invoke('dingtalk.isTokenValid'),    getAccessToken: () => ipcRenderer.invoke('dingtalk.getAccessToken'),
    invalidateToken: () => ipcRenderer.invoke('dingtalk.invalidateToken'),
    getJsapiTicket: () => ipcRenderer.invoke('dingtalk.getJsapiTicket'),
    request: (path: string, method: string, body?: Record<string, unknown> | string) =>
      ipcRenderer.invoke('dingtalk.request', { path, method, body }),
    signJsapi: (url: string) => ipcRenderer.invoke('dingtalk.signJsapi', { url }),
    getAuthCode: (authCode: string) => ipcRenderer.invoke('dingtalk.getAuthCode', { authCode }),
    startOAuthLogin: () => ipcRenderer.invoke('dingtalk.startOAuthLogin'),
    listDepartments: (parentId?: string) =>
      ipcRenderer.invoke('dingtalk.listDepartments', { parentId }),
    listUsers: (deptId: string, cursor?: number, size?: number) =>
      ipcRenderer.invoke('dingtalk.listUsers', { deptId, cursor, size }),
    syncOrganization: (strategy: 'overwrite' | 'merge' | 'skip') =>
      ipcRenderer.invoke('dingtalk.syncOrganization', { strategy }),
    /** 取部门人员指定日期的钉钉打卡（07:00-08:00 有打卡视为出勤） */
    getDeptAttendance: (opts: { deptName?: string; workDate?: string; punchStart?: string; punchEnd?: string }) =>
      ipcRenderer.invoke('dingtalk.getDeptAttendance', opts),
  },
});
