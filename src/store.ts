import { useEffect, useState } from 'react'
import { AppState, initialState } from './data'

const KEY = 'ritmo-web-v1'

function load(): AppState {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return { ...initialState(), ...JSON.parse(raw) }
  } catch { /* ignora e começa do zero */ }
  return initialState()
}

/** Estado do app salvo no aparelho (modo demo/local). */
export function useAppState() {
  const [state, setState] = useState<AppState>(load)
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* sem espaço */ } }, [state])
  return [state, setState] as const
}
