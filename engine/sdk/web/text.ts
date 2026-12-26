// A page's visible text and its JSON-LD, for checks that compare markup with what a visitor reads.
export { jsonLdNodes, nodesOfType, normalize, propertyText, shownOn, visibleText } from '../../core/checks/index.ts'
// the page's own nodes, and how to tell a nested one from them
export { isNested, NESTED, ownJsonLdNodes } from '../../core/checks/index.ts'
export type { JsonLdNode } from '../../core/checks/index.ts'
export { hidesByStyle } from '../../core/checks/index.ts'
