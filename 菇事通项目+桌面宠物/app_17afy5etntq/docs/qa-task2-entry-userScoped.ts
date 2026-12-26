/**
 * QA 测试夹具入口：仅再导出 userScopedStorage，供 esbuild 打 CJS bundle 后单独验证迁移函数。
 */
export { getUserScopedKey, migrateLegacyKeysForUser, USER_SCOPED_KEYS } from '@/services/userScopedStorage';
