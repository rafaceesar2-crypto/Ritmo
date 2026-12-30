import { createClient, SupabaseClient } from '@supabase/supabase-js'
import type { Feedback } from './data'

/**
 * Supabase é opcional. Sem as variáveis de ambiente, o Ritmo roda 100% no
 * modo demonstração local (dados no aparelho de cada pessoa, sem conta) e
 * nada aqui é chamado.
 *
 * Com VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY configuradas, entram as
 * contas: cadastro/login com e-mail e senha, perfis coach e aluno, vínculo
 * por código de convite e envio de treinos do coach para os alunos.
 * Para ativar: crie o projeto no Supabase, rode supabase/schema.sql e
 * defina as duas variáveis (na Vercel ou no .env). Veja o README.
 */
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabaseEnabled = Boolean(url && anon)
let client: SupabaseClient | null = null
export function getClient(): SupabaseClient | null {
  if (!supabaseEnabled) return null
  client ??= createClient(url!, anon!)
  return client
}

/** Envia a opinião para o banco quando há conta logada (não bloqueia o uso). */
export async function pushFeedback(f: Feedback) {
  const c = getClient(); if (!c) return
  try {
    const { data } = await c.auth.getUser()
    if (!data.user) return
    await c.from('feedback').insert({ user_id: data.user.id, stars: f.stars, text: f.text })
  } catch { /* opinião continua salva no aparelho */ }
}
