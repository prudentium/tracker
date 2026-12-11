import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Teste do service worker (public/sw.js) com os globais falsificados.
// O sw.js é JS puro fora do include do tsconfig, então o import é
// dinâmico e o `self` precisa existir antes dele.

type FakeResponse = { ok: boolean; status: number; clone: () => FakeResponse }

function fakeResponse(status: number): FakeResponse {
  const res: FakeResponse = {
    ok: status >= 200 && status < 300,
    status,
    clone: () => res,
  }
  return res
}

type FakeRequest = { method: string; mode: string; url: string }

function fakeRequest(mode: string, url = 'https://prudentium.github.io/vigia/'): FakeRequest {
  return { method: 'GET', mode, url }
}

type PutCall = { cache: string; key: unknown }

const puts: PutCall[] = []
const store = new Map<string, Map<string, unknown>>()

function keyOf(key: unknown): string {
  return typeof key === 'string' ? key : (key as FakeRequest).url
}

const fakeCaches = {
  async open(name: string) {
    let map = store.get(name)
    if (!map) {
      map = new Map()
      store.set(name, map)
    }
    return {
      put: async (key: unknown, value: unknown) => {
        puts.push({ cache: name, key })
        map.set(keyOf(key), value)
      },
      match: async (key: unknown) => map.get(keyOf(key)),
      addAll: async () => {},
    }
  },
  async match(key: unknown) {
    for (const map of store.values()) {
      const hit = map.get(keyOf(key))
      if (hit !== undefined) return hit
    }
    return undefined
  },
}

const listeners = new Map<string, (event: unknown) => void>()

const fakeSelf = {
  location: { origin: 'https://prudentium.github.io' },
  addEventListener: (type: string, fn: (event: unknown) => void) => {
    listeners.set(type, fn)
  },
  skipWaiting: () => {},
  clients: { claim: () => {} },
}

const fetchMock = vi.fn()

type FakeEvent = {
  request: FakeRequest
  responsePromise: Promise<unknown> | null
  respondWith: (p: Promise<unknown>) => void
}

function dispatchFetch(request: FakeRequest): FakeEvent {
  const event: FakeEvent = {
    request,
    responsePromise: null,
    respondWith(p) {
      this.responsePromise = p
    },
  }
  const handler = listeners.get('fetch')
  if (!handler) throw new Error('fetch handler não registrado')
  handler(event)
  return event
}

async function flush() {
  await new Promise((r) => setTimeout(r, 0))
  await new Promise((r) => setTimeout(r, 0))
}

beforeAll(async () => {
  vi.stubGlobal('self', fakeSelf)
  vi.stubGlobal('caches', fakeCaches)
  vi.stubGlobal('fetch', fetchMock)
  // @ts-expect-error — public/sw.js é JS puro, fora do tsconfig
  await import('../../public/sw.js')
})

beforeEach(() => {
  puts.length = 0
  store.clear()
  fetchMock.mockReset()
})

describe('service worker: navegação', () => {
  it('resposta ok grava o shell no cache', async () => {
    fetchMock.mockResolvedValue(fakeResponse(200))
    const event = dispatchFetch(fakeRequest('navigate'))
    await expect(event.responsePromise).resolves.toMatchObject({ status: 200 })
    await flush()
    expect(puts).toEqual([{ cache: 'vigia-v2', key: './index.html' }])
  })

  it('resposta 500 não sobrescreve o shell', async () => {
    fetchMock.mockResolvedValue(fakeResponse(500))
    const event = dispatchFetch(fakeRequest('navigate'))
    await expect(event.responsePromise).resolves.toMatchObject({ status: 500 })
    await flush()
    expect(puts).toEqual([])
  })

  it('resposta 404 não sobrescreve o shell', async () => {
    fetchMock.mockResolvedValue(fakeResponse(404))
    const event = dispatchFetch(fakeRequest('navigate'))
    await expect(event.responsePromise).resolves.toMatchObject({ status: 404 })
    await flush()
    expect(puts).toEqual([])
  })

  it('falha de rede usa o shell em cache, sem gravar nada', async () => {
    const shell = fakeResponse(200)
    const cache = await fakeCaches.open('vigia-v2')
    await cache.put('./index.html', shell)
    puts.length = 0
    fetchMock.mockRejectedValue(new Error('offline'))
    const event = dispatchFetch(fakeRequest('navigate'))
    await expect(event.responsePromise).resolves.toBe(shell)
    await flush()
    expect(puts).toEqual([])
  })
})

describe('service worker: assets', () => {
  it('resposta ok grava, resposta com erro não grava', async () => {
    const asset = fakeRequest('no-cors', 'https://prudentium.github.io/vigia/assets/index-abc.js')
    fetchMock.mockResolvedValue(fakeResponse(200))
    const okEvent = dispatchFetch(asset)
    await expect(okEvent.responsePromise).resolves.toMatchObject({ status: 200 })
    await flush()
    expect(puts).toHaveLength(1)

    puts.length = 0
    fetchMock.mockResolvedValue(fakeResponse(500))
    const errEvent = dispatchFetch(asset)
    // stale-while-revalidate: devolve o que está em cache e não grava o erro
    await expect(errEvent.responsePromise).resolves.toMatchObject({ status: 200 })
    await flush()
    expect(puts).toEqual([])
  })
})
