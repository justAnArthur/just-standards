// The sample pages' pictures, drawn flat so a mock looks like a finished site, not a wireframe. Decorative: the
// picture block names what it shows (or fails to) in its own label.

export type ArtKind = 'house' | 'invoice'

export function Art({ kind }: { kind: ArtKind }) {
  if (kind === 'house')
    return (
      <svg viewBox="0 0 320 150" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <rect width="320" height="150" fill="#d8c4a2" />
        <circle cx="252" cy="44" r="18" fill="#e8b46a" />
        <rect y="104" width="320" height="46" fill="#7f9496" />
        <rect y="98" width="320" height="8" fill="#5e4e3c" />
        <polygon points="96,58 168,30 240,58" fill="#2a231c" />
        <rect x="104" y="58" width="128" height="42" fill="#3d3229" />
        <rect x="118" y="68" width="26" height="18" fill="#f0cf86" />
        <rect x="154" y="68" width="26" height="18" fill="#f0cf86" />
        <rect x="192" y="68" width="26" height="32" fill="#1f1914" />
        <rect x="104" y="112" width="128" height="3" fill="#a7b6b5" />
        <rect x="128" y="122" width="80" height="3" fill="#a7b6b5" />
      </svg>
    )
  return (
    <svg viewBox="0 0 320 150" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="320" height="150" fill="#e9dfcd" />
      <rect x="40" y="18" width="240" height="132" rx="8" fill="#fffdf8" />
      <rect x="58" y="34" width="70" height="8" rx="2" fill="#1b1915" />
      <rect x="220" y="34" width="42" height="8" rx="2" fill="#c9bba4" />
      <rect x="58" y="58" width="204" height="1.5" fill="#d9cfbf" />
      <rect x="58" y="68" width="110" height="6" rx="2" fill="#c9bba4" />
      <rect x="232" y="68" width="30" height="6" rx="2" fill="#c9bba4" />
      <rect x="58" y="84" width="90" height="6" rx="2" fill="#c9bba4" />
      <rect x="232" y="84" width="30" height="6" rx="2" fill="#c9bba4" />
      <rect x="58" y="100" width="204" height="1.5" fill="#d9cfbf" />
      <rect x="196" y="110" width="66" height="9" rx="2" fill="#6b4a33" />
    </svg>
  )
}

/** What a browser shows for an image that never loaded: an empty frame and its broken-file sign. */
export function BrokenPicture() {
  return (
    <svg className="lv-broken" viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
      <path
        d="M8 6h18l6 6v8l-5 3-4-4-5 5-4-3-6 4V6z M8 26l6-4 4 3 5-5 4 4 5-3v13H8z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  )
}
