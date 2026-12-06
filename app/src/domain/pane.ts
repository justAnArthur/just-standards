/**
 * What the side pane shows: a cell (`asset:pack/item`), an item (`pack/item`), a pack (its id), a fix run (its id,
 * or its process key until the CLI names it), or the form of a business or a worker (its id, empty for a new one).
 * `back` is the pane it was opened from.
 */
export interface Pane {
  kind: 'cell' | 'item' | 'pack' | 'run' | 'business' | 'worker'
  key: string
  back?: Pane
}
