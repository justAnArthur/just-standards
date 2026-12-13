// The share card of the public pages: the mark and the claim, in the site's forest tokens (DESIGN.md §3). Rendered at
// build time by next/og.
import { ImageResponse } from 'next/og'

export const alt = 'just-standards: check any website against one standard'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

// the light theme's tokens (base.css): an image can't read CSS variables
const BG = '#f5f7f4'
const INK = '#0f1a12'
const INK_3 = '#5a685c'
const MET = '#067647'
const NOT_MET = '#d4380d'

export default function OpengraphImage() {
  const square = (color: string) => <div style={{ width: 44, height: 44, background: color }} />
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: 80,
        background: BG,
        color: INK,
      }}
    >
      <div style={{ display: 'flex', gap: 8 }}>
        {square(INK)}
        {square(INK)}
        {square(MET)}
        {square(NOT_MET)}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
        <div style={{ fontSize: 84, lineHeight: 1, letterSpacing: -2 }}>Check any website against one standard.</div>
        <div style={{ fontSize: 34, color: INK_3 }}>Law, search, speed, safety, usability and trust, with the evidence for every finding.</div>
      </div>
    </div>,
    size,
  )
}
