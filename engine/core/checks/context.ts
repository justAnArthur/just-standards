import type { Asset, Business, LoadedItem } from '../workspace/index.ts'
import type { AiBudget } from './budget.ts'

/** How the AI judge runs where it is set (an anonymous scan): on this model, within this budget. */
export interface AiSettings {
  model: string
  budget: AiBudget
}

export interface Context {
  business: Business
  asset: Asset
  item: LoadedItem
  /** The workspace's folder, for checks that read its `secrets.yml`. */
  wsDir?: string
  /** On an anonymous scan: the AI judge's model and daily budget. Elsewhere the check's own model, without a budget. */
  ai?: AiSettings
}
