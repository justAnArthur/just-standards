'use client'
// The landing's sign-in: a form posting the GitHub sign-in action, its button saying so while it runs.
import { useFormStatus } from 'react-dom'
import { signInWithGithub } from '../actions.ts'

function Button({ label, disabled, quiet }: { label: string; disabled: boolean; quiet?: boolean }) {
  const { pending } = useFormStatus()
  return (
    <button type="submit" className={quiet ? 'ls-button ls-button-quiet' : 'ls-button'} disabled={disabled || pending} aria-busy={pending}>
      {pending ? 'Opening GitHub…' : label}
    </button>
  )
}

export function SignInButton({ label = 'Sign in with GitHub', disabled = false, quiet }: { label?: string; disabled?: boolean; quiet?: boolean }) {
  return (
    <form action={signInWithGithub}>
      <Button label={label} disabled={disabled} quiet={quiet} />
    </form>
  )
}
