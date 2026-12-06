import type { Business, Asset } from '../workspace/index.ts'
import type { LoadedItem } from '../workspace/index.ts'

export interface Context {
  business: Business
  asset: Asset
  item: LoadedItem
  /** The workspace's folder, for checks that read its `secrets.yml`. */
  wsDir?: string
}
