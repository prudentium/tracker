/** Cancelamento, tempo limite e teto de tamanho das consultas, num lugar só. */

/**
 * JSON com teto de bytes, lido em pedaços: resposta gigante é recusada no
 * meio do caminho, não depois de baixar e tentar interpretar tudo. Bater no
 * teto é erro dito por quem chama, nunca corte em silêncio. Sem corpo em
 * pedaços (navegador velho), lê o texto e confere o tamanho do mesmo jeito.
 */
export async function readJson(res: Response, maxBytes: number, tooLarge: string, invalid: string): Promise<unknown> {
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {})
    throw new Error(tooLarge)
  }
  let text: string
  const reader = res.body?.getReader()
  if (reader) {
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new Error(tooLarge)
      }
      chunks.push(value)
    }
    const bytes = new Uint8Array(total)
    let at = 0
    for (const c of chunks) {
      bytes.set(c, at)
      at += c.byteLength
    }
    text = new TextDecoder().decode(bytes)
  } else {
    text = await res.text()
    if (new TextEncoder().encode(text).byteLength > maxBytes) throw new Error(tooLarge)
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(invalid)
  }
}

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
