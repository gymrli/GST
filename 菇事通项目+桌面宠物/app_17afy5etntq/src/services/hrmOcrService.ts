import { recognizeImage } from './ocrService';
import { validateIdCard, calculateGenderFromIdCard, calculateAgeFromIdCard } from '@/data/hrmService';

export interface IdCardOcrResult {
  idCard: string;
  name: string | null;
  address: string | null;
  isValid: boolean;
  gender: '男' | '女' | null;
  age: number | null;
  rawText: string;
  error?: string;
}

const ID_CARD_REGEX = /\d{17}[\dXx]/g;

function extractIdCard(text: string): string | null {
  const matches = text.match(ID_CARD_REGEX);
  if (!matches || matches.length === 0) return null;

  for (const candidate of matches) {
    const normalized = candidate.toUpperCase();
    if (validateIdCard(normalized)) {
      return normalized;
    }
  }

  for (const candidate of matches) {
    const normalized = candidate.toUpperCase();
    const birthYear = parseInt(normalized.substring(6, 10), 10);
    const birthMonth = parseInt(normalized.substring(10, 12), 10);
    const birthDay = parseInt(normalized.substring(12, 14), 10);
    const currentYear = new Date().getFullYear();

    if (
      birthYear >= 1900 &&
      birthYear <= currentYear &&
      birthMonth >= 1 &&
      birthMonth <= 12 &&
      birthDay >= 1 &&
      birthDay <= 31
    ) {
      return normalized;
    }
  }

  return matches[0].toUpperCase();
}

// ============== 姓名 / 住址 / 性别 文本提取 ==============

/**
 * 身份证版面字段关键字（姓名/性别/民族/出生/住址/公民身份号码/签发机关等）。
 * 允许字符间被 OCR 插入空格。
 */
const FIELD_LABEL_RE =
  /姓\s*名|性\s*别|民\s*族|出\s*生|住\s*址|驻\s*址|公\s*民|身\s*份|号\s*码|签\s*发|机\s*关|有\s*效|期\s*限|中华|共和/;

/** 常见民族取值（避免把「汉」「苗族」等民族值误认为姓名） */
const ETHNIC_VALUE_RE =
  /^(男|女|汉|回|满|壮|苗|彝|白|蒙|藏|布依|朝鲜|侗|瑶|土家|哈尼|哈萨克|傣|黎|傈僳|佤|畲|高山|拉祜|水|东乡|纳西|景颇|柯尔克孜|土|达斡尔|仫佬|羌|布朗|撒拉|毛南|仡佬|锡伯|阿昌|普米|怒|乌孜别克|俄罗斯|鄂温克|德昂|保安|裕固|京|塔塔尔|独龙|鄂伦春|赫哲|门巴|珞巴|基诺|维吾尔|蒙古)(族)?$/;

/** 清理 OCR 文本并按行拆分：标点转空格、压缩空白 */
function toLines(rawText: string): string[] {
  return String(rawText || '')
    .replace(/[：:﹕·．.、，,]/g, ' ')
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/**
 * 提取姓名：
 * 1. 优先取「姓名」关键字后面的内容（2-4 个汉字）
 * 2. 兜底：找一个独立成行的 2-4 个汉字，且不是字段名/民族值
 */
function extractName(rawText: string): string | null {
  const lines = toLines(rawText);

  for (const line of lines) {
    const m = line.match(/姓\s*名(.*)/);
    if (m) {
      const rest = m[1].replace(/^[\s:：·.、,，]*/, '').trim();
      const name = rest.match(/^[\u4e00-\u9fa5·]{2,4}/);
      if (name) return name[0].replace(/·/g, '');
    }
  }

  for (const line of lines) {
    if (!/^[\u4e00-\u9fa5·]{2,4}$/.test(line)) continue;
    if (FIELD_LABEL_RE.test(line)) continue;
    if (ETHNIC_VALUE_RE.test(line)) continue;
    return line.replace(/·/g, '');
  }

  return null;
}

/** 该行是否像住址：长度足够、含汉字、含地址特征字（省市区县镇乡村街路巷道号楼栋单元室组）或数字 */
function looksLikeAddress(s: string): boolean {
  const VALID_RE = /[省市区县镇乡村街路巷道号楼栋单元室组]|\d{2,}/;
  return s.length >= 6 && /[\u4e00-\u9fa5]/.test(s) && VALID_RE.test(s) && !FIELD_LABEL_RE.test(s);
}

/** 「住址」关键字（容忍 OCR 误读，如「住让址」「驻址」） */
const ADDR_LABEL_RE = /(?:住|驻|佳)\s*(?:[^\s]{0,2}\s*)?址/;

/**
 * 提取住址：
 * 1. 优先取「住址」关键字后面的内容，地址换行时继续拼接后续行（直到出现下一个字段）
 * 2. 兜底：取全文中最像住址的一行
 */
function extractAddress(rawText: string): string | null {
  const lines = toLines(rawText);
  const CN_RE = /[\u4e00-\u9fa5]/;
  const STOP_RE = /公\s*民|身\s*份|号\s*码|姓\s*名|性\s*别|民\s*族|出\s*生|签\s*发|机\s*关/;

  const idx = lines.findIndex((l) => ADDR_LABEL_RE.test(l));
  if (idx !== -1) {
    let addr = lines[idx]
      .replace(ADDR_LABEL_RE, '')
      .replace(/^[\s:：·.、,，]*/, '')
      .trim();
    // 地址过长换行时，拼接后续行（遇到下一个字段关键字或非中文行即停）
    for (let i = idx + 1; i < lines.length && addr.length < 12; i++) {
      if (STOP_RE.test(lines[i]) || !CN_RE.test(lines[i])) break;
      addr += lines[i];
    }
    if (addr && looksLikeAddress(addr)) return addr;
  }

  // 兜底：全文中最像住址的一行（优先取最长），并剥离可能的标签前缀
  let best: string | null = null;
  for (const line of lines) {
    if (STOP_RE.test(line)) continue;
    const candidate = line
      .replace(ADDR_LABEL_RE, '')
      .replace(/^[\s:：·.、,，]*/, '')
      .trim();
    if (candidate && looksLikeAddress(candidate) && (!best || candidate.length > best.length)) {
      best = candidate;
    }
  }
  return best;
}

/** 从文本中提取性别（身份证号无法识别时的兜底） */
function extractGenderFromText(rawText: string): '男' | '女' | null {
  const m = String(rawText || '').match(/性\s*别[\s:：·.]*(男|女)/);
  return m ? (m[1] as '男' | '女') : null;
}

export async function recognizeIdCard(
  imageData: string | File | Blob,
  onProgress?: (progress: number) => void,
): Promise<IdCardOcrResult> {
  try {
    const rawText = await recognizeImage(imageData, onProgress);

    const idCard = extractIdCard(rawText);
    const name = extractName(rawText);
    const address = extractAddress(rawText);
    const textGender = extractGenderFromText(rawText);

    if (!idCard) {
      return {
        idCard: '',
        name,
        address,
        isValid: false,
        gender: textGender,
        age: null,
        rawText,
        error: '未识别到身份证号码，请确保图片清晰且包含身份证号码',
      };
    }

    const isValid = validateIdCard(idCard);
    // 性别以身份证号推导为准（更可靠），识别不到号码时退回 OCR 文本
    const gender = calculateGenderFromIdCard(idCard) ?? textGender;
    const age = calculateAgeFromIdCard(idCard);

    return {
      idCard,
      name,
      address,
      isValid,
      gender,
      age,
      rawText,
      error: isValid ? undefined : '身份证号码校验位不正确，请核对或手动修改',
    };
  } catch (err) {
    return {
      idCard: '',
      name: null,
      address: null,
      isValid: false,
      gender: null,
      age: null,
      rawText: '',
      error: err instanceof Error ? err.message : 'OCR 识别失败，请重试',
    };
  }
}
