'use client'
// A form's submit button that spins while its server action runs.
import Button from '@justanarthur/modo-ui/components/actions/button'
import type { ComponentProps } from 'react'
import { useFormStatus } from 'react-dom'

export function Submit({ children, disabled, ...props }: Omit<ComponentProps<typeof Button>, 'type' | 'loading'>) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" loading={pending} disabled={disabled} {...props}>
      {children}
    </Button>
  )
}
