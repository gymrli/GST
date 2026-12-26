import { useState, useCallback, useRef, useEffect } from 'react';
import {
  Upload,
  X,
  ScanLine,
  CheckCircle2,
  AlertCircle,
  User,
  Calendar,
  IdCard as IdCardIcon,
  Edit3,
  Save,
  Search,
  Loader2,
  Info,
  Phone,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import { toast } from 'sonner';
import { recognizeIdCard, type IdCardOcrResult } from '@/services/hrmOcrService';
import { normalizePhoneCandidate } from '@/services/personBatchParser';
import { getTalentByIdCard } from '@/data/hrmService';
import type { ITalent } from '@/data/hrm';

interface IdCardOcrDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (talent: Partial<ITalent>) => void;
}

type OcrStage = 'idle' | 'uploading' | 'recognizing' | 'result' | 'duplicate';

export default function IdCardOcrDialog({
  open,
  onOpenChange,
  onSave,
}: IdCardOcrDialogProps) {
  const [stage, setStage] = useState<OcrStage>('idle');
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [ocrResult, setOcrResult] = useState<IdCardOcrResult | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [editableResult, setEditableResult] = useState(false);
  const [manualIdCard, setManualIdCard] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualAddress, setManualAddress] = useState('');
  /** 联系电话（2026-10-19：身份证上不印电话，识别不到，只能手填） */
  const [manualPhone, setManualPhone] = useState('');
  const [duplicateTalent, setDuplicateTalent] = useState<ITalent | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setStage('idle');
      setImagePreview(null);
      setImageFile(null);
      setProgress(0);
      setOcrResult(null);
      setIsDragOver(false);
      setEditableResult(false);
      setManualIdCard('');
      setManualName('');
      setManualAddress('');
      setManualPhone('');
      setDuplicateTalent(null);
    }
  }, [open]);

  const handleFile = useCallback((file: File) => {
    if (!file.type.match(/^image\/(jpeg|jpg|png)$/)) {
      toast.error('仅支持 jpg、jpeg、png 格式的图片');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error('图片大小不能超过 10MB');
      return;
    }

    setImageFile(file);
    const reader = new FileReader();
    reader.onload = (e) => {
      setImagePreview(e.target?.result as string);
    };
    reader.readAsDataURL(file);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragOver(false);
      const file = e.dataTransfer.files?.[0];
      if (file) handleFile(file);
    },
    [handleFile]
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback(() => {
    setIsDragOver(false);
  }, []);

  const handleSelectFile = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) handleFile(file);
      e.target.value = '';
    },
    [handleFile]
  );

  const handleRemoveImage = useCallback(() => {
    setImagePreview(null);
    setImageFile(null);
    setOcrResult(null);
    setStage('idle');
    setProgress(0);
    setEditableResult(false);
    setManualIdCard('');
    setManualName('');
    setManualAddress('');
    setManualPhone('');
    setDuplicateTalent(null);
  }, []);

  const handleRecognize = useCallback(async () => {
    if (!imageFile && !imagePreview) {
      toast.error('请先上传身份证照片');
      return;
    }

    setStage('recognizing');
    setProgress(0);
    setOcrResult(null);
    setEditableResult(false);
    setManualIdCard('');
    setManualName('');
    setManualAddress('');
    setDuplicateTalent(null);

    try {
      const result = await recognizeIdCard(imageFile || imagePreview!, (p) => {
        setProgress(p);
      });

      setOcrResult(result);
      setManualName(result.name || '');
      setManualAddress(result.address || '');

      if (result.idCard && result.isValid) {
        const existing = getTalentByIdCard(result.idCard);
        if (existing) {
          setDuplicateTalent(existing);
          setStage('duplicate');
          return;
        }
      }

      setStage('result');
    } catch (err) {
      setOcrResult({
        idCard: '',
        name: null,
        address: null,
        isValid: false,
        gender: null,
        age: null,
        rawText: '',
        error: err instanceof Error ? err.message : '识别失败，请重试',
      });
      setStage('result');
    }
  }, [imageFile, imagePreview]);

  const handleEditResult = useCallback(() => {
    setEditableResult(true);
    setManualIdCard(ocrResult?.idCard || '');
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [ocrResult]);

  const handleSaveResult = useCallback(() => {
    const finalIdCard = manualIdCard || ocrResult?.idCard || '';
    if (!finalIdCard) {
      toast.error('身份证号码不能为空');
      return;
    }

    /**
     * 电话校验（2026-10-20）：支持直接粘贴外部写法
     * 15025751826 / 150-2575-1826 / 150 2575 1826 / +86 15025751826 / 0086-15025751826
     * 统一由 normalizePhoneCandidate 归一成 11 位手机号；填了却识别不出手机号才报错。
     */
    const rawPhone = manualPhone.trim();
    const phone = normalizePhoneCandidate(rawPhone);
    if (rawPhone && !phone) {
      toast.error('联系电话格式不正确，应为 11 位手机号');
      return;
    }

    const gender = ocrResult?.gender || null;
    const age = ocrResult?.age || null;

    /**
     * 2026-10-19：身份证上不印电话号码，OCR 永远识别不出来，
     * 这里补一个手填入口；同时把 undefined/null 收干净，
     * 避免浅铺到表单时把受控输入变成非受控（旧写法会让姓名/性别变 null）。
     */
    onSave({
      idCard: finalIdCard,
      name: manualName.trim() || ocrResult?.name || '',
      gender: (gender || '男') as '男' | '女',
      age: age || 18,
      address: manualAddress.trim() || ocrResult?.address || '',
      phone: phone || '',
    });

    toast.success('识别信息已填入登记表单');
    onOpenChange(false);
  }, [manualIdCard, manualPhone, manualAddress, manualName, ocrResult, onSave, onOpenChange]);

  const handleAddAnyway = useCallback(() => {
    onSave({
      idCard: duplicateTalent!.idCard,
      gender: duplicateTalent!.gender,
      age: duplicateTalent!.age,
      name: duplicateTalent!.name || '',
      phone: duplicateTalent!.phone || '',
      address: duplicateTalent!.address || '',
    });
    toast.info('已保留原登记信息');
    onOpenChange(false);
  }, [duplicateTalent, onSave, onOpenChange]);

  const handleCancel = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  const renderUploadArea = () => (
    <div
      className={
        'relative flex flex-col items-center justify-center w-full rounded-lg border-2 border-dashed transition-colors cursor-pointer ' +
        (isDragOver
          ? 'border-primary bg-primary/5'
          : 'border-muted-foreground/25 hover:border-primary/50 hover:bg-muted/30')
      }
      style={{ minHeight: imagePreview ? 'auto' : '200px' }}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onClick={handleSelectFile}
    >
      {imagePreview ? (
        <div className="relative w-full p-4">
          <div className="flex items-start gap-4">
            <img
              src={imagePreview}
              alt="身份证预览"
              className="w-40 h-auto rounded-md border shadow-sm object-contain"
            />
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-2">
                <Badge variant="secondary">
                  {imageFile?.name || '已上传图片'}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                图片已就绪，点击"开始识别"进行 OCR 识别
              </p>
              <div className="mt-3 flex gap-2">
                <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); handleSelectFile(); }}>
                  更换图片
                </Button>
                <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); handleRemoveImage(); }}>
                  移除
                </Button>
              </div>
            </div>
          </div>
          <button
            className="absolute top-2 right-2 p-1 rounded-full bg-background/80 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
            onClick={(e) => { e.stopPropagation(); handleRemoveImage(); }}
          >
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center py-10 px-6 text-center">
          <Upload className="size-10 text-muted-foreground mb-3" />
          <p className="text-sm font-medium text-foreground mb-1">
            点击或拖拽身份证正面照片到此处
          </p>
          <p className="text-xs text-muted-foreground">
            支持 jpg、jpeg、png 格式，最大 10MB
          </p>
          <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground bg-muted/50 px-3 py-1.5 rounded-full">
            <Info className="size-3" />
            <span>建议使用清晰的身份证正面照片，避免反光和模糊</span>
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/jpg,image/png"
        className="hidden"
        onChange={handleFileChange}
      />
    </div>
  );

  const renderRecognizing = () => (
    <div className="py-8">
      <Loader2 className="size-12 mx-auto text-primary animate-spin mb-4" />
      <h3 className="text-center text-sm font-medium mb-2">正在识别身份证信息...</h3>
      <p className="text-center text-xs text-muted-foreground mb-4">
        首次识别可能需要几秒加载语言包
      </p>
      <div className="w-full max-w-xs mx-auto">
        <Progress value={progress} />
        <p className="text-center text-xs text-muted-foreground mt-2">{progress}%</p>
      </div>
    </div>
  );

  const renderResult = () => {
    if (!ocrResult) return null;

    if (ocrResult.error && !ocrResult.idCard) {
      return (
        <div className="py-6">
          <div className="flex flex-col items-center text-center">
            <AlertCircle className="size-12 text-destructive mb-3" />
            <h3 className="text-sm font-medium text-foreground mb-1">识别失败</h3>
            <p className="text-xs text-muted-foreground mb-4">{ocrResult.error}</p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={handleRemoveImage}>
                重新上传
              </Button>
              <Button onClick={handleRecognize}>
                重试识别
              </Button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="py-4">
        {ocrResult.isValid ? (
          <div className="flex items-center gap-2 mb-4 text-success">
            <CheckCircle2 className="size-4" />
            <span className="text-sm font-medium">身份证号码校验通过</span>
          </div>
        ) : (
          <div className="flex items-center gap-2 mb-4 text-warning">
            <AlertCircle className="size-4" />
            <span className="text-sm font-medium">
              {ocrResult.error || '身份证号码校验位不正确，请手动核对'}
            </span>
          </div>
        )}

        <div className="space-y-3">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground flex items-center gap-1.5">
              <User className="size-3.5" />
              姓名
            </Label>
            <Input
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              placeholder="未识别到姓名，可手动填写"
              maxLength={20}
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground flex items-center gap-1.5">
              <IdCardIcon className="size-3.5" />
              身份证号码
            </Label>
            {editableResult ? (
              <Input
                ref={inputRef}
                value={manualIdCard}
                onChange={(e) => setManualIdCard(e.target.value)}
                maxLength={18}
                className="font-mono"
              />
            ) : (
              <div className="flex items-center gap-2">
                <code className="flex-1 text-sm font-mono bg-muted px-3 py-2 rounded border">
                  {ocrResult.idCard}
                </code>
                <Button
                  size="icon"
                  variant="ghost"
                  className="shrink-0"
                  onClick={handleEditResult}
                  title="手动修改"
                >
                  <Edit3 className="size-4" />
                </Button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground flex items-center gap-1.5">
                <User className="size-3.5" />
                性别
              </Label>
              <div className="text-sm font-medium bg-muted px-3 py-2 rounded">
                {ocrResult.gender || '-'}
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground flex items-center gap-1.5">
                <Calendar className="size-3.5" />
                年龄
              </Label>
              <div className="text-sm font-medium bg-muted px-3 py-2 rounded">
                {ocrResult.age ?? '-'} 岁
              </div>
            </div>
          </div>

          {/* 2026-10-19：身份证上不印电话，OCR 识别不出来，这里给一个手填入口 */}
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground flex items-center gap-1.5">
              <Phone className="size-3.5" />
              联系电话 <span className="text-destructive">*</span>
            </Label>
            <Input
              value={manualPhone}
              // 保留粘贴原样（允许 +86 / 连字符 / 空格），保存时统一归一成 11 位
              onChange={(e) => setManualPhone(e.target.value)}
              placeholder="身份证上无电话，请填写手机号（可直接粘贴 150-2575-1826 / +86… 等写法）"
              maxLength={20}
              inputMode="tel"
              className="font-mono"
            />
            {manualPhone && !/^1\d{10}$/.test(manualPhone) && (
              <p className="text-2xs text-warning">手机号应为 1 开头的 11 位数字</p>
            )}
          </div>

          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground flex items-center gap-1.5">
              <Info className="size-3.5" />
              住址
            </Label>
            <Input
              value={manualAddress}
              onChange={(e) => setManualAddress(e.target.value)}
              placeholder="未识别到住址，可手动填写"
              maxLength={60}
            />
          </div>

          {ocrResult.rawText && (
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground flex items-center gap-1.5">
                <Search className="size-3.5" />
                原始识别文本
              </Label>
              <div className="text-xs text-muted-foreground bg-muted/50 px-3 py-2 rounded border max-h-24 overflow-y-auto whitespace-pre-wrap">
                {ocrResult.rawText}
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="mt-6">
          <Button variant="outline" onClick={handleRemoveImage}>
            重新识别
          </Button>
          <Button onClick={handleSaveResult}>
            <Save className="size-4 mr-1" />
            保存到人才库
          </Button>
        </DialogFooter>
      </div>
    );
  };

  const renderDuplicate = () => (
    <div className="py-4">
      <div className="flex items-center gap-2 mb-3 text-warning">
        <AlertCircle className="size-5" />
        <span className="text-sm font-medium">该人员已登记</span>
      </div>

      <div className="bg-muted/50 rounded-lg p-4 border mb-4">
        <h4 className="text-sm font-medium mb-3">已有信息</h4>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <span className="text-muted-foreground text-xs">姓名：</span>
            <span className="font-medium">{duplicateTalent?.name || '-'}</span>
          </div>
          <div>
            <span className="text-muted-foreground text-xs">性别：</span>
            <span>{duplicateTalent?.gender || '-'}</span>
          </div>
          <div>
            <span className="text-muted-foreground text-xs">联系电话：</span>
            <span className="font-mono">{duplicateTalent?.phone || '-'}</span>
          </div>
          <div>
            <span className="text-muted-foreground text-xs">身份证：</span>
            <span className="font-mono">{duplicateTalent?.idCard || '-'}</span>
          </div>
          <div>
            <span className="text-muted-foreground text-xs">登记日期：</span>
            <span>{duplicateTalent?.registerDate || '-'}</span>
          </div>
          <div>
            <span className="text-muted-foreground text-xs">状态：</span>
            <span>{duplicateTalent?.resignStatus || '-'}</span>
          </div>
        </div>
      </div>

      <p className="text-xs text-muted-foreground mb-4">
        该身份证号码已存在于人才库中。你可以选择保留原登记信息或取消操作。
      </p>

      <DialogFooter>
        <Button variant="outline" onClick={handleCancel}>
          取消
        </Button>
        <Button onClick={handleAddAnyway}>
          保留原登记
        </Button>
      </DialogFooter>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[720px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScanLine className="size-5" />
            身份证 OCR 识别
          </DialogTitle>
          <DialogDescription>
            上传身份证正面照片，自动识别姓名、性别、住址和身份证号码
          </DialogDescription>
        </DialogHeader>

        {(stage === 'idle' || stage === 'recognizing') && (
          <>
            {renderUploadArea()}
            {stage === 'recognizing' && renderRecognizing()}
            {stage === 'idle' && imagePreview && (
              <div className="flex justify-end mt-4">
                <Button onClick={handleRecognize}>
                  <ScanLine className="size-4 mr-1" />
                  开始识别
                </Button>
              </div>
            )}
          </>
        )}

        {stage === 'result' && renderResult()}
        {stage === 'duplicate' && renderDuplicate()}
      </DialogContent>
    </Dialog>
  );
}