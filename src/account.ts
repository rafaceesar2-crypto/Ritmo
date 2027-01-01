import { blockEndDate, workoutBlockWeeks, type BlockWeeks, type Measurement, type PersonProfile, type Session, type TrainingPlan, type Workout, type WorkoutFolder } from './data'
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
  /** Dados da aba Perfil (foto reduzida em base64, nascimento, peso, altura). */
  person: PersonProfile
}
export interface StudentInfo { id: string; name: string; since: string; person?: PersonProfile }
export interface StudentSession {
  studentId: string; studentName: string; workoutName: string
  workoutId?: string | null; planId?: string | null; planSlot?: string | null
  date: string; effortDone: number | null
}
/** Treino enviado a um aluno, com o bloco de 4 ou 8 semanas. */
export interface AssignmentInfo {
  id: string; workoutId: string; workoutName: string
  studentId: string; studentName: string; blockStart: string; blockEnd: string
  blockWeeks: BlockWeeks
}
/** Tamanho do bloco de um envio: coluna nova, ou inferido das datas
 *  (envio antigo, de antes da migração da progressão). */
const assignmentWeeks = (r: Record<string, unknown>): BlockWeeks => {
  if (r.block_weeks === 4 || r.block_weeks === 8) return r.block_weeks
  const start = new Date(String(r.block_start) + 'T12:00:00').getTime()
  const end = new Date(String(r.block_end) + 'T12:00:00').getTime()
  const days = Math.round((end - start) / 86400000) + 1
  return days <= 35 ? 4 : 8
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
  blockWeeks: BlockWeeks | null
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
  : /email not confirmed/i.test(msg) ? 'Confirme seu e-mail pelo endereço que enviamos e tente de novo.'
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

const PERSON_COLS = 'birth_date,weight_kg,height_cm,photo'
export const personFromRow = (r: Record<string, unknown> | null | undefined,
  name = ''): PersonProfile => ({
  name, birthDate: (r?.birth_date as string) ?? '',
  weightKg: r?.weight_kg != null ? Number(r.weight_kg) : null,
  heightCm: r?.height_cm != null ? Number(r.height_cm) : null,
  photo: (r?.photo as string) ?? '',
})
const profileFromRow = (data: Record<string, unknown>): Profile => ({
  id: data.id as string, name: data.name as string, role: data.role as Role,
  inviteCode: (data.invite_code as string) ?? null, isAdmin: !!data.is_admin,
  person: personFromRow(data, data.name as string),
})

export async function fetchProfile(userId: string): Promise<Profile | null> {
  const c = client()
  // Colunas novas (is_admin, perfil) podem ainda não existir se as
  // migrações não rodaram: nesse caso lê o básico e segue sem quebrar.
  let { data, error } = await c.from('profiles')
    .select(`id,name,role,invite_code,is_admin,${PERSON_COLS}`)
    .eq('id', userId).maybeSingle()
  if (error && /is_admin|birth_date|weight_kg|height_cm|photo/.test(error.message)) {
    const retry = await c.from('profiles')
      .select('id,name,role,invite_code').eq('id', userId).maybeSingle()
    data = retry.data as typeof data; error = retry.error
  }
  if (error) throw new Error(friendly(error.message))
  if (!data) return null
  return profileFromRow(data as Record<string, unknown>)
}

/** Salva os dados da aba Perfil na conta (sincroniza entre aparelhos).
 *  Confirma que a linha foi mesmo atualizada: update barrado por RLS
 *  afeta 0 linhas SEM gerar erro, e era assim que o perfil "salvava"
 *  no celular mas não aparecia no outro aparelho. */
export async function updatePersonProfile(userId: string, person: PersonProfile) {
  const { data, error } = await client().from('profiles').update({
    name: person.name.trim(), birth_date: person.birthDate || null,
    weight_kg: person.weightKg, height_cm: person.heightCm,
    photo: person.photo || null,
  }).eq('id', userId).select('id')
  if (error) throw new Error(/birth_date|weight_kg|height_cm|photo/.test(error.message)
    ? 'Para sincronizar o perfil, rode a migração supabase/migracao-perfil-blocos.sql no Supabase.'
    : friendly(error.message))
  if (!data?.length) throw new Error(
    'O perfil ficou só neste aparelho: o banco não aceitou a gravação. ' +
    'Rode a migração supabase/migracao-sincronia-perfil.sql no Supabase e salve de novo.')
}

/** Perfil (foto, idade, peso, altura) de uma pessoa vinculada/admin. */
export async function fetchPersonOf(userId: string): Promise<PersonProfile | null> {
  const { data, error } = await client().from('profiles')
    .select(`name,${PERSON_COLS}`).eq('id', userId).maybeSingle()
  if (error || !data) return null
  return personFromRow(data as Record<string, unknown>, data.name)
}

/* ---------------- Medidas corporais (avaliações em cm) ---------------- */
const MEASURE_COLS: Record<string, string> = {
  waist: 'waist', hip: 'hip', chest: 'chest', shoulders: 'shoulders',
  armRight: 'arm_right', armLeft: 'arm_left',
  forearmRight: 'forearm_right', forearmLeft: 'forearm_left',
  thighRight: 'thigh_right', thighLeft: 'thigh_left',
  calfRight: 'calf_right', calfLeft: 'calf_left',
}
const measureFromRow = (r: Record<string, unknown>): Measurement => ({
  id: r.id as string, date: r.date as string,
  values: Object.fromEntries(Object.entries(MEASURE_COLS)
    .filter(([, col]) => r[col] != null)
    .map(([key, col]) => [key, Number(r[col])])),
})
const measureToRow = (userId: string, m: Measurement) => ({
  id: m.id, user_id: userId, date: m.date,
  ...Object.fromEntries(Object.entries(MEASURE_COLS)
    .map(([key, col]) => [col, m.values[key as keyof typeof m.values] ?? null])),
})

export async function fetchMeasurements(userId: string): Promise<Measurement[]> {
  const { data, error } = await client().from('measurements')
    .select('*').eq('user_id', userId).order('date', { ascending: false })
  // Erro aqui NÃO vira lista vazia em silêncio: quem chama decide o aviso.
  if (error) throw new Error(friendly(error.message))
  return (data ?? []).map((r) => measureFromRow(r as Record<string, unknown>))
}
export async function saveMeasurementRemote(userId: string, m: Measurement) {
  const { data, error } = await client().from('measurements')
    .upsert(measureToRow(userId, m), { onConflict: 'id' }).select('id')
  if (error) throw new Error(friendly(error.message))
  if (!data?.length) throw new Error(
    'A avaliação ficou só neste aparelho: o banco não aceitou a gravação. ' +
    'Rode a migração supabase/migracao-sincronia-perfil.sql no Supabase e salve de novo.')
}
export async function deleteMeasurementRemote(id: string) {
  const { error } = await client().from('measurements').delete().eq('id', id)
  if (error) throw new Error(friendly(error.message))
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
        inviteCode: data.invite_code, isAdmin: false,
        person: personFromRow(null, data.name) }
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
  let { data: people, error: e2 } = await c.from('profiles')
    .select(`id,name,${PERSON_COLS}`).in('id', links.map((l) => l.student_id))
  if (e2) {
    const retry = await c.from('profiles').select('id,name')
      .in('id', links.map((l) => l.student_id))
    people = retry.data as typeof people; e2 = retry.error
  }
  if (e2) throw new Error(friendly(e2.message))
  const byId = Object.fromEntries((people ?? []).map((p) => [p.id, p]))
  return links.map((l) => ({
    id: l.student_id, name: byId[l.student_id]?.name ?? 'Aluno', since: l.created_at,
    person: byId[l.student_id]
      ? personFromRow(byId[l.student_id] as Record<string, unknown>, byId[l.student_id].name)
      : undefined,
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

const workoutFromRow = (w: Record<string, unknown>, id: string): Workout => ({
  id, remoteId: w.id as string, name: w.name as string,
  effort: w.effort as Workout['effort'], items: w.items as Workout['items'],
  kind: (w.kind as Workout['kind']) ?? 'forca',
  warmup: (w.warmup as string) ?? undefined,
  conditioning: (w.conditioning as string) ?? undefined,
  accessories: (w.accessories as string) ?? undefined,
  folderId: (w.folder_id as string) ?? null,
  tags: Array.isArray(w.tags) ? (w.tags as string[]) : [],
  blockWeeks: w.block_weeks === 4 ? 4 : 8,
  progression: (w.progression as Workout['progression']) ?? undefined,
  inLibrary: w.in_library !== false,
  planId: (w.plan_id as string) ?? undefined,
  source: w.in_library === false ? 'individual' : 'biblioteca',
  createdAt: (w.created_at as string) ?? undefined,
})
const isUuid = (v?: string | null) =>
  !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
/** Colunas que podem ainda não existir se uma migração não rodou. */
const missingCol = (m: string) =>
  /kind|warmup|conditioning|accessories|folder_id|tags|block_weeks|progression|in_library|plan_id|plan_slot|training_plans/.test(m)
const missingProgressionCol = (m: string) => /block_weeks|progression/.test(m)
const PROGRESSION_MIGRATION =
  'Para sincronizar a progressão por semana, rode a migração ' +
  'supabase/migracao-progressao.sql no Supabase e salve o treino de novo. ' +
  'O treino ficou salvo neste aparelho.'
const workoutPayload = (workout: Workout) => ({
  name: workout.name, effort: workout.effort, items: workout.items,
  kind: workout.kind ?? 'forca', warmup: workout.warmup || null,
  conditioning: workout.conditioning || null,
  accessories: workout.accessories || null,
  folder_id: isUuid(workout.folderId) ? workout.folderId : null,
  tags: workout.tags ?? [],
  block_weeks: workoutBlockWeeks(workout),
  progression: workout.progression ?? {},
  in_library: workout.inLibrary !== false,
  plan_id: isUuid(workout.planId) ? workout.planId : null,
})

/**
 * Salva um treino da biblioteca do coach/admin na conta (cria ou atualiza),
 * para a biblioteca ser a mesma no celular e no PC. Sem as colunas novas
 * (migração pendente), salva o básico e a pasta/etiquetas ficam no aparelho.
 * Retorna o id do treino no banco.
 */
export async function saveWorkoutRemote(ownerId: string, workout: Workout): Promise<string> {
  const c = client()
  const full = workoutPayload(workout)
  const { folder_id: _f, tags: _t, in_library: _il, plan_id: _pi, ...noLibrary } = full
  const { block_weeks: _bw, progression: _pr, ...noProgression } = noLibrary
  const { kind: _k, warmup: _w, conditioning: _c, accessories: _a, ...base } = noProgression
  const tries = [full, noLibrary, noProgression, base]
  // Progressão/bloco de 4 não somem em silêncio: sem a migração, o erro
  // aparece na tela em vez de salvar o treino sem a progressão.
  const carriesProgression = workoutBlockWeeks(workout) === 4
    || !!workout.progression && Object.keys(workout.progression).length > 0
  let lastError: Error | null = null
  for (const payload of tries) {
    if (workout.remoteId) {
      const { data, error } = await c.from('workouts')
        .update({ ...payload, updated_at: new Date().toISOString() })
        .eq('id', workout.remoteId).eq('coach_id', ownerId).select('id')
      if (!error && data?.length) return workout.remoteId
      if (!error) throw new Error('O banco não aceitou salvar o treino na conta.')
      lastError = new Error(friendly(error.message))
      if (missingProgressionCol(error.message) && carriesProgression)
        throw new Error(PROGRESSION_MIGRATION)
      if (!missingCol(error.message)) throw lastError
    } else {
      const { data, error } = await c.from('workouts')
        .insert({ coach_id: ownerId, ...payload }).select('id').single()
      if (!error && data) return data.id as string
      lastError = new Error(friendly(error?.message ?? 'Não consegui salvar o treino.'))
      if (error && missingProgressionCol(error.message) && carriesProgression)
        throw new Error(PROGRESSION_MIGRATION)
      if (!error || !missingCol(error.message)) throw lastError
    }
  }
  throw lastError ?? new Error('Não consegui salvar o treino.')
}

/** Exclui o treino da conta (envios dele para alunos caem junto). */
export async function deleteWorkoutRemote(ownerId: string, remoteId: string) {
  const { error } = await client().from('workouts')
    .delete().eq('id', remoteId).eq('coach_id', ownerId)
  if (error) throw new Error(friendly(error.message))
}

/* ---------------- Biblioteca: pastas do coach/admin ---------------- */
/** Pastas da minha biblioteca. Sem a migração, devolve lista vazia e a
 *  biblioteca segue local neste aparelho. */
export async function fetchFolders(ownerId: string): Promise<WorkoutFolder[]> {
  const { data, error } = await client().from('workout_folders')
    .select('id,name').eq('owner_id', ownerId).order('name')
  if (error) {
    if (/workout_folders/.test(error.message)) return []
    throw new Error(friendly(error.message))
  }
  return (data ?? []).map((f) => ({ id: f.id, remoteId: f.id, name: f.name }))
}
export async function createFolderRemote(ownerId: string, name: string): Promise<WorkoutFolder> {
  const { data, error } = await client().from('workout_folders')
    .insert({ owner_id: ownerId, name }).select('id,name').single()
  if (error || !data) throw new Error(/workout_folders/.test(error?.message ?? '')
    ? 'Para sincronizar as pastas, rode a migração supabase/migracao-biblioteca.sql no Supabase.'
    : friendly(error?.message ?? 'Não consegui criar a pasta.'))
  return { id: data.id, remoteId: data.id, name: data.name }
}
export async function renameFolderRemote(ownerId: string, folder: WorkoutFolder, name: string) {
  if (!folder.remoteId) return
  const { data, error } = await client().from('workout_folders')
    .update({ name }).eq('id', folder.remoteId).eq('owner_id', ownerId).select('id')
  if (error) throw new Error(friendly(error.message))
  if (!data?.length) throw new Error('O banco não aceitou renomear a pasta.')
}
/** Excluir pasta não apaga treinos: o banco solta a pasta deles (set null). */
export async function deleteFolderRemote(ownerId: string, folder: WorkoutFolder) {
  if (!folder.remoteId) return
  const { error } = await client().from('workout_folders')
    .delete().eq('id', folder.remoteId).eq('owner_id', ownerId)
  if (error) throw new Error(friendly(error.message))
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
  const remoteId = await saveWorkoutRemote(coachId, workout)
  if (studentIds.length) {
    // Bloco do treino (4 ou 8 semanas); reenviar atualiza as datas.
    const weeks = workoutBlockWeeks(workout)
    const rows = studentIds.map((sid) => ({ workout_id: remoteId, student_id: sid,
      assigned_by: coachId, block_start: blockStart,
      block_end: blockEndDate(blockStart, weeks), block_weeks: weeks }))
    let { error } = await c.from('assignments')
      .upsert(rows, { onConflict: 'workout_id,student_id' })
    if (error && missingProgressionCol(error.message)) {
      // Sem a migração, o envio segue com as datas certas do bloco;
      // só a coluna do tamanho fica para depois.
      const retry = await c.from('assignments').upsert(
        rows.map(({ block_weeks: _bw, ...r }) => r),
        { onConflict: 'workout_id,student_id' })
      error = retry.error
    }
    if (error) throw new Error(friendly(error.message))
  }
  return remoteId
}

/** Treinos que o coach criou no banco (para ele reenviar/editar). */
export async function fetchCoachWorkouts(coachId: string): Promise<Workout[]> {
  const cols = [
    'id,name,effort,items,kind,warmup,conditioning,accessories,folder_id,tags,block_weeks,progression,in_library,plan_id,created_at',
    'id,name,effort,items,kind,warmup,conditioning,accessories,folder_id,tags,created_at',
    'id,name,effort,items,kind,warmup,conditioning,accessories,created_at',
    'id,name,effort,items,created_at',
  ]
  let data: Record<string, unknown>[] | null = null
  let error: { message: string } | null = null
  for (const select of cols) {
    const r = await client().from('workouts').select(select)
      .eq('coach_id', coachId).order('created_at', { ascending: false })
    data = r.data as typeof data; error = r.error
    if (!error) break
    if (!missingCol(error.message)) break
  }
  if (error) throw new Error(friendly(error.message))
  return ((data ?? []) as Record<string, unknown>[]).map((w) => workoutFromRow(w, `remote-${w.id as string}`))
}
/** Treinos que eu mesmo criei e estão na conta (coach: a biblioteca;
 *  aluno: os treinos próprios dele, que também sincronizam). */
export const fetchOwnWorkouts = fetchCoachWorkouts

/** Treinos que o aluno recebeu do coach, mais recentes primeiro. */
export async function fetchReceivedWorkouts(studentId: string): Promise<Workout[]> {
  const c = client()
  let { data: sent, error } = await c.from('assignments')
    .select('id,workout_id,assigned_by,created_at,block_start,block_end,block_weeks')
    .eq('student_id', studentId).order('created_at', { ascending: false })
  if (error && missingProgressionCol(error.message)) {
    const retry = await c.from('assignments')
      .select('id,workout_id,assigned_by,created_at,block_start,block_end')
      .eq('student_id', studentId).order('created_at', { ascending: false })
    sent = retry.data as typeof sent; error = retry.error
  }
  if (error) throw new Error(friendly(error.message))
  if (!sent?.length) return []
  const workoutCols = [
    'id,name,effort,items,kind,warmup,conditioning,accessories,block_weeks,progression,in_library,plan_id',
    'id,name,effort,items,kind,warmup,conditioning,accessories',
  ]
  let ws: Record<string, unknown>[] | null = null
  let e2: { message: string } | null = null
  for (const select of workoutCols) {
    const r = await c.from('workouts').select(select)
      .in('id', sent.map((s) => s.workout_id))
    ws = r.data as typeof ws; e2 = r.error
    if (!e2 || !missingCol(e2.message)) break
  }
  const { data: coaches } = await c.from('profiles').select('id,name')
    .in('id', [...new Set(sent.map((s) => s.assigned_by))])
  if (e2) throw new Error(friendly(e2.message))
  const byId: Record<string, Record<string, unknown>> =
    Object.fromEntries(((ws ?? []) as Record<string, unknown>[])
      .map((w: Record<string, unknown>) => [w.id as string, w]))
  const coachName = Object.fromEntries((coaches ?? []).map((p) => [p.id, p.name]))
  return sent.flatMap((s) => {
    const w = byId[s.workout_id] as Record<string, unknown> | undefined
    if (!w) return []
    return [{
      ...workoutFromRow(w, `coach-${w.id as string}`),
      // O bloco do envio manda no tamanho: é ele que define a semana
      // atual e o vencimento para o aluno.
      blockWeeks: assignmentWeeks(s as unknown as Record<string, unknown>),
      origin: 'coach' as const, coachName: coachName[s.assigned_by] ?? 'seu coach',
      coachId: s.assigned_by, assignmentId: s.id,
      blockStart: s.block_start ?? undefined, blockEnd: s.block_end ?? undefined,
    }]
  })
}

/* ---------------- Meus treinos (planejamento pessoal) ---------------- */
/** Uma linha da seleção pessoal: treino, posição e se está incluído.
 *  included=false é a marca de "tirei dos meus treinos": o treino que o
 *  coach enviou não volta sozinho para a tela inicial. */
export interface MyPlanEntry { workoutId: string; position: number; included: boolean }

/**
 * Seleção pessoal salva na conta. Devolve null quando a tabela ainda
 * não existe (migração pendente): aí a seleção fica só neste aparelho.
 * Outro erro sobe para quem chama avisar na tela — nada de silêncio.
 */
export async function fetchMyPlan(userId: string): Promise<MyPlanEntry[] | null> {
  const { data, error } = await client().from('my_workouts')
    .select('workout_id,position,included').eq('user_id', userId)
    .order('position')
  if (error) {
    if (/my_workouts/.test(error.message)) return null
    throw new Error(friendly(error.message))
  }
  return (data ?? []).map((r) => ({
    workoutId: r.workout_id as string, position: r.position as number,
    included: !!r.included,
  }))
}

/**
 * Grava a seleção pessoal inteira na conta e CONFIRMA as linhas
 * gravadas: upsert barrado por RLS afeta 0 linhas sem gerar erro, e
 * foi assim que o perfil "salvava" sem sincronizar. Se não gravou,
 * o erro aparece para a pessoa em vez de fingir sucesso.
 */
export async function saveMyPlanRemote(userId: string, entries: MyPlanEntry[]) {
  if (!entries.length) return
  const { data, error } = await client().from('my_workouts').upsert(
    entries.map((e) => ({ user_id: userId, workout_id: e.workoutId,
      position: e.position, included: e.included,
      updated_at: new Date().toISOString() })),
    { onConflict: 'user_id,workout_id' }).select('workout_id')
  if (error) throw new Error(/my_workouts/.test(error.message)
    ? 'Meus treinos ficaram só neste aparelho: para sincronizar, rode a ' +
      'migração supabase/migracao-meus-treinos.sql no Supabase.'
    : friendly(error.message))
  if (!data?.length || data.length < entries.length) throw new Error(
    'Meus treinos ficaram só neste aparelho: o banco não aceitou a ' +
    'gravação. Rode a migração supabase/migracao-meus-treinos.sql no ' +
    'Supabase e toque em incluir de novo.')
}

/** Grava a sessão registrada na conta (o coach do aluno consegue ver). */
export async function pushSessionRemote(userId: string, s: Session, workoutRemoteId?: string) {
  const row = {
    user_id: userId, workout_id: workoutRemoteId ?? null, workout_name: s.workoutName,
    date: s.date, week: s.week, block_weeks: s.blockWeeks ?? null,
    effort_done: s.effortDone,
    effort_expected: s.effortExpected, sets: s.sets, note: s.note ?? null,
    plan_id: isUuid(s.planId) ? s.planId : null, plan_slot: s.planSlot ?? null,
  }
  let { error } = await client().from('sessions').insert(row)
  if (error && missingCol(error.message)) {
    const { block_weeks: _bw, plan_id: _pi, plan_slot: _ps, ...rest } = row
    const retry = await client().from('sessions').insert(rest)
    error = retry.error
  }
  if (error) throw new Error(friendly(error.message))
}

/** Minhas sessões salvas na conta (para recuperar histórico em outro aparelho). */
export async function fetchMySessions(userId: string): Promise<Session[]> {
  let { data, error } = await client().from('sessions')
    .select('id,workout_id,workout_name,date,week,block_weeks,effort_done,effort_expected,sets,note,plan_id,plan_slot')
    .eq('user_id', userId).order('date', { ascending: false }).limit(200)
  if (error && missingCol(error.message)) {
    const retry = await client().from('sessions')
      .select('id,workout_id,workout_name,date,week,effort_done,effort_expected,sets,note')
      .eq('user_id', userId).order('date', { ascending: false }).limit(200)
    data = retry.data as typeof data; error = retry.error
  }
  if (error) throw new Error(friendly(error.message))
  return (data ?? []).map((r) => ({
    id: r.id, workoutId: r.workout_id ?? '', workoutName: r.workout_name,
    date: r.date, week: r.week ?? 1,
    blockWeeks: (r as Record<string, unknown>).block_weeks === 4 ? 4 as BlockWeeks
      : (r as Record<string, unknown>).block_weeks === 8 ? 8 as BlockWeeks : undefined,
    effortDone: r.effort_done ?? 0,
    effortExpected: (r.effort_expected as [number, number]) ?? [0, 0],
    sets: r.sets as Session['sets'], note: r.note ?? undefined,
    planId: (r as Record<string, unknown>).plan_id as string ?? undefined,
    planSlot: (r as Record<string, unknown>).plan_slot as string ?? undefined,
  }))
}

/** Últimas sessões dos alunos do coach: quem treinou, quando, esforço. */
export async function fetchStudentSessions(students: StudentInfo[]): Promise<StudentSession[]> {
  if (!students.length) return []
  let { data, error } = await client().from('sessions')
    .select('user_id,workout_id,workout_name,date,effort_done,plan_id,plan_slot')
    .in('user_id', students.map((s) => s.id))
    .order('date', { ascending: false }).limit(400)
  if (error && missingCol(error.message)) {
    const retry = await client().from('sessions')
      .select('user_id,workout_id,workout_name,date,effort_done')
      .in('user_id', students.map((s) => s.id))
      .order('date', { ascending: false }).limit(400)
    data = retry.data as typeof data; error = retry.error
  }
  if (error) throw new Error(friendly(error.message))
  const nameById = Object.fromEntries(students.map((s) => [s.id, s.name]))
  return (data ?? []).map((r) => ({
    studentId: r.user_id, studentName: nameById[r.user_id] ?? 'Aluno',
    workoutId: r.workout_id, workoutName: r.workout_name,
    planId: (r as Record<string, unknown>).plan_id as string ?? null,
    planSlot: (r as Record<string, unknown>).plan_slot as string ?? null,
    date: r.date, effortDone: r.effort_done,
  }))
}

/** Todos os envios do coach, com datas do bloco (avisos de vencimento). */
export async function fetchCoachAssignments(coachId: string, students: StudentInfo[]): Promise<AssignmentInfo[]> {
  const c = client()
  let { data, error } = await c.from('assignments')
    .select('id,workout_id,student_id,block_start,block_end,block_weeks')
    .eq('assigned_by', coachId).order('block_end')
  if (error && missingProgressionCol(error.message)) {
    const retry = await c.from('assignments')
      .select('id,workout_id,student_id,block_start,block_end')
      .eq('assigned_by', coachId).order('block_end')
    data = retry.data as typeof data; error = retry.error
  }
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
    blockWeeks: assignmentWeeks(a as unknown as Record<string, unknown>),
  }))
}

/** Renova o bloco pelo mesmo tamanho (4 ou 8 semanas), a partir do
 *  fim atual ou de hoje, se já venceu. */
export async function renewAssignment(a: AssignmentInfo): Promise<AssignmentInfo> {
  const today = new Date().toISOString().slice(0, 10)
  const start = a.blockEnd >= today
    ? (() => { const d = new Date(a.blockEnd + 'T12:00:00'); d.setDate(d.getDate() + 1)
        return d.toISOString().slice(0, 10) })()
    : today
  const end = blockEndDate(start, a.blockWeeks)
  let { error } = await client().from('assignments')
    .update({ block_start: start, block_end: end, block_weeks: a.blockWeeks })
    .eq('id', a.id)
  if (error && missingProgressionCol(error.message)) {
    const retry = await client().from('assignments')
      .update({ block_start: start, block_end: end }).eq('id', a.id)
    error = retry.error
  }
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
  let { data, error } = await client().from('sessions')
    .select('id,workout_name,date,week,block_weeks,effort_done,effort_expected,sets')
    .eq('user_id', studentId).order('date', { ascending: false }).limit(60)
  if (error && missingProgressionCol(error.message)) {
    const retry = await client().from('sessions')
      .select('id,workout_name,date,week,effort_done,effort_expected,sets')
      .eq('user_id', studentId).order('date', { ascending: false }).limit(60)
    data = retry.data as typeof data; error = retry.error
  }
  if (error) throw new Error(friendly(error.message))
  return (data ?? []).map((r) => ({
    id: r.id, workoutName: r.workout_name, date: r.date, week: r.week,
    blockWeeks: (r as Record<string, unknown>).block_weeks === 4 ? 4 as BlockWeeks
      : (r as Record<string, unknown>).block_weeks === 8 ? 8 as BlockWeeks : null,
    effortDone: r.effort_done,
    effortExpected: (r.effort_expected as [number, number]) ?? null,
    sets: r.sets as Session['sets'],
  }))
}


/* ---------------- Planos/blocos (coach e plano próprio) ---------------- */
export const PLAN_MIGRATION =
  'Para sincronizar planos/blocos, rode a migração ' +
  'supabase/migracao-planos.sql no Supabase. O plano ficou salvo ' +
  'neste aparelho e nada do que já existia foi apagado.'

const planFromRow = (r: Record<string, unknown>): TrainingPlan => ({
  id: `plan-${r.id as string}`, remoteId: r.id as string,
  ownerId: r.owner_id as string,
  coachId: (r.coach_id as string) ?? undefined,
  studentId: r.student_id as string,
  name: r.name as string, structure: (r.structure as string) ?? 'A B C D',
  slots: Array.isArray(r.slots) ? r.slots as TrainingPlan['slots'] : [],
  blockStart: r.block_start as string, blockEnd: r.block_end as string,
  blockWeeks: r.block_weeks === 8 ? 8 : 4,
  status: (r.status as TrainingPlan['status']) ?? 'ativo',
  origin: (r.origin as TrainingPlan['origin']) ?? 'proprio',
  createdAt: (r.created_at as string) ?? undefined,
  updatedAt: (r.updated_at as string) ?? undefined,
})

/** Planos que envolvem a pessoa: do coach para ela, dela para alunos
 *  e o plano próprio dela. Null = migração ainda não rodada. */
export async function fetchTrainingPlans(userId: string): Promise<TrainingPlan[] | null> {
  const { data, error } = await client().from('training_plans')
    .select('*')
    .or(`owner_id.eq.${userId},coach_id.eq.${userId},student_id.eq.${userId}`)
    .order('block_end', { ascending: false })
  if (error) {
    if (/training_plans/.test(error.message)) return null
    throw new Error(friendly(error.message))
  }
  return (data ?? []).map((r) => planFromRow(r as Record<string, unknown>))
}

/**
 * Salva o plano inteiro. Os treinos das posições já devem estar no
 * banco (remoteWorkoutId em cada slot). Plano do coach também cria/
 * atualiza os envios (assignments) de cada treino único, com as datas
 * do bloco, para o aluno receber tudo de uma vez. A B A B envia o
 * treino repetido uma só vez.
 */
export async function saveTrainingPlanRemote(
  ownerId: string, plan: TrainingPlan,
): Promise<string> {
  const c = client()
  const row = {
    owner_id: ownerId,
    coach_id: plan.origin === 'coach' ? ownerId : null,
    student_id: plan.studentId ?? ownerId,
    name: plan.name, structure: plan.structure, slots: plan.slots,
    block_start: plan.blockStart, block_end: plan.blockEnd,
    block_weeks: plan.blockWeeks, status: plan.status, origin: plan.origin,
    updated_at: new Date().toISOString(),
  }
  let remoteId = plan.remoteId
  if (remoteId) {
    const { data, error } = await c.from('training_plans')
      .update(row).eq('id', remoteId).eq('owner_id', ownerId).select('id')
    if (error) throw new Error(/training_plans/.test(error.message)
      ? PLAN_MIGRATION : friendly(error.message))
    if (!data?.length) throw new Error('O banco não aceitou salvar o plano.')
  } else {
    const { data, error } = await c.from('training_plans')
      .insert(row).select('id').single()
    if (error || !data) throw new Error(/training_plans/.test(error?.message ?? '')
      ? PLAN_MIGRATION : friendly(error?.message ?? 'Não consegui salvar o plano.'))
    remoteId = data.id as string
  }
  if (plan.origin === 'coach' && plan.studentId && plan.status === 'ativo') {
    const workoutIds = [...new Set(plan.slots
      .map((slot) => slot.remoteWorkoutId).filter((id): id is string => !!id))]
    if (workoutIds.length) {
      const rows = workoutIds.map((workoutId) => ({
        workout_id: workoutId, student_id: plan.studentId,
        assigned_by: ownerId, block_start: plan.blockStart,
        block_end: plan.blockEnd, block_weeks: plan.blockWeeks,
      }))
      let { error } = await c.from('assignments')
        .upsert(rows, { onConflict: 'workout_id,student_id' })
      if (error && missingProgressionCol(error.message)) {
        const retry = await c.from('assignments').upsert(
          rows.map(({ block_weeks: _bw, ...rest }) => rest),
          { onConflict: 'workout_id,student_id' })
        error = retry.error
      }
      if (error) throw new Error(friendly(error.message))
    }
  }
  return remoteId
}

export async function archiveTrainingPlanRemote(ownerId: string, plan: TrainingPlan) {
  if (!plan.remoteId) return
  const { data, error } = await client().from('training_plans')
    .update({ status: 'arquivado', updated_at: new Date().toISOString() })
    .eq('id', plan.remoteId).eq('owner_id', ownerId).select('id')
  if (error) throw new Error(/training_plans/.test(error.message)
    ? PLAN_MIGRATION : friendly(error.message))
  if (!data?.length) throw new Error('O banco não aceitou arquivar o plano.')
}

/* ---------------- Administrador (aba Admin) ---------------- */

export interface AdminUser {
  id: string; name: string; role: Role; isAdmin: boolean
  inviteCode: string | null; createdAt: string; students: number
  person?: PersonProfile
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
  const [{ data: people0, error: error0 }, { data: links }, workouts, sessions, comments,
    { data: removed }] = await Promise.all([
    c.from('profiles')
      .select(`id,name,role,invite_code,is_admin,created_at,${PERSON_COLS}`)
      .order('created_at'),
    c.from('coach_students').select('coach_id'),
    count('workouts'), count('sessions'), count('comments'),
    c.from('removed_users').select('user_id'),
  ])
  let people = people0; let error = error0
  if (error && /birth_date|weight_kg|height_cm|photo/.test(error.message)) {
    const retry = await c.from('profiles')
      .select('id,name,role,invite_code,is_admin,created_at').order('created_at')
    people = retry.data as typeof people; error = retry.error
  }
  if (error) throw new Error(friendly(error.message))
  const studentsByCoach: Record<string, number> = {}
  for (const l of links ?? []) studentsByCoach[l.coach_id] = (studentsByCoach[l.coach_id] ?? 0) + 1
  const users: AdminUser[] = (people ?? []).map((p) => ({
    id: p.id, name: p.name, role: p.role as Role, isAdmin: !!p.is_admin,
    inviteCode: p.invite_code, createdAt: p.created_at,
    students: studentsByCoach[p.id] ?? 0,
    person: personFromRow(p as Record<string, unknown>, p.name),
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
