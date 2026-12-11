import { describe, expect, it } from 'vitest'
import { createQueue } from './queue'

const deferred = <T>() => {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('createQueue', () => {
  it('a segunda operação só começa depois que a primeira resolve', async () => {
    const q = createQueue()
    const order: string[] = []
    const first = deferred<void>()
    const second = q.enqueue(async () => {
      await first.promise
      order.push('primeira')
    })
    const third = q.enqueue(async () => {
      order.push('segunda')
    })
    // A segunda foi enfileirada, mas não pode ter corrido ainda.
    await Promise.resolve()
    expect(order).toEqual([])
    first.resolve()
    await second
    await third
    expect(order).toEqual(['primeira', 'segunda'])
  })

  it('uma operação que falha não trava a fila e o erro volta para quem enfileirou', async () => {
    const q = createQueue()
    const failing = q.enqueue(async () => {
      throw new Error('falhou')
    })
    await expect(failing).rejects.toThrow('falhou')
    const after = await q.enqueue(async () => 'depois')
    expect(after).toBe('depois')
  })

  it('o valor de retorno volta para quem enfileirou', async () => {
    const q = createQueue()
    await expect(q.enqueue(async () => 42)).resolves.toBe(42)
  })
})
