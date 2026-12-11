/**
 * Devolver o foco a quem abriu a tela que acabou de fechar: a linha do
 * ativo ao voltar do detalhe, o botão Privacidade ao voltar da
 * Privacidade. O alvo é marcado com `data-focus-return="<chave>"` onde
 * ele vive; se ele não existir mais (o ativo foi apagado), não faz nada
 * — foco perdido não pode virar erro. Devolve se achou o alvo.
 */
export function focusReturnTarget(key: string): boolean {
  if (typeof document === 'undefined') return false
  // A chave é gerada pelo app (id do ativo ou 'privacy'); o escape só
  // fecha a aspa, sem depender do CSS global, que não existe no Node.
  const esc = key.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  const el = document.querySelector<HTMLElement>(`[data-focus-return="${esc}"]`)
  if (!el) return false
  // Sem rolar: a rolagem de cada tela já é guardada e restaurada pelo
  // app; o foco só diz ao teclado e ao leitor de tela onde se está.
  el.focus({ preventScroll: true })
  return true
}
