import type { Asset, Business, LoadedItem } from '../workspace/index.ts'
import type { AiBudget } from './budget.ts'

/** How the AI judge runs where it is set (an anonymous scan, a command with an AI budget): within this budget. */
export interface AiSettings {
  /** The one model every item is judged on (an anonymous scan's); without it, each check's own. */
  model?: string
  budget: AiBudget
}

export interface Context {
  business: Business
  asset: Asset
  item: LoadedItem
  /** The workspace's folder, for checks that read its `secrets.yml`. */
  wsDir?: string
  /** On an anonymous scan, the AI judge's model and budget; in a command with an AI budget, that budget. Elsewhere the check's own model, without a limit. */
  ai?: AiSettings
}
