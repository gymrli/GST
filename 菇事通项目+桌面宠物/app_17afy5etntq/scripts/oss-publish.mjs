#!/usr/bin/env node
/**
 * OSS 发布工具（零依赖，只用 Node 标准库）
 *
 * 为什么不用 ossutil：新电脑上没装 ossutil，也不希望为了发版再装一个二进制。
 * 这里直接实现 OSS 的 V1 签名（HMAC-SHA1），够用且可控。
 *
 * 凭证读取顺序：
 *   1. 环境变量 OSS_ACCESS_KEY_ID / OSS_ACCESS_KEY_SECRET
 *   2. %USERPROFILE%\.ossutilconfig（INI 格式，与 ossutil 共用同一份）
 *
 * 用法：
 *   node scripts/oss-publish.mjs check
 *   node scripts/oss-publish.mjs put <本地文件> <远端 key>
 *   node scripts/oss-publish.mjs ls [prefix]
 *   node scripts/oss-publish.mjs rm <远端 key>
 *
 * 示例：
 *   node scripts/oss-publish.mjs put "release/MushroomTool-V0.3.100.exe" \
 *     downloads/MushroomTool-V0.3.100.exe
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const BUCKET = process.env.OSS_BUCKET || 'mogu-cq-download';
const ENDPOINT = process.env.OSS_ENDPOINT || 'oss-cn-chengdu.aliyuncs.com';
export const PUBLIC_BASE = `https://${BUCKET}.${ENDPOINT}`;

/** 从 ~/.ossutilconfig 读凭证（INI 的 [Credentials] 段） */
function readOssutilConfig() {
  const home = process.env.USERPROFILE || process.env.HOME || os.homedir();
  const file = path.join(home, '.ossutilconfig');
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  const kv = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.+?)\s*$/);
    if (m) kv[m[1].toLowerCase()] = m[2];
  }
  const id = kv.accesskeyid || kv.accesskey_id;
  const secret = kv.accesskeysecret || kv.accesskey_secret;
  if (!id || !secret) return null;
  return { id, secret, endpoint: kv.endpoint };
}

function getCredentials() {
  if (process.env.OSS_ACCESS_KEY_ID && process.env.OSS_ACCESS_KEY_SECRET) {
    return { id: process.env.OSS_ACCESS_KEY_ID, secret: process.env.OSS_ACCESS_KEY_SECRET };
  }
  const cfg = readOssutilConfig();
  if (!cfg) {
    throw new Error('未找到 OSS 凭证：请设置 OSS_ACCESS_KEY_ID/SECRET，或创建 ~/.ossutilconfig');
  }
  return cfg;
}

/** OSS V1 签名所需的 GMT 时间 */
function gmtDate() {
  return new Date().toUTCString();
}

/**
 * 生成 Authorization 头
 * StringToSign = VERB \n Content-MD5 \n Content-Type \n Date \n CanonicalizedOSSHeaders CanonicalizedResource
 */
function sign({ method, key, contentType = '', headers = {} }) {
  const { id, secret } = getCredentials();
  const date = headers['Date'] || gmtDate();

  // x-oss-* 头需要按字典序拼进签名
  const ossHeaders = Object.keys(headers)
    .filter((h) => h.toLowerCase().startsWith('x-oss-'))
    .map((h) => [h.toLowerCase(), String(headers[h]).trim()])
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}:${v}\n`)
    .join('');

  const resource = `/${BUCKET}/${key}`;
  const stringToSign = [method, '', contentType, date, `${ossHeaders}${resource}`].join('\n');
  const signature = crypto.createHmac('sha1', secret).update(stringToSign).digest('base64');

  return {
    Date: date,
    Authorization: `OSS ${id}:${signature}`,
    ...(contentType ? { 'Content-Type': contentType } : {}),
  };
}

function request({ method, key = '', headers = {}, body = null, query = '' }) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: `${BUCKET}.${ENDPOINT}`,
        method,
        path: `/${key}${query}`,
        headers: { ...headers, 'Content-Length': body ? Buffer.byteLength(body) : 0 },
        timeout: 120000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }),
        );
      },
    );
    req.on('timeout', () => req.destroy(new Error('OSS 请求超时')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

/** 上传：大于 8MB 走流式（避免整包读进内存） */
export async function putObject(localPath, remoteKey, { contentType = 'application/octet-stream' } = {}) {
  const size = fs.statSync(localPath).size;
  const headers = sign({ method: 'PUT', key: remoteKey, contentType });

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: `${BUCKET}.${ENDPOINT}`,
        method: 'PUT',
        path: `/${remoteKey}`,
        headers: { ...headers, 'Content-Length': size },
        timeout: 600000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ status: res.statusCode, etag: res.headers.etag, size });
          } else {
            reject(new Error(`上传失败 HTTP ${res.statusCode}: ${Buffer.concat(chunks).toString().slice(0, 300)}`));
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('上传超时')));
    req.on('error', reject);
    fs.createReadStream(localPath).pipe(req);
  });
}

export async function deleteObject(remoteKey) {
  const headers = sign({ method: 'DELETE', key: remoteKey });
  return request({ method: 'DELETE', key: remoteKey, headers });
}

export async function listObjects(prefix = '') {
  // 列举请求的签名资源是 /bucket/ ，query 里的 prefix 属于子资源
  const { id, secret } = getCredentials();
  const date = gmtDate();
  const resource = `/${BUCKET}/?prefix=${encodeURIComponent(prefix)}`;
  const stringToSign = ['GET', '', '', date, resource].join('\n');
  const signature = crypto.createHmac('sha1', secret).update(stringToSign).digest('base64');
  return request({
    method: 'GET',
    key: '',
    query: `?prefix=${encodeURIComponent(prefix)}`,
    headers: { Date: date, Authorization: `OSS ${id}:${signature}` },
  });
}

/** 连通性检查：写入一个临时对象再删掉 */
async function check() {
  const key = 'downloads/.conn-check.txt';
  const body = Buffer.from(`ok ${new Date().toISOString()}`);
  const headers = sign({ method: 'PUT', key, contentType: 'text/plain' });
  const r = await request({ method: 'PUT', key, headers, body });
  if (r.status >= 300) throw new Error(`写入失败 HTTP ${r.status}: ${r.body.toString().slice(0, 200)}`);
  console.log('写入 OK', r.status);

  const pub = await new Promise((resolve, reject) => {
    https.get(`${PUBLIC_BASE}/${key}`, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject);
  });
  console.log('公网读取', pub === 200 ? 'OK（公共读生效）' : `HTTP ${pub}`);

  const del = await deleteObject(key);
  console.log('清理临时对象', del.status < 300 ? 'OK' : `HTTP ${del.status}`);
}

const [, , cmd, ...args] = process.argv;

// 判断是否被直接执行（Windows 下 file:/// + 中文/空格 会导致字符串比较失效，改用路径比较）
function isDirectRun() {
  try {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  try {
    if (cmd === 'check') {
      await check();
    } else if (cmd === 'put') {
      const [local, key] = args;
      if (!local || !key) throw new Error('用法: put <本地文件> <远端 key>');
      const r = await putObject(local, key);
      console.log(`已上传 ${key}  ${(r.size / 1048576).toFixed(1)} MB`);
      console.log(`公网地址 ${PUBLIC_BASE}/${key}`);
    } else if (cmd === 'ls') {
      const r = await listObjects(args[0] || '');
      if (r.status >= 300) throw new Error(`列举失败 HTTP ${r.status}: ${r.body.toString().slice(0, 200)}`);
      const keys = [...r.body.toString().matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]);
      const sizes = [...r.body.toString().matchAll(/<Size>(\d+)<\/Size>/g)].map((m) => Number(m[1]));
      keys.forEach((k, i) => console.log(`${(sizes[i] / 1048576).toFixed(1).padStart(8)} MB  ${k}`));
      if (!keys.length) console.log('(空)');
    } else if (cmd === 'rm') {
      const r = await deleteObject(args[0]);
      console.log(r.status < 300 ? '已删除' : `HTTP ${r.status}`);
    } else {
      console.log('用法: check | put <本地> <key> | ls [prefix] | rm <key>');
    }
  } catch (e) {
    console.error('错误:', e.message);
    process.exit(1);
  }
}
