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
  let planSent = 0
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

  // Planos/blocos: fim do bloco avisa o aluno para olhar a evolução
  // (e o coach, quando houver); semana fechada incompleta avisa o
  // coach para incentivar. notification_state evita repetir o aviso.
  // Se a migração de planos ainda não rodou, esta parte só não roda.
  try {
    const today = localParts('America/Sao_Paulo').date
    const { data: plans } = await supabase.from('training_plans')
      .select('id,coach_id,student_id,name,slots,block_start,block_end,block_weeks,status,origin,notification_state')
      .eq('status', 'ativo')
    for (const plan of plans ?? []) {
      const state = plan.notification_state ?? {}
      let changed = false
      const slots = Array.isArray(plan.slots) ? plan.slots : []
      const workoutIds = [...new Set(slots.map((slot) => slot.remoteWorkoutId).filter(Boolean))]
      const { data: sessions } = await supabase.from('sessions')
        .select('date,workout_id,plan_id')
        .eq('user_id', plan.student_id)
        .gte('date', plan.block_start).lte('date', plan.block_end)
      const mine = (sessions ?? []).filter((session) =>
        session.plan_id === plan.id || workoutIds.includes(session.workout_id))
      const addDays = (iso, days) => {
        const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + days)
        return d.toISOString().slice(0, 10)
      }
      if (today > plan.block_end && !state.endStudent) {
        planSent += await sendToUsers(supabase, [plan.student_id], {
          title: 'Bloco concluído! 🎉',
          body: `Veja como você evoluiu no bloco “${String(plan.name).slice(0, 60)}”.`,
          url: '/?aba=evolucao', tag: `ritmo-bloco-${plan.id}`,
        })
        state.endStudent = today; changed = true
        if (plan.coach_id && !state.endCoach) {
          planSent += await sendToUsers(supabase, [plan.coach_id], {
            title: 'Bloco terminado',
            body: `O bloco “${String(plan.name).slice(0, 60)}” terminou e o aluno foi avisado para olhar a evolução.`,
            url: '/?aba=alunos', tag: `ritmo-bloco-coach-${plan.id}`,
          })
          state.endCoach = today
        }
      }
      if (plan.coach_id && slots.length) {
        state.weekCoach = state.weekCoach ?? {}
        for (let week = 1; week <= plan.block_weeks; week++) {
          const weekStart = addDays(plan.block_start, (week - 1) * 7)
          const weekEnd = addDays(weekStart, 6)
          if (today <= weekEnd || state.weekCoach[String(week)]) continue
          const done = mine.filter((session) =>
            session.date >= weekStart && session.date <= weekEnd).length
          if (done < slots.length) {
            planSent += await sendToUsers(supabase, [plan.coach_id], {
              title: 'Aluno precisa de incentivo',
              body: `Na semana ${week} do bloco “${String(plan.name).slice(0, 50)}”, foram ${done} de ${slots.length} treinos. Que tal mandar um incentivo?`,
              url: '/?aba=alunos', tag: `ritmo-semana-${plan.id}-${week}`,
            })
          }
          state.weekCoach[String(week)] = today; changed = true
        }
      }
      if (changed) {
        await supabase.from('training_plans')
          .update({ notification_state: state }).eq('id', plan.id)
      }
    }
  } catch { /* planos ainda sem migração: lembrete comum segue normal */ }

  return res.status(200).json({ sent, planSent })
}
