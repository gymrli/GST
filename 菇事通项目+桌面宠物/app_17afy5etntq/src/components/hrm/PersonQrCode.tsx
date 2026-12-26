/**
 * 人员登记二维码（2026-10-18 重写）
 *
 * 需求（0.3.31 四-2）：
 *  - 二维码内容固定为「壹朵蘑菇入职登记表」手机端填写地址，不再把当前表单内容编码成纯文本
 *    （旧实现扫码后只能看到姓名/电话文本，微信无法填写）；
 *  - 二维码中间叠加公司系统 logo，容错等级 H（30%）保证可扫；
 *  - 支持保存/下载二维码图片，任何未登录人员均可微信扫码填写。
 *
 * 填写页：public/register.html（构建后为 <站点>/register.html），提交到 POST /api/public/register。
 */

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Button } from '@/components/ui/button';
import { QrCode, Download } from 'lucide-react';
import { toast } from 'sonner';

interface PersonQrCodeProps {
  /** 可选：自定义登记页地址（默认自动推导） */
  url?: string;
  size?: number;
}

/** 公网登记页（桌面端/微信扫码的兜底地址） */
const PUBLIC_REGISTER_URL = 'https://liyuancan.cn/mogu/register.html';

/**
 * 推导登记页地址：
 *  - 网页端（http/https）：与当前应用同目录的 register.html（局域网/公网均可用）；
 *  - 桌面端（file://）：使用公网域名，保证微信可访问。
 */
function resolveRegisterUrl(): string {
  if (typeof window === 'undefined') return PUBLIC_REGISTER_URL;
  const isElectron = !!(window as any).electronAPI?.isElectron;
  if (isElectron) return PUBLIC_REGISTER_URL;
  const { protocol, href } = window.location;
  if (protocol === 'http:' || protocol === 'https:') {
    try {
      return new URL('register.html', href).toString();
    } catch {
      /* 解析失败，回退公网 */
    }
  }
  return PUBLIC_REGISTER_URL;
}

/** 在二维码中心绘制 logo（白底圆角，避免干扰识别） */
function drawLogo(canvas: HTMLCanvasElement, logo: HTMLImageElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const logoSize = Math.round(w * 0.22);
  const pad = Math.round(logoSize * 0.12);
  const box = logoSize + pad * 2;
  const x = (w - box) / 2;
  const y = (w - box) / 2;

  ctx.save();
  ctx.fillStyle = '#ffffff';
  const r = Math.round(box * 0.18);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + box, y, x + box, y + box, r);
  ctx.arcTo(x + box, y + box, x, y + box, r);
  ctx.arcTo(x, y + box, x, y, r);
  ctx.arcTo(x, y, x + box, y, r);
  ctx.closePath();
  ctx.fill();
  ctx.drawImage(logo, x + pad, y + pad, logoSize, logoSize);
  ctx.restore();
}

export default function PersonQrCode({ url, size = 104 }: PersonQrCodeProps) {
  const [dataUrl, setDataUrl] = useState<string>('');
  const targetUrl = url || resolveRegisterUrl();

  useEffect(() => {
    let active = true;
    const canvas = document.createElement('canvas');

    QRCode.toCanvas(canvas, targetUrl, {
      width: size * 4,
      margin: 1,
      errorCorrectionLevel: 'H',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then(() => {
        const logo = new Image();
        logo.onload = () => {
          if (!active) return;
          drawLogo(canvas, logo);
          setDataUrl(canvas.toDataURL('image/png'));
        };
        logo.onerror = () => {
          if (!active) return;
          setDataUrl(canvas.toDataURL('image/png'));
        };
        // public/icon.png（构建后位于站点根目录，桌面端与网页端均可加载）
        logo.src = './icon.png';
      })
      .catch(() => {
        if (active) setDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [targetUrl, size]);

  const handleDownload = () => {
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `壹朵蘑菇入职登记表_二维码_${new Date().toISOString().slice(0, 10)}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast.success('二维码已保存，可直接打印或分享');
  };

  if (!dataUrl) {
    return (
      <div
        className="flex items-center justify-center rounded border border-dashed border-border text-muted-foreground"
        style={{ width: size, height: size }}
        title="二维码生成中"
      >
        <QrCode className="size-5" />
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-1">
      <img
        src={dataUrl}
        alt="壹朵蘑菇入职登记表二维码"
        width={size}
        height={size}
        className="rounded border border-border bg-card"
        title="微信扫码填写「壹朵蘑菇入职登记表」"
      />
      <Button
        variant="ghost"
        size="sm"
        className="h-6 text-2xs gap-1"
        onClick={handleDownload}
        title="保存二维码图片"
      >
        <Download className="size-3" /> 保存二维码
      </Button>
    </div>
  );
}
