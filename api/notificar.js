// POST /api/notificar — avisa pessoas vinculadas a quem chamou.
//
// Segurança: quem chama prova quem é com o token da sessão do Supabase
// (Authorization: Bearer ...). O servidor confere o vínculo no banco:
//   treino/recado  -> quem chama é coach e cada destinatário é aluno dele
//   observacao     -> quem chama é aluno e o destinatário é coach dele
//   teste          -> só para a própria pessoa
// Sem vínculo, nada é enviado: isto não vira um canal de spam aberto.
// Título e texto são montados aqui, a partir do nome real de quem
// chamou; do app só vem o nome do treino / trecho da mensagem.
import { sendToUsers, serviceClient } from './_push.js'

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' })
  const supabase = serviceClient()
  if (!supabase) return res.status(503).json({ error: 'notificacoes nao configuradas' })

  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!token) return res.status(401).json({ error: 'sem sessao' })
  const { data: auth, error: authError } = await supabase.auth.getUser(token)
  if (authError || !auth?.user) return res.status(401).json({ error: 'sessao invalida' })
  const me = auth.user.id

  const { type, recipientIds, workoutName, text } = req.body ?? {}
  const ids = [...new Set(Array.isArray(recipientIds) ? recipientIds : [])]
    .filter((id) => typeof id === 'string').slice(0, 50)
  if (!ids.length) return res.status(400).json({ error: 'sem destinatario' })

  const { data: myProfile } = await supabase.from('profiles')
    .select('name,role').eq('id', me).maybeSingle()
  const myName = clip(myProfile?.name, 40) || 'Alguém do Ritmo'

  let allowed = []
  let payload = null
  if (type === 'teste') {
    allowed = ids.filter((id) => id === me)
    payload = { title: 'Ritmo 🔔', body: 'Notificação de teste: está funcionando!',
      url: '/?aba=ajustes', tag: 'ritmo-teste' }
  } else if (type === 'treino' || type === 'plano' || type === 'recado') {
    if (myProfile?.role !== 'coach') return res.status(403).json({ error: 'so coach' })
    const { data: links } = await supabase.from('coach_students')
      .select('student_id').eq('coach_id', me).in('student_id', ids)
    allowed = (links ?? []).map((l) => l.student_id)
    payload = type === 'plano'
      ? { title: 'Plano novo do seu coach 💪',
          body: `${myName} montou${workoutName ? ` o bloco “${clip(workoutName, 60)}”` : ' um bloco novo'} para você.`,
          url: '/?aba=inicio', tag: 'ritmo-plano' }
      : type === 'treino'
      ? { title: 'Treino novo do seu coach 💪',
          body: `${myName} enviou${workoutName ? ` “${clip(workoutName, 60)}”` : ' um treino novo'} para você.`,
          url: '/?aba=treinos', tag: 'ritmo-treino' }
      : { title: `Recado de ${myName} 📩`,
          body: clip(text, 140) || 'Seu coach deixou um recado para você.',
          url: '/?aba=inicio', tag: 'ritmo-recado' }
  } else if (type === 'observacao') {
    if (myProfile?.role !== 'aluno') return res.status(403).json({ error: 'so aluno' })
    const { data: links } = await supabase.from('coach_students')
      .select('coach_id').eq('student_id', me).in('coach_id', ids)
    allowed = (links ?? []).map((l) => l.coach_id)
    payload = { title: `Observação de ${myName} 📩`,
      body: clip(text, 140) || 'Um aluno mandou uma observação.',
      url: '/?aba=alunos', tag: 'ritmo-observacao' }
  } else {
    return res.status(400).json({ error: 'tipo invalido' })
  }

  if (!allowed.length) return res.status(403).json({ error: 'sem vinculo', sent: 0 })
  const sent = await sendToUsers(supabase, allowed, payload)
  return res.status(200).json({ sent })
}
