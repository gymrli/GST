/** 脱敏工具（列表/详情一律不返回完整证件号与手机号） */
export function maskIdCard(v?: string | null): string {
  const s = String(v || '');
  if (s.length < 8) return s ? '****' : '';
  return `${s.slice(0, 6)}********${s.slice(-4)}`;
}

export function maskPhone(v?: string | null): string {
  const s = String(v || '');
  if (s.length < 7) return s || '';
  return `${s.slice(0, 3)}****${s.slice(-4)}`;
}
