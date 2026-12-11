'use client'
// Sign in from the nav: a form posting the GitHub sign-in action, saying so while it runs.
import { useFormStatus } from 'react-dom'
import { signInWithGithub } from '../actions.ts'

function Button({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus()
  return (
    <button type="submit" className="lv-signin" disabled={disabled || pending} aria-busy={pending}>
      {pending ? 'Opening GitHub…' : 'Sign in'}
    </button>
  )
}

export function SignIn({ disabled }: { disabled: boolean }) {
  return (
    <form action={signInWithGithub}>
      <Button disabled={disabled} />
    </form>
  )
}
