import { describe, expect, it } from 'vitest'
import { looksLikeSecret, parseBtcSource, previewFirstAddress } from './btc'

// Vetores públicos dos BIPs, nunca chaves de ninguém.
// BIP84, conta 0 da frase de teste pública do BIP39.
const ZPUB =
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs'
// BIP32, vetor de teste 1, chave pública mestra.
const XPUB =
  'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8'

describe('btc: derivação', () => {
  it('zpub do BIP84 deriva o primeiro endereço do vetor', () => {
    expect(previewFirstAddress(ZPUB)).toBe('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu')
  })

  it('xpub do BIP32 deriva endereço legado de forma estável', () => {
    expect(previewFirstAddress(XPUB)).toBe('12CL4K2eVqj7hQTix7dM7CVHCkpP17Pry3')
  })

  it('descriptor wpkh com origem e <0;1> equivale à zpub', () => {
    const desc = `wpkh([73c5da0a/84h/0h/0h]${ZPUB}/<0;1>/*)`
    expect(previewFirstAddress(desc)).toBe('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu')
    const spec = parseBtcSource(desc)
    expect(spec.type).toBe('xpub')
    if (spec.type === 'xpub') {
      expect(spec.script).toBe('wpkh')
      expect(spec.chains).toEqual([[0], [1]])
    }
  })

  it('descriptor de cadeia única e sem cadeia', () => {
    const single = parseBtcSource(`wpkh(${ZPUB}/1/*)`)
    if (single.type === 'xpub') expect(single.chains).toEqual([[1]])
    const flat = parseBtcSource(`wpkh(${ZPUB}/*)`)
    if (flat.type === 'xpub') expect(flat.chains).toEqual([[]])
  })

  it('tipo de endereço escolhido na mão vence o prefixo', () => {
    expect(previewFirstAddress(ZPUB, 'sh-wpkh')).toMatch(/^3/)
    expect(previewFirstAddress(ZPUB, 'tr')).toMatch(/^bc1p/)
    expect(previewFirstAddress(ZPUB, 'pkh')).toMatch(/^1/)
    expect(previewFirstAddress(ZPUB, 'auto')).toMatch(/^bc1q/)
  })

  it('ignora checksum de descriptor colado', () => {
    expect(previewFirstAddress(`wpkh(${ZPUB}/<0;1>/*)#abcd1234`)).toBe(
      'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
    )
  })
})

describe('btc: entrada', () => {
  it('aceita endereço único conhecido', () => {
    // Endereço do bloco gênese, público.
    const genesis = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
    expect(parseBtcSource(genesis)).toEqual({ type: 'address', address: genesis })
    expect(previewFirstAddress(genesis)).toBe(genesis)
  })

  it('rejeita vazio, lixo, testnet e multisig', () => {
    expect(() => parseBtcSource('  ')).toThrow('Informe')
    expect(() => parseBtcSource('não é endereço')).toThrow('inválido')
    expect(() => parseBtcSource('tpub123')).toThrow('mainnet')
    expect(() => parseBtcSource('Zpub123')).toThrow('Multisig')
    expect(() => parseBtcSource(`wpkh(${ZPUB}/0/1/*)`)).toThrow('não suportado')
    expect(previewFirstAddress('lixo')).toBeNull()
  })

  it('bloqueia segredos antes de qualquer parse', () => {
    expect(looksLikeSecret(`xprv${'9'.repeat(40)}`)).toBe(true)
    expect(looksLikeSecret(Array(12).fill('palavra').join(' '))).toBe(true)
    expect(looksLikeSecret(ZPUB)).toBe(false)
    expect(() => parseBtcSource(`xprv${'9'.repeat(40)}`)).toThrow('Nunca insira')
  })
})
