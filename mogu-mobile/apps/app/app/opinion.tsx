import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { useTheme } from '../src/context/ThemeContext';
import { DESKTOP_API_BASE } from '../src/lib/config';
import { colors, radius } from '../src/lib/theme';
import { alertDialog } from '../src/lib/dialog';

/** 单张图片 / 单个文件对象 */
interface PickedImage {
  file: File;
  name: string;
  preview?: string;
}
interface PickedFile {
  file: File;
  name: string;
  size: number;
}

const MAX_IMAGES = 2;
const MAX_FILES = 2;

export default function OpinionScreen() {
  const insets = useSafeAreaInsets();
  const { token, user } = useAuth();
  const { palette } = useTheme();

  const [content, setContent] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [images, setImages] = useState<PickedImage[]>([]);
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isWeb = Platform.OS === 'web';

  const pickImages = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files || []).slice(0, MAX_IMAGES - images.length);
    const picked: PickedImage[] = list.map((f) => ({
      file: f,
      name: f.name,
      preview: URL.createObjectURL(f),
    }));
    setImages((prev) => [...prev, ...picked].slice(0, MAX_IMAGES));
    e.target.value = '';
  };

  const pickFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files || []).slice(0, MAX_FILES - files.length);
    const picked: PickedFile[] = list.map((f) => ({ file: f, name: f.name, size: f.size }));
    setFiles((prev) => [...prev, ...picked].slice(0, MAX_FILES));
    e.target.value = '';
  };

  const removeImage = (i: number) => {
    setImages((prev) => {
      const next = [...prev];
      if (next[i]?.preview) URL.revokeObjectURL(next[i].preview!);
      next.splice(i, 1);
      return next;
    });
  };
  const removeFile = (i: number) => setFiles((prev) => prev.filter((_, idx) => idx !== i));

  const submit = async () => {
    // 文字必填：支持「仅文字」提交，不支持「仅图片/文件」提交（2026-11-26 用户口径）
    const text = content.trim();
    if (text.length < 2) { alertDialog('提示', '请填写投诉建议内容'); return; }

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('content', text);
      fd.append('source', 'mobile');
      fd.append('anonymous', anonymous ? '1' : '0');
      // 勾选匿名后不再上传任何身份字段（与小程序保持一致）
      if (!anonymous) {
        fd.append('name', user?.name || '');
        fd.append('empId', user?.employeeId || '');
        fd.append('dept', user?.department || '');
        fd.append('position', user?.position || '');
      }
      images.forEach((img) => fd.append('images', img.file));
      files.forEach((f) => fd.append('files', f.file));

      const resp = await fetch(`${DESKTOP_API_BASE}/opinion/submit`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: fd,
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !(json as any)?.success) {
        throw new Error((json as any)?.message || (json as any)?.error || '提交失败');
      }

      // 清理预览 URL
      images.forEach((img) => img.preview && URL.revokeObjectURL(img.preview));

      alertDialog('提交成功', '已提交至意见箱，感谢您的反馈');
      router.back();
    } catch (e: any) {
      alertDialog('提交失败', e?.message || '请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top, backgroundColor: palette.bg }]}>
      <View style={[styles.header, { backgroundColor: palette.headerGradient[0] }]}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <Text style={styles.backText}>‹ 返回</Text>
        </Pressable>
        <Text style={styles.headerTitle}>投诉建议</Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 28 }}>
        {/* 内容 */}
        <Text style={[styles.label, { color: palette.sub }]}>内容</Text>
        <TextInput
          value={content}
          onChangeText={setContent}
          multiline
          placeholder="请描述你要反馈的问题或建议（至少 2 字，最多 2000 字）"
          placeholderTextColor={palette.muted}
          style={[styles.textarea, { backgroundColor: palette.card, color: palette.text, borderColor: palette.border }]}
        />

        {/* 拍照 */}
        <Text style={[styles.label, { color: palette.sub, marginTop: 16 }]}>拍照（最多 {MAX_IMAGES} 张）</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {images.map((img, i) => (
            <View key={i} style={{ position: 'relative' }}>
              {isWeb && img.preview ? (
                <img src={img.preview} alt={img.name} style={{ width: 76, height: 76, borderRadius: 8, objectFit: 'cover' }} />
              ) : (
                <View style={[styles.thumb, { backgroundColor: palette.card, borderColor: palette.border }]}>
                  <Text style={{ color: palette.sub, fontSize: 11 }} numberOfLines={2}>{img.name}</Text>
                </View>
              )}
              <Pressable onPress={() => removeImage(i)} style={styles.removeBtn}>
                <Text style={styles.removeText}>×</Text>
              </Pressable>
            </View>
          ))}
          {images.length < MAX_IMAGES && isWeb && (
            <Pressable
              onPress={() => imageInputRef.current?.click()}
              style={[styles.addBtn, { borderColor: palette.primary }]}
            >
              <Text style={[styles.addBtnText, { color: palette.primary }]}>＋ 拍照</Text>
            </Pressable>
          )}
        </View>
        {!isWeb && <Text style={[styles.hint, { color: palette.muted }]}>当前版本暂不支持拍照上传</Text>}

        {/* 上传文件 */}
        <Text style={[styles.label, { color: palette.sub, marginTop: 16 }]}>上传文件（最多 {MAX_FILES} 个）</Text>
        <View style={{ gap: 8 }}>
          {files.map((f, i) => (
            <View key={i} style={[styles.fileRow, { backgroundColor: palette.card, borderColor: palette.border }]}>
              <Text style={[styles.fileName, { color: palette.text }]} numberOfLines={1}>📎 {f.name}</Text>
              <Pressable onPress={() => removeFile(i)}>
                <Text style={{ color: colors.danger, fontSize: 16 }}>×</Text>
              </Pressable>
            </View>
          ))}
          {files.length < MAX_FILES && isWeb && (
            <Pressable
              onPress={() => fileInputRef.current?.click()}
              style={[styles.addBtn, { borderColor: palette.primary, alignSelf: 'flex-start', paddingHorizontal: 16, paddingVertical: 10 }]}
            >
              <Text style={[styles.addBtnText, { color: palette.primary }]}>＋ 选择文件</Text>
            </Pressable>
          )}
        </View>

        {/* 匿名 */}
        <Pressable
          onPress={() => setAnonymous((v) => !v)}
          style={[styles.anonymousRow, { borderColor: palette.border, backgroundColor: palette.card }]}
        >
          <View style={[styles.box, { borderColor: palette.muted }, anonymous && { backgroundColor: palette.primary, borderColor: palette.primary }]}>
            {anonymous && <Text style={{ color: '#fff', fontWeight: '700' }}>✓</Text>}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.anonymousLabel, { color: palette.text }]}>匿名投递</Text>
          </View>
        </Pressable>

        {/* 提交 */}
        <Pressable
          onPress={submit}
          disabled={submitting}
          style={[styles.submitBtn, { backgroundColor: palette.primary }, submitting && { opacity: 0.6 }]}
        >
          {submitting ? <ActivityIndicator color="#fff" /> : <Text style={styles.submitText}>提交</Text>}
        </Pressable>

        {/* 隐藏的 file input（web） */}
        {isWeb && (
          <>
            <input
              ref={imageInputRef as any}
              id="opinion-image-input"
              name="opinion-image-input"
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              onChange={pickImages}
              style={{ display: 'none' }}
            />
            <input
              ref={fileInputRef as any}
              id="opinion-file-input"
              name="opinion-file-input"
              type="file"
              accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png"
              multiple
              onChange={pickFiles}
              style={{ display: 'none' }}
            />
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 14, gap: 8 },
  backBtn: { paddingHorizontal: 4, paddingVertical: 4 },
  backText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  headerTitle: { color: '#fff', fontSize: 17, fontWeight: '700', flex: 1, textAlign: 'center', marginRight: 40 },
  label: { fontSize: 12.5, fontWeight: '600', marginBottom: 8 },
  textarea: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: 12,
    minHeight: 120,
    fontSize: 14,
    textAlignVertical: 'top',
  },
  hint: { fontSize: 11, marginTop: 8 },
  thumb: { width: 76, height: 76, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center', padding: 4 },
  removeBtn: { position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: 10, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center' },
  removeText: { color: '#fff', fontSize: 12, fontWeight: '700', lineHeight: 14 },
  addBtn: { borderWidth: 1, borderStyle: 'dashed', borderRadius: 8, width: 76, height: 76, alignItems: 'center', justifyContent: 'center' },
  addBtnText: { fontSize: 13, fontWeight: '600' },
  fileRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderRadius: 8, padding: 10 },
  fileName: { fontSize: 13, flex: 1, marginRight: 8 },
  anonymousRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: radius.md, padding: 14, marginTop: 20 },
  box: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  anonymousLabel: { fontSize: 14, fontWeight: '600' },
  anonymousDesc: { fontSize: 11, marginTop: 2 },
  submitBtn: { height: 50, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', marginTop: 20 },
  submitText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
