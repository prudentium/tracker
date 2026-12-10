import { ChevronLeft } from 'lucide-react'

/**
 * O texto de privacidade inteiro, em tela própria dentro de Ajustes.
 * Antes era rodapé da tela principal; confiança não precisa morar na home,
 * precisa estar a um toque, completa.
 */
export default function Privacy({ onBack }: { onBack: () => void }) {
  return (
    <section aria-labelledby="privacy-title" className="detail-enter flex flex-col gap-4">
      <button
        type="button"
        onClick={onBack}
        className="-ml-2 flex h-11 items-center gap-0.5 self-start pr-3 text-[17px] text-primary"
      >
        <ChevronLeft className="size-5" aria-hidden />
        Ajustes
      </button>
      <h2 id="privacy-title" className="section-title">
        Privacidade
      </h2>
      <div className="flex flex-col gap-4 text-[15px] leading-relaxed">
        <p>
          Os saldos e o histórico de movimentos BTC são consultados no mempool.space (ou no
          blockstream.info) e num RPC público da Base, direto deste aparelho. Esses servidores
          veem o seu IP e podem ligar entre si os endereços consultados.
        </p>
        <p>
          O xpub em si nunca sai daqui: os endereços são derivados no aparelho. O histórico de
          preço do BTC vem do mempool.space numa série genérica completa, e o preço de agora e o
          câmbio, da CoinGecko em séries amplas — nunca por data de compra: o casamento com as
          suas entradas acontece aqui, e as correções de preço ficam só no cofre.
        </p>
        <p className="text-muted">
          O backup é cifrado com a sua senha atual. Para restaurar, você precisará dela. O CSV é
          texto puro, mas não inclui endereços, xpubs nem descriptors.
        </p>
      </div>
    </section>
  )
}
