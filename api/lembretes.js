// Lembrete de hora de treinar.
//
// Quem chama: o pg_cron do Supabase a cada 15 minutos (passo opcional
// no fim de supabase/migracao-notificacoes.sql) e/ou o cron diário da
// Vercel (vercel.json) como reserva — no plano gratuito a Vercel só
// permite cron 1x por dia, por isso o pg_cron é o caminho principal
// para o lembrete sair perto da hora escolhida.
//
// Autenticação: segredo compartilhado. Aceita o cabeçalho do cron da
// Vercel (Authorization: Bearer CRON_SECRET, automático quando a
// variável existe) ou x-cron-secret (usado pelo pg_cron).
//
// Regra: envia se hoje é um dos dias escolhidos, já passou da hora no
// fuso da pessoa, não passou de 3h de atraso (para o cron diário de
// reserva não mandar lembrete de madrugada) e ainda não foi enviado
// hoje (last_reminder_on).
import { sendToUsers, serviceClient } from './_push.js'

function localParts(timezone, now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, weekday: 'short',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  const parts = Object.fromEntries(
    fmt.formatToParts(now).map((p) => [p.type, p.value]))
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    .indexOf(parts.weekday)
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
    weekday,
  }
}

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET
  const given = req.headers['x-cron-secret'] ||
    (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!secret || given !== secret)
    return res.status(401).json({ error: 'segredo invalido' })

  const supabase = serviceClient()
  if (!supabase) return res.status(503).json({ error: 'nao configurado' })

  const { data: prefs, error } = await supabase.from('notification_prefs')
    .select('user_id,reminder_time,reminder_days,timezone,last_reminder_on')
    .eq('reminder_enabled', true).not('reminder_time', 'is', null)
  if (error) return res.status(500).json({ error: error.message })

  let sent = 0
  for (const p of prefs ?? []) {
    let local
    try { local = localParts(p.timezone || 'America/Sao_Paulo') }
    catch { continue }
    if (p.last_reminder_on === local.date) continue
    if (!(p.reminder_days ?? []).includes(local.weekday)) continue
    const [h, m] = String(p.reminder_time).split(':').map(Number)
    const due = h * 60 + m
    if (local.minutes < due || local.minutes > due + 180) continue

    const n = await sendToUsers(supabase, [p.user_id], {
      title: 'Hora de treinar 💪',
      body: 'Seu treino de hoje está te esperando no Ritmo.',
      url: '/?aba=inicio', tag: 'ritmo-lembrete',
    })
    // Marca como enviado mesmo sem aparelho inscrito, para não ficar
    // tentando a cada 15 minutos o resto do dia.
    await supabase.from('notification_prefs')
      .update({ last_reminder_on: local.date }).eq('user_id', p.user_id)
    sent += n
  }
  return res.status(200).json({ sent })
}
