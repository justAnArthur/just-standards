'use client'
// The pairing screen's form: the code a runner printed, then Connect or Deny.
import Button from '@justanarthur/modo-ui/components/actions/button'
import Field from '@justanarthur/modo-ui/components/inputs/field'
import Input from '@justanarthur/modo-ui/components/inputs/input'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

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
