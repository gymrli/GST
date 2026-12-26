/**
 * 耗材申购页（2026-12-06 新增一级功能模块）
 * ------------------------------------------------------------------
 * 需求来源：《交互升级提示》2.2
 *
 * 功能：
 *   - 表单式预览：序号（自动）、名称、规格、数量、单位、单价、参考图片、总价（自动）、
 *     备用链接、归属申购、期望到货时间；
 *   - 参考图片支持「截图后直接粘贴」（Ctrl+V）或点击选择本地图片，压缩后存 IndexedDB；
 *   - 归属申购默认「生产申购 / 仓库申购 / 行政申购」，可自定义增删改；
 *   - 按归属申购导出 Excel 或打印 A4 横向，每行带图，页脚「制表 / 厂长审核」；
 *   - 数据本地缓存，随「上传数据 / 下载数据」与 .mogubak 备份包一起同步（图片一并打包）。
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Archive,
  ArchiveRestore,
  BookmarkPlus,
  Check,
  ChevronDown,
  ImagePlus,
  Library,
  Link2,
  Maximize2,
  PackagePlus,
  Printer,
  Search,
  Settings2,
  ShoppingCart,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/PageHeader';
import { confirmAction } from '@/components/ConfirmDialog';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  catalogItemFromPurchase,
  compressImageBlob,
  createCatalogItem,
  createPurchaseItem,
  DEFAULT_PURCHASE_CATEGORIES,
  findCatalogDuplicate,
  formatMoney,
  imageFileFromClipboard,
  itemTotal,
  loadPurchaseCatalog,
  loadPurchaseCategories,
  loadPurchaseItems,
  materialLabelOf,
  purchaseItemFromCatalog,
  savePurchaseCatalog,
  savePurchaseCategories,
  savePurchaseItems,
  type IPurchaseCatalogItem,
  type IPurchaseItem,
} from '@/data/purchaseRequest';
import { defaultDocTitle, exportPurchaseExcel, printPurchaseSheet } from './purchaseExport';
import { LOCAL_DATA_RESTORED_EVENT } from '@/services/userDataBackup';
import { usePersonnelSnapshot } from '@/hooks/usePersonnelSnapshot';

/** 可编辑单元格输入框样式（无边框，聚焦才显边） */
const CELL_INPUT =
  'h-8 w-full rounded border border-transparent bg-transparent px-1.5 text-xs outline-none ' +
  'hover:border-border focus:border-primary focus:bg-background transition-colors';

const CELL_INPUT_CENTER = `${CELL_INPUT} text-center`;

/**
 * 2026-12-15：去掉 number 输入框的上下调节箭头（辅助输入）
 * 物资库/申购表的数量、单价都是手工录入，步进箭头容易误触改数（滚动或点偏就会 +1），
 * 这里连同 WebKit 的 spin button 一起隐藏，输入行为与普通文本框一致。
 */
const NO_SPINNER =
  '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';
const CELL_INPUT_NUMBER = `${CELL_INPUT_CENTER} ${NO_SPINNER}`;

/**
 * 使用部门多选（2026-12-08 新增）
 *
 * 选项来自鹿茸菇生产部「人员信息」里的部门；用原生 <details> 做下拉，
 * 不额外引入依赖，点开后可连续勾选多个部门。
 */
function DepartmentMultiSelect({
  value,
  options,
  onChange,
}: {
  value: string[];
  options: string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <details className="relative group">
      <summary className="list-none h-8 w-full cursor-pointer rounded border border-transparent bg-transparent px-1.5 pr-5 text-xs leading-8 truncate hover:border-border focus:border-primary">
        <span className={value.length ? '' : 'text-muted-foreground'}>
          {value.length ? value.join('、') : '选择部门'}
        </span>
        <ChevronDown className="pointer-events-none absolute right-1 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
      </summary>
      <div className="absolute z-30 mt-1 max-h-52 w-48 overflow-auto rounded-md border border-border bg-popover p-1 shadow-lg">
        {options.length === 0 && (
          <div className="px-2 py-1 text-2xs text-muted-foreground">人员信息中暂无部门</div>
        )}
        {options.map((opt) => (
          <label
            key={opt}
            className="flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-xs hover:bg-muted"
          >
            <input
              type="checkbox"
              className="size-3.5 accent-primary"
              checked={value.includes(opt)}
              onChange={(e) =>
                onChange(e.target.checked ? [...value, opt] : value.filter((v) => v !== opt))
              }
            />
            <span className="truncate">{opt}</span>
          </label>
        ))}
        {value.length > 0 && (
          <button
            type="button"
            className="mt-1 w-full rounded px-1.5 py-1 text-left text-2xs text-muted-foreground hover:bg-muted"
            onClick={() => onChange([])}
          >
            清空
          </button>
        )}
      </div>
    </details>
  );
}

interface ICatalogRowProps {
  entry: IPurchaseCatalogItem;
  /** 是否被勾选（准备加入申购单） */
  checked: boolean;
  /** 归属申购候选项 */
  categories: string[];
  /** 使用部门候选项 */
  departmentOptions: string[];
  onTogglePicked: (id: string, checked: boolean) => void;
  onPatch: (id: string, patch: Partial<IPurchaseCatalogItem>) => void;
  onRemove: (id: string) => void;
  onPickImage: (id: string) => void;
  onSetImage: (id: string, file: Blob) => void;
  /** 记录「当前正在编辑的行」，仅用于 Ctrl+V 贴图定位 */
  onActive: (id: string) => void;
}

/**
 * 物资库表格行（2026-12-15 性能优化）
 *
 * 抽成独立的 memo 组件后：改一行只有**这一行**重新渲染，
 * 其余 30+ 行因为 props 引用没变被 React 直接跳过。
 * 之前每次按键都会让整张物资库表 + 申购主表 + 归档预览表全部重渲染。
 *
 * 所有回调 prop 都必须是**引用稳定**的（useCallback / useState setter），
 * 否则 memo 会失效、回到全表重渲染。
 */
const CatalogRow = memo(function CatalogRow({
  entry,
  checked,
  categories,
  departmentOptions,
  onTogglePicked,
  onPatch,
  onRemove,
  onPickImage,
  onSetImage,
  onActive,
}: ICatalogRowProps) {
  return (
    <tr
      className="group hover:bg-muted/30 align-middle"
      onFocusCapture={() => onActive(entry.id)}
      onMouseDown={() => onActive(entry.id)}
    >
      <td className="px-1 py-1 text-center border-b border-border/60">
        <input
          type="checkbox"
          className="size-3.5 accent-primary align-middle"
          checked={checked}
          onChange={(e) => onTogglePicked(entry.id, e.target.checked)}
        />
      </td>
      <td className="px-2 py-1 border-b border-border/60">
        <input
          className={CELL_INPUT}
          value={entry.name}
          placeholder="耗材名称"
          onChange={(e) => onPatch(entry.id, { name: e.target.value })}
        />
      </td>
      <td className="px-2 py-1 border-b border-border/60">
        <input
          className={CELL_INPUT}
          value={entry.spec}
          placeholder="规格型号"
          onChange={(e) => onPatch(entry.id, { spec: e.target.value })}
        />
      </td>
      <td className="px-2 py-1 border-b border-border/60">
        <input
          className={CELL_INPUT_CENTER}
          value={entry.unit}
          placeholder="个"
          onChange={(e) => onPatch(entry.id, { unit: e.target.value })}
        />
      </td>
      <td className="px-2 py-1 border-b border-border/60">
        <input
          className={CELL_INPUT_NUMBER}
          type="number"
          step="any"
          min={0}
          value={entry.defaultQuantity === 0 ? '' : entry.defaultQuantity}
          placeholder="1"
          onChange={(e) => onPatch(entry.id, { defaultQuantity: Number(e.target.value) || 0 })}
        />
      </td>
      <td className="px-2 py-1 border-b border-border/60">
        <input
          className={CELL_INPUT_NUMBER}
          type="number"
          step="0.01"
          min={0}
          value={entry.price === 0 ? '' : entry.price}
          placeholder="0.00"
          onChange={(e) => onPatch(entry.id, { price: Number(e.target.value) || 0 })}
        />
      </td>
      <td className="px-2 py-1 border-b border-border/60">
        <div
          tabIndex={0}
          className="relative h-10 rounded border border-dashed border-border flex items-center justify-center cursor-pointer outline-none focus:border-primary overflow-hidden"
          title={entry.image ? '点击替换，或按 Ctrl+V 粘贴' : '点击选择图片，或 Ctrl+V 粘贴'}
          onClick={() => onPickImage(entry.id)}
          onPaste={(e) => {
            const file = imageFileFromClipboard(e);
            if (!file) return;
            e.preventDefault();
            void onSetImage(entry.id, file);
          }}
        >
          {entry.image ? (
            <img src={entry.image} alt="" className="max-h-[36px] max-w-full object-contain" />
          ) : (
            <ImagePlus className="size-3.5 text-muted-foreground" />
          )}
        </div>
      </td>
      <td className="px-2 py-1 border-b border-border/60">
        <input
          className={CELL_INPUT}
          value={entry.link}
          placeholder="https://"
          onChange={(e) => onPatch(entry.id, { link: e.target.value })}
        />
      </td>
      <td className="px-2 py-1 border-b border-border/60">
        <select
          className="h-8 w-full rounded border border-transparent bg-transparent px-1 text-xs outline-none hover:border-border focus:border-primary"
          value={entry.category}
          onChange={(e) => onPatch(entry.id, { category: e.target.value })}
        >
          {!categories.includes(entry.category) && entry.category && (
            <option value={entry.category}>{entry.category}</option>
          )}
          {categories.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </td>
      <td className="px-2 py-1 border-b border-border/60">
        <DepartmentMultiSelect
          value={entry.departments || []}
          options={departmentOptions}
          onChange={(next) => onPatch(entry.id, { departments: next })}
        />
      </td>
      <td className="px-2 py-1 border-b border-border/60">
        <input
          className={CELL_INPUT}
          value={entry.note}
          placeholder="如：每月固定 2 箱"
          onChange={(e) => onPatch(entry.id, { note: e.target.value })}
        />
      </td>
      <td className="px-2 py-1 text-center border-b border-border/60">
        <button
          type="button"
          className="text-muted-foreground hover:text-destructive"
          title="从物资库删除"
          onClick={() => onRemove(entry.id)}
        >
          <Trash2 className="size-3.5" />
        </button>
      </td>
    </tr>
  );
});

interface ICategoryFormRow {
  name: string;
  /** 原始名称（重命名时据此把条目一起改过去；空表示新增项） */
  original: string;
  isDefault: boolean;
}

export default function PurchasePage() {
  const [items, setItems] = useState<IPurchaseItem[]>([]);
  const [categories, setCategories] = useState<string[]>(() => loadPurchaseCategories());
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('');
  /** 下方「已申购记录预览表」的名称检索关键词（2026-12-15 归档功能） */
  const [archivedKeyword, setArchivedKeyword] = useState('');

  const [exportOpen, setExportOpen] = useState(false);
  const [exportCategory, setExportCategory] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const [catOpen, setCatOpen] = useState(false);
  const [catForm, setCatForm] = useState<ICategoryFormRow[]>([]);

  // ===== 物资库（申购数据库）=====
  const [catalog, setCatalog] = useState<IPurchaseCatalogItem[]>([]);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogCategory, setCatalogCategory] = useState<string>('');
  const [catalogKeyword, setCatalogKeyword] = useState('');
  const [catalogPicked, setCatalogPicked] = useState<string[]>([]);
  const [catalogSaving, setCatalogSaving] = useState(false);
  /**
   * 当前正在编辑的物资库行（用于 Ctrl+V 贴图时确定目标行，2026-12-08）
   *
   * 2026-12-15 性能优化：改成 **ref**。
   * 原来用 useState，点一下输入框就会触发整页重渲染，
   * 但这个值只在「粘贴图片」事件里读一次、从不参与渲染 —— 用 state 纯属浪费。
   */
  const catalogActiveIdRef = useRef('');

  /** 鹿茸菇生产部人员信息里的部门（物资库「使用部门」下拉选项） */
  // 只用到 employees，不读考勤表 —— 全量考勤约 9.7MB，读取会阻塞主线程 200ms+（2026-12-15 输入延迟排查）
  const { employees } = usePersonnelSnapshot('lr', { withAttendance: false });
  const departmentOptions = useMemo(() => {
    const set = new Set<string>();
    for (const e of employees) {
      const d = (e.department || '').trim();
      if (d) set.add(d);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh'));
  }, [employees]);

  const [preview, setPreview] = useState('');

  /**
   * 2026-12-08：侧边栏「生产耗材 / 劳保耗材」快捷入口
   *
   * 入口地址形如 `/purchase?cat=生产申购&act=export`：进来就自动切到该归属，
   * 并把「导出 / 打印」弹窗直接打开 —— 相当于点一下就到导出这一步，不用再手动选归属。
   * 参数读完后立刻用 replace 清掉，避免刷新页面或从别的页面返回时又弹一次。
   */
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const cat = (searchParams.get('cat') || '').trim();
    const act = (searchParams.get('act') || '').trim();
    if (!cat && !act) return;
    if (cat) {
      setActiveCategory(cat);
      setExportCategory(cat);
    }
    if (act === 'export') setExportOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete('cat');
    next.delete('act');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const itemsRef = useRef<IPurchaseItem[]>([]);
  const catalogRef = useRef<IPurchaseCatalogItem[]>([]);
  const saveTimer = useRef<number | null>(null);
  const catalogTimer = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  /** 待写入图片的目标：申购行 or 物资库条目 */
  const pendingImage = useRef<{ kind: 'item' | 'catalog'; id: string } | null>(null);

  // ============== 加载 ==============
  useEffect(() => {
    let alive = true;
    void loadPurchaseItems().then((list) => {
      if (!alive) return;
      itemsRef.current = list;
      setItems(list);
      setLoaded(true);
    });
    void loadPurchaseCatalog().then((list) => {
      if (!alive) return;
      catalogRef.current = list;
      setCatalog(list);
    });
    return () => {
      alive = false;
    };
  }, []);

  // 数据还原（下载数据）后重载
  //
  // 注意：只监听「外部还原」事件，不监听自身保存发出的 PURCHASE_CHANGED_EVENT——
  // 否则防抖保存回包会把用户正在输入的新内容回退成库里的旧值。
  useEffect(() => {
    const reloadFromStore = () => {
      setCategories(loadPurchaseCategories());
      void loadPurchaseItems().then((list) => {
        itemsRef.current = list;
        setItems(list);
      });
      void loadPurchaseCatalog().then((list) => {
        catalogRef.current = list;
        setCatalog(list);
      });
    };
    window.addEventListener(LOCAL_DATA_RESTORED_EVENT, reloadFromStore);
    return () => window.removeEventListener(LOCAL_DATA_RESTORED_EVENT, reloadFromStore);
  }, []);

  // 卸载前把未落盘的改动立刻写入
  useEffect(() => () => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
      void savePurchaseItems(itemsRef.current);
    }
    if (catalogTimer.current) {
      window.clearTimeout(catalogTimer.current);
      catalogTimer.current = null;
      void savePurchaseCatalog(catalogRef.current);
    }
  }, []);

  /** 提交新数组（立即更新 UI + 450ms 防抖落盘） */
  const commit = useCallback((next: IPurchaseItem[]) => {
    itemsRef.current = next;
    setItems(next);
    if (!loaded) return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    setSaving(true);
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      savePurchaseItems(next)
        .catch(() => toast.error('保存到本地失败，请稍后重试'))
        .finally(() => setSaving(false));
    }, 450);
  }, [loaded]);

  const patchItem = useCallback((id: string, patch: Partial<IPurchaseItem>) => {
    const now = new Date().toISOString();
    commit(itemsRef.current.map((it) => (it.id === id ? { ...it, ...patch, updatedAt: now } : it)));
  }, [commit]);

  // ============== 物资库（申购数据库）==============
  /** 提交物资库（立即更新 UI + 450ms 防抖落盘） */
  const commitCatalog = useCallback((next: IPurchaseCatalogItem[]) => {
    catalogRef.current = next;
    setCatalog(next);
    if (catalogTimer.current) window.clearTimeout(catalogTimer.current);
    setCatalogSaving(true);
    catalogTimer.current = window.setTimeout(() => {
      catalogTimer.current = null;
      savePurchaseCatalog(next)
        .catch(() => toast.error('物资库保存失败，请稍后重试'))
        .finally(() => setCatalogSaving(false));
    }, 450);
  }, []);

  const patchCatalog = useCallback((id: string, patch: Partial<IPurchaseCatalogItem>) => {
    const now = new Date().toISOString();
    commitCatalog(catalogRef.current.map((it) => (it.id === id ? { ...it, ...patch, updatedAt: now } : it)));
  }, [commitCatalog]);

  const addCatalogItem = useCallback(() => {
    const category = catalogCategory || activeCategory || categories[0] || DEFAULT_PURCHASE_CATEGORIES[0];
    commitCatalog([...catalogRef.current, createCatalogItem(category)]);
  }, [catalogCategory, activeCategory, categories, commitCatalog]);

  const removeCatalogItem = useCallback(async (id: string) => {
    const target = catalogRef.current.find((it) => it.id === id);
    if (!target) return;
    const label = target.name.trim() || '未命名物资';
    const ok = await confirmAction({
      title: '从物资库删除',
      description: `确定从物资库删除「${label}」？不影响已生成的申购单。`,
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    commitCatalog(catalogRef.current.filter((it) => it.id !== id));
    setCatalogPicked((prev) => prev.filter((x) => x !== id));
  }, [commitCatalog]);

  /**
   * 物资库行的三个稳定回调（2026-12-15）
   *
   * 传给 memo 化的 <CatalogRow>，**引用必须稳定**，
   * 否则 memo 失效、每次按键又会退化成全表重渲染。
   */
  const toggleCatalogPicked = useCallback((id: string, checked: boolean) => {
    setCatalogPicked((prev) =>
      checked ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id),
    );
  }, []);

  /** 打开文件选择框给某行挑参考图（pickImage 本身不是 useCallback，这里包一层保持引用稳定） */
  const pickCatalogImage = useCallback((id: string) => {
    pendingImage.current = { kind: 'catalog', id };
    fileInputRef.current?.click();
  }, []);

  /** 记录当前正在编辑的物资库行（仅供 Ctrl+V 贴图定位，不参与渲染） */
  const setCatalogActive = useCallback((id: string) => {
    catalogActiveIdRef.current = id;
  }, []);

  /** 把一条申购记录存入物资库（同归属同名同规格则更新，不重复添加） */
  const saveItemToCatalog = useCallback((item: IPurchaseItem) => {
    if (!item.name.trim()) {
      toast.error('请先填写耗材名称，再存入物资库');
      return;
    }
    const dup = findCatalogDuplicate(catalogRef.current, item);
    if (dup) {
      const now = new Date().toISOString();
      commitCatalog(
        catalogRef.current.map((c) =>
          c.id === dup.id
            ? {
                ...c,
                price: item.price,
                defaultQuantity: item.quantity,
                image: item.image || c.image,
                link: item.link || c.link,
                unit: item.unit || c.unit,
                updatedAt: now,
              }
            : c,
        ),
      );
      toast.success('物资库已有该物资，已更新默认数量与单价');
      return;
    }
    commitCatalog([...catalogRef.current, catalogItemFromPurchase(item)]);
    toast.success('已存入物资库，下次可直接勾选');
  }, [commitCatalog]);

  /** 把勾选的物资库条目加入本次申购单 */
  const addPickedFromCatalog = useCallback((ids: string[]) => {
    const picked = catalogRef.current.filter((c) => ids.includes(c.id) && c.name.trim());
    if (picked.length === 0) {
      toast.error('勾选的物资还没有名称，请先补全');
      return;
    }
    const rows = picked.map((c) => purchaseItemFromCatalog(c, ''));
    commit([...itemsRef.current, ...rows]);
    setCatalogPicked([]);
    if (picked.length < ids.length) {
      toast.success(`已加入 ${picked.length} 项（${ids.length - picked.length} 项因未填名称被跳过）`);
    } else {
      toast.success(`已加入 ${picked.length} 项`);
    }
    setCatalogOpen(false);
  }, [commit]);

  // ============== 增删 ==============
  const addItem = useCallback(() => {
    const category = activeCategory || categories[0] || DEFAULT_PURCHASE_CATEGORIES[0];
    const item = createPurchaseItem(category);
    commit([...itemsRef.current, item]);
  }, [activeCategory, categories, commit]);

  const removeItem = useCallback(async (id: string) => {
    const target = itemsRef.current.find((it) => it.id === id);
    if (!target) return;
    const label = target.name.trim() || '未命名耗材';
    const ok = await confirmAction({
      title: '删除耗材',
      description: `确定删除「${label}」？`,
      impact: '删除后不可恢复',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    commit(itemsRef.current.filter((it) => it.id !== id));
  }, [commit]);

  // ============== 图片 ==============
  const setItemImage = useCallback(async (id: string, file: Blob) => {
    try {
      const dataUrl = await compressImageBlob(file);
      patchItem(id, { image: dataUrl });
      toast.success('参考图片已添加');
    } catch {
      toast.error('图片处理失败，请重试或换一张图片');
    }
  }, [patchItem]);

  const setCatalogImage = useCallback(async (id: string, file: Blob) => {
    try {
      const dataUrl = await compressImageBlob(file);
      patchCatalog(id, { image: dataUrl });
    } catch {
      toast.error('图片处理失败，请重试或换一张图片');
    }
  }, [patchCatalog]);

  const pickImage = (kind: 'item' | 'catalog', id: string) => {
    pendingImage.current = { kind, id };
    fileInputRef.current?.click();
  };

  const applyImage = async (kind: 'item' | 'catalog', id: string, file: Blob) => {
    if (kind === 'catalog') await setCatalogImage(id, file);
    else await setItemImage(id, file);
  };

  const onFilePicked = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = pendingImage.current;
    e.target.value = '';
    pendingImage.current = null;
    if (!file || !target) return;
    await applyImage(target.kind, target.id, file);
  };

  // ============== 筛选与统计 ==============
  /**
   * 2026-12-15 归档功能：
   *   - 未归档记录 = 当前申购计划（展示在上方主表，可编辑）；
   *   - 已归档记录 = 已申购记录（展示在下方「已申购记录预览表」，只读、可按名称检索）。
   * 两者共用同一个 items 数组，靠 archivedAt 区分（备份/上传下载无需额外适配）。
   */
  const activeItems = useMemo(() => items.filter((it) => !it.archivedAt), [items]);
  const archivedItems = useMemo(
    () =>
      items
        .filter((it) => !!it.archivedAt)
        // 最近归档的排在最前面
        .sort((a, b) => String(b.archivedAt || '').localeCompare(String(a.archivedAt || ''))),
    [items],
  );

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return activeItems.filter((it) => {
      if (activeCategory && it.category !== activeCategory) return false;
      if (!kw) return true;
      return [it.name, it.spec, it.link, it.category, it.unit]
        .some((v) => String(v || '').toLowerCase().includes(kw));
    });
  }, [activeItems, activeCategory, keyword]);

  const filteredTotal = useMemo(
    () => filtered.reduce((s, it) => s + itemTotal(it), 0),
    [filtered],
  );

  // ============== 归档 / 已申购记录（2026-12-15 新增） ==============
  /**
   * 归档当前列表中展示的记录：打上 archivedAt 后从上方主表移出，
   * 迁移到下方「已申购记录预览表」，之后可按名称检索调取。
   */
  const archiveFiltered = useCallback(async () => {
    if (filtered.length === 0) {
      toast.error('当前没有可归档的申购记录');
      return;
    }
    const kw = keyword.trim();
    const scopeLabel = activeCategory ? `归属「${activeCategory}」` : '全部归属';
    const kwNote = kw ? `（搜索关键词「${kw}」）` : '';
    const ok = await confirmAction({
      title: '归档申购记录',
      description: `确定将${scopeLabel}${kwNote}下的 ${filtered.length} 项记录归档？\n\n归档后这些记录会移到下方「已申购记录预览表」，不再出现在上方申购计划中，可在下方按名称检索调取。`,
      confirmText: '归档',
    });
    if (!ok) {
      return;
    }
    const now = new Date().toISOString();
    const ids = new Set(filtered.map((it) => it.id));
    commit(
      itemsRef.current.map((it) =>
        ids.has(it.id) ? { ...it, archivedAt: now, updatedAt: now } : it,
      ),
    );
    toast.success(`已归档 ${filtered.length} 项到下方「已申购记录预览表」`);
  }, [filtered, activeCategory, keyword, commit]);

  /** 把一条已归档记录恢复到当前申购计划（清掉归档标记） */
  const restoreArchivedItem = useCallback((id: string) => {
    const now = new Date().toISOString();
    commit(
      itemsRef.current.map((it) =>
        it.id === id ? { ...it, archivedAt: '', updatedAt: now } : it,
      ),
    );
    toast.success('已恢复到上方申购计划');
  }, [commit]);

  /** 删除一条已归档记录 */
  const removeArchivedItem = useCallback(async (id: string) => {
    const target = itemsRef.current.find((it) => it.id === id);
    if (!target) return;
    const label = target.name.trim() || '未命名耗材';
    const ok = await confirmAction({
      title: '删除已申购记录',
      description: `确定从已申购记录中删除「${label}」？`,
      impact: '删除后不可恢复',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    commit(itemsRef.current.filter((it) => it.id !== id));
  }, [commit]);

  /** 已归档记录按名称（兼容规格/单位）检索 */
  const archivedFiltered = useMemo(() => {
    const kw = archivedKeyword.trim().toLowerCase();
    if (!kw) return archivedItems;
    return archivedItems.filter((it) =>
      [it.name, it.spec, it.unit].some((v) => String(v || '').toLowerCase().includes(kw)),
    );
  }, [archivedItems, archivedKeyword]);

  const archivedFilteredTotal = useMemo(
    () => archivedFiltered.reduce((s, it) => s + itemTotal(it), 0),
    [archivedFiltered],
  );

  /** 某归属申购的行数（导出对话框里展示；只统计未归档的当前计划） */
  const countOf = (category: string) =>
    category ? activeItems.filter((it) => it.category === category).length : activeItems.length;

  // ============== 导出 / 打印 ==============
  const itemsForExport = useMemo(
    () => (exportCategory ? activeItems.filter((it) => it.category === exportCategory) : activeItems),
    [activeItems, exportCategory],
  );

  const openExport = () => {
    setExportCategory(activeCategory);
    setExportOpen(true);
  };

  const doPrint = () => {
    if (itemsForExport.length === 0) {
      toast.error('没有可打印的耗材记录');
      return;
    }
    try {
      printPurchaseSheet(itemsForExport, {
        title: defaultDocTitle(exportCategory || null),
        subtitle: exportCategory
          ? `归属申购：${exportCategory}　共 ${itemsForExport.length} 项`
          : `全部归属　共 ${itemsForExport.length} 项`,
      });
      setExportOpen(false);
    } catch (err) {
      toast.error(`打印失败：${err instanceof Error ? err.message : '当前环境不支持打印'}`);
    }
  };

  const doExportExcel = async () => {
    if (itemsForExport.length === 0) {
      toast.error('没有可导出的耗材记录');
      return;
    }
    setBusy(true);
    try {
      await exportPurchaseExcel(itemsForExport, {
        title: defaultDocTitle(exportCategory || null),
        subtitle: exportCategory ? `归属申购：${exportCategory}` : '全部归属',
      });
      toast.success('已导出 Excel');
      setExportOpen(false);
    } catch (err) {
      toast.error(`导出失败：${err instanceof Error ? err.message : '未知错误'}`);
    } finally {
      setBusy(false);
    }
  };

  // ============== 归属申购管理 ==============
  const openCategoryDialog = () => {
    setCatForm([
      ...DEFAULT_PURCHASE_CATEGORIES.map((name) => ({ name, original: name, isDefault: true })),
      ...categories
        .filter((name) => !DEFAULT_PURCHASE_CATEGORIES.includes(name))
        .map((name) => ({ name, original: name, isDefault: false })),
    ]);
    setCatOpen(true);
  };

  const saveCategoryDialog = () => {
    const rows = catForm
      .map((r) => ({ ...r, name: r.name.trim() }))
      .filter((r) => r.name.length > 0);
    const seen = new Set<string>();
    const dedup: ICategoryFormRow[] = [];
    for (const r of rows) {
      if (seen.has(r.name)) continue;
      seen.add(r.name);
      dedup.push(r);
    }

    // 重命名：把条目上的旧类别名一起改过去（避免出现「孤儿归属」）
    let next = itemsRef.current;
    let relabeled = 0;
    for (const r of dedup) {
      if (r.original && r.original !== r.name) {
        next = next.map((it) => {
          if (it.category !== r.original) return it;
          relabeled += 1;
          return { ...it, category: r.name, updatedAt: new Date().toISOString() };
        });
      }
    }
    if (relabeled > 0) commit(next);

    // 物资库里的归属同步改名，避免出现「孤儿归属」
    let catNext = catalogRef.current;
    let catRelabeled = 0;
    for (const r of dedup) {
      if (r.original && r.original !== r.name) {
        catNext = catNext.map((c) => {
          if (c.category !== r.original) return c;
          catRelabeled += 1;
          return { ...c, category: r.name, updatedAt: new Date().toISOString() };
        });
      }
    }
    if (catRelabeled > 0) commitCatalog(catNext);

    const names = dedup.map((r) => r.name);
    savePurchaseCategories(names);
    setCategories(loadPurchaseCategories());
    if (activeCategory && !names.includes(activeCategory)) setActiveCategory('');
    if (exportCategory && !names.includes(exportCategory)) setExportCategory('');
    setCatOpen(false);
    toast.success(relabeled > 0 ? `已保存，${relabeled} 条记录的归属已同步更新` : '归属申购选项已保存');
  };

  // ============== 渲染 ==============
  const tabs = useMemo(
    () => [{ key: '', label: '全部' }, ...categories.map((name) => ({ key: name, label: name }))],
    [categories],
  );

  /** 物资库按归属 + 关键词筛选 */
  const catalogFiltered = useMemo(() => {
    const kw = catalogKeyword.trim().toLowerCase();
    return catalog.filter((it) => {
      if (catalogCategory && it.category !== catalogCategory) return false;
      if (!kw) return true;
      return [it.name, it.spec, it.note, it.unit, it.link, ...(it.departments || [])]
        .some((v) => String(v || '').toLowerCase().includes(kw));
    });
  }, [catalog, catalogCategory, catalogKeyword]);

  const allFilteredPicked =
    catalogFiltered.length > 0 && catalogFiltered.every((it) => catalogPicked.includes(it.id));

  return (
    <div className="flex flex-col h-full bg-background overflow-hidden">
      {/* ===== 页头 ===== */}
      <PageHeader
        title="耗材申购"
        subtitle="生产申购 / 仓库申购 / 行政申购，可自定义归属；参考图片支持截图后直接粘贴"
        icon={<ShoppingCart className="size-5" />}
        tone="brand"
        meta={<span className="hidden sm:inline">{saving ? '保存中…' : loaded ? '已保存到本地' : '加载中…'}</span>}
        secondary={(
          <>
            <Button variant="outline" size="sm" className="h-8" onClick={openCategoryDialog}>
              <Settings2 className="size-3.5 mr-1" /> 归属申购
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              onClick={() => {
                setCatalogCategory(activeCategory);
                setCatalogPicked([]);
                catalogActiveIdRef.current = '';
                setCatalogOpen(true);
              }}
            >
              <Library className="size-3.5 mr-1" /> 物资库
              {catalog.length > 0 && (
                <span className="ml-1 rounded bg-muted px-1 text-2xs tabular-nums">{catalog.length}</span>
              )}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              onClick={archiveFiltered}
              disabled={filtered.length === 0}
              title="把当前列表的申购记录归档到下方「已申购记录预览表」（可在下方按名称检索调取）"
            >
              <Archive className="size-3.5 mr-1" /> 归档
              {filtered.length > 0 && (
                <span className="ml-1 rounded bg-muted px-1 text-2xs tabular-nums">
                  {filtered.length}
                </span>
              )}
            </Button>
            <Button variant="outline" size="sm" className="h-8" onClick={openExport}>
              <Printer className="size-3.5 mr-1" /> 导出 / 打印
            </Button>
            <Button size="sm" className="h-8" onClick={addItem}>
              <PackagePlus className="size-3.5 mr-1" /> 新增耗材
            </Button>
          </>
        )}
      />

      {/* 筛选条 */}
      <div className="shrink-0 border-b border-border bg-card px-4 py-2">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1 flex-wrap">
            {tabs.map((t) => {
              const active = activeCategory === t.key;
              return (
                <button
                  key={t.key || 'all'}
                  type="button"
                  onClick={() => setActiveCategory(t.key)}
                  className={
                    'h-7 rounded-full px-2.5 text-2xs transition-colors border ' +
                    (active
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background text-muted-foreground border-border hover:bg-muted')
                  }
                >
                  {t.label}
                  <span className={active ? 'ml-1 opacity-80' : 'ml-1 text-muted-foreground/70'}>
                    {countOf(t.key)}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="relative ml-auto">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
            <Input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索名称 / 规格 / 链接"
              className="h-7 w-56 pl-7 text-xs"
            />
          </div>
        </div>
      </div>

      {/* ===== 上半区：当前申购计划表 + 下半区：已申购记录预览表（2026-12-15 归档功能） ===== */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* ===== 表格 ===== */}
      <div className="flex-1 min-h-0 overflow-auto">
        <table className="w-full min-w-[1180px] border-collapse text-xs">
          <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
            <tr className="text-2xs text-muted-foreground">
              <th className="w-[52px] px-2 py-2 font-medium text-center border-b border-border">序号</th>
              <th className="w-[180px] px-2 py-2 font-medium text-left border-b border-border">名称</th>
              <th className="w-[140px] px-2 py-2 font-medium text-left border-b border-border">规格</th>
              <th className="w-[80px] px-2 py-2 font-medium text-center border-b border-border">数量</th>
              <th className="w-[70px] px-2 py-2 font-medium text-center border-b border-border">单位</th>
              <th className="w-[90px] px-2 py-2 font-medium text-center border-b border-border">单价</th>
              <th className="w-[130px] px-2 py-2 font-medium text-center border-b border-border">参考图片</th>
              <th className="w-[90px] px-2 py-2 font-medium text-center border-b border-border">总价</th>
              <th className="w-[160px] px-2 py-2 font-medium text-left border-b border-border">备用链接</th>
              <th className="w-[110px] px-2 py-2 font-medium text-center border-b border-border">归属申购</th>
              <th className="w-[130px] px-2 py-2 font-medium text-center border-b border-border">期望到货</th>
              <th className="w-[68px] px-2 py-2 font-medium text-center border-b border-border">操作</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr>
                <td colSpan={12} className="px-4 py-16 text-center text-muted-foreground">
                  {loaded ? (
                    <div className="flex flex-col items-center gap-2">
                      <PackagePlus className="size-7 opacity-40" />
                      <span>还没有耗材记录，点右上角「新增耗材」开始录入</span>
                    </div>
                  ) : (
                    '加载中…'
                  )}
                </td>
              </tr>
            )}
            {filtered.map((item, index) => {
              const total = itemTotal(item);
              const isDefaultCat = DEFAULT_PURCHASE_CATEGORIES.includes(item.category);
              return (
                <tr key={item.id} className="group hover:bg-muted/30 align-middle">
                  <td className="px-2 py-1 text-center text-muted-foreground tabular-nums border-b border-border/60">
                    {index + 1}
                  </td>
                  <td className="px-2 py-1 border-b border-border/60">
                    <input
                      className={CELL_INPUT}
                      value={item.name}
                      placeholder="耗材名称"
                      onChange={(e) => patchItem(item.id, { name: e.target.value })}
                    />
                  </td>
                  <td className="px-2 py-1 border-b border-border/60">
                    <input
                      className={CELL_INPUT}
                      value={item.spec}
                      placeholder="规格型号"
                      onChange={(e) => patchItem(item.id, { spec: e.target.value })}
                    />
                  </td>
                  <td className="px-2 py-1 border-b border-border/60">
                    <input
                      className={CELL_INPUT_NUMBER}
                      type="number"
                      step="any"
                      min={0}
                      value={item.quantity === 0 ? '' : item.quantity}
                      placeholder="0"
                      onChange={(e) => patchItem(item.id, { quantity: Number(e.target.value) || 0 })}
                    />
                  </td>
                  <td className="px-2 py-1 border-b border-border/60">
                    <input
                      className={CELL_INPUT_CENTER}
                      value={item.unit}
                      placeholder="个"
                      onChange={(e) => patchItem(item.id, { unit: e.target.value })}
                    />
                  </td>
                  <td className="px-2 py-1 border-b border-border/60">
                    <input
                      className={CELL_INPUT_NUMBER}
                      type="number"
                      step="0.01"
                      min={0}
                      value={item.price === 0 ? '' : item.price}
                      placeholder="0.00"
                      onChange={(e) => patchItem(item.id, { price: Number(e.target.value) || 0 })}
                    />
                  </td>

                  {/* 参考图片：点击或粘贴（Ctrl+V） */}
                  <td className="px-2 py-1 border-b border-border/60">
                    <div
                      tabIndex={0}
                      className="relative h-14 rounded border border-dashed border-border flex items-center justify-center cursor-pointer outline-none focus:border-primary focus:ring-1 focus:ring-primary/40 overflow-hidden"
                      title={item.image ? '点击替换，或按 Ctrl+V 粘贴新截图' : '点击选择图片，或截图后按 Ctrl+V 粘贴'}
                      onClick={() => pickImage('item', item.id)}
                      onPaste={(e) => {
                        const file = imageFileFromClipboard(e);
                        if (!file) return;
                        e.preventDefault();
                        void setItemImage(item.id, file);
                      }}
                    >
                      {item.image ? (
                        <>
                          <img src={item.image} alt="" className="max-h-[52px] max-w-full object-contain" />
                          <button
                            type="button"
                            className="absolute left-0.5 bottom-0.5 size-4 rounded bg-black/55 text-white flex items-center justify-center opacity-0 group-hover:opacity-100"
                            title="放大查看"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreview(item.image);
                            }}
                          >
                            <Maximize2 className="size-3" />
                          </button>
                          <button
                            type="button"
                            className="absolute right-0.5 top-0.5 size-4 rounded bg-black/55 text-white flex items-center justify-center opacity-0 group-hover:opacity-100"
                            title="移除图片"
                            onClick={(e) => {
                              e.stopPropagation();
                              patchItem(item.id, { image: '' });
                            }}
                          >
                            <X className="size-3" />
                          </button>
                        </>
                      ) : (
                        <span className="flex flex-col items-center gap-0.5 text-2xs text-muted-foreground">
                          <ImagePlus className="size-4" />
                          点击 / 粘贴
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="px-2 py-1 text-center border-b border-border/60 tabular-nums font-medium">
                    {total ? formatMoney(total) : <span className="text-muted-foreground">—</span>}
                  </td>
                  <td className="px-2 py-1 border-b border-border/60">
                    <div className="flex items-center gap-1">
                      <input
                        className={CELL_INPUT}
                        value={item.link}
                        placeholder="https://"
                        onChange={(e) => patchItem(item.id, { link: e.target.value })}
                      />
                      {item.link.trim() && (
                        <button
                          type="button"
                          className="shrink-0 text-muted-foreground hover:text-primary"
                          title="打开备用链接"
                          onClick={() => window.open(item.link.trim(), '_blank')}
                        >
                          <Link2 className="size-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="px-2 py-1 border-b border-border/60">
                    <div className="relative">
                      <select
                        className="h-8 w-full rounded border border-transparent bg-transparent px-1 text-xs outline-none hover:border-border focus:border-primary appearance-none"
                        value={item.category}
                        onChange={(e) => patchItem(item.id, { category: e.target.value })}
                      >
                        {!categories.includes(item.category) && item.category && (
                          <option value={item.category}>{item.category}</option>
                        )}
                        {categories.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </div>
                    {!isDefaultCat && (
                      <span className="block text-2xs leading-tight text-muted-foreground/80 truncate">
                        {materialLabelOf(item.category)}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-1 border-b border-border/60">
                    <input
                      className={`${CELL_INPUT_CENTER} [color-scheme:light]`}
                      type="date"
                      value={item.expectedDate}
                      onChange={(e) => patchItem(item.id, { expectedDate: e.target.value })}
                    />
                  </td>
                  <td className="px-2 py-1 text-center border-b border-border/60">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-primary transition-colors"
                        title="存入物资库（下次可一键调用）"
                        onClick={() => saveItemToCatalog(item)}
                      >
                        <BookmarkPlus className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-destructive transition-colors"
                        title="删除该行"
                        onClick={() => removeItem(item.id)}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {/* 底部：新增 + 合计 */}
        <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-border bg-card/95 backdrop-blur px-4 py-2">
          <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={addItem}>
            <PackagePlus className="size-3.5 mr-1" /> 新增一行
          </Button>
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs"
              onClick={() => {
                setCatalogCategory(activeCategory);
                setCatalogPicked([]);
                catalogActiveIdRef.current = '';
                setCatalogOpen(true);
              }}
            >
              <Library className="size-3.5 mr-1" /> 从物资库调入
            </Button>
            <div className="text-xs text-muted-foreground">
              当前 {filtered.length} 项　合计金额{' '}
              <b className="text-foreground tabular-nums">￥{formatMoney(filteredTotal)}</b>
              {activeCategory && <span className="ml-2">（归属：{activeCategory}）</span>}
            </div>
          </div>
        </div>
      </div>

      {/* ===== 已申购记录预览表（2026-12-15 归档功能）===== */}
      <div
        className={
          'flex flex-col border-t border-border bg-card/40 ' +
          (archivedItems.length > 0 ? 'flex-1 min-h-0' : 'shrink-0')
        }
      >
        {/* 标题 + 名称检索 */}
        <div className="shrink-0 flex items-center gap-2 px-4 py-2 border-b border-border bg-card">
          <div className="flex items-center gap-1.5 text-xs font-medium">
            <Archive className="size-3.5 text-primary" />
            已申购记录预览表
            <span className="rounded bg-muted px-1 text-2xs text-muted-foreground tabular-nums">
              {archivedItems.length}
            </span>
          </div>
          <div className="relative ml-auto">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
            <Input
              value={archivedKeyword}
              onChange={(e) => setArchivedKeyword(e.target.value)}
              placeholder="按名称检索已申购记录"
              className="h-7 w-56 pl-7 pr-7 text-xs"
            />
            {archivedKeyword && (
              <button
                type="button"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                title="清空检索"
                onClick={() => setArchivedKeyword('')}
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
          <div className="text-2xs text-muted-foreground shrink-0">
            {archivedKeyword.trim()
              ? `匹配 ${archivedFiltered.length} 项 · 合计 ￥${formatMoney(archivedFilteredTotal)}`
              : `共 ${archivedItems.length} 项`}
          </div>
        </div>

        {archivedItems.length === 0 ? (
          <div className="px-4 py-4 text-center text-2xs text-muted-foreground">
            还没有归档的申购记录。点右上角「归档」后，当前申购计划的内容会迁移到这里，可按名称检索调取。
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-auto">
            <table className="w-full min-w-[1180px] table-fixed border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
                <tr className="text-2xs text-muted-foreground">
                  <th className="w-[48px] px-2 py-2 font-medium text-center border-b border-border">序号</th>
                  <th className="w-[170px] px-2 py-2 font-medium text-left border-b border-border">名称</th>
                  <th className="w-[130px] px-2 py-2 font-medium text-left border-b border-border">规格</th>
                  <th className="w-[70px] px-2 py-2 font-medium text-center border-b border-border">数量</th>
                  <th className="w-[56px] px-2 py-2 font-medium text-center border-b border-border">单位</th>
                  <th className="w-[84px] px-2 py-2 font-medium text-center border-b border-border">单价</th>
                  <th className="w-[96px] px-2 py-2 font-medium text-center border-b border-border">参考图片</th>
                  <th className="w-[84px] px-2 py-2 font-medium text-center border-b border-border">总价</th>
                  <th className="w-[140px] px-2 py-2 font-medium text-left border-b border-border">备用链接</th>
                  <th className="w-[90px] px-2 py-2 font-medium text-center border-b border-border">归属申购</th>
                  <th className="w-[96px] px-2 py-2 font-medium text-center border-b border-border">期望到货</th>
                  <th className="w-[108px] px-2 py-2 font-medium text-center border-b border-border">归档时间</th>
                  <th className="w-[68px] px-2 py-2 font-medium text-center border-b border-border">操作</th>
                </tr>
              </thead>
              <tbody>
                {archivedFiltered.length === 0 && (
                  <tr>
                    <td colSpan={13} className="px-4 py-10 text-center text-muted-foreground">
                      没有找到名称包含「{archivedKeyword.trim()}」的已申购记录
                    </td>
                  </tr>
                )}
                {archivedFiltered.map((item, index) => {
                  const total = itemTotal(item);
                  const archivedLabel = item.archivedAt
                    ? item.archivedAt.replace('T', ' ').slice(0, 16)
                    : '';
                  return (
                    <tr key={item.id} className="group hover:bg-muted/30 align-middle">
                      <td className="px-2 py-1.5 text-center text-muted-foreground tabular-nums border-b border-border/60">{index + 1}</td>
                      <td className="px-2 py-1.5 border-b border-border/60 font-medium break-words">{item.name || <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-2 py-1.5 border-b border-border/60 break-words">{item.spec || <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-2 py-1.5 text-center tabular-nums border-b border-border/60">{item.quantity || <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-2 py-1.5 text-center border-b border-border/60">{item.unit || <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-2 py-1.5 text-center tabular-nums border-b border-border/60">{item.price ? formatMoney(item.price) : <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-2 py-1.5 border-b border-border/60">
                        {item.image ? (
                          <div
                            className="relative h-12 rounded border border-border/60 flex items-center justify-center cursor-zoom-in overflow-hidden"
                            title="点击放大查看"
                            onClick={() => setPreview(item.image)}
                          >
                            <img src={item.image} alt="" className="max-h-[44px] max-w-full object-contain" />
                          </div>
                        ) : (
                          <span className="block text-center text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-center tabular-nums font-medium border-b border-border/60">{total ? formatMoney(total) : <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-2 py-1.5 border-b border-border/60 overflow-hidden">
                        {item.link.trim() ? (
                          <button
                            type="button"
                            className="flex w-full min-w-0 items-center gap-1 text-left text-primary hover:underline"
                            title={item.link.trim()}
                            onClick={() => window.open(item.link.trim(), '_blank')}
                          >
                            <Link2 className="size-3 shrink-0" />
                            <span className="min-w-0 flex-1 truncate">{item.link.trim()}</span>
                          </button>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-center border-b border-border/60">{item.category || <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-2 py-1.5 text-center tabular-nums border-b border-border/60">{item.expectedDate || <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-2 py-1.5 text-center text-2xs text-muted-foreground tabular-nums border-b border-border/60">{archivedLabel || '—'}</td>
                      <td className="px-2 py-1.5 text-center border-b border-border/60">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            className="text-muted-foreground hover:text-primary transition-colors"
                            title="恢复到上方申购计划"
                            onClick={() => restoreArchivedItem(item.id)}
                          >
                            <ArchiveRestore className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            className="text-muted-foreground hover:text-destructive transition-colors"
                            title="从已申购记录中删除"
                            onClick={() => removeArchivedItem(item.id)}
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      </div>

      {/* 隐藏的选图输入 */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={onFilePicked}
      />

      {/* ===== 导出 / 打印 ===== */}
      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle>导出 / 打印</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <p className="text-2xs text-muted-foreground">
              选择归属申购范围，导出 Excel 或打印 A4 横向（每行带参考图片，页脚含「制表 / 厂长审核」）。
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setExportCategory('')}
                className={
                  'rounded-md border px-3 py-2 text-left text-xs transition-colors ' +
                  (exportCategory === ''
                    ? 'border-primary bg-primary/5 text-primary'
                    : 'border-border hover:bg-muted')
                }
              >
                <div className="font-medium">全部耗材</div>
                <div className="text-2xs text-muted-foreground">{countOf('')} 项</div>
              </button>
              {categories.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => setExportCategory(name)}
                  className={
                    'rounded-md border px-3 py-2 text-left text-xs transition-colors ' +
                    (exportCategory === name
                      ? 'border-primary bg-primary/5 text-primary'
                      : 'border-border hover:bg-muted')
                  }
                >
                  <div className="font-medium">{materialLabelOf(name)}</div>
                  <div className="text-2xs text-muted-foreground">
                    {name} · {countOf(name)} 项
                  </div>
                </button>
              ))}
            </div>
            <div className="text-2xs text-muted-foreground">
              本次将处理 <b className="text-foreground">{itemsForExport.length}</b> 条记录
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setExportOpen(false)}>取消</Button>
            <Button variant="outline" onClick={doPrint} disabled={busy}>
              <Printer className="size-3.5 mr-1" /> 打印（A4 横向）
            </Button>
            <Button onClick={doExportExcel} disabled={busy}>
              <Upload className="size-3.5 mr-1" /> 导出 Excel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ===== 归属申购管理 ===== */}
      <Dialog open={catOpen} onOpenChange={setCatOpen}>
        <DialogContent className="max-w-[720px]">
          <DialogHeader>
            <DialogTitle>归属申购选项</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 py-1 max-h-[52vh] overflow-auto">
            <p className="text-2xs text-muted-foreground">
              生产申购 / 仓库申购 / 行政申购 为系统默认项（不可删除）；重命名后，已有记录会一起改到新名称。
            </p>
            {catForm.map((row, idx) => (
              <div key={`${row.original || 'new'}-${idx}`} className="flex items-center gap-2">
                <Input
                  value={row.name}
                  placeholder="如：设备申购"
                  className="h-8 text-xs"
                  onChange={(e) => {
                    const next = [...catForm];
                    next[idx] = { ...row, name: e.target.value };
                    setCatForm(next);
                  }}
                />
                {row.isDefault ? (
                  <span className="text-2xs text-muted-foreground w-14 text-center shrink-0">默认项</span>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 w-14 shrink-0 text-destructive"
                    onClick={() => setCatForm(catForm.filter((_, i) => i !== idx))}
                  >
                    删除
                  </Button>
                )}
              </div>
            ))}
            <Button
              variant="outline"
              size="sm"
              className="h-8 w-full"
              onClick={() => setCatForm([...catForm, { name: '', original: '', isDefault: false }])}
            >
              <PackagePlus className="size-3.5 mr-1" /> 新增归属项
            </Button>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCatOpen(false)}>取消</Button>
            <Button onClick={saveCategoryDialog}>
              <Check className="size-3.5 mr-1" /> 保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ===== 物资库（申购数据库）===== */}
      <Dialog open={catalogOpen} onOpenChange={setCatalogOpen}>
        <DialogContent
          className="max-w-6xl"
          onPaste={(e) => {
            /**
             * 2026-12-08 修复：物资库里直接 Ctrl+V 贴图不生效。
             *
             * 原因：原实现只在「参考图」那个小方格上监听 paste，而格子点击就打开文件选择器，
             * 实际几乎无法获得焦点；用户在名称/规格输入框里粘贴时，图片事件传不到格子。
             * 现在把监听提到整个弹窗：图片剪贴板内容 → 贴到当前聚焦行（或筛选结果唯一的那一行）。
             */
            const file = imageFileFromClipboard(e);
            if (!file) return;
            const targetId =
              catalogActiveIdRef.current || (catalogFiltered.length === 1 ? catalogFiltered[0].id : '');
            if (!targetId) return;
            e.preventDefault();
            void setCatalogImage(targetId, file);
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Library className="size-4" /> 物资库 · 常用申购清单
              <span className="text-2xs font-normal text-muted-foreground">
                {catalogSaving ? '保存中…' : '已保存'}
              </span>
            </DialogTitle>
          </DialogHeader>

          <p className="text-2xs text-muted-foreground">
            按归属预制每月都要申购的物资（名称、规格、单位、单价、默认数量、图片、参考链接、使用部门）。
            下次开单勾选后「加入申购单」，数量按默认值带出，不用重复录入。
            在任意单元格按 Ctrl+V 可把剪贴板图片贴到当前行。
          </p>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 flex-wrap">
              {[{ key: '', label: '全部' }, ...categories.map((n) => ({ key: n, label: n }))].map((t) => {
                const active = catalogCategory === t.key;
                const count = t.key ? catalog.filter((c) => c.category === t.key).length : catalog.length;
                return (
                  <button
                    key={t.key || 'all'}
                    type="button"
                    onClick={() => setCatalogCategory(t.key)}
                    className={
                      'h-7 rounded-full px-2.5 text-2xs transition-colors border ' +
                      (active
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-background text-muted-foreground border-border hover:bg-muted')
                    }
                  >
                    {t.label}
                    <span className={active ? 'ml-1 opacity-80' : 'ml-1 text-muted-foreground/70'}>{count}</span>
                  </button>
                );
              })}
            </div>
            <div className="relative ml-auto">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
              <Input
                value={catalogKeyword}
                onChange={(e) => setCatalogKeyword(e.target.value)}
                placeholder="搜索物资"
                className="h-7 w-48 pl-7 text-xs"
              />
            </div>
          </div>

          <div className="max-h-[52vh] overflow-auto rounded border border-border">
            <table className="w-full min-w-[1180px] border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
                <tr className="text-2xs text-muted-foreground">
                  <th className="w-[36px] px-1 py-2 font-medium text-center border-b border-border">
                    <input
                      type="checkbox"
                      className="size-3.5 accent-primary align-middle"
                      checked={allFilteredPicked}
                      onChange={(e) => {
                        const ids = catalogFiltered.map((it) => it.id);
                        setCatalogPicked((prev) =>
                          e.target.checked
                            ? Array.from(new Set([...prev, ...ids]))
                            : prev.filter((id) => !ids.includes(id)),
                        );
                      }}
                    />
                  </th>
                  <th className="w-[190px] px-2 py-2 font-medium text-left border-b border-border">名称</th>
                  <th className="w-[140px] px-2 py-2 font-medium text-left border-b border-border">规格</th>
                  <th className="w-[64px] px-2 py-2 font-medium text-center border-b border-border">单位</th>
                  <th className="w-[84px] px-2 py-2 font-medium text-center border-b border-border">默认数量</th>
                  <th className="w-[84px] px-2 py-2 font-medium text-center border-b border-border">单价</th>
                  <th className="w-[92px] px-2 py-2 font-medium text-center border-b border-border">参考图</th>
                  <th className="w-[160px] px-2 py-2 font-medium text-left border-b border-border">参考链接</th>
                  <th className="w-[120px] px-2 py-2 font-medium text-center border-b border-border">归属申购</th>
                  <th className="w-[150px] px-2 py-2 font-medium text-left border-b border-border">使用部门</th>
                  <th className="w-[160px] px-2 py-2 font-medium text-left border-b border-border">备注</th>
                  <th className="w-[48px] px-2 py-2 font-medium text-center border-b border-border">删</th>
                </tr>
              </thead>
              <tbody>
                {catalogFiltered.length === 0 && (
                  <tr>
                    <td colSpan={12} className="px-4 py-12 text-center text-muted-foreground">
                      <div className="flex flex-col items-center gap-2">
                        <Library className="size-7 opacity-40" />
                        <span>还没有常用物资。可在申购表里点「书签」图标存入，或在此直接新增。</span>
                      </div>
                    </td>
                  </tr>
                )}
                {catalogFiltered.map((entry) => (
                  <CatalogRow
                    key={entry.id}
                    entry={entry}
                    checked={catalogPicked.includes(entry.id)}
                    categories={categories}
                    departmentOptions={departmentOptions}
                    onTogglePicked={toggleCatalogPicked}
                    onPatch={patchCatalog}
                    onRemove={removeCatalogItem}
                    onPickImage={pickCatalogImage}
                    onSetImage={setCatalogImage}
                    onActive={setCatalogActive}
                  />
                ))}
              </tbody>
            </table>
          </div>

          <DialogFooter className="gap-2 sm:justify-between">
            <Button variant="outline" size="sm" className="h-8" onClick={addCatalogItem}>
              <PackagePlus className="size-3.5 mr-1" /> 新增物资
            </Button>
            <div className="flex items-center gap-2">
              <span className="text-2xs text-muted-foreground">
                已选 <b className="text-foreground tabular-nums">{catalogPicked.length}</b> 项
              </span>
              <Button variant="outline" onClick={() => setCatalogOpen(false)}>关闭</Button>
              <Button
                onClick={() => addPickedFromCatalog(catalogPicked)}
                disabled={catalogPicked.length === 0}
              >
                <BookmarkPlus className="size-3.5 mr-1" /> 加入申购单
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ===== 图片预览 ===== */}
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview('')}>
        <DialogContent className="max-w-[960px]">
          <DialogHeader>
            <DialogTitle>参考图片</DialogTitle>
          </DialogHeader>
          {preview && (
            <img src={preview} alt="" className="max-h-[70vh] w-full object-contain rounded" />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
