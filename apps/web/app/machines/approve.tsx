'use client'
// The pairing screen's forms: look up the code a runner printed, then type it again to connect.
import Button from '@justanarthur/modo-ui/components/actions/button'
import Field from '@justanarthur/modo-ui/components/inputs/field'
import Input from '@justanarthur/modo-ui/components/inputs/input'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Submit } from '../_ui/submit.tsx'

export function CodeForm({ initial }: { initial?: string }) {
  const router = useRouter()
  const [code, setCode] = useState(initial ?? '')
  return (
    <form
      onSubmit={event => {
        event.preventDefault()
        router.push(`/machines/pair?code=${encodeURIComponent(code.trim())}`)
      }}
      className="flex flex-wrap items-end gap-2"
    >
      <Field className="w-48">
        <Field.Label>The code your terminal shows</Field.Label>
        <Input
          variant="bordered"
          name="code"
          value={code}
          onValueChange={setCode}
          required
          placeholder="ABCD-2345"
          autoComplete="off"
          className="font-mono uppercase"
        />
      </Field>
      <Button type="submit" variant="secondary">
        Look it up
      </Button>
    </form>
  )
}

/** Connect: the code typed again, as the terminal shows it, so a link alone can't pair a machine. */
export function ConnectForm({ action }: { action: (form: FormData) => Promise<void> }) {
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <Field className="w-64">
        <Field.Label>Type the code your terminal shows</Field.Label>
        <Input variant="bordered" name="typed" required autoComplete="off" placeholder="ABCD-2345" className="font-mono uppercase" />
      </Field>
      <Submit>Connect</Submit>
    </form>
  )
}
