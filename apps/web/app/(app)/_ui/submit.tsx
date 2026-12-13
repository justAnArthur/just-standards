'use client'
// A form's submit button that spins while its server action runs.
import Button from '@justanarthur/modo-ui/components/actions/button'
import type { ComponentProps } from 'react'
import { useFormStatus } from 'react-dom'

/** `pending` for a form submitted through useAction, which the form's own status doesn't see. */
export function Submit({ children, disabled, pending: own, ...props }: Omit<ComponentProps<typeof Button>, 'type' | 'loading'> & { pending?: boolean }) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" loading={pending || own} disabled={disabled} {...props}>
      {children}
    </Button>
  )
}
