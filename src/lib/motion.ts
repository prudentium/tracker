/**
 * A conta do número do total (D5), separada da tela para dar para testar.
 *
 * Contar só faz sentido numa mudança pequena — o preço que mexeu, o saldo
 * que chegou. Mudança grande é outra carteira (primeira atualização,
 * ativo novo, restauração): contar do velho para o novo inventaria uma
 * passagem que não houve, então o número troca e pronto. Desligado
 * (movimento reduzido ou saldos ocultos) também troca e pronto.
 */
export function shouldCount(from: number, to: number, enabled: boolean): boolean {
  if (!enabled || !Number.isFinite(from) || !Number.isFinite(to) || from === to) return false
  const base = Math.max(Math.abs(from), Math.abs(to))
  return base > 0 && Math.abs(to - from) / base <= 0.25
}

/** Onde a conta está: saída rápida, e o fim é o valor exato, nunca perto. */
export function countAt(from: number, to: number, elapsedMs: number, durationMs = 400): number {
  const t = Math.min(1, Math.max(0, elapsedMs / durationMs))
  if (t === 1) return to
  return from + (to - from) * (1 - (1 - t) ** 3)
}
