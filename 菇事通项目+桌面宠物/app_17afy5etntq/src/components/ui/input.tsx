import * as React from "react"

import { cn } from "@/lib/utils"

function Input({ className, type, id, name, autoComplete, ...props }: React.ComponentProps<"input">) {
  // 2026-11-05：浏览器会把没有 id/name 的输入框当成可自动填充字段，
  // 聚焦时弹出「保存的信息」浮层（遮住姓名联想），DevTools 也会警告缺 id/name。
  // 这里默认补一个稳定唯一 id 并关闭自动填充；显式传入的 id/name/autoComplete 优先。
  const autoId = React.useId()
  const isPassword = type === "password"

  return (
    <input
      id={id ?? autoId}
      name={name}
      type={type}
      autoComplete={autoComplete ?? (isPassword ? "current-password" : "off")}
      data-form-type="other"
      data-slot="input"
      className={cn(
        "file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground dark:bg-input/30 border-input h-9 w-full min-w-0 rounded-md border bg-transparent px-3 py-1 text-base transition-[color,box-shadow] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        "enabled:hover:border-ring focus-visible:border-ring focus-visible:ring-ring/20 focus-visible:ring-[3px]",
        "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
        className
      )}
      {...props}
    />
  )
}

export { Input }
