/**
 * 菇事通 - 更新服务器 Token 鉴权集成测试
 * 
 * 测试方法：直接导入 auth.mjs 模块进行单元式集成测试
 * 不启动 HTTP 服务器，直接测试核心逻辑
 * 
 * 运行方式：node update-server/test-auth.mjs
 */

import { loadOrCreateSecretKey, issueToken, verifyToken, authMiddleware, parseTokenFromUrl } from './auth.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

let passed = 0;
let failed = 0;
const results = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    results.push(`  ✅ ${name}`);
    console.log(`  ✅ ${name}`);
  } catch (e) {
    failed++;
    results.push(`  ❌ ${name}: ${e.message}`);
    console.log(`  ❌ ${name}: ${e.message}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'Assertion failed');
}

// 清理测试密钥（使用当前目录下的临时路径，避免 AppData 权限问题）
const testKeyPath = path.join(import.meta.dirname, 'test-server.key');
try { if (fs.existsSync(testKeyPath)) fs.unlinkSync(testKeyPath); } catch {}

// === 测试 1: 密钥生成与持久化 ===
console.log('\n=== 测试 1: 密钥生成与持久化 ===');

test('1.1 首次生成 32 字节密钥', () => {
  const key = loadOrCreateSecretKey(testKeyPath);
  assert(key.length === 32, '密钥长度应为 32 字节');
});

test('1.2 密钥持久化到文件', () => {
  assert(fs.existsSync(testKeyPath), '密钥文件应存在');
  const saved = fs.readFileSync(testKeyPath);
  assert(saved.length === 32, '文件中的密钥应为 32 字节');
});

test('1.3 重新读取返回相同密钥', () => {
  const key1 = loadOrCreateSecretKey(testKeyPath);
  const key2 = loadOrCreateSecretKey(testKeyPath);
  assert(key1.equals(key2), '两次读取应返回相同密钥');
});

test('1.4 密钥文件为二进制，不可读', () => {
  const content = fs.readFileSync(testKeyPath);
  assert(Buffer.isBuffer(content), '密钥应为 Buffer');
  assert(content.length === 32, '密钥长度应为 32');
});

// === 测试 2: Token 签发 ===
console.log('\n=== 测试 2: Token 签发 ===');

const secretKey = loadOrCreateSecretKey(testKeyPath);

test('2.1 issueToken 返回正确结构', () => {
  const token = issueToken(secretKey, 3600000);
  assert(typeof token.id === 'string', 'id 应为字符串');
  assert(typeof token.createdAt === 'number', 'createdAt 应为数字');
  assert(typeof token.expiresAt === 'number', 'expiresAt 应为数字');
  assert(typeof token.hmac === 'string', 'hmac 应为字符串');
  assert(token.hmac.length === 64, 'hmac 应为 64 字符（SHA-256 hex）');
});

test('2.2 Token 有效期正确', () => {
  const token = issueToken(secretKey, 3600000); // 1 小时
  const now = Date.now();
  assert(token.createdAt <= now, 'createdAt 应 <= 当前时间');
  assert(token.expiresAt > token.createdAt, 'expiresAt 应 > createdAt');
  assert(token.expiresAt - token.createdAt === 3600000, '有效期应为 1 小时');
});

test('2.3 每个 Token 有唯一 id', () => {
  const t1 = issueToken(secretKey);
  const t2 = issueToken(secretKey);
  assert(t1.id !== t2.id, '两个 Token 的 id 应不同');
});

test('2.4 HMAC 不可预测', () => {
  const t1 = issueToken(secretKey);
  const t2 = issueToken(secretKey);
  assert(t1.hmac !== t2.hmac, '不同 Token 的 hmac 应不同');
});

// === 测试 3: Token 验证 ===
console.log('\n=== 测试 3: Token 验证 ===');

test('3.1 有效 Token 验证通过', () => {
  const token = issueToken(secretKey);
  const result = verifyToken(secretKey, token);
  assert(result.valid === true, '有效 Token 应返回 valid: true');
});

test('3.2 过期 Token 验证失败', () => {
  const token = issueToken(secretKey, -1000); // 已过期
  const result = verifyToken(secretKey, token);
  assert(result.valid === false, '过期 Token 应返回 valid: false');
  assert(result.reason === 'token_expired', '过期原因应为 token_expired');
});

test('3.3 篡改 hmac 验证失败', () => {
  const token = issueToken(secretKey);
  const tampered = { ...token, hmac: 'a'.repeat(64) };
  const result = verifyToken(secretKey, tampered);
  assert(result.valid === false, '篡改 Token 应返回 valid: false');
  assert(result.reason === 'hmac_mismatch', '篡改原因应为 hmac_mismatch');
});

test('3.4 篡改 expiresAt 验证失败', () => {
  const token = issueToken(secretKey);
  const tampered = { ...token, expiresAt: Date.now() + 999999999 };
  const result = verifyToken(secretKey, tampered);
  assert(result.valid === false, '篡改 expiresAt 应返回 valid: false');
});

test('3.5 空 Token 验证失败', () => {
  const result = verifyToken(secretKey, null);
  assert(result.valid === false, 'null Token 应返回 valid: false');
  assert(result.reason === 'invalid_format', '空 Token 原因应为 invalid_format');
});

test('3.6 格式错误 Token 验证失败', () => {
  const result = verifyToken(secretKey, { foo: 'bar' });
  assert(result.valid === false, '格式错误 Token 应返回 valid: false');
});

test('3.7 篡改 id 验证失败', () => {
  const token = issueToken(secretKey);
  const tampered = { ...token, id: crypto.randomBytes(16).toString('hex') };
  const result = verifyToken(secretKey, tampered);
  assert(result.valid === false, '篡改 id 应返回 valid: false');
});

// === 测试 4: URL Token 解析 ===
console.log('\n=== 测试 4: URL Token 解析 ===');

test('4.1 从 URL 中提取 token 参数', () => {
  const url = '/updates/latest.yml?token=abc123';
  const token = parseTokenFromUrl(url);
  assert(token === 'abc123', '应正确提取 token 参数');
});

test('4.2 URL 无 token 参数返回 null', () => {
  const url = '/updates/latest.yml';
  const token = parseTokenFromUrl(url);
  assert(token === null, '无 token 时应返回 null');
});

test('4.3 复杂 URL 正确解析', () => {
  const url = '/updates/latest.yml?token=eyJraWQiOiIxMjM0NTY3ODkwIiwiaG1hYyI6ImFiYyJ9&other=value';
  const token = parseTokenFromUrl(url);
  assert(token === 'eyJraWQiOiIxMjM0NTY3ODkwIiwiaG1hYyI6ImFiYyJ9', '应仅提取 token 参数');
});

// === 测试 5: authMiddleware 行为 ===
console.log('\n=== 测试 5: authMiddleware 行为 ===');

function mockRes() {
  const headers = {};
  let statusCode = 0;
  let body = '';
  return {
    writeHead(code, h) { statusCode = code; Object.assign(headers, h); },
    end(data) { body = data; },
    get statusCode() { return statusCode; },
    get headers() { return headers; },
    get body() { return body; },
  };
}

function makeReq(url) {
  return { url, __bypassAuth: false };
}

test('5.1 有效 Token 通过中间件', () => {
  const token = issueToken(secretKey);
  const tokenB64 = Buffer.from(JSON.stringify(token)).toString('base64');
  const url = `/updates/latest.yml?token=${encodeURIComponent(tokenB64)}`;
  const req = makeReq(url);
  const res = mockRes();
  let called = false;
  
  const mw = authMiddleware(secretKey, { startTime: Date.now() - 700000 }); // 过渡期已过
  mw(req, res, () => { called = true; });
  
  assert(called === true, '有效 Token 应调用 next()');
});

test('5.2 无效 Token 返回 401', () => {
  const url = '/updates/latest.yml?token=invalid_token';
  const req = makeReq(url);
  const res = mockRes();
  let called = false;
  
  const mw = authMiddleware(secretKey, { startTime: Date.now() - 700000 });
  mw(req, res, () => { called = true; });
  
  assert(called === false, '无效 Token 不应调用 next()');
  assert(res.statusCode === 401, '应返回 401');
});

test('5.3 过渡期内无 Token 放行', () => {
  const url = '/updates/latest.yml';
  const req = makeReq(url);
  const res = mockRes();
  let called = false;
  
  const mw = authMiddleware(secretKey, { startTime: Date.now(), gracePeriodMs: 600000 });
  mw(req, res, () => { called = true; });
  
  assert(called === true, '过渡期内无 Token 应放行');
  assert(req.__bypassAuth === true, '应标记为 bypass');
});

test('5.4 过渡期后无 Token 返回 401', () => {
  const url = '/updates/latest.yml';
  const req = makeReq(url);
  const res = mockRes();
  let called = false;
  
  const mw = authMiddleware(secretKey, { startTime: Date.now() - 700000 });
  mw(req, res, () => { called = true; });
  
  assert(called === false, '过渡期后无 Token 应返回 401');
  assert(res.statusCode === 401, '应返回 401');
});

test('5.5 过期 Token 返回 401', () => {
  const token = issueToken(secretKey, -1000);
  const tokenB64 = Buffer.from(JSON.stringify(token)).toString('base64');
  const url = `/updates/latest.yml?token=${encodeURIComponent(tokenB64)}`;
  const req = makeReq(url);
  const res = mockRes();
  let called = false;
  
  const mw = authMiddleware(secretKey, { startTime: Date.now() - 700000 });
  mw(req, res, () => { called = true; });
  
  assert(called === false, '过期 Token 不应通过');
  assert(res.statusCode === 401, '应返回 401');
});

// === 测试 6: 篡改防护 ===
console.log('\n=== 测试 6: 篡改防护 ===');

test('6.1 修改 Token 的 expiresAt 绕过失败', () => {
  const token = issueToken(secretKey, -1000); // 原始已过期
  const tampered = { ...token, expiresAt: Date.now() + 3600000 }; // 改为未来时间
  const tamperedB64 = Buffer.from(JSON.stringify(tampered)).toString('base64');
  const url = `/updates/latest.yml?token=${encodeURIComponent(tamperedB64)}`;
  const req = makeReq(url);
  const res = mockRes();
  let called = false;
  
  const mw = authMiddleware(secretKey, { startTime: Date.now() - 700000 });
  mw(req, res, () => { called = true; });
  
  assert(called === false, '篡改过期时间应被拒绝');
});

test('6.2 使用错误密钥验证 Token 失败', () => {
  const token = issueToken(secretKey);
  const otherKey = crypto.randomBytes(32); // 不同密钥
  const result = verifyToken(otherKey, token);
  assert(result.valid === false, '使用错误密钥应验证失败');
  assert(result.reason === 'hmac_mismatch', '错误密钥应返回 hmac_mismatch');
});

// === 清理 ===
try { if (fs.existsSync(testKeyPath)) fs.unlinkSync(testKeyPath); } catch {}

// === 结果汇总 ===
console.log('\n╔══════════════════════════════════════════════╗');
console.log(`║  测试结果: ${passed} 通过, ${failed} 失败                    ║`);
console.log('╚══════════════════════════════════════════════╝');

if (failed > 0) {
  console.log('\n失败详情:');
  results.filter(r => r.startsWith('  ❌')).forEach(r => console.log(r));
  process.exit(1);
} else {
  console.log('\n🎉 所有测试通过！');
  process.exit(0);
}