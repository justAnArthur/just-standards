'use client'
// A link drawn as a Button, for a call to action that goes somewhere (GitHub, another page) rather than submits.
import Button from '@justanarthur/modo-ui/components/actions/button'
import { type IconName, useIcon } from '@justanarthur/modo-ui/lib/icon-context'
import Link from 'next/link'
import type { ComponentProps, ReactNode } from 'react'

interface LinkButtonProps extends Pick<ComponentProps<typeof Button>, 'variant' | 'size' | 'className'> {
  href: string
  /** Leaves the app (GitHub): a plain anchor rather than a client-side move. */
  external?: boolean
  leadingIcon?: IconName
  trailingIcon?: IconName
  children: ReactNode
}

export function LinkButton({ href, external, leadingIcon, trailingIcon, children, ...props }: LinkButtonProps) {
  const Leading = useIcon(leadingIcon ?? 'dot')
  const Trailing = useIcon(trailingIcon ?? 'dot')
  return (
    <Button
      {...props}
      leadingIcon={leadingIcon && Leading}
      trailingIcon={trailingIcon && Trailing}
      render={external ? <a href={href} /> : <Link href={href} />}
    >
      {children}
    </Button>
  )
}
