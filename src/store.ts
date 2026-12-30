import { useEffect, useState } from 'react'
import { AppState, initialState } from './data'

const KEY = 'ritmo-web-v1'

function load(): AppState {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const saved = JSON.parse(raw)
      // Aparelho de antes da progressão: bloco pessoal continua de 8
      // semanas até a pessoa trocar em Ajustes.
      if (saved.blockWeeks !== 4 && saved.blockWeeks !== 8) saved.blockWeeks = 8
      return { ...initialState(), ...saved }
    }
  } catch { /* ignora e começa do zero */ }
  return initialState()
}

/** Estado do app salvo no aparelho (modo demo/local). */
export function useAppState() {
  const [state, setState] = useState<AppState>(load)
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* sem espaço */ } }, [state])
  return [state, setState] as const
}
