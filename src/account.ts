import { blockEndDate, type Session, type Workout } from './data'
import { getClient } from './supabase'

/**
 * Contas coach/aluno via Supabase Auth + banco com RLS (supabase/schema.sql).
 * Todas as funções aqui só são chamadas quando o Supabase está configurado
 * e há uma pessoa logada; no modo demonstração nada disto roda.
 */

export type Role = 'coach' | 'aluno'
export interface Profile {
  id: string; name: string; role: Role; inviteCode: string | null
  /** Administrador: marca por cima do perfil (continua coach/aluno). */
  isAdmin: boolean
}
export interface StudentInfo { id: string; name: string; since: string }
export interface StudentSession {
  studentId: string; studentName: string; workoutName: string
  date: string; effortDone: number | null
}
/** Treino enviado a um aluno, com o bloco de 8 semanas. */
export interface AssignmentInfo {
  id: string; workoutId: string; workoutName: string
  studentId: string; studentName: string; blockStart: string; blockEnd: string
}
/** Comentário do coach ou observação do aluno (mesma conversa). */
export interface CommentMsg {
  id: string; coachId: string; studentId: string; authorId: string
  authorRole: Role; workoutName: string | null; exerciseName: string | null
  text: string; readAt: string | null; createdAt: string
}
/** Sessão completa de um aluno, para a ficha de evolução do coach. */
export interface StudentSessionFull {
  id: string; workoutName: string; date: string; week: number | null
  effortDone: number | null; effortExpected: [number, number] | null
  sets: Session['sets']
}

function client() {
  const c = getClient()
  if (!c) throw new Error('Contas ainda não ativadas neste Ritmo.')
  return c
}

const friendly = (msg: string) =>
  /invalid login credentials/i.test(msg) ? 'E-mail ou senha não conferem.'
  : /user already registered/i.test(msg) ? 'Este e-mail já tem conta. Tente entrar.'
  : /password should be/i.test(msg) ? 'A senha precisa ter pelo menos 6 caracteres.'
  : /email not confirmed/i.test(msg) ? 'Confirme seu e-mail pelo link que enviamos e tente de novo.'
  : msg

/** Código de convite do coach: 6 caracteres fáceis de ditar (sem 0/O, 1/I). */
function makeInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from({ length: 6 }, () =>
    chars[Math.floor(Math.random() * chars.length)]).join('')
}

export async function currentUserId(): Promise<string | null> {
  const c = getClient(); if (!c) return null
  const { data } = await c.auth.getSession()
  return data.session?.user.id ?? null
}

export function onAuthChange(cb: (userId: string | null) => void) {
  const c = getClient(); if (!c) return () => {}
  const { data } = c.auth.onAuthStateChange((_e, session) => cb(session?.user.id ?? null))
  return () => data.subscription.unsubscribe()
}

export async function fetchProfile(userId: string): Promise<Profile | null> {
  const c = client()
  // is_admin pode ainda não existir se a migração do admin não rodou:
  // nesse caso lê sem a coluna e trata como não-admin, sem quebrar o login.
  let { data, error } = await c
    .from('profiles').select('id,name,role,invite_code,is_admin').eq('id', userId).maybeSingle()
  if (error && /is_admin/.test(error.message)) {
    const retry = await c
      .from('profiles').select('id,name,role,invite_code').eq('id', userId).maybeSingle()
    data = retry.data ? { ...retry.data, is_admin: false } : null
    error = retry.error
  }
  if (error) throw new Error(friendly(error.message))
  if (!data) return null
  return { id: data.id, name: data.name, role: data.role as Role,
    inviteCode: data.invite_code, isAdmin: !!data.is_admin }
}

/**
 * Cadastro: cria a conta e o perfil (coach ganha código de convite).
 * Se o projeto Supabase exigir confirmação de e-mail, a pessoa confirma
 * pelo link e entra depois; o perfil é criado no primeiro login a partir
 * dos dados guardados no cadastro (user_metadata).
 */
export async function signUp(email: string, password: string, name: string, role: Role) {
  const c = client()
  const { data, error } = await c.auth.signUp({
    email, password, options: { data: { name, role } },
  })
  if (error) throw new Error(friendly(error.message))
  if (data.session && data.user) {
    await ensureProfile(data.user.id, name, role)
    return { needsEmailConfirm: false }
  }
  return { needsEmailConfirm: true }
}

export async function signIn(email: string, password: string) {
  const c = client()
  const { data, error } = await c.auth.signInWithPassword({ email, password })
  if (error) throw new Error(friendly(error.message))
  const meta = data.user.user_metadata ?? {}
  if (meta.name && meta.role) await ensureProfile(data.user.id, meta.name, meta.role)
  return data.user.id
}

export async function signOut() {
  await client().auth.signOut()
}

/** Cria o perfil se ainda não existir (coach recebe código único). */
export async function ensureProfile(userId: string, name: string, role: Role): Promise<Profile> {
  const existing = await fetchProfile(userId)
  if (existing) return existing
  const c = client()
  for (let attempt = 0; attempt < 5; attempt++) {
    const invite = role === 'coach' ? makeInviteCode() : null
    const { data, error } = await c.from('profiles')
      .insert({ id: userId, name, role, invite_code: invite })
      .select('id,name,role,invite_code').single()
    if (!error && data)
      return { id: data.id, name: data.name, role: data.role as Role,
        inviteCode: data.invite_code, isAdmin: false }
    if (error && !/duplicate|unique/i.test(error.message)) throw new Error(friendly(error.message))
    // código repetido: tenta outro
  }
  throw new Error('Não consegui criar seu perfil. Tente de novo.')
}

/** Perfil da pessoa logada; cria a partir dos dados do cadastro se faltar. */
export async function fetchProfileOrCreate(userId: string): Promise<Profile | null> {
  const existing = await fetchProfile(userId)
  if (existing) return existing
  const { data } = await client().auth.getUser()
  const meta = data.user?.user_metadata ?? {}
  if (meta.name && meta.role) return ensureProfile(userId, meta.name, meta.role)
  return null
}

/** Aluno digita o código do coach e fica vinculado. Retorna o nome do coach. */
export async function linkToCoach(code: string): Promise<string> {
  const { data, error } = await client().rpc('link_to_coach', { p_code: code })
  if (error) throw new Error(friendly(error.message))
  return data as string
}

export async function unlink(coachId: string, studentId: string) {
  const { error } = await client().from('coach_students')
    .delete().eq('coach_id', coachId).eq('student_id', studentId)
  if (error) throw new Error(friendly(error.message))
}

/** Alunos vinculados a mim (sou coach). */
export async function fetchStudents(coachId: string): Promise<StudentInfo[]> {
  const c = client()
  const { data: links, error } = await c.from('coach_students')
    .select('student_id,created_at').eq('coach_id', coachId).order('created_at')
  if (error) throw new Error(friendly(error.message))
  if (!links?.length) return []
  const { data: people, error: e2 } = await c.from('profiles')
    .select('id,name').in('id', links.map((l) => l.student_id))
  if (e2) throw new Error(friendly(e2.message))
  const nameById = Object.fromEntries((people ?? []).map((p) => [p.id, p.name]))
  return links.map((l) => ({
    id: l.student_id, name: nameById[l.student_id] ?? 'Aluno', since: l.created_at,
  }))
}

/** Meu coach (sou aluno), se já vinculado. */
export async function fetchMyCoach(studentId: string): Promise<{ id: string; name: string } | null> {
  const c = client()
  const { data: links, error } = await c.from('coach_students')
    .select('coach_id').eq('student_id', studentId).limit(1)
  if (error) throw new Error(friendly(error.message))
  if (!links?.length) return null
  const { data: coach } = await c.from('profiles')
    .select('id,name').eq('id', links[0].coach_id).maybeSingle()
  return coach ? { id: coach.id, name: coach.name } : null
}

/**
 * Coach envia um treino para alunos: grava o treino no banco (ou atualiza
 * o existente) e cria os envios. Retorna o id do treino no banco.
 */
export async function sendWorkoutToStudents(
  coachId: string, workout: Workout, studentIds: string[],
  blockStart: string = new Date().toISOString().slice(0, 10),
): Promise<string> {
  const c = client()
  let remoteId = workout.remoteId
  if (remoteId) {
    const { error } = await c.from('workouts')
      .update({ name: workout.name, effort: workout.effort, items: workout.items,
        updated_at: new Date().toISOString() })
      .eq('id', remoteId).eq('coach_id', coachId)
    if (error) throw new Error(friendly(error.message))
  } else {
    const { data, error } = await c.from('workouts')
      .insert({ coach_id: coachId, name: workout.name, effort: workout.effort, items: workout.items })
      .select('id').single()
    if (error || !data) throw new Error(friendly(error?.message ?? 'Não consegui salvar o treino.'))
    remoteId = data.id as string
  }
  if (studentIds.length) {
    // Bloco padrão de 8 semanas; reenviar atualiza as datas do bloco.
    const { error } = await c.from('assignments').upsert(
      studentIds.map((sid) => ({ workout_id: remoteId, student_id: sid, assigned_by: coachId,
        block_start: blockStart, block_end: blockEndDate(blockStart) })),
      { onConflict: 'workout_id,student_id' })
    if (error) throw new Error(friendly(error.message))
  }
  return remoteId
}

/** Treinos que o coach criou no banco (para ele reenviar/editar). */
export async function fetchCoachWorkouts(coachId: string): Promise<Workout[]> {
  const { data, error } = await client().from('workouts')
    .select('id,name,effort,items').eq('coach_id', coachId).order('created_at', { ascending: false })
  if (error) throw new Error(friendly(error.message))
  return (data ?? []).map((w) => ({
    id: `remote-${w.id}`, remoteId: w.id, name: w.name,
    effort: w.effort as Workout['effort'], items: w.items as Workout['items'],
  }))
}

/** Treinos que o aluno recebeu do coach, mais recentes primeiro. */
export async function fetchReceivedWorkouts(studentId: string): Promise<Workout[]> {
  const c = client()
  const { data: sent, error } = await c.from('assignments')
    .select('id,workout_id,assigned_by,created_at,block_start,block_end').eq('student_id', studentId)
    .order('created_at', { ascending: false })
  if (error) throw new Error(friendly(error.message))
  if (!sent?.length) return []
  const [{ data: ws, error: e2 }, { data: coaches }] = await Promise.all([
    c.from('workouts').select('id,name,effort,items').in('id', sent.map((s) => s.workout_id)),
    c.from('profiles').select('id,name').in('id', [...new Set(sent.map((s) => s.assigned_by))]),
  ])
  if (e2) throw new Error(friendly(e2.message))
  const byId = Object.fromEntries((ws ?? []).map((w) => [w.id, w]))
  const coachName = Object.fromEntries((coaches ?? []).map((p) => [p.id, p.name]))
  return sent.flatMap((s) => {
    const w = byId[s.workout_id]; if (!w) return []
    return [{
      id: `coach-${w.id}`, remoteId: w.id, name: w.name,
      effort: w.effort as Workout['effort'], items: w.items as Workout['items'],
      origin: 'coach' as const, coachName: coachName[s.assigned_by] ?? 'seu coach',
      coachId: s.assigned_by, assignmentId: s.id,
      blockStart: s.block_start ?? undefined, blockEnd: s.block_end ?? undefined,
    }]
  })
}

/** Grava a sessão registrada na conta (o coach do aluno consegue ver). */
export async function pushSessionRemote(userId: string, s: Session, workoutRemoteId?: string) {
  const { error } = await client().from('sessions').insert({
    user_id: userId, workout_id: workoutRemoteId ?? null, workout_name: s.workoutName,
    date: s.date, week: s.week, effort_done: s.effortDone,
    effort_expected: s.effortExpected, sets: s.sets, note: s.note ?? null,
  })
  if (error) throw new Error(friendly(error.message))
}

/** Minhas sessões salvas na conta (para recuperar histórico em outro aparelho). */
export async function fetchMySessions(userId: string): Promise<Session[]> {
  const { data, error } = await client().from('sessions')
    .select('id,workout_id,workout_name,date,week,effort_done,effort_expected,sets,note')
    .eq('user_id', userId).order('date', { ascending: false }).limit(200)
  if (error) throw new Error(friendly(error.message))
  return (data ?? []).map((r) => ({
    id: r.id, workoutId: r.workout_id ?? '', workoutName: r.workout_name,
    date: r.date, week: r.week ?? 1, effortDone: r.effort_done ?? 0,
    effortExpected: (r.effort_expected as [number, number]) ?? [0, 0],
    sets: r.sets as Session['sets'], note: r.note ?? undefined,
  }))
}

/** Últimas sessões dos alunos do coach: quem treinou, quando, esforço. */
export async function fetchStudentSessions(students: StudentInfo[]): Promise<StudentSession[]> {
  if (!students.length) return []
  const { data, error } = await client().from('sessions')
    .select('user_id,workout_name,date,effort_done')
    .in('user_id', students.map((s) => s.id))
    .order('date', { ascending: false }).limit(30)
  if (error) throw new Error(friendly(error.message))
  const nameById = Object.fromEntries(students.map((s) => [s.id, s.name]))
  return (data ?? []).map((r) => ({
    studentId: r.user_id, studentName: nameById[r.user_id] ?? 'Aluno',
    workoutName: r.workout_name, date: r.date, effortDone: r.effort_done,
  }))
}

/** Todos os envios do coach, com datas do bloco (avisos de vencimento). */
export async function fetchCoachAssignments(coachId: string, students: StudentInfo[]): Promise<AssignmentInfo[]> {
  const c = client()
  const { data, error } = await c.from('assignments')
    .select('id,workout_id,student_id,block_start,block_end')
    .eq('assigned_by', coachId).order('block_end')
  if (error) throw new Error(friendly(error.message))
  if (!data?.length) return []
  const { data: ws } = await c.from('workouts').select('id,name')
    .in('id', [...new Set(data.map((a) => a.workout_id))])
  const wName = Object.fromEntries((ws ?? []).map((w) => [w.id, w.name]))
  const sName = Object.fromEntries(students.map((x) => [x.id, x.name]))
  return data.map((a) => ({
    id: a.id, workoutId: a.workout_id, workoutName: wName[a.workout_id] ?? 'Treino',
    studentId: a.student_id, studentName: sName[a.student_id] ?? 'Aluno',
    blockStart: a.block_start, blockEnd: a.block_end,
  }))
}

/** Renova o bloco por mais 8 semanas (a partir do fim atual ou de hoje, se já venceu). */
export async function renewAssignment(a: AssignmentInfo): Promise<AssignmentInfo> {
  const today = new Date().toISOString().slice(0, 10)
  const start = a.blockEnd >= today
    ? (() => { const d = new Date(a.blockEnd + 'T12:00:00'); d.setDate(d.getDate() + 1)
        return d.toISOString().slice(0, 10) })()
    : today
  const end = blockEndDate(start)
  const { error } = await client().from('assignments')
    .update({ block_start: start, block_end: end }).eq('id', a.id)
  if (error) throw new Error(friendly(error.message))
  return { ...a, blockStart: start, blockEnd: end }
}

const mapComment = (r: Record<string, unknown>): CommentMsg => ({
  id: r.id as string, coachId: r.coach_id as string, studentId: r.student_id as string,
  authorId: r.author_id as string, authorRole: r.author_role as Role,
  workoutName: (r.workout_name as string) ?? null,
  exerciseName: (r.exercise_name as string) ?? null,
  text: r.text as string, readAt: (r.read_at as string) ?? null,
  createdAt: r.created_at as string,
})
const COMMENT_COLS = 'id,coach_id,student_id,author_id,author_role,workout_name,exercise_name,text,read_at,created_at'

/** Conversa entre um coach e um aluno (comentários e observações), recentes primeiro. */
export async function fetchComments(coachId: string, studentId: string): Promise<CommentMsg[]> {
  const { data, error } = await client().from('comments').select(COMMENT_COLS)
    .eq('coach_id', coachId).eq('student_id', studentId)
    .order('created_at', { ascending: false }).limit(100)
  if (error) throw new Error(friendly(error.message))
  return (data ?? []).map(mapComment)
}

/** Observações recentes de todos os alunos do coach (caixa de entrada). */
export async function fetchStudentNotes(coachId: string): Promise<CommentMsg[]> {
  const { data, error } = await client().from('comments').select(COMMENT_COLS)
    .eq('coach_id', coachId).eq('author_role', 'aluno')
    .order('created_at', { ascending: false }).limit(30)
  if (error) throw new Error(friendly(error.message))
  return (data ?? []).map(mapComment)
}

/** Recados do coach para mim (sou aluno). */
export async function fetchCoachComments(studentId: string): Promise<CommentMsg[]> {
  const { data, error } = await client().from('comments').select(COMMENT_COLS)
    .eq('student_id', studentId).eq('author_role', 'coach')
    .order('created_at', { ascending: false }).limit(30)
  if (error) throw new Error(friendly(error.message))
  return (data ?? []).map(mapComment)
}

/** Envia comentário (coach) ou observação (aluno), opcionalmente ligada a treino/exercício. */
export async function postComment(args: {
  coachId: string; studentId: string; authorId: string; authorRole: Role
  text: string; workoutId?: string; workoutName?: string
  exerciseId?: string; exerciseName?: string
}): Promise<CommentMsg> {
  const { data, error } = await client().from('comments').insert({
    coach_id: args.coachId, student_id: args.studentId, author_id: args.authorId,
    author_role: args.authorRole, text: args.text,
    workout_id: args.workoutId ?? null, workout_name: args.workoutName ?? null,
    exercise_id: args.exerciseId ?? null, exercise_name: args.exerciseName ?? null,
  }).select(COMMENT_COLS).single()
  if (error || !data) throw new Error(friendly(error?.message ?? 'Não consegui enviar.'))
  return mapComment(data)
}

/** Marca mensagens recebidas como lidas. */
export async function markCommentsRead(ids: string[]) {
  if (!ids.length) return
  await client().from('comments')
    .update({ read_at: new Date().toISOString() }).in('id', ids).is('read_at', null)
}

/** Sessões completas de um aluno (ficha de evolução na aba Alunos). */
export async function fetchStudentSessionsFull(studentId: string): Promise<StudentSessionFull[]> {
  const { data, error } = await client().from('sessions')
    .select('id,workout_name,date,week,effort_done,effort_expected,sets')
    .eq('user_id', studentId).order('date', { ascending: false }).limit(60)
  if (error) throw new Error(friendly(error.message))
  return (data ?? []).map((r) => ({
    id: r.id, workoutName: r.workout_name, date: r.date, week: r.week,
    effortDone: r.effort_done,
    effortExpected: (r.effort_expected as [number, number]) ?? null,
    sets: r.sets as Session['sets'],
  }))
}

/* ---------------- Administrador (aba Admin) ---------------- */

export interface AdminUser {
  id: string; name: string; role: Role; isAdmin: boolean
  inviteCode: string | null; createdAt: string; students: number
}
export interface AdminOverview {
  coaches: number; alunos: number; workouts: number
  sessions: number; comments: number; users: AdminUser[]; removedIds: string[]
}

/** Visão geral do admin: contadores, usuários e contas removidas. */
export async function fetchAdminOverview(): Promise<AdminOverview> {
  const c = client()
  const count = async (table: string) => {
    const { count: n, error } = await c.from(table)
      .select('*', { count: 'exact', head: true })
    if (error) throw new Error(friendly(error.message))
    return n ?? 0
  }
  const [{ data: people, error }, { data: links }, workouts, sessions, comments,
    { data: removed }] = await Promise.all([
    c.from('profiles').select('id,name,role,invite_code,is_admin,created_at')
      .order('created_at'),
    c.from('coach_students').select('coach_id'),
    count('workouts'), count('sessions'), count('comments'),
    c.from('removed_users').select('user_id'),
  ])
  if (error) throw new Error(friendly(error.message))
  const studentsByCoach: Record<string, number> = {}
  for (const l of links ?? []) studentsByCoach[l.coach_id] = (studentsByCoach[l.coach_id] ?? 0) + 1
  const users: AdminUser[] = (people ?? []).map((p) => ({
    id: p.id, name: p.name, role: p.role as Role, isAdmin: !!p.is_admin,
    inviteCode: p.invite_code, createdAt: p.created_at,
    students: studentsByCoach[p.id] ?? 0,
  }))
  return {
    coaches: users.filter((u) => u.role === 'coach').length,
    alunos: users.filter((u) => u.role === 'aluno').length,
    workouts, sessions, comments, users,
    removedIds: (removed ?? []).map((r) => r.user_id),
  }
}

async function adminRpc(fn: string, args: Record<string, unknown>) {
  const { error } = await client().rpc(fn, args)
  if (error) throw new Error(friendly(error.message))
}
export const adminSetRole = (userId: string, role: Role) =>
  adminRpc('admin_set_role', { p_user: userId, p_role: role })
export const adminSetAdmin = (userId: string, admin: boolean) =>
  adminRpc('admin_set_admin', { p_user: userId, p_admin: admin })
export const adminRemoveUser = (userId: string) =>
  adminRpc('admin_remove_user', { p_user: userId })
export const adminRestoreUser = (userId: string) =>
  adminRpc('admin_restore_user', { p_user: userId })
