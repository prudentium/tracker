import { HIDDEN, HIDDEN_LABEL } from '../lib/format'

/**
 * Valor mascarado: os pontos para quem vê, "saldos ocultos" para o leitor
 * de tela. `aria-label` não vale num `<p>`, então o texto vai num `sr-only`.
 */
export default function HiddenValue() {
  return (
    <>
      <span aria-hidden>{HIDDEN}</span>
      <span className="sr-only">{HIDDEN_LABEL}</span>
    </>
  )
}
