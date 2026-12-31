import { useEffect, useState } from 'react'
import { AppState, Exercise, M10_EXTRA_EXERCISES, initialState, seedExercises } from './data'

const KEY = 'ritmo-web-v1'

function load(): AppState {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const saved = JSON.parse(raw)
      // Aparelho de antes da progressão: bloco pessoal continua de 8
      // semanas até a pessoa trocar em Ajustes.
      if (saved.blockWeeks !== 4 && saved.blockWeeks !== 8) saved.blockWeeks = 8
      const merged = { ...initialState(), ...saved }
      // Localização: exercício da biblioteca padrão ganha o nome em
      // português e os apelidos de busca, sem trocar o id (treinos e
      // registros antigos continuam apontando para ele). Exercício
      // criado pela pessoa fica como está.
      const padrao = new Map([...seedExercises(), ...M10_EXTRA_EXERCISES]
        .map((e) => [e.id, e]))
      merged.exercises = (merged.exercises ?? []).map((e: Exercise) => {
        const novo = padrao.get(e.id)
        return novo ? { ...e, name: novo.name, group: novo.group, aliases: novo.aliases } : e
      })
      return merged
    }
  } catch { /* ignora e começa do zero */ }
  return initialState()
}

/** Estado do aplicativo salvo no aparelho (modo demo/local). */
export function useAppState() {
  const [state, setState] = useState<AppState>(load)
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* sem espaço */ } }, [state])
  return [state, setState] as const
}
