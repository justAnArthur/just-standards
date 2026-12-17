// The DOM as code handed to `page.evaluate` sees it. That code runs in the browser, but it is type-checked here, where
// the DOM lib can't be loaded: it would replace Bun's own ReadableStream, fetch and Response types for the whole
// project. So this declares the slice of the DOM that in-page check code uses, without `any`. Add a member here when
// in-page code needs one.

export interface DomRect {
  top: number
  left: number
  right: number
  bottom: number
  width: number
  height: number
}

/** A computed style: every CSS property is a string. */
export type DomStyle = Readonly<Record<string, string>>

export interface DomNode {
  nodeType: number
  parentNode: DomNode | null
  textContent: string | null
}

export interface DomList<T> extends Iterable<T> {
  readonly length: number
  [index: number]: T | undefined
}

export interface DomElement extends DomNode {
  id: string
  tagName: string
  className: string | { baseVal: string }
  innerText: string
  tabIndex: number
  disabled?: boolean
  shadowRoot: DomRoot | null
  parentElement: DomElement | null
  firstElementChild: DomElement | null
  nextElementSibling: DomElement | null
  /** on a link: its address, resolved */
  href?: string
  closest(selector: string): DomElement | null
  matches(selector: string): boolean
  querySelector(selector: string): DomElement | null
  querySelectorAll(selector: string): DomList<DomElement>
  getAttribute(name: string): string | null
  setAttribute(name: string, value: string): void
  hasAttribute(name: string): boolean
  getBoundingClientRect(): DomRect
  checkVisibility?(options?: { checkOpacity?: boolean; checkVisibilityCSS?: boolean }): boolean
  focus(): void
  blur?(): void
  remove(): void
  prepend(...nodes: DomElement[]): void
  /** the document, or the shadow root holding the element, whose `host` is the element it is attached to */
  getRootNode(): DomNode & { host?: DomElement }
}

/** An input, select, textarea or button: what a label or a placeholder can name. */
export interface DomField extends DomElement {
  value?: string
  name?: string
  placeholder?: string
  labels?: DomList<DomElement> | null
}

export interface DomImage extends DomElement {
  complete: boolean
  naturalWidth: number
  naturalHeight: number
  currentSrc: string
  src: string
}

export interface DomVideo extends DomElement {
  paused: boolean
  currentTime: number
  controls: boolean
}

export interface DomAnimation {
  id: string
  playState: string
  /** CSSAnimation's name, CSSTransition's property; undefined on a script animation */
  animationName?: string
  transitionProperty?: string
  effect: { target: DomElement | null; getComputedTiming(): { activeDuration: number | string } } | null
}

/** A document or a shadow root: both can be searched and both have a focused element. */
export interface DomRoot {
  activeElement: DomElement | null
  querySelector(selector: string): DomElement | null
  querySelectorAll(selector: string): DomList<DomElement>
}

export interface DomDocument extends DomRoot {
  body: DomElement
  documentElement: DomElement & { scrollHeight: number }
  images: DomList<DomImage>
  adoptedStyleSheets: unknown[]
  /** the document's stylesheets; reading `cssRules` of another origin's throws */
  styleSheets: DomList<DomStyleSheet>
  /** every font face the document knows, loaded or not */
  fonts: Iterable<DomFontFace>
  createElement(tag: string): DomElement
  getElementById(id: string): DomElement | null
  getAnimations(): DomAnimation[]
  querySelectorAll(selector: 'video'): DomList<DomVideo>
  querySelectorAll(selector: string): DomList<DomElement>
}

export interface DomStyleSheet {
  readonly cssRules: DomList<DomCssRule>
  replaceSync(css: string): void
}

/** A CSS rule; `type` is CSSRule's constant (5 is `@font-face`), `style` is set on style and `@font-face` rules. */
export interface DomCssRule {
  type: number
  style?: { getPropertyValue(name: string): string }
}

/** A FontFace in `document.fonts`. */
export interface DomFontFace {
  family: string
  display: string
  /** unloaded, loading, loaded or error */
  status: string
  weight: string
  style: string
}

export interface DomLocation {
  href: string
  origin: string
}

/** The page's own `fetch`, with the page's cookies and user agent. */
export type DomFetch = (
  url: string,
  init?: { credentials?: 'omit' | 'same-origin' | 'include' },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>

/** A Largest Contentful Paint entry: the image's URL (empty for text) and the element painted. */
export interface DomLcpEntry {
  url: string
  element: DomElement | null
}

/** A PerformanceObserver reading entries of one type, `largest-contentful-paint` for `DomLcpEntry`. */
export type PerformanceObserverConstructor<Entry> = new (callback: (list: { getEntries(): Entry[] }) => void) => {
  observe(options: { type: string; buffered?: boolean }): void
  disconnect(): void
}

/** The globals in-page code reads, to declare at the top of a module: `declare const document: DomDocument, ...`. */
export type ComputedStyleOf = (element: DomElement, pseudo?: string) => DomStyle
export type StyleSheetConstructor = new () => DomStyleSheet
