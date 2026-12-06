import type { Asset, Business, Context, LoadedItem } from 'just-standards/sdk'

const business = { id: 'acme', name: 'Acme', assets: [], packs: [], waivers: [] } as unknown as Business

export const contextOf = (asset: Partial<Asset>): Context => ({
  business,
  asset: { id: 'site', kind: 'website', ...asset } as Asset,
  item: {} as LoadedItem,
})
