/** Cancelamento e tempo limite das consultas de rede, num lugar só. */

export const isAbortError = (e: unknown): boolean =>
  e instanceof Error && e.name === 'AbortError'

/** Lança AbortError se o usuário já cancelou. */
export function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError')
}

/**
 * Um sinal só para o fetch: cancela pelo usuário ou pelo tempo limite.
 * Sem AbortSignal.any, que o Safari mais antigo não tem.
 */
export function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  if (!signal) return AbortSignal.timeout(ms)
  const c = new AbortController()
  const timer = setTimeout(() => c.abort(new DOMException('Tempo limite', 'TimeoutError')), ms)
  const onAbort = () => {
    clearTimeout(timer)
    c.abort(signal.reason)
  }
  if (signal.aborted) onAbort()
  else signal.addEventListener('abort', onAbort, { once: true })
  c.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  return c.signal
}

/** Espera que o cancelamento interrompe na hora, sem esperar o backoff. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal)
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(new DOMException('Cancelado', 'AbortError'))
      },
      { once: true },
    )
  })
}
