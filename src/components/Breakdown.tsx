import { fmtSats, fmtUsd, hideValue } from '../lib/format'
import { breakdown, KIND_INFO, type AssetValuation } from '../lib/portfolio'

interface Props {
  vals: AssetValuation[]
  hidden: boolean
  /** Há preços para valorar em dólar; sem eles, o dólar é "sem preço". */
  hasPrices: boolean
}

function Stat({ title, value, sub, dot }: { title: string; value: string; sub: string; dot: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 px-4 py-3">
      <span className="flex items-center gap-1.5 text-xs text-muted">
        <span aria-hidden className={`size-2 rounded-full ${dot}`} />
        {title}
      </span>
      <span className="tabular truncate text-[17px] font-semibold">{value}</span>
      <span className="tabular truncate text-xs text-muted">{sub}</span>
    </div>
  )
}

/**
 * Alocação numa barra e dois números, não um painel. O equivalente em sats
 * saiu daqui: ele repetia a lente sats do total, que agora é o patrimônio
 * inteiro convertido, sem seleção para configurar.
 */
export default function Breakdown({ vals, hidden, hasPrices }: Props) {
  if (vals.length === 0) return null
  const b = breakdown(vals)
  const h = (s: string) => hideValue(hidden, s)
  const total = b.btc.usd + b.fiat.usd
  const btcShare = total > 0 ? (b.btc.usd / total) * 100 : 0
  // Sem preço, o dólar é "sem preço", nunca US$ 0,00 — a mesma regra da
  // lista de ativos. Quantidade zero é zero de verdade, não falta de
  // preço. Sats não precisam de preço: a quantidade continua valendo.
  // A barra já some sozinha quando o total é zero (o guarda `total > 0`
  // acima): sem proporção para mostrar, não há segmento para desenhar.
  const fiatQty = vals.filter((v) => !KIND_INFO[v.asset.kind].btcBased).reduce((s, v) => s + v.asset.quantity, 0)
  const btcUsd = !hasPrices && b.btc.sats > 0 ? 'sem preço' : fmtUsd(b.btc.usd)
  const fiatUsd = !hasPrices && fiatQty > 0 ? 'sem preço' : fmtUsd(b.fiat.usd)

  return (
    <section aria-label="Alocação" className="overflow-hidden rounded-2xl bg-surface">
      {/* Oculto: a barra não conta a proporção. */}
      <div aria-hidden className="flex h-1.5 bg-surface-2">
        {!hidden && total > 0 && (
          <>
            <span className="bg-primary" style={{ width: `${btcShare}%` }} />
            <span className="flex-1 bg-[#2775ca]" />
          </>
        )}
      </div>
      <div className="grid grid-cols-2 divide-x divide-border">
        <Stat title="Bitcoin" dot="bg-primary" value={h(fmtSats(b.btc.sats))} sub={h(btcUsd)} />
        <Stat title="Dólar e real" dot="bg-[#2775ca]" value={h(fiatUsd)} sub={"\u00a0"} />
      </div>
    </section>
  )
}
