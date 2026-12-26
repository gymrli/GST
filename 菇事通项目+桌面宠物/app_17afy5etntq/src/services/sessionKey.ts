/**
 * 会话存储键（唯一来源）
 *
 * 2026-12-12：`mogu_user_session` 这个 key 原先散落在 authService、
 * userSessionStore、userScopedStorage、userDataReset、Layout 等多处，
 * 任何一处改名（或拼错）都会导致「登录态看似成功、其它模块读不到会话」。
 * 现在统一从这里导出，其它模块一律 import，不得再写字符串字面量。
 *
 * 注意：本文件不 import 任何业务模块，可被任意层引用（避免循环依赖）。
 */
export const SESSION_STORAGE_KEY = 'mogu_user_session';
