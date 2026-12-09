/** Tipos de ativo suportados. */
export type AssetKind = 'btc-onchain' | 'usdc-base' | 'lbtc' | 'lightning' | 'depix'

export type ScriptType = 'auto' | 'pkh' | 'sh-wpkh' | 'wpkh' | 'tr'

export interface Asset {
  id: string
  kind: AssetKind
  label: string
  /** Endereço, xpub/ypub/zpub ou descriptor (somente dados públicos). */
  source?: string
  /** Tipo de endereço para derivar de xpub (padrão: inferido pelo prefixo). */
  scriptType?: ScriptType
  /** Quantidade na unidade do ativo (BTC, USDC ou DePix). */
  quantity: number
  /** Preço médio pago por unidade, em BRL. */
  avgPriceBrl: number
  /** Entra no "equivalente em sats"? Ausente = sim. */
  inEquivalent?: boolean
  updatedAt?: string
  error?: string
  /** Quantidade de endereços consultados (xpub). */
  addressCount?: number
}

export interface PricePair {
  brl: number
  usd: number
}

export interface Prices {
  btc: PricePair
  usdc: PricePair
  updatedAt: string
}

export interface Snapshot {
  /** YYYY-MM-DD (horário local) */
  date: string
  brl: number
  usd: number
  sats: number
  /** Sats de bitcoin de verdade (BTC, Lightning, L-BTC) no dia. */
  btcSats?: number
}

/** Preços históricos diários em BRL usados para estimar dias sem registro. */
export interface PriceHistory {
  fetchedAt: string
  btcBrl: [string, number][]
  usdcBrl: [string, number][]
}

export interface VaultData {
  version: 1
  assets: Asset[]
  snapshots: Snapshot[]
  prices?: Prices
  history?: PriceHistory
  settings: { hideBalances: boolean; goalSats?: number; lastBackupAt?: string; lockDelayMin?: number }
}

export const emptyVault = (): VaultData => ({
  version: 1,
  assets: [],
  snapshots: [],
  settings: { hideBalances: false },
})
