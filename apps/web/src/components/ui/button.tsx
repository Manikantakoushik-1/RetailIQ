import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'
// Owned, shadcn-compatible primitive; native button semantics.
export function Button({
  className,
  variant = 'primary',
  type = 'button',
  ...props
}: ComponentProps<'button'> & { variant?: 'primary' | 'outline' | 'ghost' }) {
  return <button type={type} className={cn('button', `button-${variant}`, className)} {...props} />
}
