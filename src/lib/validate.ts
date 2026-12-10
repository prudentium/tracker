/**
 * Conferências da fronteira de rede, num lugar só. Resposta de servidor é
 * dado de fora: tipo e faixa são conferidos antes de qualquer número virar
 * saldo, preço ou histórico, porque o que entra torto no cofre pode fazer a
 * próxima abertura recusar o cofre inteiro.
 */

export const isRecord = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x)

/** Inteiro entre 0 e o teto, sem coerção: "5", 5.5, NaN e Infinity não passam. */
export const isInt = (x: unknown, max: number): x is number =>
  typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= max

/** Número finito maior que zero, até o teto. */
export const isPositive = (x: unknown, max: number): x is number =>
  typeof x === 'number' && Number.isFinite(x) && x > 0 && x <= max
