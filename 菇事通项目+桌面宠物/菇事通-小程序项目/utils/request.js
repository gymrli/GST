/** 网络层：对应网页端 src/lib/api.ts，统一解包 { success, data, code, message } */
var C = require('./config.js');
var store = require('./store.js');

function makeError(code, message) {
  var e = new Error(message || '请求失败');
  e.code = code || 'UNKNOWN';
  return e;
}

function isSessionDeadCode(code) {
  return code === 'UNAUTHORIZED' || code === 'EMPLOYEE_RESIGNED';
}

/**
 * 统一处理 wx.request 的 fail 分支，把技术错误翻译成用户能看懂的话。
 * 原始 errMsg 仍会打到 console，便于开发者定位。
 */
function failError(err, url) {
  var raw = String((err && err.errMsg) || '');
  if (raw.indexOf('url not in domain list') >= 0) {
    // 开发期：开发者工具「详情 → 本地设置 → 不校验合法域名」；
    // 线上：必须在小程序后台把该域名加入 request 合法域名（需已备案 HTTPS 域名）
    console.warn('[request] 域名未在小程序白名单内：', url, raw);
    return makeError('DOMAIN_NOT_ALLOWED', '当前服务地址未被小程序允许访问，请联系管理员配置合法域名');
  }
  if (raw.indexOf('timeout') >= 0) {
    return makeError('NETWORK', '连接服务器超时，请检查网络后重试');
  }
  if (raw.indexOf('ssl') >= 0 || raw.indexOf('certificate') >= 0) {
    console.warn('[request] TLS/证书异常：', url, raw);
    return makeError('NETWORK', '服务器证书异常，暂时无法连接');
  }
  if (raw) console.warn('[request] 请求失败：', url, raw);
  return makeError('NETWORK', '无法连接服务器，请稍后重试');
}

function handleSessionDead() {
  store.clearSession();
  var pages = getCurrentPages();
  var current = pages.length ? pages[pages.length - 1].route : '';
  if (current.indexOf('pages/login/index') === 0 || current.indexOf('pages/register/index') === 0) return;
  wx.reLaunch({ url: '/pages/login/index' });
}

var FRIENDLY = {
  EMPLOYEE_NOT_ACTIVE: '该员工不在职，管理员只能查询在职人员',
  EMPLOYEE_RESIGNED: '该员工已离职，不能注册或登录',
  FORBIDDEN: '当前账号没有管理员权限',
  UNAUTHORIZED: '登录已失效，请重新登录',
  NOT_ADMIN: '该账号不是管理员',
  ADMIN_ACCOUNT_NOT_FOUND: '该管理员在后台尚未开通账号',
  ADMIN_BAD_CREDENTIALS: '后台账号密码不正确',
  BAD_CREDENTIALS: '密码不正确',
  RATE_LIMITED: '操作过于频繁，请稍后再试',
  PIECEWORK_HISTORY_LOCKED: '历史月份暂不可查询',
  ATTENDANCE_HISTORY_LOCKED: '历史出勤记录暂不可查询，仅可查看当月',
  DEVICE_OCCUPIED: '该设备已绑定其他账号，请联系生产文员解绑'
};

function friendlyError(e, fallback) {
  if (!e) return fallback || '操作失败';
  var msg = String(e.message || '').trim();
  if (msg && msg !== '请求失败') return msg;
  var code = String(e.code || '');
  return FRIENDLY[code] || msg || fallback || '操作失败';
}

function isSessionDead(e) {
  return isSessionDeadCode(String((e && e.code) || ''));
}

function request(path, options) {
  var opts = options || {};
  var token = opts.token !== undefined ? opts.token : store.getToken();
  var method = opts.method || 'GET';
  var timeoutMs = opts.timeoutMs || 30000;
  var header = { 'Content-Type': 'application/json' };
  if (token) header.Authorization = 'Bearer ' + token;

  return new Promise(function (resolve, reject) {
    wx.request({
      url: C.API_BASE + path,
      method: method,
      data: opts.body,
      header: header,
      timeout: timeoutMs,
      success: function (res) {
        var data = res.data;
        if (typeof data === 'string') {
          try { data = JSON.parse(data); } catch (e) { data = null; }
        }
        if (res.statusCode >= 200 && res.statusCode < 300 && data && data.success === true) {
          resolve(data.data);
          return;
        }
        var code = (data && data.code) || ('HTTP_' + res.statusCode);
        var message = (data && data.message) || '请求失败';
        var err = makeError(code, message);
        if (isSessionDeadCode(code)) handleSessionDead();
        reject(err);
      },
      fail: function (err) {
        reject(failError(err, C.API_BASE + path));
      }
    });
  });
}

function devicePayload() {
  var meta = store.deviceMeta();
  return { deviceId: store.ensureDeviceId(), platform: meta.platform, deviceModel: meta.deviceModel };
}

var api = {
  checkIdCard: function (department, idCard) {
    return request('/auth/check-idcard', { method: 'POST', body: { department: department, idCard: idCard } });
  },
  register: function (payload) {
    var p = Object.assign({}, payload, devicePayload());
    return request('/auth/register', { method: 'POST', body: p });
  },
  login: function (idCard, password) {
    var p = Object.assign({ idCard: idCard, password: password }, devicePayload());
    return request('/auth/login', { method: 'POST', body: p });
  },
  me: function (token, month) {
    return request('/me' + (month ? '?month=' + encodeURIComponent(month) : ''), { token: token });
  },
  /** 注意：wx.request 官方不支持 PATCH；真机可能可用，开发者工具可能报错。
   *  若后端提供 POST 别名，请把 config.USE_PASSWORD_POST_ALIAS 改为 true。 */
  changePassword: function (token, oldPassword, newPassword, confirmPassword) {
    var path = C.USE_PASSWORD_POST_ALIAS ? '/me/password/mini' : '/me/password';
    var method = C.USE_PASSWORD_POST_ALIAS ? 'POST' : 'PATCH';
    return request(path, {
      method: method,
      token: token,
      body: { oldPassword: oldPassword, newPassword: newPassword, confirmPassword: confirmPassword }
    });
  },
  /** 修改本人手机号：需当前密码二次确认，后端落库 mobile_users.phone。
   *  与改密一样，wx.request 不支持 PATCH，走 POST 别名。 */
  updatePhone: function (token, password, phone) {
    return request('/me/phone/mini', {
      method: 'POST',
      token: token,
      body: { password: password, phone: phone }
    });
  },
  overview: function (token, month) {
    return request('/overview' + (month ? '?month=' + encodeURIComponent(month) : ''), { token: token });
  },
  attendance: function (token, month) {
    return request('/attendance' + (month ? '?month=' + encodeURIComponent(month) : ''), { token: token });
  },
  piecework: function (token, month) {
    return request('/piecework' + (month ? '?month=' + encodeURIComponent(month) : ''), { token: token });
  },
  /** 本人绩效考核扣除（2026-12-18 新增）：金额 + 事由，按选定月 */
  deductions: function (token, month) {
    return request('/deductions' + (month ? '?month=' + encodeURIComponent(month) : ''), { token: token });
  },
  /** 本人额外加班小时及对应日期（2026-12-18 新增），按选定月 */
  overtime: function (token, month) {
    return request('/overtime' + (month ? '?month=' + encodeURIComponent(month) : ''), { token: token });
  },
  /** 本人工资条（2026-12-24 新增）：读取文员下发月份的工资条，不是实时总工资核算 */
  payslipMy: function (token, month) {
    return request('/payslip/my' + (month ? '?month=' + encodeURIComponent(month) : ''), { token: token });
  }
};

var adminApi = {
  /**
   * 人员列表（2026-12-15 起支持 status）：
   *   q 姓名片段；status='resigned' 查离职人员（仅管理岗，班长会被后端 403），缺省 = 在职。
   */
  employees: function (token, q, status) {
    var parts = [];
    if (q) parts.push('q=' + encodeURIComponent(q));
    if (status === 'resigned') parts.push('status=resigned');
    return request('/admin/employees' + (parts.length ? '?' + parts.join('&') : ''), { token: token });
  },
  overview: function (token, empId, month) {
    return request('/admin/employees/' + encodeURIComponent(empId) + '/overview' + (month ? '?month=' + encodeURIComponent(month) : ''), { token: token });
  },
  attendance: function (token, empId, month) {
    return request('/admin/employees/' + encodeURIComponent(empId) + '/attendance' + (month ? '?month=' + encodeURIComponent(month) : ''), { token: token });
  },
  piecework: function (token, empId, month) {
    return request('/admin/employees/' + encodeURIComponent(empId) + '/piecework' + (month ? '?month=' + encodeURIComponent(month) : ''), { token: token });
  },
  /** 员工紧急信息（2026-12-15 新增，仅管理岗；字段与电脑端一键复制一致） */
  emergency: function (token, empId) {
    return request('/admin/employees/' + encodeURIComponent(empId) + '/emergency', { token: token });
  },
  /** 指定员工绩效考核扣除（2026-12-18 新增，仅管理岗；班长 403） */
  deductions: function (token, empId, month) {
    return request('/admin/employees/' + encodeURIComponent(empId) + '/deductions' + (month ? '?month=' + encodeURIComponent(month) : ''), { token: token });
  },
  /** 指定员工额外加班明细（2026-12-18 新增；班长可查本部门在职人员） */
  overtime: function (token, empId, month) {
    return request('/admin/employees/' + encodeURIComponent(empId) + '/overtime' + (month ? '?month=' + encodeURIComponent(month) : ''), { token: token });
  },
  /** 员工查阅权限开关（仅管理岗可读写） */
  viewSettings: function (token) {
    return request('/admin/view-settings', { token: token });
  },
  /** wx.request 不支持 PATCH，后端提供了 POST 别名 */
  updateViewSettings: function (token, patch) {
    return request('/admin/view-settings', { method: 'POST', token: token, body: patch });
  }
};

/** 意见箱主系统接口：直接返回原始 JSON，不经过 success 包络 */
function desktopRequest(path, options) {
  var opts = options || {};
  return new Promise(function (resolve, reject) {
    wx.request({
      url: C.DESKTOP_API_BASE + path,
      method: opts.method || 'GET',
      data: opts.data,
      timeout: 30000,
      header: opts.header || {},
      success: function (res) {
        var data = res.data;
        if (typeof data === 'string') {
          try { data = JSON.parse(data); } catch (e) { data = null; }
        }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(data || {});
        } else {
          reject(makeError('HTTP_' + res.statusCode, (data && (data.message || data.error)) || '请求失败'));
        }
      },
      fail: function (err) {
        reject(failError(err, C.DESKTOP_API_BASE + path));
      }
    });
  });
}

/* ---------------- 手工构造 multipart/form-data ---------------- */
function utf8Bytes(str) {
  var s = String(str == null ? '' : str);
  var bytes = [];
  var i = 0;
  while (i < s.length) {
    var c = s.charCodeAt(i++);
    if (c < 0x80) {
      bytes.push(c);
    } else if (c < 0x800) {
      bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff && i < s.length) {
      var c2 = s.charCodeAt(i++);
      var cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
      bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return new Uint8Array(bytes);
}

function concatBytes(parts) {
  var total = 0;
  var i;
  for (i = 0; i < parts.length; i++) total += parts[i].length;
  var out = new Uint8Array(total);
  var offset = 0;
  for (i = 0; i < parts.length; i++) {
    out.set(parts[i], offset);
    offset += parts[i].length;
  }
  return out.buffer;
}

function baseName(path) {
  var s = String(path || '');
  var idx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return idx >= 0 ? s.slice(idx + 1) : s;
}

function uploadOpinion(payload) {
  var boundary = '----MoguMini' + Date.now() + Math.random().toString(36).slice(2);
  var parts = [];
  var fs = wx.getFileSystemManager();

  function addField(name, value) {
    parts.push(utf8Bytes('--' + boundary + '\r\nContent-Disposition: form-data; name="' + name + '"\r\n\r\n' + (value == null ? '' : value) + '\r\n'));
  }

  function addFile(name, filePath) {
    var fileName = baseName(filePath).replace(/"/g, '');
    var header = '--' + boundary + '\r\nContent-Disposition: form-data; name="' + name + '"; filename="' + fileName + '"\r\nContent-Type: application/octet-stream\r\n\r\n';
    var raw = fs.readFileSync(filePath);
    parts.push(utf8Bytes(header));
    parts.push(new Uint8Array(raw));
    parts.push(utf8Bytes('\r\n'));
  }

  addField('content', payload.content);
  addField('source', 'mobile');
  // 匿名投递不发送任何身份字段（name/empId/dept/position）
  if (!payload.anonymous) {
    addField('name', payload.name || '');
    addField('empId', payload.empId || '');
    addField('dept', payload.dept || '');
    addField('position', payload.position || '');
  }
  addField('anonymous', payload.anonymous ? '1' : '0');

  (payload.images || []).forEach(function (p) { addFile('images', p); });
  (payload.files || []).forEach(function (p) { addFile('files', p); });
  parts.push(utf8Bytes('--' + boundary + '--\r\n'));

  return new Promise(function (resolve, reject) {
    var token = store.getToken();
    wx.request({
      url: C.DESKTOP_API_BASE + '/opinion/submit',
      method: 'POST',
      header: Object.assign(
        { 'Content-Type': 'multipart/form-data; boundary=' + boundary },
        token ? { Authorization: 'Bearer ' + token } : {}
      ),
      data: concatBytes(parts),
      timeout: 30000,
      success: function (res) {
        var data = res.data;
        if (typeof data === 'string') {
          try { data = JSON.parse(data); } catch (e) { data = null; }
        }
        if (res.statusCode >= 200 && res.statusCode < 300 && data && (data.success === true || data.ok === true)) {
          resolve(data);
        } else {
          reject(makeError('HTTP_' + res.statusCode, (data && (data.message || data.error)) || '提交失败'));
        }
      },
      fail: function (err) {
        reject(failError(err, C.DESKTOP_API_BASE + '/opinion/submit'));
      }
    });
  });
}

module.exports = {
  request: request,
  api: api,
  adminApi: adminApi,
  friendlyError: friendlyError,
  isSessionDead: isSessionDead,
  desktopRequest: desktopRequest,
  uploadOpinion: uploadOpinion
};
