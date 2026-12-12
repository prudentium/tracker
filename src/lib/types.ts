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
  /**
   * Legado: eventos antigos trazem a taxa; novos não gravam — ninguém lê
   * (o detalhe calcula a taxa na hora, de `sentSats - netSats`). A leitura
   * tolera os dois, e o normalize descarta o campo na próxima gravação.
   */
  feeSats?: number
  confirmed: boolean
  blockHeight?: number
  /** Hora do bloco, em segundos; ausente sem confirmação. */
  time?: number
  refs: string[]
  /**
   * Mercado na entrada: ponto da série completa da mempool mais próximo da
   * hora do bloco, casado no aparelho. Não é preço pago nem correção manual;
   * guardar só este ponto evita guardar dezenas de milhares de horas.
   */
  marketUsd?: number
  /** Hora do ponto de mercado usado, em segundos. */
  marketTime?: number
}

/**
 * Estado do histórico de um endereço. Os campos além das contagens são
 * aditivos: cofre antigo não tem, e a cobertura é derivada dos eventos.
 */
export interface BtcHistoryCount {
  ref: string
  chain: number
  mempool: number
  /** Saldo confirmado do endereço na última varredura, para conferir cobertura. */
  chainSats?: number
  /** Líquido sem confirmação (pode ser negativo: gasto de saldo confirmado). */
  mempoolSats?: number
  /** A paginação chegou ao fim deste endereço. */
  complete?: boolean
  /** Txid confirmado mais velho já buscado: daqui a busca antiga retoma. */
  cursor?: string
  /**
   * Txid onde uma busca de páginas novas parou antes de reencontrar o
   * conhecido (cancelamento, limite do servidor). Sem isto, retomar só pelo
   * cursor velho deixaria um buraco no meio passando por histórico inteiro.
   */
  gap?: string
}

/** Histórico BTC em cache, dentro do cofre. Amarrado à origem e ao tipo. */
export interface BtcHistoryCache {
  source: string
  script?: Exclude<ScriptType, 'auto'>
  /** Contagem e estado por índice, para pular endereço que não mudou. */
  counts: BtcHistoryCount[]
  events: BtcTxEvent[]
  /** Bateu no teto de eventos do cofre: parcial dito, nunca silêncio. */
  capped?: boolean
}

/**
 * Uma compra de L-BTC registrada à mão: sats que entraram e DePix que
 * saiu. Desde a remoção do L/P, o registro não guarda mais preço: `usdPerBtc`
 * só existe em compras antigas, congelado no cofre, e nunca é
 * escrito de novo. A data fica guardada para os degraus do gráfico de
 * sats — e é ausente quando a data não é conhecida, nunca inventada como
 * hoje em silêncio.
 */
export interface LbtcPurchase {
  /** YYYY-MM-DD da compra; ausente quando a data não é conhecida. */
  date?: string
  /** Sats que entraram. */
  sats: number
  /** DePix que saiu; ausente quando a compra foi sem DePix. */
  depix?: number
  /**
   * Custo por BTC em USD, só em compras antigas: DePix pago ou
   * mercado na entrada. Ausente nas compras novas, que não guardam preço.
   */
  usdPerBtc?: number
  /**
   * Sats deste lote que ainda estão no saldo. Saídas consomem os lotes
   * mais antigos primeiro (FIFO); ausente é o lote inteiro. O registro
   * da compra nunca some — o que some é o que restou dela.
   */
  remainingSats?: number
}

/**
 * Uma entrada on-chain marcada como vinda do Liquid. Guarda o que saiu do
 * Liquid e a taxa que ficou no caminho. O custo por BTC carregado só
 * existe em links antigos: ele nunca aparece na tela, só faz o desfazer
 * devolver o L-BTC — e o médio — exatamente como estavam. Link novo sem
 * custo conhecido não tem o campo, e marca do mesmo jeito.
 */
export interface LiquidLink {
  /** Txid da entrada on-chain. */
  txid: string
  /** Ativo L-BTC de onde os sats saíram. */
  lbtcId: string
  /** Sats que saíram do Liquid (entrada + taxa). */
  sats: number
  /** Sats que ficaram no caminho: saíram menos o que chegou. */
  feeSats: number
  /** Custo por BTC em USD do que saiu, só em links antigos (ver acima). */
  usdPerBtc?: number
  /** YYYY-MM-DD local do bloco da entrada. */
  date: string
}

/** Rótulo manual de uma entrada on-chain: compra, própria carteira ou recebimento. */
export type TxLabel = 'buy' | 'own' | 'received'

/**
 * Uma recarga de Lightning registrada à mão: sats que entraram para
 * gastar, o dia (quando conhecido) e um motivo curto opcional. É só um
 * registro com data — não marca gráfico nenhum, não entra no Acúmulo,
 * nas metas nem no médio aprox. Gasto do dia a dia nunca se anota: o
 * saldo cai pelo ajuste sem data, sem registro.
 */
export interface LightningTopUp {
  /** YYYY-MM-DD da recarga; ausente quando a data não é conhecida. */
  date?: string
  /** Sats que entraram. */
  sats: number
  /** De onde veio, curto e opcional (ex.: "da BlueWallet"). */
  reason?: string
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
  /** Preço médio pago por unidade, em USD (a régua do app). */
  avgPriceUsd?: number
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
  /**
   * Rótulo manual por txid da entrada on-chain, fora do cache de
   * histórico de propósito: refazer o cache nunca apaga correção. Na
   * leitura vence a detecção automática e o kind da cadeia; nunca toca
   * no evento nem no custo. Só on-chain usa.
   */
  txLabels?: { txid: string; label: TxLabel }[]
  /** Compras de L-BTC registradas à mão, em ordem. Só L-BTC usa. */
  purchases?: LbtcPurchase[]
  /** Recargas registradas à mão, em ordem. Só Lightning usa. */
  topUps?: LightningTopUp[]
  /** Entradas on-chain marcadas como vindas do Liquid. Só on-chain usa. */
  liquidLinks?: LiquidLink[]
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
  /**
   * Legado: registros antigos guardam o patrimônio em BRL. Desde o PR E
   * (régua única em USD, PR #26) os novos não registram BRL — o campo só
   * existe para os antigos continuarem abrindo.
   */
  brl?: number
  usd: number
  sats: number
  /** Sats de bitcoin guardado (BTC on-chain e L-BTC) no dia. Lightning fica fora: é para gastar. */
  btcSats?: number
  /**
   * Composição do btcSats por ativo no dia: id do ativo + sats de bitcoin
   * dele (on-chain confirmado e L-BTC). Opcional: registros antigos não têm — e sem ela o mês não inventa acúmulo (ver
   * accumulation.ts). Não inclui USDC/DePix, que não entram no btcSats, nem Lightning, que é para gastar.
   */
  byAsset?: { id: string; btcSats: number }[]
}

/**
 * Séries diárias: BTC/USD completo da mempool reduzido a um ponto por dia
 * e câmbio USDC/BRL da CoinGecko. `fetchedAt` é o
 * carimbo do câmbio; o BTC tem o seu, porque a cadência dos dois é outra.
 */
export interface PriceHistory {
  fetchedAt: string
  /** Última busca da série completa da mempool; ausente em cofre antigo. */
  btcFetchedAt?: string
  btcUsd: [string, number][]
  usdcBrl: [string, number][]
}

/** Ponto cru da série de mercado, só em memória durante o casamento. */
export interface BtcMarketPoint {
  /** Segundos desde a época. */
  time: number
  usd: number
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
