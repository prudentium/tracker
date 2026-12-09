# VIGIA-001 — Formato do cofre v1 e backup

Estado: vigente. Documenta o que já existe; não muda código.

O Vigia só observa: não guarda seed nem chave privada e não assina nada.
O cofre protege privacidade, não moedas.

## Formato

Um único blob JSON no aparelho e no backup cifrado:
`{ app: "carteira", v: 1, kdf: "PBKDF2-SHA256", iterations, cipher:
"AES-256-GCM", salt, iv, data }`, com salt/IV/dados em base64 canônico.

- PBKDF2-SHA256 via Web Crypto, 600.000 iterações em cofres novos;
  aceitas 100.000 a 5.000.000 na leitura.
- AES-256-GCM, salt de 16 bytes, IV de 12 bytes novo a cada gravação.
- A senha nunca é guardada; a chave derivada é não-exportável e vive só
  na memória da sessão.
- `app: "carteira"` e a chave de armazenamento `carteira.vault.v1` são
  históricas e **não mudam com o nome do app**. Renomear formato por
  estética quebraria cofres e backups existentes.

## Regras

1. Backup antigo válido continua abrindo. Campo desconhecido é descartado,
   cache inválido é refeito; o núcleo inválido recusa, sem apagar nada.
2. Estado corrompido nunca é sobrescrito em silêncio.
3. Trocar a senha gera salt novo e confere o blob novo antes de gravar.
4. Qualquer cofre v2 (outro KDF, chave embrulhada) precisa de um VIGIA
   próprio e de leitura do v1 para sempre.
