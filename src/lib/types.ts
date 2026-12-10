/** Tipos de ativo suportados. */
export type AssetKind = 'btc-onchain' | 'usdc-base' | 'lbtc' | 'lightning' | 'depix'

export type ScriptType = 'auto' | 'pkh' | 'sh-wpkh' | 'wpkh' | 'tr'

/** Uma cadeia de derivação já varrida: só índices, nunca endereços. */
export interface BtcChainScan {
  /** Prefixo da cadeia, ex.: [0] recebimento, [1] troco, [] sem cadeia. */
  prefix: number[]
  /** Índices que já tiveram movimento, em ordem. */
  used: number[]
  /** Maior índice usado, ou -1 se a cadeia nunca teve movimento. */
  highestUsed: number
}

/**
 * Cache da última varredura BTC, dentro do cofre cifrado. Amarrado à origem
 * e ao tipo de endereço que o geraram: trocar um dos dois invalida o cache.
 */
export interface BtcScanCache {
  source: string
  script: Exclude<ScriptType, 'auto'>
  chains: BtcChainScan[]
  /** Quando foi a última varredura completa (intervalo de 20). */
  fullScanAt: string
}

/**
 * Um movimento BTC da carteira inteira (não de um endereço). `txid` é a
 * identidade estável: é nele que a correção manual de preço vai se amarrar.
 * Endereços não são gravados; `refs` são só índices ("0/9", "endereco").
 */
export interface BtcTxEvent {
  txid: string
  kind: 'receive' | 'send' | 'self' | 'mixed'
  /** Saídas para a carteira menos entradas da carteira, em sats. */
  netSats: number
  inSats: number
  outSats: number
  feeSats: number
  confirmed: boolean
  blockHeight?: number
  /** Hora do bloco, em segundos; ausente sem confirmação. */
  time?: number
  refs: string[]
}

/** Histórico BTC em cache, dentro do cofre. Amarrado à origem e ao tipo. */
export interface BtcHistoryCache {
  source: string
  script?: Exclude<ScriptType, 'auto'>
  /** Contagem por índice, para pular endereço que não mudou. */
  counts: { ref: string; chain: number; mempool: number }[]
  events: BtcTxEvent[]
}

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
  /** Preço médio antigo em BRL, sem data: preservado, nunca convertido em silêncio. */
  avgPriceBrl: number
  /** Preço médio pago por unidade, em USD (a régua do app). */
  avgPriceUsd?: number
  /**
   * Legado: dia da compra do DePix (YYYY-MM-DD), de quando caixa tinha custo.
   * Preservado para backup antigo abrir inteiro; nada lê isto para L/P.
   */
  costDate?: string
  /**
   * Legado: entrava no "equivalente em sats" selecionável. A lente sats hoje
   * é o patrimônio inteiro, sem seleção; preservado para backup antigo
   * abrir inteiro, nada lê isto.
   */
  inEquivalent?: boolean
  updatedAt?: string
  error?: string
  /** Quantidade de endereços consultados (xpub). */
  addressCount?: number
  /** Índices conhecidos da varredura BTC (cache; inválido é descartado). */
  scanCache?: BtcScanCache
  /** Movimentos BTC em cache (inválido é descartado e refeito). */
  txHistory?: BtcHistoryCache
  /**
   * Preço pago por BTC corrigido à mão, por txid da entrada. Fora do cache
   * de histórico de propósito: refazer o cache nunca apaga correção.
   */
  txPrices?: { txid: string; brl?: number; usd?: number }[]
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

/** Séries diárias: BTC/USD, câmbio USDC/BRL e a BTC/BRL legada, sem uso. */
export interface PriceHistory {
  fetchedAt: string
  btcBrl: [string, number][]
  btcUsd: [string, number][]
  usdcBrl: [string, number][]
}

export interface VaultData {
  version: 1
  assets: Asset[]
  snapshots: Snapshot[]
  prices?: Prices
  history?: PriceHistory
  settings: {
    hideBalances: boolean
    goalSats?: number
    lastBackupAt?: string
    lockDelayMin?: number
    /** Só atualiza ao tocar em atualizar; ausente = atualiza ao abrir. */
    manualRefreshOnly?: boolean
  }
}

export const emptyVault = (): VaultData => ({
  version: 1,
  assets: [],
  snapshots: [],
  settings: { hideBalances: false },
})
