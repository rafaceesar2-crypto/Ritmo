// Envio de Web Push do Ritmo (lado servidor, funções da Vercel).
//
// Variáveis de ambiente na Vercel (Settings → Environment Variables):
//   VAPID_PRIVATE_KEY          chave privada VAPID (nunca vai ao GitHub)
//   SUPABASE_SERVICE_ROLE_KEY  chave secreta do Supabase (Settings → API),
//                              só aqui no servidor, nunca no app
//   CRON_SECRET                segredo do lembrete agendado
// A URL do Supabase reaproveita VITE_SUPABASE_URL, já cadastrada.
// A chave pública VAPID fica no código (é pública por natureza) e tem
// que ser a mesma de src/push.ts e public/sw.js.
import * as webpush from 'web-push'
import { createClient } from '@supabase/supabase-js'

export const VAPID_PUBLIC_KEY =
  'BJIpfK2Hu_3QFtRH2XAuN0wSp0H06MbQ1iI5W-njukxokt79ahhkl8n_IPBf0zQlOLNj6ucvNWKEsKG_4UHhkzU'

export function serviceClient() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { persistSession: false } })
}

function configure() {
  const privateKey = process.env.VAPID_PRIVATE_KEY
  if (!privateKey) return false
  webpush.setVapidDetails(
    'https://ritmo-indol-one.vercel.app', VAPID_PUBLIC_KEY, privateKey)
  return true
}

/**
 * Envia a notificação para todos os aparelhos das pessoas indicadas.
 * Inscrição morta (404/410) é apagada do banco para não tentar de novo.
 * Retorna quantos aparelhos receberam.
 */
export async function sendToUsers(supabase, userIds, payload) {
  if (!userIds.length || !configure()) return 0
  const { data: subs, error } = await supabase.from('push_subscriptions')
    .select('id,endpoint,p256dh,auth').in('user_id', userIds)
  if (error || !subs?.length) return 0
  const body = JSON.stringify(payload)
  let sent = 0
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        body, { TTL: 60 * 60 * 12 })
      sent++
    } catch (e) {
      if (e?.statusCode === 404 || e?.statusCode === 410)
        await supabase.from('push_subscriptions').delete().eq('id', s.id)
    }
  }))
  return sent
}
