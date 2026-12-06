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
  createElement(tag: string): DomElement
  getElementById(id: string): DomElement | null
  getAnimations(): DomAnimation[]
  querySelectorAll(selector: 'video'): DomList<DomVideo>
  querySelectorAll(selector: string): DomList<DomElement>
}

export interface DomStyleSheet {
  replaceSync(css: string): void
}

/** The globals in-page code reads, to declare at the top of a module: `declare const document: DomDocument, ...`. */
export type ComputedStyleOf = (element: DomElement, pseudo?: string) => DomStyle
export type StyleSheetConstructor = new () => DomStyleSheet
