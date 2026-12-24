import type { Asset, Business, LoadedItem } from '../workspace/index.ts'
import type { AiBudget } from './budget.ts'

/** How the AI judge runs where it is set (an anonymous scan, a command with an AI budget): within this budget. */
export interface AiSettings {
  /** The one model every item is judged on (an anonymous scan's); without it, each check's own. */
  model?: string
  budget: AiBudget
}

/** `S`: the item's settings, as its `settings:` schema in item.yml reads them (packs/README.md, "Settings"). */
export interface Context<S = unknown> {
  business: Business
  asset: Asset
  item: LoadedItem
  /** The workspace's folder, for checks that read its `secrets.yml`. */
  wsDir?: string
  /** On an anonymous scan, the AI judge's model and budget; in a command with an AI budget, that budget. Elsewhere the check's own model, without a limit. */
  ai?: AiSettings
  /**
   * What the asset sets for this item (`settings.<pack/item>`), held to the item's schema with its defaults filled in;
   * `{}` read so when the asset sets none. Only for an item that declares `settings:`.
   */
  settings?: S
}
