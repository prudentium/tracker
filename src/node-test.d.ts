// Declarações mínimas só para o teste de contraste ler o index.css.
// O projeto não tem @types/node de propósito; nada mais importa node:*.
// Se um dia @types/node entrar, apagar este arquivo.
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string
}
declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string
}
