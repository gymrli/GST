import * as React from "react"

import { cn } from "@/lib/utils"

function Textarea({ className, id, name, autoComplete, ...props }: React.ComponentProps<"textarea">) {
  // 同 Input：补齐 id 并关闭自动填充，避免浏览器弹出「保存的信息」与 DevTools 缺 id/name 警告
  const autoId = React.useId()

  return (
    <textarea
      id={id ?? autoId}
      name={name}
      autoComplete={autoComplete ?? "off"}
      data-form-type="other"
      data-slot="textarea"
      className={cn(
        "border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/20 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:bg-input/30 flex field-sizing-content min-h-16 w-full rounded-md border bg-transparent px-3 py-2 text-base transition-[color,box-shadow] outline-none focus-visible:ring-[3px] enabled:hover:border-primary disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
