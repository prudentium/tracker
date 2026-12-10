# VIGIA-002 — O que pode sair do aparelho

Estado: vigente. Documenta a fronteira atual; não muda código.

1. **Nunca chave privada.** Só dados públicos: endereço, xpub/ypub/zpub ou
   descriptor single-sig público. Seed e chave privada são recusadas.
2. **Sem backend, conta ou sync.** Os dados vivem cifrados no aparelho
   (VIGIA-001). Nenhum servidor conhece a carteira inteira.
3. **Consultas públicas, o mínimo:** saldos/histórico BTC nos endpoints
   Esplora já usados (mempool.space, com blockstream.info de reserva),
   USDC num RPC público da Base, histórico de preço do BTC no
   mempool.space numa série genérica completa e preço de agora/câmbio na
   CoinGecko em séries amplas — nunca uma consulta por data de compra. O xpub nunca sai do aparelho;
   saem endereços derivados, e a tela de Privacidade diz isso.
4. **Exportação sem fontes:** CSV não leva xpub nem origem. Backup é o
   blob cifrado.
5. Terceiro novo, endpoint próprio ou qualquer coisa que mande mais dados
   para fora precisa de decisão explícita e, se mudar a fronteira, de um
   VIGIA próprio.

Documentos VIGIA são só para formato e fronteiras difíceis de reverter.
Tela, alertas e L/P se decidem no PR.
