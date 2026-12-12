# Vigia

**Um tracker de patrimônio que só observa — nunca toca nas chaves.**

PWA em português, feito primeiro para o iPhone, para acompanhar uma carteira
*sats-first* sem conta, sem servidor e sem entregar a carteira inteira a
ninguém. Os dados vivem cifrados no aparelho, atrás de uma senha.

No ar em [prudentium.github.io/vigia](https://prudentium.github.io/vigia/).

## O que é, e o que não é

É um vigia: fica de olho nos saldos, mas não tem a chave do cofre.

- Só leitura (*watch-only*): endereço, xpub/ypub/zpub ou descriptor
  single-sig **público**.
- **Nunca seed, nunca chave privada** — o app recusa. Não assina, não envia,
  não gasta.
- Sem backend, conta ou sincronização. Se o site sair do ar, o código roda
  em qualquer lugar.

## O que acompanha

| Ativo | Como |
|---|---|
| BTC on-chain | Automático, a partir de dados públicos |
| USDC na Base | Automático, por endereço |
| L-BTC, Lightning e DePix | Quantidade informada à mão |

- Patrimônio em dólar ou sats e alocação.
- O gráfico marca as entradas on-chain no preço do dia, e a linha do médio aprox. é um só
  número para todos os BTC guardados com custo conhecido, ponderado pelos sats — referência
  aproximada, não preço pago. Entrada sem preço fica marcada como tal — nenhum número é
  inventado.
- Um gráfico só: o preço do Bitcoin com as entradas on-chain marcadas nele
  (saída ganha marca própria), da série e do histórico que já estavam no
  aparelho — nenhuma consulta nova, nenhum dia inventado. Os registros
  diários continuam alimentando o acúmulo.
- Meta de acúmulo, modo oculto, backup cifrado e CSV sem endereços nem
  origens.
- Atualização rápida, com progresso e cancelamento — ou só ao tocar em
  atualizar, se você preferir. Bloquear aborta a atualização em curso;
  restaurar um backup passa pela mesma fila das gravações, para um dado
  nunca reescrever o outro.

É um projeto pessoal, evoluindo em PRs pequenos.

## Privacidade, sem maquiagem

O cofre usa PBKDF2-SHA256 (600.000 iterações) e AES-256-GCM, com a chave só
na memória da sessão. Isso protege os dados parados no aparelho. Não torna
as consultas invisíveis:

- **mempool.space** e **blockstream.info**, alternando entre os dois dentro
  de uma mesma atualização (se um falhar ou demorar, o outro tenta), veem o
  seu IP e os endereços BTC consultados, e podem ligá-los entre si. O xpub em
  si nunca sai do aparelho: os endereços são derivados aqui.
- O **RPC público da Base em mainnet.base.org** vê o IP e o endereço do USDC.
- O histórico de preço do BTC vem do **mempool.space** numa série genérica
  completa; a **CoinGecko** recebe o preço de agora e o câmbio em séries
  amplas. Nunca uma consulta por data de compra: o casamento com as suas
  entradas acontece no aparelho.

Nenhum servidor conhece a carteira inteira, mas quem observa a rede vê mais
do que nada. A tela de Privacidade do app diz o mesmo, e as fronteiras estão
em [VIGIA-002](docs/VIGIA-002-fronteiras.md). Limite conhecido: o GitHub Pages
não deixa o app definir cabeçalhos de resposta, então a proteção contra o app
ser embutido num iframe alheio (`frame-ancestors`) não pode ser ligada — a CSP
vem por meta, onde essa diretiva é ignorada.

## Usar no iPhone

1. Abra [prudentium.github.io/vigia](https://prudentium.github.io/vigia/)
   no Safari.
2. Compartilhar → **Adicionar à Tela de Início**.
3. Crie uma senha forte — a gerada pelo iOS é uma boa ideia — e adicione os
   ativos, só com dados públicos.
4. Faça backup cifrado e guarde fora do aparelho.

Sem a senha não há recuperação. Sem backup, apagar os dados do Safari ou
trocar de aparelho apaga o cofre junto.

## Rodar local

React, TypeScript, Vite e Tailwind. Com Node e pnpm:

```sh
pnpm install
pnpm dev        # http://localhost:3000
```

```sh
pnpm test       # Vitest
pnpm lint       # Biome
pnpm typecheck
pnpm build
```

Lint e testes rodam no CI e travam a publicação se falharem.

## Documentos VIGIA

Especificações curtas, no espírito dos BIPs, só para formato e fronteiras
difíceis de reverter:

- [VIGIA-001 — Formato do cofre v1 e backup](docs/VIGIA-001-cofre.md)
- [VIGIA-002 — O que pode sair do aparelho](docs/VIGIA-002-fronteiras.md)

## Aviso

Projeto pessoal, sem garantia de nenhum tipo. Saldos e preços podem estar
errados ou atrasados; confira sempre na sua carteira de verdade. Nada aqui
é aconselhamento financeiro, fiscal ou de segurança.

## Licença

[MIT](LICENSE). Use, copie e mexa à vontade, mantendo o aviso de copyright.
