/** Saldo de USDC na rede Base via eth_call (balanceOf) no RPC público. */
import { readJson, withTimeout } from './net'
import { isRecord } from './validate'

const RPC = 'https://mainnet.base.org'
const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const BALANCE_OF = '0x70a08231'
const DECIMALS = 6
/** Teto são: bem acima de todo o USDC que existe, abaixo do que o cofre recusa. */
const MAX_USDC = 1e12

export const isEvmAddress = (a: string) => /^0x[0-9a-fA-F]{40}$/.test(a.trim())

export async function fetchUsdcBalance(address: string, signal?: AbortSignal): Promise<number> {
  const addr = address.trim()
  if (!isEvmAddress(addr)) throw new Error('Endereço EVM inválido')
  const data = BALANCE_OF + addr.slice(2).toLowerCase().padStart(64, '0')
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_call',
      params: [{ to: USDC_BASE, data }, 'latest'],
    }),
    signal: withTimeout(signal, 15_000),
  })
  if (!res.ok) throw new Error(`RPC Base respondeu ${res.status}`)
  const j = await readJson(res, 64_000, 'RPC da Base devolveu uma resposta grande demais', 'Resposta do RPC da Base inválida')
  if (!isRecord(j)) throw new Error('Resposta do RPC da Base inválida')
  // Erro do servidor nunca entra cru: o texto dele ia pro cofre sem teto,
  // e erro gigante fazia a abertura recusar o cofre inteiro.
  if (j.error !== undefined) throw new Error('RPC da Base recusou a consulta')
  // uint256 do ABI: 0x e até 64 dígitos hexadecimais, nada além disso.
  if (typeof j.result !== 'string' || !/^0x[0-9a-fA-F]{0,64}$/.test(j.result)) {
    throw new Error('Resposta do RPC da Base inválida')
  }
  const raw = BigInt(j.result === '0x' ? 0 : j.result)
  const unit = 10n ** BigInt(DECIMALS)
  if (raw > BigInt(MAX_USDC) * unit) throw new Error('Saldo de USDC fora dos limites')
  return Number(raw / unit) + Number(raw % unit) / Number(unit)
}
