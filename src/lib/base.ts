/** Saldo de USDC na rede Base via eth_call (balanceOf) no RPC público. */
import { withTimeout } from './net'

const RPC = 'https://mainnet.base.org'
const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const BALANCE_OF = '0x70a08231'
const DECIMALS = 6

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
  const j = await res.json()
  if (j.error) throw new Error(j.error.message ?? 'Erro no RPC')
  const raw = BigInt(j.result === '0x' ? 0 : j.result)
  const unit = 10n ** BigInt(DECIMALS)
  return Number(raw / unit) + Number(raw % unit) / Number(unit)
}
