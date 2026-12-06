'use client'
// A form's server action without React's form reset: the submit goes through a transition, so a refused value stays
// in its field and controlled checkboxes keep what they show. `saved` clears as soon as the form changes again.
import { type FormEvent, startTransition, useActionState, useState } from 'react'
import type { FormResult } from '../actions.ts'

/** One empty result for every render, so comparing results tells a new one. */
const NONE: FormResult = {}

export type FormAction = (previous: FormResult, form: FormData) => Promise<FormResult>

export function useAction(action: FormAction) {
  const [result, dispatch, pending] = useActionState(action, {})
  const [shown, setShown] = useState(0)
  const [seen, setSeen] = useState(result)
  // A new result is shown until the form changes.
  if (seen !== result) {
    setSeen(result)
    setShown(1)
  }
  return {
    result: shown ? result : NONE,
    pending,
    onSubmit: (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter)
      startTransition(() => dispatch(form))
    },
    /** Call on any edit: an old "Saved." or refusal no longer describes the form. */
    touched: () => setShown(0),
  }
}
