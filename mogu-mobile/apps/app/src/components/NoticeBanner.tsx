import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { DESKTOP_API_BASE } from '../lib/config';

/**
 * 公告顶部条幅（2026-12-08 新增）
 * ------------------------------------------------------------------
 * 数据来自电脑端后端公开接口 `GET /api/notices/active`（仅已发布公告）。
 * 桌面端「通知管理」发布后，手机网页端首页顶部出现条幅：
 *   - 点「查看」展开全文，再点「收起」；
 *   - 点「×」关闭当前公告（仅本次会话，不落盘）；
 *   - 多条公告可左右切换。
 * 无公告 / 接口失败时不占位，不影响首页其他内容。
 */

interface ActiveNotice {
  id: string;
  title: string;
  content: string;
  publishedAt: string;
}

export function NoticeBanner() {
  const [notices, setNotices] = useState<ActiveNotice[]>([]);
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [closedIds, setClosedIds] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${DESKTOP_API_BASE}/notices/active`, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const json: any = await res.json();
      const list = Array.isArray(json?.list) ? json.list : [];
      setNotices(
        list
          .filter((n: any) => n && (n.title || n.content))
          .map((n: any) => ({
            id: String(n.id || ''),
            title: String(n.title || ''),
            content: String(n.content || ''),
            publishedAt: String(n.publishedAt || ''),
          })),
      );
    } catch {
      /* 公告拉取失败静默忽略，不打断首页 */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = notices.filter((n) => !closedIds.includes(n.id));
  if (visible.length === 0) return null;

  const current = visible[Math.min(index, visible.length - 1)];

  const closeCurrent = () => {
    setClosedIds((prev) => [...prev, current.id]);
    setIndex(0);
    setExpanded(false);
  };

  const nextNotice = () => {
    setIndex((prev) => (prev + 1) % visible.length);
    setExpanded(false);
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.bar}>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>公告</Text>
        </View>
        <Pressable style={styles.main} onPress={() => setExpanded((v) => !v)}>
          <Text style={styles.title} numberOfLines={expanded ? undefined : 1}>
            {current.title || '企业公告'}
          </Text>
          {!expanded && current.content ? (
            <Text style={styles.preview} numberOfLines={1}>
              {current.content}
            </Text>
          ) : null}
        </Pressable>
        {visible.length > 1 ? (
          <Pressable onPress={nextNotice} style={styles.ctrlBtn} hitSlop={6}>
            <Text style={styles.ctrlText}>{Math.min(index, visible.length - 1) + 1}/{visible.length} ›</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={() => setExpanded((v) => !v)} style={styles.ctrlBtn} hitSlop={6}>
          <Text style={styles.ctrlText}>{expanded ? '收起' : '查看'}</Text>
        </Pressable>
        <Pressable onPress={closeCurrent} style={styles.closeBtn} hitSlop={8}>
          <Text style={styles.closeText}>×</Text>
        </Pressable>
      </View>
      {expanded ? (
        <View style={styles.body}>
          {current.title ? <Text style={styles.bodyTitle}>{current.title}</Text> : null}
          <Text style={styles.bodyText}>{current.content || '（暂无正文）'}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginHorizontal: 16, marginTop: 14 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF7E0',
    borderWidth: 1,
    borderColor: '#F1D48A',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 8,
  },
  badge: {
    backgroundColor: '#E8A100',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  main: { flex: 1, minWidth: 0 },
  title: { color: '#6B4200', fontSize: 12.5, fontWeight: '700' },
  preview: { color: '#8A6A2A', fontSize: 10.5, marginTop: 2 },
  ctrlBtn: { paddingHorizontal: 4 },
  ctrlText: { color: '#8A6A2A', fontSize: 10.5, fontWeight: '600' },
  closeBtn: { paddingHorizontal: 2 },
  closeText: { color: '#A08040', fontSize: 15, fontWeight: '700', lineHeight: 17 },
  body: {
    marginTop: 6,
    backgroundColor: '#FFFBF0',
    borderWidth: 1,
    borderColor: '#F1D48A',
    borderRadius: 12,
    padding: 12,
  },
  bodyTitle: { color: '#6B4200', fontSize: 13, fontWeight: '800', marginBottom: 5 },
  bodyText: { color: '#5C4A24', fontSize: 12, lineHeight: 19 },
});
