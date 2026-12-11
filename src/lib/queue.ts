/**
 * Fila serial de operações assíncronas: cada uma espera a anterior
 * terminar, em ordem. Uma operação que falha não trava a fila — a
 * seguinte continua — mas quem enfileirou recebe o erro de volta.
 */
export function createQueue() {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    enqueue<T>(op: () => Promise<T>): Promise<T> {
      const run = tail.then(op)
      tail = run.catch(() => {})
      return run
    },
  }
}
