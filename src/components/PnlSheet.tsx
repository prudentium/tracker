import { useState } from 'react'
import { HIDDEN, fmtSats, fmtUsd, parseNumber } from '../lib/format'
import { historyCoverage, historyPartialText } from '../lib/btc'
import { btcCostBasis, type PricedReceive } from '../lib/pl'
import type { Asset, PriceHistory } from '../lib/types'
import AssetIcon from './AssetIcon'
import Modal from './Modal'

interface Props {
  asset: Asset
  history?: PriceHistory
  hidden: boolean
  onPrices: (txPrices: Asset['txPrices']) => void
  onClose: () => void
}

/**
 * Entradas BTC e o preço de cada uma. O preço do dia é estimativa: a cadeia
 * sabe quando chegou, não quanto foi pago fora dela. Tocar numa entrada
 * deixa corrigir o preço pago; a correção fica só no cofre cifrado.
 */
export default function PnlSheet({ asset, history, hidden, onPrices, onClose }: Props) {
  const [editing, setEditing] = useState<string | null>(null)
  const [value, setValue] = useState('')
  const [opened, setOpened] = useState('')
  const [error, setError] = useState('')
  const basis = btcCostBasis(asset, history?.btcUsd, history?.usdcBrl)
  const coverage = historyCoverage(asset.txHistory)
  const h = (s: string) => (hidden ? HIDDEN : s)

  function open(r: PricedReceive) {
    setEditing(editing === r.event.txid ? null : r.event.txid)
    setValue(r.priceUsd ? String(Math.round(r.priceUsd)) : '')
    setOpened(r.priceUsd ? String(Math.round(r.priceUsd)) : '')
    setError('')
  }

  function save(txid: string) {
    const usd = parseNumber(value)
    if (!Number.isFinite(usd) || usd <= 0) return setError('Preço inválido')
    // O real original de uma correção antiga fica guardado ao lado.
    const old = (asset.txPrices ?? []).find((c) => c.txid === txid)
    onPrices([...(asset.txPrices ?? []).filter((c) => c.txid !== txid), { ...old, txid, usd }])
    setEditing(null)
  }

  function revert(txid: string) {
    const rest = (asset.txPrices ?? []).filter((c) => c.txid !== txid)
    onPrices(rest.length ? rest : undefined)
    setEditing(null)
  }

  return (
    <Modal title={`L/P de ${asset.label}`} icon={<AssetIcon kind={asset.kind} size={32} />} size={basis ? 'large' : 'auto'} dirty={editing !== null && value !== opened} onClose={onClose}>
      {!basis ? (
        <p className="text-sm leading-relaxed text-muted">
          Ainda não há histórico de movimentos deste ativo. Atualize os saldos e volte aqui: as
          entradas aparecem sozinhas, sem cadastro manual.
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1 text-sm">
            <p className="tabular">
              Custo {basis.estimated ? 'estimado ' : ''}
              {h(fmtUsd(basis.costUsd))}
              {basis.pricedSats > 0 && (
                <span className="text-muted"> · médio {fmtUsd(basis.costUsd / (basis.pricedSats / 1e8))} por BTC</span>
              )}
            </p>
            {basis.unpricedSats > 0 && (
              <p className="text-muted">
                {h(fmtSats(basis.unpricedSats))} sem preço, fora do L/P.
                {history?.btcUsd.length
                  ? ` A série de preços neste aparelho vai de ${new Date(`${history.btcUsd[0][0]}T12:00:00`).toLocaleDateString('pt-BR')} até hoje${history.btcUsd.length < 300 ? ', mais curta que o ano esperado: atualize os saldos para buscar a série ampla' : ''}.`
                  : ' Ainda não há série de preços neste aparelho: atualize os saldos.'}{' '}
                Entrada anterior à série precisa do preço à mão, tocando nela.
              </p>
            )}
            {coverage?.partial ? (
              <p className="text-muted">
                {historyPartialText(coverage.reason)} A lista abaixo é só o que já foi buscado;
                atualize para continuar de onde parou.
              </p>
            ) : (
              basis.incomplete && (
                <p className="text-muted">O histórico parece incompleto, então trate o custo com cuidado.</p>
              )
            )}
            {((asset.avgPriceUsd ?? 0) > 0 || asset.avgPriceBrl > 0) && (
              <p className="text-muted">
                Você informou um preço médio neste ativo. Informe o preço em dólar, ou apague o
                preço médio em Editar ativo, para usar este histórico.
              </p>
            )}
          </div>

          {basis.receives.length === 0 ? (
            <p className="text-sm text-muted">Nenhuma entrada confirmada ainda.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-xl bg-surface-2">
              {[...basis.receives].reverse().slice(0, 200).map((r) => (
                <li key={r.event.txid} className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => open(r)}
                    aria-expanded={editing === r.event.txid}
                    className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-2.5 text-left"
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="tabular text-[15px] font-medium">{h(fmtSats(r.event.netSats))}</span>
                      <span className="text-xs text-muted">
                        {new Date(`${r.date}T12:00:00`).toLocaleDateString('pt-BR')}
                        {r.event.kind === 'mixed' && ' · entrada mista'}
                      </span>
                    </span>
                    <span className="tabular shrink-0 text-right text-[13px]">
                      {r.priceUsd ? (
                        <>
                          {fmtUsd(r.priceUsd)}
                          <span className="block text-xs text-muted">{r.corrected ? 'corrigido' : 'estimado'}</span>
                        </>
                      ) : (
                        <span className="text-loss">sem preço</span>
                      )}
                    </span>
                  </button>
                  {editing === r.event.txid && (
                    <div className="flex flex-col gap-2 px-4 pb-4">
                      <label className="flex flex-col gap-1.5">
                        <span className="text-sm text-muted">Preço pago por BTC (US$)</span>
                        <input
                          autoComplete="off"
                          inputMode="decimal"
                          value={value}
                          onChange={(e) => setValue(e.target.value)}
                          placeholder="Ex.: 70000"
                          className="field w-full bg-background"
                        />
                      </label>
                      {error && (
                        <p role="alert" className="text-sm text-loss">
                          {error}
                        </p>
                      )}
                      <div className="flex gap-3">
                        {r.corrected && (
                          <button
                            type="button"
                            onClick={() => revert(r.event.txid)}
                            className="h-11 flex-1 rounded-xl border border-border text-sm"
                          >
                            Voltar à estimativa
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => save(r.event.txid)}
                          className="h-11 flex-1 rounded-xl bg-primary text-sm font-medium text-primary-foreground"
                        >
                          Salvar preço
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}

          {basis.receives.length > 200 && (
            <p className="text-xs text-muted">
              200 entradas mais recentes de {basis.receives.length.toLocaleString('pt-BR')}; a conta usa todas.
            </p>
          )}
          <p className="text-xs leading-relaxed text-muted">
            Estimado é o preço do dia em que as moedas chegaram, não o da compra. Saídas reduzem o
            custo médio sem virar lucro realizado, porque a cadeia não sabe se foi venda ou
            transferência para outra carteira sua. Não é cálculo de imposto.
          </p>
        </div>
      )}
    </Modal>
  )
}
