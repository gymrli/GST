"use client"

import * as React from "react"
import * as LabelPrimitive from "@radix-ui/react-label"

import { cn } from "@/lib/utils"

/**
 * Label（2026-11-06 重写）
 *
 * 背景：业务表单普遍写成 `<Label>姓名</Label><Input />`（不传 htmlFor）。
 * 之前的实现在运行时给「父容器内唯一的控件」补 id 并写 htmlFor，结果引出了两类
 * DevTools 问题，比原问题更严重：
 *   1) `Incorrect use of <label for=FORM_ELEMENT>`：控件被 React 重渲染替换、
 *      或是 Radix Checkbox 这类「id 挂在 button 上」的结构，htmlFor 指向的 id
 *      最终不是可关联表单元素 → 报错；
 *   2) `No label associated with a form field`：容器的「控件」其实是 Select 触发器
 *      button / 日期按钮等非 labelable 元素 → 无从关联。
 *
 * 现在的规则简单可靠：
 *   - **不传 htmlFor**：渲染 `<span>`。视觉与原来完全一致（同样是 flex 行内块、
 *     同样的间距与禁用态样式），但没有 `<label>` 语义 → 浏览器不再做关联检查，
 *     两类告警同时消失；
 *   - **传了 htmlFor**：渲染真正的 `<label htmlFor>`，且由调用方保证目标 id 存在
 *     （<FormField> 的 FormLabel 走的就是这条路，关联正确）。
 *
 * 需要无障碍语义的场景请显式传 htmlFor（并确保目标控件有对应 id）。
 */
const LABEL_BASE_CLASS =
  "flex items-center gap-2 text-sm leading-none font-normal select-none group-data-[disabled=true]:cursor-not-allowed group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50"

function Label({
  className,
  htmlFor,
  ref,
  ...props
}: React.ComponentProps<typeof LabelPrimitive.Root>) {
  const cls = cn(LABEL_BASE_CLASS, className)

  // 无 htmlFor → 纯展示用 span（不产生任何 label 关联检查）
  if (!htmlFor) {
    return (
      <span
        ref={ref as React.Ref<HTMLSpanElement>}
        data-slot="label"
        className={cls}
        {...(props as React.HTMLAttributes<HTMLSpanElement>)}
      />
    )
  }

  return (
    <LabelPrimitive.Root
      ref={ref}
      htmlFor={htmlFor}
      data-slot="label"
      className={cls}
      {...props}
    />
  )
}

export { Label }
