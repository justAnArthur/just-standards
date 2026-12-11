// Standard titles mark code with backticks (`any`); on the page those spans are set as code.
export function CodeText({ text }: { text: string }) {
  return <>{text.split('`').map((part, at) => (at % 2 ? <code key={at}>{part}</code> : part))}</>
}
