import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  AppState, BlockWeeks, EFFORTS, EffortLevel, Exercise, GROUPS, LOAD_GUIDES,
  LoadGuide, M10_EXTRA_EXERCISES,
  M10_FOLDER, M10_WORKOUTS, MEASURE_FIELDS, Measurement, seedExercises,
  PersonProfile, Progression, Session, SetLog, TEMPLATES, WeekOverride,
  TrainingPlan, PlanSlot, Workout, WorkoutExercise,
  WorkoutFolder, WorkoutKind,
  RPE_SHORTCUTS, ageFrom, baseRpe, bmiOf, blockEndDate, cleanProgression,
  currentWeek, daysToExpire, effectiveItem, emptyPerson,
  expectedEffort, fmtNum, hasProgression, initialState, loadGuideText,
  planEnded, planWeek, planWeekRange, progressionSummary,
  parseHeightCm, parseNum, slug, suggestedLoad, workoutBlockWeeks,
} from './data'
import { useAppState } from './store'
import { CONTATO_ADMIN, textos } from './textos'
import { pushFeedback, supabaseEnabled } from './supabase'
import {
  PushState, ReminderPrefs, defaultReminder, disablePush, enablePush,
  fetchReminder, isIOS, isStandalone, notify, pushState, pushSupported,
  removePushFromAccount, saveReminder, syncPushSubscription,
} from './push'
import {
  AdminOverview, AdminUser, AssignmentInfo, CommentMsg, Profile, Role,
  StudentInfo, StudentSession, StudentSessionFull, adminRemoveUser,
  adminRestoreUser, adminSetAdmin, adminSetRole, createFolderRemote,
  currentUserId, deleteFolderRemote, deleteWorkoutRemote,
  fetchAdminOverview, fetchCoachAssignments, fetchCoachComments,
  fetchCoachWorkouts, fetchComments, fetchFolders, fetchMyCoach, fetchMySessions,
  fetchMyPlan, fetchOwnWorkouts, fetchProfileOrCreate, fetchReceivedWorkouts,
  archiveTrainingPlanRemote, fetchStudentNotes, fetchTrainingPlans,
  deleteMeasurementRemote, fetchMeasurements, fetchPersonOf,
  fetchStudentSessions, fetchStudentSessionsFull, fetchStudents, linkToCoach,
  markCommentsRead, onAuthChange, postComment, pushSessionRemote, renewAssignment,
  renameFolderRemote, saveMeasurementRemote, saveMyPlanRemote,
  saveTrainingPlanRemote, saveWorkoutRemote,
  sendWorkoutToStudents, signIn, signOut, signUp, unlink,
  updatePersonProfile,
} from './account'

type Tab = 'inicio' | 'treinos' | 'exercicios' | 'evolucao' | 'prs' | 'ajustes' | 'alunos' | 'admin' | 'perfil'
/** Barra inferior enxuta (aprovada por Rafael em 2027-01-01): aluno vê
 *  Início/Treinos/Perfil e coach ganha Alunos. Evolução e PRs moram no
 *  hub do Início e em Perfil; Exercícios dentro de Treinos; Ajustes e
 *  Administração dentro de Perfil. As telas continuam existindo como
 *  destinos internos, só saíram da barra. */
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'inicio', label: 'Início', icon: '⌂' }, { id: 'treinos', label: 'Treinos', icon: '▤' },
  { id: 'perfil', label: 'Perfil', icon: '👤' },
]
/** Destino da barra que fica aceso quando a pessoa está numa tela interna. */
const TAB_PARENT: Partial<Record<Tab, Tab>> = {
  exercicios: 'treinos', evolucao: 'perfil', prs: 'perfil',
  ajustes: 'perfil', admin: 'perfil',
}
type NewPr = { id: string; name: string; before: string | null; after: string }
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
/** Busca de exercício pelo nome em português ou apelido em inglês. */
const exerciseMatches = (e: Exercise, q: string) =>
  norm(e.name).includes(norm(q)) || norm(e.aliases ?? '').includes(norm(q))
const fmtDate = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })
const uid = () => Math.random().toString(36).slice(2, 10)
const todayIso = () => new Date().toISOString().slice(0, 10)
/** Texto do vencimento do bloco: faltando 7 dias ou menos, ou vencido. */
function expiryText(endIso?: string): string | null {
  if (!endIso) return null
  const d = daysToExpire(endIso)
  if (d < 0) return `Bloco vencido em ${fmtDate(endIso)}`
  if (d === 0) return 'Bloco vence hoje'
  if (d <= 7) return `Bloco vence em ${d} dia(s), ${fmtDate(endIso)}`
  return null
}
const blockLine = (w: Workout) => w.blockStart && w.blockEnd
  ? `Bloco de ${workoutBlockWeeks(w)} semanas: ${fmtDate(w.blockStart)} a ${fmtDate(w.blockEnd)}` : null
const isCond = (w: Workout) => w.kind === 'condicionamento'
/** Semana atual de um treino: pelo início do bloco do envio (coach) ou
 *  pelo início do bloco pessoal, sempre dentro do tamanho do bloco. */
const workoutWeek = (w: Workout, state: AppState) =>
  currentWeek(w.blockStart ?? state.blockStart, workoutBlockWeeks(w))
/** Esforço esperado do treino na semana dele. */
const workoutExpected = (w: Workout, state: AppState) =>
  expectedEffort(w.effort, workoutWeek(w, state), workoutBlockWeeks(w))
/** Selo "Semana X de Y" do treino de força. */
const weekBadge = (w: Workout, state: AppState) =>
  `Semana ${workoutWeek(w, state)} de ${workoutBlockWeeks(w)}`
/** Treino de uma posição do plano (A, B, C...), pelo id local ou do banco. */
const planSlotWorkout = (state: AppState, slot: PlanSlot): Workout | undefined =>
  state.workouts.find((w) =>
    (slot.workoutKey && (w.id === slot.workoutKey || w.remoteId === slot.workoutKey)) ||
    (slot.remoteWorkoutId && w.remoteId === slot.remoteWorkoutId))
/** Sessões que pertencem ao plano: pelo vínculo direto ou pelo treino
 *  da posição dentro das datas do bloco (registros antigos). */
const planSessions = (state: AppState, plan: TrainingPlan): Session[] => {
  const ids = new Set(plan.slots.flatMap((slot) => {
    const w = planSlotWorkout(state, slot)
    return [slot.workoutKey, slot.remoteWorkoutId, w?.id, w?.remoteId]
      .filter((x): x is string => !!x)
  }))
  const names = new Set(plan.slots.map((slot) => planSlotWorkout(state, slot)?.name)
    .filter((x): x is string => !!x))
  return state.sessions.filter((session) =>
    session.planId === plan.id || session.planId === plan.remoteId ||
    (session.date >= plan.blockStart && session.date <= plan.blockEnd &&
      (ids.has(session.workoutId) || names.has(session.workoutName))))
}
/** Quantos treinos da semana atual do plano já foram feitos. */
const planWeekDone = (state: AppState, plan: TrainingPlan, week = planWeek(plan)): number => {
  const [start, end] = planWeekRange(plan, week)
  return planSessions(state, plan)
    .filter((session) => session.date >= start && session.date <= end).length
}
const currentPlan = (plans: TrainingPlan[], origin: TrainingPlan['origin']) =>
  plans.filter((plan) => plan.origin === origin && plan.status === 'ativo')
    .sort((a, b) => b.blockEnd.localeCompare(a.blockEnd))[0]
const cloneIndividual = (w: Workout, planWeeks: BlockWeeks): Workout => ({
  ...w, id: uid(), remoteId: undefined, assignmentId: undefined,
  origin: undefined, coachName: undefined, coachId: undefined,
  blockStart: undefined, blockEnd: undefined, folderId: null, tags: [],
  inLibrary: false, source: 'individual', blockWeeks: planWeeks,
  items: w.items.map((item) => ({ ...item })),
  progression: w.progression
    ? JSON.parse(JSON.stringify(w.progression)) as Progression : undefined,
  createdAt: new Date().toISOString(),
})
/** Chave de um treino no planejamento pessoal: o id do banco quando
 *  existe (igual em todos os aparelhos), senão o id deste aparelho. */
const planKey = (w: Workout) => w.remoteId ?? w.id
const isUuidKey = (k: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k)
/** Quando um treino ganha id do banco, a seleção pessoal troca a chave
 *  local pela do banco, para continuar apontando para o mesmo treino. */
const remapPlanKey = (keys: string[], oldKey: string, newKey: string) =>
  [...new Set(keys.map((k) => k === oldKey ? newKey : k))]
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2)
  .map((x) => x[0]?.toUpperCase()).join('') || '?'
function Avatar({ person, size = 44 }: { person?: PersonProfile | null; size?: number }) {
  return person?.photo
    ? <img className="avatar" style={{ width: size, height: size }} src={person.photo} alt="" />
    : <span className="avatar initials" style={{ width: size, height: size, fontSize: size * 0.38 }}>
        {initials(person?.name ?? '')}</span>
}
/** Blocos complementares preenchidos, na ordem de exibição. */
function Blocks({ w, only }: { w: Workout; only?: ('warmup' | 'conditioning' | 'accessories')[] }) {
  const all = [
    ['warmup', '🔥 Aquecimento', w.warmup],
    ['conditioning', '🫀 Condicionamento', w.conditioning],
    ['accessories', '🧩 Acessórios', w.accessories],
  ] as const
  const list = all.filter(([k, , text]) => text?.trim() && (!only || only.includes(k)))
  if (!list.length) return null
  return <>{list.map(([k, label, text]) => (
    <div className="block-box" key={k}><b>{label}</b>
      <p className="block-text">{text}</p></div>))}</>
}
const personLine = (person?: PersonProfile | null) => {
  if (!person) return null
  const age = ageFrom(person.birthDate); const bmi = bmiOf(person.weightKg, person.heightCm)
  const parts = [age != null ? `${age} anos` : null,
    person.weightKg ? `${fmtNum(person.weightKg)} kg` : null,
    person.heightCm ? `${fmtNum(person.heightCm / 100)} m` : null,
    bmi ? `IMC ${fmtNum(bmi.value)}` : null].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

/* ---------------- Identidade visual A+B (aprovada por Rafael) ----------------
 * A · Noite violeta: atmosfera de arcos escuros, crepúsculo violeta, fio
 *     verde de luz e sombra de kettlebell. Nenhuma pessoa treinando.
 * B · Cadência viva: pauta de semanas do bloco, arcos, ticks em intervalos
 *     e fio verde que avança (hub, progresso, Evolução, PRs, barra, descanso).
 * Descarga/descanso/respiro na mesma linguagem A+B, leve e aberta: violeta
 * lavado, arco aberto, cadência espaçada e fio verde suave. Sem o Caminho C
 * (nada de natureza, trilha ou neblina). Tudo em SVG/CSS, sem imagem pesada. */
function KettlebellShape({ x, y, scale = 1, fill, opacity = 1, blur = false }: {
  x: number; y: number; scale?: number; fill: string; opacity?: number; blur?: boolean
}) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`} opacity={opacity}
      style={blur ? { filter: 'blur(7px)' } : undefined}>
      <path d="M-26 6 V-16 a26 26 0 0 1 52 0 V6" fill="none" stroke={fill} strokeWidth="13" />
      <circle cx="0" cy="30" r="34" fill={fill} />
    </g>
  )
}

/** Capa subjetiva A+B. `entrada` é a Noite violeta; `forca` e
 *  `condicionamento` são as capas por tipo (só no Início e no detalhe,
 *  nunca na lista densa da biblioteca); `respiro` é a versão leve. */
function NightCover({ variant, title, sub }: {
  variant: 'entrada' | 'forca' | 'condicionamento' | 'respiro'
  title?: string; sub?: string
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const respiro = variant === 'respiro'
  return (
    <figure className={`night-cover night-${variant}`} aria-hidden="true">
      <svg viewBox="0 0 640 220" preserveAspectRatio="xMidYMid slice" focusable="false">
        <defs>
          <linearGradient id={`nc-bg-${uid}`} x1="0" y1="0" x2="1" y2="1">
            {respiro
              ? <><stop offset="0" stopColor="#e9e4fb" /><stop offset=".55" stopColor="#d9cff7" />
                  <stop offset="1" stopColor="#f6f1e7" /></>
              : <><stop offset="0" stopColor="#0c120e" /><stop offset=".55" stopColor="#1b1033" />
                  <stop offset="1" stopColor="#2a1245" /></>}
          </linearGradient>
          <linearGradient id={`nc-sky-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#3b1d6e" /><stop offset=".55" stopColor="#7c3aed" />
            <stop offset=".85" stopColor="#c4b5fd" /><stop offset="1" stopColor="#ede9fe" />
          </linearGradient>
          <linearGradient id={`nc-floor-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#7c3aed" stopOpacity={.45} />
            <stop offset="1" stopColor="#7c3aed" stopOpacity={0} />
          </linearGradient>
        </defs>
        <rect width="640" height="220" fill={`url(#nc-bg-${uid})`} />
        {respiro ? <>
          {/* Arco aberto, cadência espaçada, fio verde suave */}
          <path d="M120 196 V104 a92 92 0 0 1 184 0" fill="none" stroke="#6d28d9"
            strokeWidth="3" strokeLinecap="round" opacity=".55" />
          <path d="M168 196 V118 a68 68 0 0 1 136 0" fill="none" stroke="#6d28d9"
            strokeWidth="2" strokeLinecap="round" opacity=".3" />
          <path d="M40 168 C160 140 260 182 380 156 S560 128 616 142" fill="none"
            stroke="#65a30d" strokeWidth="3" strokeLinecap="round" opacity=".75" />
          {[70, 150, 230, 310, 390, 470, 550].map((x, i) => (
            <g key={x}>
              <line x1={x} y1="186" x2={x} y2="198" stroke="#6d28d9" strokeWidth="2" opacity=".45" />
              <circle cx={x} cy={164 - (i % 3) * 8} r="4" fill="#84cc16" opacity=".8" />
            </g>
          ))}
        </> : <>
          {/* Arcos escuros de arquitetura */}
          {[70, 150, 230].map((x, i) => (
            <path key={x} d={`M${x} 220 V92 a${86 - i * 14} ${86 - i * 14} 0 0 1 ${172 - i * 28} 0 V220`}
              fill="none" stroke={i === 0 ? '#000000' : '#a78bfa'}
              strokeWidth={i === 0 ? 26 : 2} opacity={i === 0 ? .42 : .34 - i * .1} />
          ))}
          {/* Janela para o crepúsculo violeta, sem paisagem nem pessoa */}
          <path d="M430 196 V58 a74 74 0 0 1 148 0 V196 Z" fill={`url(#nc-sky-${uid})`} opacity=".92" />
          <line x1="504" y1="8" x2="504" y2="196" stroke="#0c120e" strokeWidth="7" opacity=".8" />
          <line x1="430" y1="118" x2="578" y2="118" stroke="#0c120e" strokeWidth="5" opacity=".55" />
          <ellipse cx="478" cy="66" rx="52" ry="10" fill="#2a1245" opacity=".35" />
          <ellipse cx="540" cy="92" rx="44" ry="8" fill="#2a1245" opacity=".28" />
          {/* Piso com reflexo violeta */}
          <rect x="0" y="196" width="640" height="24" fill={`url(#nc-floor-${uid})`} />
          {variant === 'forca' && <>
            <KettlebellShape x={300} y={118} scale={1.15} fill="#7c3aed" opacity={.95} />
            <KettlebellShape x={372} y={142} scale={1.25} fill="#000000" opacity={.4} blur />
          </>}
          {variant === 'condicionamento' && <>
            {[0, 1, 2].map((i) => (
              <path key={i} d={`M${96 + i * 34} 196 a${118 - i * 26} ${118 - i * 26} 0 0 1 ${236 - i * 52} 0`}
                fill="none" stroke="#a78bfa" strokeWidth="2.5" opacity={.65 - i * .18} />
            ))}
            <path d="M36 150 C130 104 210 178 310 132 S500 92 612 124" fill="none"
              stroke="#a3e635" strokeWidth="3.5" strokeLinecap="round" />
            {[70, 150, 230, 310, 390, 470, 550].map((x, i) => (
              <g key={x}>
                <line x1={x} y1="162" x2={x} y2="176" stroke="#c4b5fd" strokeWidth="2" opacity=".6" />
                <circle cx={x} cy={140 - (i % 3) * 14} r="4.5" fill="#a3e635" />
              </g>
            ))}
          </>}
          {variant === 'entrada' &&
            <KettlebellShape x={118} y={126} scale={1.3} fill="#000000" opacity={.55} blur />}
          {/* Fio verde de luz */}
          <line x1="24" y1="196" x2="616" y2="196" stroke="#a3e635" strokeWidth="7" opacity=".22" strokeLinecap="round" />
          <line x1="24" y1="196" x2="616" y2="196" stroke="#a3e635" strokeWidth="2.5" strokeLinecap="round" />
        </>}
      </svg>
      {title && <figcaption>{title}{sub && <span>{sub}</span>}</figcaption>}
    </figure>
  )
}

/** Pauta de semanas do bloco (B): ticks em intervalos, fio verde que sobe
 *  com o esforço e alivia na descarga; semana leve e descarga rotuladas,
 *  semana atual acesa em verde, fechadas em violeta. */
function CadenceStaff({ weeks, week }: { weeks: number; week: number }) {
  const W = 320, x0 = 18, x1 = W - 18
  const pts = Array.from({ length: weeks }, (_, i) => {
    const last = i === weeks - 1
    const level = last ? .3 : .42 + (weeks > 1 ? (i / (weeks - 1)) * .52 : 0)
    return { n: i + 1, x: weeks > 1 ? x0 + (i * (x1 - x0)) / (weeks - 1) : W / 2,
      y: 50 - level * 34, last }
  })
  const line = pts.map((pt, i) => `${i ? 'L' : 'M'}${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ')
  return (
    <div className="cadence">
      <svg viewBox={`0 0 ${W} 76`} className="cadence-svg" role="img"
        aria-label={`Pauta do bloco: semana ${week} de ${weeks}, semana 1 leve, semana ${weeks} de descarga`}>
        {[20, 32, 44].map((y) => (
          <line key={y} x1={x0 - 8} y1={y} x2={x1 + 8} y2={y} className="cadence-line" />
        ))}
        <path d={line} className="cadence-thread" />
        {pts.map((pt) => (
          <g key={pt.n}>
            <line x1={pt.x} y1="56" x2={pt.x} y2="62" className="cadence-tick" />
            {pt.last
              ? <circle cx={pt.x} cy={pt.y} r="6.5" className={
                  pt.n === week ? 'cadence-open on' : 'cadence-open'} />
              : <circle cx={pt.x} cy={pt.y} r={pt.n === week ? 6 : 4.5} className={
                  pt.n === week ? 'cadence-now' : pt.n < week ? 'cadence-done' : 'cadence-next'} />}
            <text x={pt.x} y="74" textAnchor="middle" className="cadence-axis">S{pt.n}</text>
          </g>
        ))}
      </svg>
      <div className="cadence-legend">
        <span>S1 · leve</span>
        <span className="cadence-current">semana {week} de {weeks}</span>
        <span className={week >= weeks ? 'cadence-discharge on' : 'cadence-discharge'}>
          S{weeks} · descarga</span>
      </div>
    </div>
  )
}

/** Respiro da descarga na linguagem A+B leve e aberta. */
function RespiroBanner({ text }: { text: string }) {
  return (
    <div className="respiro-banner">
      <svg viewBox="0 0 120 64" className="respiro-arc" aria-hidden="true" focusable="false">
        <path d="M14 58 V34 a30 30 0 0 1 60 0" fill="none" stroke="#6d28d9"
          strokeWidth="3" strokeLinecap="round" opacity=".6" />
        <path d="M6 50 C36 40 66 56 114 44" fill="none" stroke="#65a30d"
          strokeWidth="3" strokeLinecap="round" opacity=".8" />
        {[22, 52, 82, 108].map((x) => (
          <line key={x} x1={x} y1="54" x2={x} y2="61" stroke="#6d28d9" strokeWidth="2" opacity=".45" />
        ))}
      </svg>
      <div>
        <span className="respiro-label">Descarga · respiro</span>
        <p>{text}</p>
      </div>
    </div>
  )
}

/** Progresso em cadência: ticks em intervalos com fio verde avançando. */
function CadenceProgress({ done, total, label }: { done: number; total: number; label: string }) {
  const pct = total ? Math.min(100, (done / total) * 100) : 0
  return (
    <div className="cadence-progress" role="img" aria-label={label}>
      <div className="cadence-progress-thread"><i style={{ width: `${pct}%` }} /></div>
      <div className="cadence-progress-ticks" aria-hidden="true">
        {Array.from({ length: Math.max(1, total) }, (_, i) => (
          <span key={i} className={i < done ? 'on' : ''} />
        ))}
      </div>
      <span className="muted small">{label}</span>
    </div>
  )
}

export default function App() {
  const [state, setState] = useAppState()
  const [tab, setTab] = useState<Tab>('inicio')
  const [activeWorkout, setActiveWorkout] = useState<Workout | null>(null)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Workout | null>(null)
  const [sending, setSending] = useState<Workout | null>(null)
  const [planEditing, setPlanEditing] = useState<{
    plan?: TrainingPlan; origin: TrainingPlan['origin']; student?: StudentInfo
  } | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [authReady, setAuthReady] = useState(!supabaseEnabled)
  const [demo, setDemo] = useState(() => !supabaseEnabled || localStorage.getItem('ritmo-demo') === '1')
  // Tela de entrada/cadastro pedida explicitamente (ex.: a partir de Ajustes
  // no modo demonstração). Sem isto, uma sessão antiga/incompleta (userId
  // presente, perfil ainda não carregado) fazia o botão "criar conta" não
  // mostrar tela nenhuma: demo desligava, mas a condição de login exigia
  // !userId e o app continuava na tela principal.
  const [showAuth, setShowAuth] = useState(false)
  const [authMode, setAuthMode] = useState<'entrar' | 'criar'>('entrar')
  const [authNonce, setAuthNonce] = useState(0)
  const [students, setStudents] = useState<StudentInfo[]>([])
  const [myCoach, setMyCoach] = useState<{ id: string; name: string } | null>(null)
  const [coachComments, setCoachComments] = useState<CommentMsg[]>([])
  const [coachAssignments, setCoachAssignments] = useState<AssignmentInfo[]>([])
  const isCoach = profile?.role === 'coach'
  // Biblioteca (pastas/etiquetas/filtros) é ferramenta do coach e do admin.
  // Aluno cria treino simples, sem categorizar. Demo libera para testar.
  const canLibrary = demo || isCoach || !!profile?.isAdmin
  const [toast, setToast] = useState('')
  const [newPrs, setNewPrs] = useState<NewPr[] | null>(null)
  const stateRef = useRef(state); stateRef.current = state
  const week = currentWeek(state.blockStart, state.blockWeeks ?? 8)

  useEffect(() => {
    const dark = state.theme === 'escuro' || (state.theme === 'sistema' && matchMedia('(prefers-color-scheme: dark)').matches)
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [state.theme])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4000); return () => clearTimeout(t) }, [toast])

  // Tela interna sem permissão (link antigo, troca de perfil) volta ao Perfil.
  useEffect(() => {
    if (!profile) return
    if ((tab === 'alunos' && !isCoach) || (tab === 'admin' && !profile.isAdmin))
      setTab('perfil')
  }, [tab, profile, isCoach])

  // Notificação tocada: abre na aba certa (?aba=treinos etc. ou com o
  // app já aberto, via mensagem do service worker).
  useEffect(() => {
    const goTab = (url: string) => {
      const aba = new URL(url, location.origin).searchParams.get('aba') as Tab | null
      if (aba && ['inicio', 'treinos', 'alunos', 'ajustes'].includes(aba)) {
        setTab(aba); setActiveWorkout(null); setCreating(false); setEditing(null); setSending(null)
      }
    }
    if (location.search.includes('aba=')) {
      goTab(location.href)
      history.replaceState(null, '', location.pathname)
    }
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === 'ritmo-abrir' && e.data.url) goTab(e.data.url)
    }
    navigator.serviceWorker?.addEventListener('message', onMsg)
    return () => navigator.serviceWorker?.removeEventListener('message', onMsg)
  }, [])

  useEffect(() => {
    if (!supabaseEnabled) return
    void currentUserId().then((id) => { setUserId(id); setAuthReady(true) })
    return onAuthChange((id) => { setUserId(id); setAuthReady(true) })
  }, [])

  useEffect(() => {
    if (!userId) { setProfile(null); setStudents([]); setMyCoach(null); setCoachComments([]); setCoachAssignments([]); return }
    let alive = true
    void (async () => {
      try {
        const prof = await fetchProfileOrCreate(userId)
        if (!alive || !prof) return
        setProfile(prof); setDemo(false); setShowAuth(false); localStorage.removeItem('ritmo-demo')
        void syncPushSubscription(userId)
        let remoteMeasures: Measurement[] = []
        try { remoteMeasures = await fetchMeasurements(userId) }
        catch { setToast('Não consegui puxar suas medidas da conta agora. Confira a conexão e reabra o aplicativo.') }
        if (!alive) return
        // Mescla campo a campo: campo vazio de um lado nunca apaga o
        // preenchido do outro. O que só existe neste aparelho (ex.:
        // preenchido antes da migração rodar) sobe para a conta agora,
        // para aparecer nos outros aparelhos sem precisar salvar de novo.
        const local = stateRef.current
        const mergedPerson: PersonProfile = {
          name: prof.person.name || local.person.name,
          birthDate: prof.person.birthDate || local.person.birthDate,
          weightKg: prof.person.weightKg ?? local.person.weightKg,
          heightCm: prof.person.heightCm ?? local.person.heightCm,
          photo: prof.person.photo || local.person.photo,
        }
        const localOnlyMeasures = local.measurements
          .filter((m) => !remoteMeasures.some((r) => r.id === m.id))
        setState((st) => ({ ...st, person: mergedPerson,
          measurements: mergeMeasurements(st.measurements, remoteMeasures) }))
        const personNeedsUpload =
          (!prof.person.birthDate && !!mergedPerson.birthDate) ||
          (prof.person.weightKg == null && mergedPerson.weightKg != null) ||
          (prof.person.heightCm == null && mergedPerson.heightCm != null) ||
          (!prof.person.photo && !!mergedPerson.photo)
        if (personNeedsUpload || localOnlyMeasures.length) {
          try {
            if (personNeedsUpload) await updatePersonProfile(userId, mergedPerson)
            for (const m of localOnlyMeasures) await saveMeasurementRemote(userId, m)
          } catch (e) {
            if (alive) setToast(e instanceof Error ? e.message
              : 'Perfil e medidas ainda não sincronizaram com a conta.')
          }
        }
        // Planejamento pessoal ("Meus treinos"): mescla a seleção da
        // conta com a deste aparelho. Remoção feita em qualquer aparelho
        // é respeitada (o treino do coach não volta sozinho); escolha
        // que só existe aqui sobe para a conta. Treino recebido do
        // coach entra automaticamente, na ordem em que foi enviado.
        const applyPlan = async (workoutsFinal: Workout[], received: Workout[]) => {
          let rows: Awaited<ReturnType<typeof fetchMyPlan>> = null
          try { rows = await fetchMyPlan(userId) }
          catch (e) {
            if (alive) setToast(e instanceof Error
              ? `Não consegui puxar seus Meus treinos da conta: ${e.message}`
              : 'Não consegui puxar seus Meus treinos da conta agora.')
          }
          if (!alive) return
          const canonical = new Map<string, string>()
          for (const w of workoutsFinal) {
            canonical.set(w.id, planKey(w))
            if (w.remoteId) canonical.set(w.remoteId, w.remoteId)
          }
          const normKeys = (keys: string[]) =>
            [...new Set(keys.map((k) => canonical.get(k) ?? k))]
          const present = new Set(workoutsFinal.map(planKey))
          const localPlan = normKeys(stateRef.current.myPlan ?? [])
            .filter((k) => present.has(k))
          const localOff = normKeys(stateRef.current.myPlanOff ?? [])
            .filter((k) => present.has(k))
          const remoteIncluded = (rows ?? []).filter((r) => r.included)
            .map((r) => r.workoutId).filter((k) => present.has(k))
          const remoteOff = (rows ?? []).filter((r) => !r.included)
            .map((r) => r.workoutId).filter((k) => present.has(k))
          const knownRemote = new Set((rows ?? []).map((r) => r.workoutId))
          let plan = [
            ...remoteIncluded.filter((k) => !localOff.includes(k)),
            ...localPlan.filter((k) => !knownRemote.has(k) &&
              !remoteOff.includes(k) && !remoteIncluded.includes(k)),
          ]
          let off = [...new Set([...remoteOff, ...localOff])]
            .filter((k) => !plan.includes(k))
          for (const w of [...received].reverse()) {
            const k = planKey(w)
            if (!plan.includes(k) && !off.includes(k)) plan = [...plan, k]
          }
          plan = [...new Set(plan)]; off = off.filter((k) => !plan.includes(k))
          setState((st) => ({ ...st, myPlan: plan, myPlanOff: off }))
          const entries = [
            ...plan.filter(isUuidKey).map((k, i) =>
              ({ workoutId: k, position: i, included: true })),
            ...off.filter(isUuidKey).map((k, i) =>
              ({ workoutId: k, position: 1000 + i, included: false })),
          ]
          if (entries.length) {
            try { await saveMyPlanRemote(userId, entries) }
            catch (e) {
              if (alive) setToast(e instanceof Error ? e.message
                : 'Meus treinos ficaram só neste aparelho por enquanto.')
            }
          }
        }
        if (prof.role === 'coach' || prof.isAdmin) {
          const sts = prof.role === 'coach' ? await fetchStudents(userId) : []
          const [remoteFolders, mine] = await Promise.all([
            fetchFolders(userId).catch(() => [] as WorkoutFolder[]),
            fetchCoachWorkouts(userId)])
          if (!alive) return
          setStudents(sts)
          if (prof.role === 'coach')
            setCoachAssignments(await fetchCoachAssignments(userId, sts).catch(() => []))
          // Biblioteca: pastas do aparelho que ainda não estão na conta
          // sobem agora; treinos próprios só locais também, para a
          // biblioteca ser a mesma no celular e no PC.
          const localNow = stateRef.current
          const folders = [...remoteFolders]
          const folderIdMap = new Map<string, string>()
          for (const f of localNow.folders) {
            const match = folders.find((x) => x.remoteId === f.remoteId || norm(x.name) === norm(f.name))
            if (match) { folderIdMap.set(f.id, match.id); continue }
            try {
              const created = await createFolderRemote(userId, f.name)
              folders.push(created); folderIdMap.set(f.id, created.id)
            } catch { folders.push(f); folderIdMap.set(f.id, f.id) }
          }
          const remap = (w: Workout): Workout => w.folderId && folderIdMap.has(w.folderId)
            ? { ...w, folderId: folderIdMap.get(w.folderId) } : w
          let workouts = mergeWorkouts(localNow.workouts.map(remap), mine)
          let libraryFailed = false
          for (const w of workouts.filter((x) => x.origin !== 'coach' && !x.remoteId)) {
            try {
              const remoteId = await saveWorkoutRemote(userId, w)
              workouts = workouts.map((x) => x.id === w.id ? { ...x, remoteId } : x)
            } catch { libraryFailed = true }
          }
          if (!alive) return
          if (libraryFailed) setToast('Parte da biblioteca ficou só neste aparelho. ' +
            'Confira a conexão e as migrações supabase/migracao-biblioteca.sql ' +
            'e supabase/migracao-progressao.sql.')
          setState((st) => ({ ...st, folders,
            workouts: mergeWorkouts(st.workouts.map(remap), workouts),
            exercises: ensureExercises(st.exercises, workouts) }))
          await applyPlan(workouts, [])
          const remotePlans = await fetchTrainingPlans(userId).catch(() => null)
          if (alive && remotePlans) setState((st) => ({ ...st,
            plans: mergePlans(st.plans ?? [], remotePlans) }))
          else if (alive && remotePlans === null && (stateRef.current.plans ?? []).length)
            setToast('Planos/blocos ficaram neste aparelho: rode a migração supabase/migracao-planos.sql no Supabase para sincronizar.')
        } else {
          const [coach, received, own] = await Promise.all([
            fetchMyCoach(userId), fetchReceivedWorkouts(userId),
            fetchOwnWorkouts(userId).catch(() => [] as Workout[])])
          if (!alive) return
          setMyCoach(coach)
          setCoachComments(await fetchCoachComments(userId).catch(() => []))
          // Treinos próprios do aluno também sincronizam na conta, para
          // os Meus treinos serem os mesmos no celular e no PC. Os que
          // só existem neste aparelho sobem agora.
          let workouts = mergeWorkouts(
            mergeWorkouts(stateRef.current.workouts, own), received)
          let ownFailed = false
          for (const w of workouts.filter((x) => x.origin !== 'coach' && !x.remoteId)) {
            try {
              const remoteId = await saveWorkoutRemote(userId, w)
              workouts = workouts.map((x) => x.id === w.id ? { ...x, remoteId } : x)
            } catch { ownFailed = true }
          }
          if (!alive) return
          if (ownFailed) setToast('Um treino seu ficou só neste aparelho. ' +
            'Confira a conexão e a migração supabase/migracao-progressao.sql, ' +
            'e tente de novo ao reabrir o aplicativo.')
          setState((st) => ({ ...st,
            workouts: mergeWorkouts(st.workouts, workouts),
            exercises: ensureExercises(st.exercises, workouts) }))
          await applyPlan(workouts, received)
          const remotePlans = await fetchTrainingPlans(userId).catch(() => null)
          if (alive && remotePlans) setState((st) => ({ ...st,
            plans: mergePlans(st.plans ?? [], remotePlans) }))
          else if (alive && remotePlans === null && (stateRef.current.plans ?? []).length)
            setToast('Planos/blocos ficaram neste aparelho: rode a migração supabase/migracao-planos.sql no Supabase para sincronizar.')
        }
        const remoteSessions = await fetchMySessions(userId).catch(() => [])
        if (alive && remoteSessions.length)
          setState((st) => ({ ...st, sessions: mergeSessions(st.sessions, remoteSessions) }))
      } catch (e) {
        if (alive) setToast(e instanceof Error
          ? `Não consegui sincronizar com a conta: ${e.message}`
          : 'Sem conexão com a conta agora: seguindo com o que está neste aparelho.')
      }
    })()
    return () => { alive = false }
  }, [userId, authNonce])

  const exById = useMemo(() => Object.fromEntries(state.exercises.map((e) => [e.id, e])), [state.exercises])

  /** Grava a seleção pessoal na conta; erro aparece na tela, nunca some. */
  async function syncMyPlan(plan: string[], off: string[], workouts: Workout[]) {
    if (!userId || !profile) return
    const resolve = (k: string) => isUuidKey(k) ? k
      : workouts.find((w) => w.id === k)?.remoteId
    const entries = [
      ...plan.map((k, i) => ({ workoutId: resolve(k), position: i, included: true })),
      ...off.map((k, i) => ({ workoutId: resolve(k), position: 1000 + i, included: false })),
    ].filter((e): e is { workoutId: string; position: number; included: boolean } =>
      !!e.workoutId && isUuidKey(e.workoutId))
    if (!entries.length) return
    try { await saveMyPlanRemote(userId, entries) }
    catch (e) {
      setToast(e instanceof Error ? e.message
        : 'Meus treinos ficaram só neste aparelho por enquanto.')
    }
  }

  /** Inclui ou tira um treino dos Meus treinos (sem apagar o treino). */
  function toggleMyPlan(w: Workout) {
    const key = planKey(w)
    const included = (state.myPlan ?? []).includes(key)
    const plan = included
      ? state.myPlan.filter((k) => k !== key)
      : [...(state.myPlan ?? []), key]
    const off = included
      ? [...new Set([...(state.myPlanOff ?? []), key])]
      : (state.myPlanOff ?? []).filter((k) => k !== key)
    setState((st) => ({ ...st, myPlan: plan, myPlanOff: off }))
    setToast(included
      ? `"${w.name}" saiu dos Meus treinos. O treino continua salvo.`
      : `"${w.name}" entrou nos Meus treinos, na tela inicial. ⭐`)
    void syncMyPlan(plan, off, state.workouts)
  }

  /** Sobe/desce um treino na ordem dos Meus treinos. */
  function moveMyPlan(w: Workout, dir: -1 | 1) {
    const plan = [...(state.myPlan ?? [])]
    const i = plan.indexOf(planKey(w)); const j = i + dir
    if (i < 0 || j < 0 || j >= plan.length) return
    ;[plan[i], plan[j]] = [plan[j], plan[i]]
    setState((st) => ({ ...st, myPlan: plan }))
    void syncMyPlan(plan, state.myPlanOff ?? [], state.workouts)
  }

  function saveSession(raw: Session) {
    const s: Session = activeWorkout?.planId
      ? { ...raw, planId: activeWorkout.planId, planSlot: activeWorkout.planSlot,
          week: workoutWeek(activeWorkout, state),
          blockWeeks: workoutBlockWeeks(activeWorkout) }
      : raw
    const before = prMap(state)
    setState((st) => ({ ...st, sessions: [s, ...st.sessions] }))
    if (userId && profile)
      void pushSessionRemote(userId, s, activeWorkout?.remoteId).catch(() => {})
    const afterState = { ...state, sessions: [s, ...state.sessions] }
    const after = prMap(afterState)
    const prIds = Object.keys(after).filter((id) => after[id].value > (before[id]?.value ?? 0))
    setActiveWorkout(null)
    if (prIds.length) {
      // A conquista aparece na hora, com antes/depois, sem ocupar a barra.
      setNewPrs(prIds.map((id) => ({
        id, name: exById[id]?.name ?? id,
        before: before[id] ? prText(state, id) : null,
        after: prText(afterState, id),
      })))
      setTab('inicio')
    } else {
      setToast('Treino registrado. Bom trabalho! 💪')
      setTab('evolucao')
    }
  }

  async function saveWorkout(w: Workout, newEx: Exercise[]) {
    const saved: Workout = editing
      ? { ...w, id: editing.id, remoteId: editing.remoteId,
          createdAt: editing.createdAt ?? w.createdAt }
      : { ...w, createdAt: w.createdAt ?? new Date().toISOString() }
    setState((st) => ({
      ...st,
      workouts: editing ? st.workouts.map((x) => x.id === editing.id ? saved : x)
        : [...st.workouts, saved],
      exercises: [...st.exercises, ...newEx.filter((e) => !st.exercises.some((x) => x.id === e.id))],
    }))
    setCreating(false); setEditing(null)
    // O treino próprio entra na conta na hora: coach/admin na biblioteca,
    // aluno nos treinos dele. Assim ele aparece igual nos outros
    // aparelhos e pode entrar nos Meus treinos sincronizados.
    if (userId && profile && saved.origin !== 'coach') {
      try {
        const remoteId = await saveWorkoutRemote(userId, saved)
        saved.remoteId = remoteId
        setState((st) => ({ ...st,
          workouts: st.workouts.map((x) => x.id === saved.id ? { ...x, remoteId } : x),
          myPlan: remapPlanKey(st.myPlan ?? [], saved.id, remoteId),
          myPlanOff: remapPlanKey(st.myPlanOff ?? [], saved.id, remoteId) }))
      } catch (e) {
        setToast(e instanceof Error ? e.message
          : 'Treino salvo neste aparelho; não consegui sincronizar com a conta.')
      }
    }
    if (isCoach && userId) { setSending(saved); setToast(editing ? 'Treino atualizado!' : 'Treino criado! Agora escolha os alunos.') }
    else { setTab('treinos'); setToast(editing ? 'Treino atualizado!' : 'Treino criado!') }
  }

  /** Atualiza pasta/etiquetas de um treino da biblioteca e sincroniza. */
  async function updateWorkoutLibrary(w: Workout, patch: Partial<Workout>) {
    const updated = { ...w, ...patch }
    setState((st) => ({ ...st, workouts: st.workouts.map((x) => x.id === w.id ? updated : x) }))
    if (userId && profile && canLibrary && updated.origin !== 'coach') {
      try {
        const remoteId = await saveWorkoutRemote(userId, updated)
        if (remoteId !== updated.remoteId)
          setState((st) => ({ ...st,
            workouts: st.workouts.map((x) => x.id === w.id ? { ...x, remoteId } : x),
            myPlan: remapPlanKey(st.myPlan ?? [], w.id, remoteId),
            myPlanOff: remapPlanKey(st.myPlanOff ?? [], w.id, remoteId) }))
      } catch (e) {
        setToast(e instanceof Error ? e.message : 'Não consegui sincronizar a biblioteca.')
      }
    }
  }

  async function duplicateWorkout(w: Workout) {
    const copy: Workout = { ...w, id: uid(), remoteId: undefined,
      name: w.name + ' (cópia)', createdAt: new Date().toISOString(),
      items: w.items.map((i) => ({ ...i })), tags: [...(w.tags ?? [])],
      progression: w.progression
        ? JSON.parse(JSON.stringify(w.progression)) as Progression : undefined }
    setState((st) => ({ ...st, workouts: [...st.workouts, copy] }))
    setToast(`"${copy.name}" criado na biblioteca.`)
    if (userId && profile && canLibrary) {
      try {
        const remoteId = await saveWorkoutRemote(userId, copy)
        setState((st) => ({ ...st, workouts: st.workouts.map((x) =>
          x.id === copy.id ? { ...x, remoteId } : x) }))
      } catch { setToast('Cópia criada neste aparelho; não consegui sincronizar.') }
    }
  }

  async function removeWorkout(w: Workout) {
    setState((st) => ({ ...st,
      workouts: st.workouts.filter((x) => x.id !== w.id),
      myPlan: (st.myPlan ?? []).filter((k) => k !== planKey(w) && k !== w.id),
      myPlanOff: (st.myPlanOff ?? []).filter((k) => k !== planKey(w) && k !== w.id) }))
    if (userId && w.remoteId && w.origin !== 'coach') {
      try { await deleteWorkoutRemote(userId, w.remoteId) }
      catch { setToast('Treino excluído aqui, mas não consegui excluir da conta.') }
    }
  }

  async function createFolder(name: string) {
    const clean = name.trim(); if (!clean) return
    if (state.folders.some((f) => norm(f.name) === norm(clean))) {
      setToast('Já existe uma pasta com esse nome.'); return
    }
    let folder: WorkoutFolder = { id: uid(), name: clean }
    if (userId && profile && canLibrary) {
      try { folder = await createFolderRemote(userId, clean) }
      catch (e) { setToast(e instanceof Error ? e.message : 'Pasta criada só neste aparelho.') }
    }
    setState((st) => ({ ...st, folders: [...st.folders, folder] }))
    setToast(`Pasta "${clean}" criada.`)
  }

  async function renameFolder(folder: WorkoutFolder, name: string) {
    const clean = name.trim(); if (!clean || clean === folder.name) return
    setState((st) => ({ ...st, folders: st.folders.map((f) =>
      f.id === folder.id ? { ...f, name: clean } : f) }))
    if (userId && profile && canLibrary) {
      try { await renameFolderRemote(userId, folder, clean) }
      catch (e) { setToast(e instanceof Error ? e.message : 'Não consegui sincronizar a pasta.') }
    }
  }

  async function deleteFolder(folder: WorkoutFolder) {
    // Excluir pasta não apaga treinos: eles voltam para "Sem pasta".
    setState((st) => ({ ...st,
      folders: st.folders.filter((f) => f.id !== folder.id),
      workouts: st.workouts.map((w) => w.folderId === folder.id ? { ...w, folderId: null } : w) }))
    if (userId && profile && canLibrary) {
      try { await deleteFolderRemote(userId, folder) }
      catch (e) { setToast(e instanceof Error ? e.message : 'Não consegui sincronizar a pasta.') }
    }
    setToast(`Pasta "${folder.name}" excluída. Os treinos ficaram sem pasta.`)
  }

  /**
   * Treinos padrão da planilha M10, só na biblioteca do admin.
   * Idempotente por nome: rodar de novo não duplica, só completa
   * pasta e etiquetas do que já existe.
   */
  async function seedM10() {
    if (!profile?.isAdmin || !userId) return
    let folders = [...state.folders]
    let folder = folders.find((f) => norm(f.name) === norm(M10_FOLDER))
    if (!folder) {
      try { folder = await createFolderRemote(userId, M10_FOLDER) }
      catch { folder = { id: uid(), name: M10_FOLDER } }
      folders = [...folders, folder]
    }
    const exercises = [...state.exercises,
      ...M10_EXTRA_EXERCISES.filter((e) => !state.exercises.some((x) => x.id === e.id))]
    let workouts = [...state.workouts]
    let created = 0
    for (const seed of M10_WORKOUTS) {
      const existing = workouts.find((w) => w.origin !== 'coach' &&
        (norm(w.name) === norm(seed.workout.name) ||
          // Nome antigo em inglês, de antes da localização.
          (seed.workout.name === 'Acessórios e abdômen' &&
            norm(w.name) === norm('Acessórios e core'))))
      const base: Workout = existing
        ? { ...existing, folderId: folder.id,
            tags: [...new Set([...(existing.tags ?? []), ...seed.tags])] }
        : { ...seed.workout, id: uid(), folderId: folder.id, tags: [...seed.tags],
            items: seed.workout.items.map((i) => ({ ...i })),
            createdAt: new Date().toISOString() }
      try { base.remoteId = await saveWorkoutRemote(userId, base) }
      catch { /* fica local; o aviso abaixo cobre */ }
      workouts = existing
        ? workouts.map((w) => w.id === existing.id ? base : w)
        : [...workouts, base]
      if (!existing) created++
    }
    setState((st) => {
      let myPlan = st.myPlan ?? []; let myPlanOff = st.myPlanOff ?? []
      for (const w of workouts) if (w.remoteId) {
        myPlan = remapPlanKey(myPlan, w.id, w.remoteId)
        myPlanOff = remapPlanKey(myPlanOff, w.id, w.remoteId)
      }
      return { ...st, folders, exercises, workouts, myPlan, myPlanOff }
    })
    setTab('treinos')
    setToast(created
      ? `${created} treino(s) padrão da planilha M10 criados. Toque em ` +
        '"Incluir nos meus treinos" nos que você quer na tela inicial.'
      : 'Os treinos da planilha M10 já estavam na sua biblioteca.')
  }


  /** Salva um plano/bloco inteiro: treinos individuais fora da biblioteca,
   *  cópias reutilizáveis só quando marcadas, envio ao aluno de uma vez. */
  async function savePlan(planIn: TrainingPlan,
    slotWorkouts: Record<string, Workout>, libraryCopies: Workout[],
    newEx: Exercise[]) {
    const plan: TrainingPlan = {
      ...planIn, id: planIn.id || uid(),
      blockEnd: blockEndDate(planIn.blockStart, planIn.blockWeeks),
      ownerId: userId ?? planIn.ownerId,
      coachId: planIn.origin === 'coach' ? (userId ?? planIn.coachId) : undefined,
      studentId: planIn.origin === 'proprio'
        ? (userId ?? planIn.studentId) : planIn.studentId,
      updatedAt: new Date().toISOString(),
      createdAt: planIn.createdAt ?? new Date().toISOString(),
    }
    const referenced = new Set(plan.slots.map((slot) => slot.workoutKey)
      .filter((x): x is string => !!x))
    const individual = Object.values(slotWorkouts)
      .filter((w) => referenced.has(w.id)).map((w) => ({
      ...w, inLibrary: false, source: 'individual' as const,
      planId: plan.remoteId ?? plan.id, blockWeeks: plan.blockWeeks,
      folderId: null, tags: [],
    }))
    const copies = libraryCopies.map((w) => ({
      ...w, inLibrary: true, source: 'biblioteca' as const, planId: undefined,
    }))
    const all = [...individual, ...copies]
    setState((st) => ({
      ...st,
      workouts: [...all, ...st.workouts.filter((w) =>
        !all.some((x) => x.id === w.id))],
      plans: [plan, ...(st.plans ?? []).filter((x) => x.id !== plan.id &&
        (!plan.remoteId || x.remoteId !== plan.remoteId))],
      exercises: [...st.exercises,
        ...newEx.filter((e) => !st.exercises.some((x) => x.id === e.id))],
    }))
    setPlanEditing(null)
    setTab(plan.origin === 'coach' ? 'alunos' : 'inicio')
    if (!userId || !profile) {
      setToast(plan.status === 'rascunho'
        ? 'Rascunho do plano salvo neste aparelho.'
        : 'Plano salvo neste aparelho.')
      return
    }
    try {
      const remoteByKey = new Map<string, string>()
      for (const w of individual) {
        const remoteId = await saveWorkoutRemote(userId, {
          ...w, planId: plan.remoteId,
        })
        remoteByKey.set(w.id, remoteId)
      }
      for (const w of copies) {
        const remoteId = await saveWorkoutRemote(userId, w)
        remoteByKey.set(w.id, remoteId)
      }
      const slots = plan.slots.map((slot) => ({
        ...slot,
        remoteWorkoutId: slot.workoutKey
          ? remoteByKey.get(slot.workoutKey) ?? slot.remoteWorkoutId
          : slot.remoteWorkoutId,
      }))
      const remotePlanId = await saveTrainingPlanRemote(userId, { ...plan, slots })
      setState((st) => ({
        ...st,
        workouts: st.workouts.map((w) => remoteByKey.has(w.id)
          ? { ...w, remoteId: remoteByKey.get(w.id),
              planId: w.inLibrary === false ? remotePlanId : w.planId }
          : w),
        plans: (st.plans ?? []).map((x) => x.id === plan.id
          ? { ...x, remoteId: remotePlanId, slots } : x),
      }))
      if (plan.origin === 'coach' && plan.studentId && plan.status === 'ativo')
        void notify('plano', [plan.studentId], { workoutName: plan.name })
      setToast(plan.status === 'rascunho'
        ? 'Rascunho do plano salvo.'
        : plan.origin === 'coach'
          ? `Plano enviado para ${plan.studentName ?? 'o aluno'}! 📩`
          : 'Seu plano está ativo. Bora treinar!')
      if (plan.origin === 'coach')
        void fetchCoachAssignments(userId, students)
          .then(setCoachAssignments).catch(() => {})
    } catch (e) {
      setToast(e instanceof Error ? e.message
        : 'Plano salvo neste aparelho; não consegui sincronizar com a conta.')
    }
  }

  async function archivePlan(plan: TrainingPlan) {
    setState((st) => ({ ...st, plans: (st.plans ?? []).map((x) =>
      x.id === plan.id ? { ...x, status: 'arquivado' as const } : x) }))
    if (userId && profile) {
      try { await archiveTrainingPlanRemote(userId, plan) }
      catch (e) {
        setToast(e instanceof Error ? e.message
          : 'Plano arquivado aqui; não consegui sincronizar.')
        return
      }
    }
    setToast('Plano arquivado. Os treinos e registros continuam guardados.')
  }

  /** Duplica o bloco para o próximo período, como rascunho editável. */
  function duplicatePlan(plan: TrainingPlan) {
    const today = todayIso()
    const start = plan.blockEnd >= today
      ? (() => { const d = new Date(plan.blockEnd + 'T12:00:00')
          d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10) })()
      : today
    const workoutCopies = new Map<string, Workout>()
    const slots = plan.slots.map((slot) => {
      if (!slot.workoutKey) return { ...slot, id: uid() }
      if (!workoutCopies.has(slot.workoutKey)) {
        const original = planSlotWorkout(state, slot)
        if (original) workoutCopies.set(slot.workoutKey,
          cloneIndividual(original, plan.blockWeeks))
      }
      const copy = workoutCopies.get(slot.workoutKey)
      return { ...slot, id: uid(), workoutKey: copy?.id,
        remoteWorkoutId: undefined }
    })
    const copies = [...workoutCopies.values()]
    const next: TrainingPlan = {
      ...plan, id: uid(), remoteId: undefined, slots,
      blockStart: start, blockEnd: blockEndDate(start, plan.blockWeeks),
      status: 'rascunho', createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    setState((st) => ({ ...st,
      workouts: [...copies, ...st.workouts],
      plans: [next, ...(st.plans ?? [])] }))
    setPlanEditing({ plan: next, origin: next.origin,
      student: students.find((x) => x.id === next.studentId) })
    setToast('Próximo bloco duplicado como rascunho. Ajuste e envie quando quiser.')
  }

  /** Começa um treino já com o contexto do plano inteiro. */
  function startPlanWorkout(plan: TrainingPlan, slot: PlanSlot) {
    const w = planSlotWorkout(state, slot)
    if (!w) return
    setActiveWorkout({ ...w,
      planId: plan.remoteId ?? plan.id, planSlot: slot.label,
      blockStart: plan.blockStart, blockEnd: plan.blockEnd,
      blockWeeks: plan.blockWeeks })
  }

  async function handleSignOut() {
    if (userId) await removePushFromAccount(userId)
    await signOut().catch(() => {})
    setUserId(null); setProfile(null); setStudents([]); setMyCoach(null); setPlanEditing(null); setTab('inicio')
    setDemo(false); localStorage.removeItem('ritmo-demo')
    setAuthMode('entrar'); setShowAuth(true)
    // Biblioteca da conta (pastas e treinos sincronizados, incluindo os
    // padrão do admin) não fica visível para a próxima pessoa no aparelho.
    setState((st) => ({ ...st,
      workouts: st.workouts.filter((w) => w.origin !== 'coach' && !w.remoteId),
      folders: [], person: emptyPerson(), measurements: [],
      myPlan: [], myPlanOff: [], plans: [] }))
    setToast('Você saiu da conta.')
  }

  /**
   * Sair do modo demonstração para entrar/criar conta. Se houver uma sessão
   * antiga sem perfil carregado, encerra essa sessão primeiro para a tela de
   * cadastro abrir limpa. Os treinos/registros demo locais são mantidos no
   * aparelho e continuam visíveis após o login (mesclados com os da conta).
   */
  async function enterAccount(mode: 'entrar' | 'criar') {
    setAuthMode(mode)
    localStorage.removeItem('ritmo-demo'); setDemo(false)
    if (userId && !profile) {
      await signOut().catch(() => {})
      setUserId(null)
    }
    setShowAuth(true)
  }

  /** Observação do aluno: vai direto ao coach; sem vínculo, fica no aparelho. */
  async function addNote(text: string, workout?: Workout, exerciseName?: string) {
    const note = { id: uid(), date: todayIso(), text, sent: false,
      workoutName: workout?.name, exerciseName }
    const coachId = workout?.coachId ?? myCoach?.id
    if (userId && profile?.role === 'aluno' && coachId) {
      try {
        await postComment({ coachId, studentId: userId, authorId: userId,
          authorRole: 'aluno', text, workoutId: workout?.remoteId,
          workoutName: workout?.name, exerciseName })
        setState((st) => ({ ...st, notes: [{ ...note, sent: true }, ...st.notes] }))
        void notify('observacao', [coachId], { text })
        setToast('Observação enviada para seu coach! 📩'); return
      } catch { /* cai para guardar no aparelho */ }
    }
    setState((st) => ({ ...st, notes: [note, ...st.notes] }))
    setToast(profile?.role === 'aluno'
      ? 'Observação guardada. Ela é enviada quando você vincular seu coach.'
      : 'Observação guardada neste aparelho.')
  }

  const tabs = isCoach
    ? [TABS[0], TABS[1],
       { id: 'alunos' as Tab, label: 'Alunos', icon: '👥' }, TABS[2]]
    : TABS

  if (supabaseEnabled && !profile && (showAuth || (!demo && !userId))) {
    return (
      <div className="app">
        <header className="top"><div className="logo"><img className="logo-img" src="/icons/icon-192.png" alt="" /> Ritmo</div></header>
        <main>
          {!authReady
            ? <div className="card"><p className="muted">Carregando…</p></div>
            : <LoginScreen key={authMode} initialMode={authMode} toast={setToast}
                onDone={() => setAuthNonce((n) => n + 1)}
                demo={() => { localStorage.setItem('ritmo-demo', '1'); setDemo(true); setShowAuth(false) }} />}
        </main>
        {toast && <div className="toast">{toast}</div>}
      </div>
    )
  }

  return (
    <div className="app">
      <header className="top">
        <div className="logo"><img className="logo-img" src="/icons/icon-192.png" alt="" /> Ritmo</div>
        <div className="muted small">
          {profile ? <>{profile.name} · <b>{profile.role === 'coach' ? 'Coach' : 'Aluno'}{profile.isAdmin ? ' · Administração' : ''}</b></> : null}
        </div>
      </header>
      <main>
        {planEditing
          ? <PlanEditor state={state} initial={planEditing.plan}
              origin={planEditing.origin} student={planEditing.student}
              students={students} canLibrary={canLibrary}
              onCancel={() => setPlanEditing(null)}
              onSave={savePlan} />
          : activeWorkout
          ? <SessionScreen workout={activeWorkout} state={state}
              week={workoutWeek(activeWorkout, state)}
              onCancel={() => setActiveWorkout(null)} onSave={saveSession}
              onNote={(text, exerciseName) => void addNote(text, activeWorkout, exerciseName)} />
          : sending && userId
          ? <SendWorkout workout={sending} coachId={userId} students={students}
              refreshStudents={async () => setStudents(await fetchStudents(userId))}
              onDone={(remoteId, count) => {
                void fetchCoachAssignments(userId, students)
                  .then(setCoachAssignments).catch(() => {})
                setState((st) => ({ ...st,
                  workouts: st.workouts.map((w) =>
                    w.id === sending.id ? { ...w, remoteId } : w),
                  myPlan: remapPlanKey(st.myPlan ?? [], sending.id, remoteId),
                  myPlanOff: remapPlanKey(st.myPlanOff ?? [], sending.id, remoteId) }))
                setSending(null); setTab('treinos')
                setToast(count ? `Treino enviado para ${count} aluno(s)! 📩` : 'Treino salvo. Envie quando quiser em Treinos.')
              }}
              onCancel={() => { setSending(null); setTab('treinos') }} />
          : creating || editing
          ? <CreateWorkout state={state} initial={editing ?? undefined} canLibrary={canLibrary}
              onCancel={() => { setCreating(false); setEditing(null) }}
              onSave={(w, ex) => void saveWorkout(w, ex)} />
          : <>
              {tab === 'inicio' && <Home state={state} week={week} go={setTab}
                start={setActiveWorkout} create={() => setCreating(true)}
                togglePlan={toggleMyPlan} movePlan={moveMyPlan}
                profile={profile} myCoach={myCoach} toast={setToast}
                coachComments={coachComments}
                startPlan={startPlanWorkout}
                createOwnPlan={() => setPlanEditing({ origin: 'proprio' })}
                editPlan={(plan) => setPlanEditing({ plan, origin: plan.origin })}
                duplicatePlan={duplicatePlan} archivePlan={(plan) => void archivePlan(plan)}
                onNote={(text) => void addNote(text)}
                expiringCount={coachAssignments.filter((a) => daysToExpire(a.blockEnd) <= 7).length}
                markRead={async () => {
                  const ids = coachComments.filter((c) => !c.readAt).map((c) => c.id)
                  await markCommentsRead(ids).catch(() => {})
                  setCoachComments(coachComments.map((c) => ({ ...c, readAt: c.readAt ?? new Date().toISOString() })))
                }}
                onLinked={async () => { if (userId) {
                  const coach = await fetchMyCoach(userId)
                  setMyCoach(coach)
                  // Observações guardadas sem vínculo vão para o coach agora.
                  if (coach) for (const n of state.notes.filter((x) => !x.sent)) {
                    try {
                      await postComment({ coachId: coach.id, studentId: userId,
                        authorId: userId, authorRole: 'aluno', text: n.text,
                        workoutName: n.workoutName, exerciseName: n.exerciseName })
                      setState((st) => ({ ...st, notes: st.notes.map((x) =>
                        x.id === n.id ? { ...x, sent: true } : x) }))
                    } catch { /* tenta de novo depois */ }
                  }
                  if (coach && state.notes.some((x) => !x.sent))
                    void notify('observacao', [coach.id],
                      { text: state.notes.find((x) => !x.sent)?.text })
                  const received = await fetchReceivedWorkouts(userId)
                  // Treino do coach entra automaticamente nos Meus
                  // treinos, respeitando o que já foi tirado deles.
                  let plan = [...(state.myPlan ?? [])]
                  const off = state.myPlanOff ?? []
                  for (const w of [...received].reverse()) {
                    const k = planKey(w)
                    if (!plan.includes(k) && !off.includes(k)) plan = [...plan, k]
                  }
                  const merged = mergeWorkouts(state.workouts, received)
                  setState((st) => ({ ...st, workouts: merged, myPlan: plan,
                    exercises: ensureExercises(st.exercises, received) }))
                  void syncMyPlan(plan, off, merged)
                } }} />}
              {tab === 'treinos' && <Workouts state={state} start={setActiveWorkout} create={() => setCreating(true)}
                isCoach={isCoach} canLibrary={canLibrary} profile={profile} myCoach={myCoach}
                students={students} assignments={coachAssignments}
                edit={setEditing} send={setSending}
                onNote={(text, w, exerciseName) => void addNote(text, w, exerciseName)}
                remove={(w) => void removeWorkout(w)}
                duplicate={(w) => void duplicateWorkout(w)}
                togglePlan={toggleMyPlan}
                updateLibrary={(w, patch) => void updateWorkoutLibrary(w, patch)}
                createFolder={(name) => void createFolder(name)}
                renameFolder={(f, name) => void renameFolder(f, name)}
                deleteFolder={(f) => void deleteFolder(f)}
                seedM10={profile?.isAdmin ? () => void seedM10() : undefined}
                createOwnPlan={() => setPlanEditing({ origin: 'proprio' })}
                editPlan={(plan) => setPlanEditing({ plan, origin: plan.origin })}
                startPlan={startPlanWorkout}
                goExercises={() => setTab('exercicios')} />}
              {tab === 'exercicios' && <Exercises state={state} back={() => setTab('treinos')}
                add={(e) => setState((st) => ({ ...st, exercises: [...st.exercises, e] }))} />}
              {tab === 'evolucao' && <Evolution state={state} week={week} back={() => setTab('inicio')} />}
              {tab === 'prs' && <Prs state={state} week={week} back={() => setTab('inicio')} />}
              {tab === 'alunos' && profile && userId && <Students profile={profile} coachId={userId}
                students={students} setStudents={setStudents} toast={setToast}
                create={() => setCreating(true)} go={setTab} state={state}
                edit={setEditing} send={setSending}
                assignments={coachAssignments} setAssignments={setCoachAssignments}
                plans={state.plans ?? []}
                createPlan={(student) => setPlanEditing({ origin: 'coach', student })}
                editPlan={(plan) => setPlanEditing({ plan, origin: plan.origin,
                  student: students.find((x) => x.id === plan.studentId) })}
                duplicatePlan={duplicatePlan}
                archivePlan={(plan) => void archivePlan(plan)} />}
              {tab === 'admin' && profile?.isAdmin && userId &&
                <Admin myId={userId} toast={setToast} seedM10={() => void seedM10()}
                  back={() => setTab('perfil')} />}
              {tab === 'perfil' && <ProfileScreen state={state} setState={setState}
                profile={profile} userId={userId} toast={setToast} go={setTab}
                onProfileName={(name) => setProfile((pr) => pr ? { ...pr, name } : pr)} />}
              {tab === 'ajustes' && <Settings state={state} setState={setState} toast={setToast}
                back={() => setTab('perfil')}
                profile={profile} userId={userId} myCoach={myCoach} demo={demo}
                signOut={handleSignOut}
                enterAccount={(mode) => void enterAccount(mode)} />}
            </>}
      </main>
      {toast && <div className="toast">{toast}</div>}
      {newPrs && <div className="pr-overlay" role="dialog" aria-modal="true" aria-label="Nova PR">
        <div className="card pr-celebration">
          <svg viewBox="0 0 160 84" className="pr-arc" aria-hidden="true" focusable="false">
            <path d="M28 76 a52 52 0 0 1 104 0" fill="none" stroke="#7c3aed" strokeWidth="5" strokeLinecap="round" />
            <path d="M14 70 C54 52 104 78 148 58" fill="none" stroke="#84cc16" strokeWidth="4" strokeLinecap="round" />
            <circle cx="132" cy="76" r="6" fill="#84cc16" />
            {[40, 80, 120].map((x) => (
              <line key={x} x1={x} y1="74" x2={x} y2="82" stroke="#a78bfa" strokeWidth="2.5" />
            ))}
          </svg>
          <h1>Nova PR!</h1>
          {newPrs.map((pr) => <p className="line" key={pr.id}>
            <b>{pr.name}</b><br />
            {pr.before
              ? <span className="muted">{pr.before} → </span>
              : <span className="muted">primeira marca: </span>}
            <b className="pr-after">{pr.after}</b></p>)}
          <button className="primary big" onClick={() => { setNewPrs(null); setTab('prs') }}>
            Ver minhas PRs</button>
          <div className="row gap wrap">
            <button className="ghost grow" onClick={() => { setNewPrs(null); setTab('evolucao') }}>
              Evolução</button>
            <button className="ghost grow" onClick={() => { setNewPrs(null); setTab('inicio') }}>
              Início</button>
          </div>
        </div>
      </div>}
      <nav className="bottom">
        {tabs.map((t) => (
          <button key={t.id} className={(TAB_PARENT[tab] ?? tab) === t.id && !activeWorkout && !creating && !editing && !sending && !planEditing ? 'on' : ''}
            onClick={() => { setTab(t.id); setActiveWorkout(null); setCreating(false); setEditing(null); setSending(null); setPlanEditing(null); setNewPrs(null) }}>
            <span className="ic">{t.icon}</span>{t.label}<span className="cadence-dot" aria-hidden="true" />
          </button>
        ))}
      </nav>
    </div>
  )
}



/* ---------------- Voltar de tela interna ---------------- */
function BackBar({ label, back }: { label: string; back: () => void }) {
  return <button className="ghost back-bar" onClick={back}>← {label}</button>
}

/* ---------------- Administrador ---------------- */
function Admin({ myId, toast, seedM10, back }: { myId: string; toast: (t: string) => void; seedM10: () => void; back: () => void }) {
  const [data, setData] = useState<AdminOverview | null>(null)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<{ user: AdminUser; action: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [draftIds] = useState<Record<string, string>>({})
  const load = async () => {
    try { setData(await fetchAdminOverview()); setError('') }
    catch (e) { setError(e instanceof Error ? e.message : 'Não consegui carregar.') }
  }
  useEffect(() => { void load() }, [])
  async function run(fn: () => Promise<void>, ok: string) {
    setBusy(true); setConfirm(null)
    try { await fn(); toast(ok); await load() }
    catch (e) { toast(e instanceof Error ? e.message : 'Não deu certo. Tente de novo.') }
    setBusy(false)
  }
  if (error) return <><BackBar label="Perfil" back={back} />
    <div className="card alert"><h2>Administração</h2><p>{error}</p>
    <button className="ghost" onClick={() => void load()}>Tentar de novo</button></div></>
  if (!data) return <><BackBar label="Perfil" back={back} />
    <div className="card"><p className="muted">Carregando a visão geral…</p></div></>
  const stats: [string, number][] = [
    ['Coaches', data.coaches], ['Alunos', data.alunos], ['Treinos', data.workouts],
    ['Sessões registradas', data.sessions], ['Comentários e observações', data.comments],
  ]
  return <>
    <BackBar label="Perfil" back={back} />
    <h1>Administração 🛡️</h1>
    <div className="card">
      <h2>Treinos padrão da planilha M10</h2>
      <p className="muted">Cria Força 1, Força 2, os três condicionamentos e
        Acessórios e core na pasta “Planilha M10” da sua biblioteca. Só você
        vê; outro coach ou aluno só recebe se você enviar. Rodar de novo não
        duplica.</p>
      <button className="primary big" onClick={seedM10}>
        Criar treinos padrão da planilha M10</button>
    </div>
    <div className="card">
      <h2>Visão geral</h2>
      <div className="grid2">
        {stats.map(([label, n]) =>
          <div className="stat" key={label}><b>{n}</b><span className="muted small">{label}</span></div>)}
      </div>
    </div>
    <div className="card">
      <h2>Usuários ({data.users.length})</h2>
      {data.users.map((u) => <div className="line" key={u.id}>
        <div className="row between gap wrap">
          <div className="row gap">
            <Avatar person={u.person} size={40} />
            <div>
            <b>{u.name}</b>{u.id === myId ? ' (você)' : ''}{' '}
            <span className="badge">{u.role === 'coach' ? 'Coach' : 'Aluno'}</span>{' '}
            {u.isAdmin && <span className="badge coach">Administração</span>}
            <div className="muted small">
              Desde {fmtDate(u.createdAt.slice(0, 10))}
              {u.role === 'coach' && <> · código <b className="code-inline">{u.inviteCode ?? '—'}</b>
                {' '}· {u.students} aluno(s) vinculado(s)</>}
              {personLine(u.person) && <> · {personLine(u.person)}</>}
            </div>
            </div>
          </div>
        </div>
        <div className="row gap wrap" style={{ marginTop: 8 }}>
          <button className="ghost" disabled={busy}
            onClick={() => setConfirm({ user: u, action: 'role' })}>
            Virar {u.role === 'coach' ? 'aluno' : 'coach'}</button>
          {u.id !== myId && <button className="ghost" disabled={busy}
            onClick={() => setConfirm({ user: u, action: 'admin' })}>
            {u.isAdmin ? 'Tirar administração' : 'Tornar administrador'}</button>}
          {u.id !== myId && <button className="ghost danger" disabled={busy}
            onClick={() => setConfirm({ user: u, action: 'remove' })}>
            Remover do aplicativo</button>}
        </div>
        {confirm?.user.id === u.id && <div className="note-box">
          <p className="small">
            {confirm.action === 'role' && <>Mudar <b>{u.name}</b> para{' '}
              <b>{u.role === 'coach' ? 'aluno' : 'coach'}</b>?
              {u.role === 'coach' && u.students > 0 &&
                <> Ele tem {u.students} aluno(s) vinculado(s); os vínculos ficam,
                mas ele perde a área de Alunos até voltar a ser coach.</>}</>}
            {confirm.action === 'admin' && (u.isAdmin
              ? <>Tirar o administrador de <b>{u.name}</b>? Ele volta a ver só os dados dele.</>
              : <>Tornar <b>{u.name}</b> administrador? Ele passa a ver todos os
                usuários e dados do Ritmo e a gerenciar contas.</>)}
            {confirm.action === 'remove' && <>Remover <b>{u.name}</b> do Ritmo?
              Apaga o perfil e os dados dele no app (vínculos, treinos criados,
              sessões e comentários) e ele não consegue recriar o perfil ao
              entrar. Dá para desfazer a remoção aqui embaixo, mas os dados
              apagados não voltam.</>}
          </p>
          <div className="row gap">
            <button className={confirm.action === 'remove' ? 'ghost danger' : 'primary'}
              disabled={busy} onClick={() => void run(
                confirm.action === 'role'
                  ? () => adminSetRole(u.id, u.role === 'coach' ? 'aluno' : 'coach')
                  : confirm.action === 'admin'
                  ? () => adminSetAdmin(u.id, !u.isAdmin)
                  : () => adminRemoveUser(u.id),
                confirm.action === 'remove' ? `${u.name} removido do Ritmo.`
                  : 'Pronto, atualizado!')}>
              Confirmar</button>
            <button className="ghost" disabled={busy} onClick={() => setConfirm(null)}>Cancelar</button>
          </div>
        </div>}
      </div>)}
      {!data.users.length && <p className="muted">Nenhum usuário ainda.</p>}
    </div>
    {data.removedIds.length > 0 && <div className="card">
      <h2>Contas removidas ({data.removedIds.length})</h2>
      <p className="muted small">Essas contas não conseguem recriar o perfil ao
        entrar. Desfazer libera a entrada de novo (os dados antigos não voltam).</p>
      {data.removedIds.map((id) => <div className="line row between gap" key={id}>
        <span className="muted small">Conta {id.slice(0, 8)}…</span>
        <button className="ghost" disabled={busy}
          onClick={() => void run(() => adminRestoreUser(id), 'Remoção desfeita!')}>
          Desfazer remoção</button>
      </div>)}
    </div>}
    <p className="muted small">Remover do aplicativo apaga o perfil e os dados da pessoa
      no Ritmo. A conta de login em si continua no Supabase; para apagar de
      vez, use o painel em Authentication → Users.</p>
  </>
}

/* ---------------- Contas: mesclar dados do banco com os do aparelho ---------------- */
function mergePlans(local: TrainingPlan[], remote: TrainingPlan[]): TrainingPlan[] {
  const remoteIds = new Set(remote.map((plan) => plan.remoteId))
  return [...remote, ...local.filter((plan) =>
    !plan.remoteId || !remoteIds.has(plan.remoteId))]
}
function mergeWorkouts(local: Workout[], remote: Workout[]): Workout[] {
  const remoteIds = new Set(remote.map((w) => w.remoteId))
  return [...remote, ...local.filter((w) => !w.remoteId || !remoteIds.has(w.remoteId))]
}
/** Exercícios personalizados do coach ganham nome legível no aparelho do aluno. */
function ensureExercises(local: Exercise[], workouts: Workout[]): Exercise[] {
  const known = new Set(local.map((e) => e.id))
  const padrao = new Map([...seedExercises(), ...M10_EXTRA_EXERCISES]
    .map((e) => [e.id, e]))
  const missing = workouts.flatMap((w) => w.items.map((i) => i.exerciseId))
    .filter((id, i, all) => !known.has(id) && all.indexOf(id) === i)
    .map((id) => padrao.get(id) ?? ({
      id, group: 'Do coach', unit: 'kg' as const,
      name: id.replace(/-[a-z0-9]{4}$/, '').replace(/-/g, ' ')
        .replace(/^./, (c) => c.toUpperCase()),
    }))
  return missing.length ? [...local, ...missing] : local
}
function mergeMeasurements(local: Measurement[], remote: Measurement[]): Measurement[] {
  const ids = new Set(remote.map((m) => m.id))
  return [...remote, ...local.filter((m) => !ids.has(m.id))]
    .sort((a, b) => b.date.localeCompare(a.date))
}
function mergeSessions(local: Session[], remote: Session[]): Session[] {
  const key = (x: Session) => `${x.date}|${x.workoutName}|${x.effortDone}|${x.sets.length}`
  const seen = new Set(local.map(key))
  return [...local, ...remote.filter((x) => !seen.has(key(x)))]
    .sort((a, b) => b.date.localeCompare(a.date))
}

/* ---------------- Entrar / criar conta ---------------- */
function LoginScreen({ toast, demo, initialMode, onDone }: {
  toast: (s: string) => void; demo: () => void
  initialMode: 'entrar' | 'criar'; onDone: () => void
}) {
  const [mode, setMode] = useState<'entrar' | 'criar'>(initialMode)
  const [name, setName] = useState(''); const [email, setEmail] = useState('')
  const [password, setPassword] = useState(''); const [role, setRole] = useState<Role>('aluno')
  const [busy, setBusy] = useState(false)
  const [draftIds] = useState<Record<string, string>>({}); const [error, setError] = useState('')

  async function submit() {
    setBusy(true); setError('')
    try {
      if (mode === 'criar') {
        const r = await signUp(email.trim(), password, name.trim(), role)
        toast(r.needsEmailConfirm
          ? 'Conta criada! Confirme pelo endereço enviado ao seu e-mail e depois entre.'
          : 'Conta criada. Bem-vindo(a) ao Ritmo!')
        if (r.needsEmailConfirm) setMode('entrar')
        else onDone()
      } else {
        await signIn(email.trim(), password)
        toast('Bem-vindo(a) de volta!')
        onDone()
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Algo deu errado. Tente de novo.') }
    setBusy(false)
  }

  return (
    <section>
      <NightCover variant="entrada" title="Treino com direção"
        sub="Constância, esforço certo e acompanhamento de perto." />
      <h1>{mode === 'criar' ? 'Criar sua conta' : 'Entrar no Ritmo'}</h1>
      <p className="muted">Com conta, o <b>coach</b> monta treinos e envia para os alunos,
        e o <b>aluno</b> recebe o treino pronto no perfil dele.</p>
      <div className="chips">
        <button className={mode === 'entrar' ? 'chip on' : 'chip'} onClick={() => setMode('entrar')}>Já tenho conta</button>
        <button className={mode === 'criar' ? 'chip on' : 'chip'} onClick={() => setMode('criar')}>Criar conta</button>
      </div>
      <div className="card">
        {mode === 'criar' && <>
          <label className="field">Seu nome
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Maria Silva" /></label>
          <p className="muted small" style={{ margin: '12px 0 6px' }}>Você é:</p>
          <div className="grid2">
            <button className={role === 'aluno' ? 'card pick sel' : 'card pick'} onClick={() => setRole('aluno')}>
              <b>Aluno</b><span className="muted">Recebo treino do meu coach e registro</span></button>
            <button className={role === 'coach' ? 'card pick sel' : 'card pick'} onClick={() => setRole('coach')}>
              <b>Coach</b><span className="muted">Monto treinos e envio para meus alunos</span></button>
          </div>
        </>}
        <label className="field">E-mail
          <input type="email" autoComplete="email" value={email}
            onChange={(e) => setEmail(e.target.value)} placeholder="voce@email.com" /></label>
        <label className="field">Senha
          <input type="password" autoComplete={mode === 'criar' ? 'new-password' : 'current-password'}
            value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Pelo menos 6 caracteres" /></label>
        {error && <p className="warn">{error}</p>}
        <button className="primary big" disabled={busy || !email.trim() || password.length < 6 || (mode === 'criar' && !name.trim())}
          onClick={submit}>
          {busy ? 'Um instante…' : mode === 'criar' ? 'Criar conta' : 'Entrar'}
        </button>
      </div>
      <button className="ghost big" onClick={demo}>Continuar em modo demonstração (sem conta)</button>
      <p className="muted small">No modo demonstração, tudo fica salvo só neste aparelho,
        sem coach e sem alunos. Dá para criar conta depois em Perfil → Ajustes.</p>
    </section>
  )
}

/* ---------------- Coach: enviar treino para alunos ---------------- */
function SendWorkout({ workout, coachId, students, refreshStudents, onDone, onCancel }: {
  workout: Workout; coachId: string; students: StudentInfo[]
  refreshStudents: () => Promise<void>
  onDone: (remoteId: string, count: number) => void; onCancel: () => void
}) {
  const [chosen, setChosen] = useState<string[]>([])
  const [blockStart, setBlockStart] = useState(todayIso())
  const [busy, setBusy] = useState(false)
  const [draftIds] = useState<Record<string, string>>({}); const [error, setError] = useState('')
  useEffect(() => { void refreshStudents().catch(() => {}) }, [])
  const toggle = (id: string) =>
    setChosen((c) => c.includes(id) ? c.filter((x) => x !== id) : [...c, id])

  async function send() {
    setBusy(true); setError('')
    try {
      const remoteId = await sendWorkoutToStudents(coachId, workout, chosen, blockStart)
      if (chosen.length) void notify('treino', chosen, { workoutName: workout.name })
      onDone(remoteId, chosen.length)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não consegui enviar. Tente de novo.')
      setBusy(false)
    }
  }

  return (
    <section>
      <h1>Enviar “{workout.name}”</h1>
      <p className="muted">Escolha para quais alunos este treino vai. Ele aparece no
        perfil de cada um, marcado como treino do coach, e vale por um
        <b> bloco de {workoutBlockWeeks(workout)} semanas</b>
        {hasProgression(workout) ? ', com a progressão semana a semana' : ''}.
        Você e o aluno são avisados quando estiver para vencer.</p>
      <div className="card">
        <label className="field">Início do bloco ({workoutBlockWeeks(workout)} semanas)
          <input type="date" value={blockStart} onChange={(e) => setBlockStart(e.target.value)} /></label>
        <p className="muted small">Vai de {fmtDate(blockStart)} até
          {' '}{fmtDate(blockEndDate(blockStart, workoutBlockWeeks(workout)))}.
          Reenviar o mesmo treino atualiza as datas do bloco.</p>
      </div>
      {students.length ? <>
        <div className="row gap" style={{ marginBottom: 12 }}>
          <button className="ghost grow" onClick={() => setChosen(students.map((x) => x.id))}>Todos</button>
          <button className="ghost grow" onClick={() => setChosen([])}>Nenhum</button>
        </div>
        <div className="card">
          {students.map((st) => (
            <label className="row between line check" key={st.id}>
              <span>{st.name}</span>
              <input type="checkbox" checked={chosen.includes(st.id)} onChange={() => toggle(st.id)} />
            </label>
          ))}
        </div>
      </> : <div className="card">
        <p>Você ainda não tem alunos vinculados.</p>
        <p className="muted">Na aba <b>Alunos</b> está seu código de convite: passe para o aluno,
          ele digita no aplicativo dele e vocês ficam vinculados. O treino fica salvo e você
          envia depois, em Treinos.</p>
      </div>}
      {error && <p className="warn">{error}</p>}
      <button className="primary big" disabled={busy} onClick={send}>
        {busy ? 'Enviando…' : chosen.length ? `Enviar para ${chosen.length} aluno(s)` : 'Salvar sem enviar'}
      </button>
      <button className="ghost big" onClick={onCancel}>Agora não</button>
    </section>
  )
}

/* ---------------- Plano/bloco inteiro ---------------- */
const PLAN_STRUCTURES = ['A B', 'A B C', 'A B C D', 'A B A B'] as const
const nextSlotLabel = (slots: PlanSlot[]) => {
  const used = new Set(slots.map((slot) => slot.label))
  for (let i = 0; i < 26; i++) {
    const label = String.fromCharCode(65 + i)
    if (!used.has(label)) return label
  }
  return `T${slots.length + 1}`
}

function PlanCard({ plan, state, title, startSlot, edit, duplicate, archive,
  goEvolution, compact }: {
  plan: TrainingPlan; state: AppState; title?: string
  startSlot?: (plan: TrainingPlan, slot: PlanSlot) => void
  edit?: (plan: TrainingPlan) => void
  duplicate?: (plan: TrainingPlan) => void
  archive?: (plan: TrainingPlan) => void
  goEvolution?: () => void; compact?: boolean
}) {
  const week = planWeek(plan)
  const done = planWeekDone(state, plan, week)
  const ended = planEnded(plan) && plan.status === 'ativo'
  const counts = new Map<string, number>()
  const [weekStart, weekEnd] = planWeekRange(plan, week)
  for (const session of planSessions(state, plan)) {
    if (session.date < weekStart || session.date > weekEnd) continue
    const slot = plan.slots.find((x) => {
      const w = planSlotWorkout(state, x)
      return session.planSlot === x.label || session.workoutId === w?.id ||
        session.workoutId === w?.remoteId || session.workoutName === w?.name
    })
    const key = slot?.workoutKey ?? slot?.remoteWorkoutId ?? session.workoutName
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const occurrence = new Map<string, number>()
  const slotDone = plan.slots.map((slot) => {
    const key = slot.workoutKey ?? slot.remoteWorkoutId ?? slot.id
    const n = (occurrence.get(key) ?? 0) + 1
    occurrence.set(key, n)
    return (counts.get(key) ?? 0) >= n
  })
  const nextIndex = slotDone.findIndex((x) => !x)
  return (
    <div className={`card plan-block-card${ended ? ' alert' : ''}`}>
      <div className="row between gap wrap">
        <div>
          <span className="plan-origin">{title ??
            (plan.origin === 'coach' ? 'Plano do coach' : 'Meu plano')}</span>
          <h2>{plan.name}</h2>
          <p className="muted small">
            {plan.structure} · {fmtDate(plan.blockStart)} a {fmtDate(plan.blockEnd)}
            {plan.status === 'rascunho' ? ' · rascunho' : ''}
            {plan.status === 'arquivado' ? ' · arquivado' : ''}
          </p>
        </div>
        <span className="badge week-badge">
          {ended ? 'Bloco concluído' : `Semana ${week} de ${plan.blockWeeks}`}
        </span>
      </div>
      <CadenceStaff weeks={plan.blockWeeks} week={week} />
      <CadenceProgress done={Math.min(done, plan.slots.length)}
        total={Math.max(1, plan.slots.length)}
        label={`${Math.min(done, plan.slots.length)} de ${plan.slots.length} treinos nesta semana`} />
      <div className="plan-slots">
        {plan.slots.map((slot, i) => {
          const w = planSlotWorkout(state, slot)
          const isNext = i === nextIndex && !ended && plan.status === 'ativo'
          return (
            <div className={`plan-slot${slotDone[i] ? ' done' : ''}${isNext ? ' next' : ''}`}
              key={slot.id}>
              <span className="plan-slot-label">{slot.label}</span>
              <span className="plan-slot-main">
                <b>{w?.name ?? 'Treino a montar'}</b>
                <span className="muted small">
                  {slotDone[i] ? 'Feito nesta semana ✓'
                    : isNext ? 'Próximo treino'
                    : w ? `${isCond(w) ? 'Só condicionamento' : `${w.items.length} exercícios`} · ${EFFORTS[w.effort].label}`
                    : 'Toque em editar para montar'}
                  {slot.source ? ` · ${slot.source === 'biblioteca' ? 'cópia da biblioteca' : 'individual'}` : ''}
                </span>
              </span>
              {startSlot && w && plan.status === 'ativo' && !ended &&
                <button className={isNext ? 'primary' : 'ghost'}
                  onClick={() => startSlot(plan, slot)}>
                  {slotDone[i] ? 'Refazer' : 'Começar'}</button>}
            </div>
          )
        })}
      </div>
      {ended && <div className="plan-end">
        <b>Bloco concluído! Veja como você evoluiu.</b>
        <p className="muted small">O prazo deste bloco terminou. A Evolução
          mostra só os exercícios dos treinos dele.</p>
        {goEvolution && <button className="primary big" onClick={goEvolution}>
          Ver minha evolução</button>}
      </div>}
      {!compact && (edit || duplicate || archive) &&
        <div className="row gap wrap">
          {edit && <button className="ghost grow" onClick={() => edit(plan)}>
            Editar plano</button>}
          {duplicate && <button className="ghost grow" onClick={() => duplicate(plan)}>
            Duplicar próximo bloco</button>}
          {archive && plan.status !== 'arquivado' &&
            <button className="ghost" onClick={() => {
              if (confirm(`Arquivar o plano “${plan.name}”? Treinos e registros continuam guardados.`))
                archive(plan)
            }}>Arquivar</button>}
        </div>}
    </div>
  )
}

function PlanEditor({ state, initial, origin, student, students, canLibrary,
  onCancel, onSave }: {
  state: AppState; initial?: TrainingPlan; origin: TrainingPlan['origin']
  student?: StudentInfo; students: StudentInfo[]; canLibrary: boolean
  onCancel: () => void
  onSave: (plan: TrainingPlan, slotWorkouts: Record<string, Workout>,
    libraryCopies: Workout[], newEx: Exercise[]) => Promise<void>
}) {
  const [studentId, setStudentId] = useState(initial?.studentId ?? student?.id ?? '')
  const chosenStudent = students.find((x) => x.id === studentId) ?? student
  const [name, setName] = useState(initial?.name ??
    (origin === 'coach' ? 'Bloco de força' : 'Meu bloco'))
  const [blockStart, setBlockStart] = useState(initial?.blockStart ?? todayIso())
  const [blockWeeks, setBlockWeeks] = useState<BlockWeeks>(initial?.blockWeeks ?? 4)
  const [structure, setStructure] = useState(initial?.structure ?? 'A B C D')
  const [slots, setSlots] = useState<PlanSlot[]>(() =>
    initial?.slots?.length ? initial.slots.map((slot) => ({ ...slot }))
      : ['A', 'B', 'C', 'D'].map((label) => ({ id: uid(), label })))
  const [slotWorkouts, setSlotWorkouts] = useState<Record<string, Workout>>(() => {
    const out: Record<string, Workout> = {}
    for (const slot of initial?.slots ?? []) {
      const w = planSlotWorkout(state, slot)
      if (w && slot.workoutKey) out[slot.workoutKey] = {
        ...w, id: slot.workoutKey, inLibrary: false,
        source: 'individual', blockWeeks: initial?.blockWeeks ?? 4,
        items: w.items.map((item) => ({ ...item })),
      }
    }
    return out
  })
  const [libraryCopies, setLibraryCopies] = useState<Workout[]>([])
  const [newExercises, setNewExercises] = useState<Exercise[]>([])
  const [editingSlot, setEditingSlot] = useState<number | null>(null)
  const [saveLibrary, setSaveLibrary] = useState(false)
  const [libraryPick, setLibraryPick] = useState('')
  const [busy, setBusy] = useState(false)
  const [draftIds] = useState<Record<string, string>>({})
  const libraryWorkouts = state.workouts.filter((w) =>
    w.inLibrary !== false && w.origin !== 'coach')
  const allFilled = slots.length > 0 && slots.every((slot) =>
    slot.workoutKey && slotWorkouts[slot.workoutKey])

  const applyStructure = (next: string) => {
    setStructure(next)
    if (next === 'Personalizado') return
    const labels = next.split(' ')
    const byLabel = new Map<string, PlanSlot>()
    for (const slot of slots)
      if (!byLabel.has(slot.label)) byLabel.set(slot.label, slot)
    setSlots(labels.map((label) => {
      const old = byLabel.get(label)
      return old ? { ...old, id: uid() } : { id: uid(), label }
    }))
  }
  const moveSlot = (index: number, dir: -1 | 1) => {
    const next = [...slots]; const j = index + dir
    if (j < 0 || j >= next.length) return
    ;[next[index], next[j]] = [next[j], next[index]]
    setSlots(next); setStructure('Personalizado')
  }
  const separateSlot = (index: number) => {
    const slot = slots[index]
    const w = slot.workoutKey ? slotWorkouts[slot.workoutKey] : undefined
    if (!w) return
    const copy = cloneIndividual(w, blockWeeks)
    setSlotWorkouts({ ...slotWorkouts, [copy.id]: copy })
    setSlots(slots.map((x, i) => i === index
      ? { ...x, workoutKey: copy.id, remoteWorkoutId: undefined } : x))
    setStructure('Personalizado')
  }

  if (editingSlot !== null) {
    const slot = slots[editingSlot]
    const current = slot.workoutKey ? slotWorkouts[slot.workoutKey] : undefined
    if (!current && !draftIds[slot.id]) draftIds[slot.id] = uid()
    const initialWorkout: Workout = current ?? {
      id: draftIds[slot.id], name: `Treino ${slot.label}`, effort: 'moderado',
      kind: 'forca', items: [], blockWeeks, inLibrary: false,
      source: 'individual',
    }
    return (
      <section>
        <div className="card plan-editor-tools">
          <b>Treino {slot.label} do plano</b>
          <p className="muted small">Monte direto aqui. Este treino nasce
            individual e não entra na biblioteca.</p>
          {libraryWorkouts.length > 0 && <div className="row gap wrap">
            <select className="grow" value={libraryPick}
              onChange={(e) => setLibraryPick(e.target.value)}
              aria-label="Puxar modelo da biblioteca">
              <option value="">Puxar modelo da biblioteca…</option>
              {libraryWorkouts.map((w) =>
                <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            <button className="ghost" disabled={!libraryPick} onClick={() => {
              const source = libraryWorkouts.find((w) => w.id === libraryPick)
              if (!source) return
              const copy = cloneIndividual(source, blockWeeks)
              copy.source = 'biblioteca'
              setSlotWorkouts({ ...slotWorkouts, [copy.id]: copy })
              setSlots(slots.map((x, i) => i === editingSlot
                ? { ...x, workoutKey: copy.id, remoteWorkoutId: undefined,
                    source: 'biblioteca' }
                : x.label === slot.label && x.workoutKey === slot.workoutKey
                  ? { ...x, workoutKey: copy.id, remoteWorkoutId: undefined,
                      source: 'biblioteca' } : x))
              setLibraryPick('')
            }}>Usar cópia</button>
          </div>}
          <label className="check-line">
            <input type="checkbox" checked={saveLibrary}
              onChange={(e) => setSaveLibrary(e.target.checked)} />
            <span><b>Salvar também na biblioteca para reutilizar</b>
              <span className="muted small">Desligado: fica só neste plano.
                Ligado: salva uma cópia reutilizável, sem mexer no individual.</span></span>
          </label>
        </div>
        <CreateWorkout
          key={`${slot.id}-${initialWorkout.id}-${initialWorkout.name}`}
          state={{ ...state, exercises: [...state.exercises, ...newExercises] }}
          initial={initialWorkout} canLibrary={canLibrary}
          fixedBlockWeeks={blockWeeks}
          planLabel={`Treino ${slot.label}`}
          saveLabel="Salvar no plano"
          onCancel={() => { setEditingSlot(null); setSaveLibrary(false) }}
          onSave={(w, ex) => {
            const key = slot.workoutKey ?? initialWorkout.id
            const individual: Workout = {
              ...w, id: key, remoteId: current?.remoteId,
              name: w.name.trim() || `Treino ${slot.label}`,
              inLibrary: false, source: slot.source ?? 'individual',
              blockWeeks, folderId: null, tags: [],
            }
            setSlotWorkouts({ ...slotWorkouts, [key]: individual })
            setSlots(slots.map((x) =>
              x.label === slot.label && x.workoutKey === slot.workoutKey
                ? { ...x, workoutKey: key, source: individual.source }
                : x.id === slot.id ? { ...x, workoutKey: key } : x))
            if (saveLibrary) {
              const copy: Workout = {
                ...individual, id: uid(), remoteId: undefined,
                inLibrary: true, source: 'biblioteca', planId: undefined,
                createdAt: new Date().toISOString(),
              }
              setLibraryCopies([...libraryCopies, copy])
            }
            setNewExercises([...newExercises,
              ...ex.filter((e) => !newExercises.some((x) => x.id === e.id))])
            setSaveLibrary(false); setEditingSlot(null)
          }} />
      </section>
    )
  }

  const save = async (status: TrainingPlan['status']) => {
    if (origin === 'coach' && !studentId) return
    setBusy(true)
    const plan: TrainingPlan = {
      id: initial?.id ?? uid(), remoteId: initial?.remoteId,
      ownerId: initial?.ownerId, coachId: initial?.coachId,
      studentId: origin === 'coach' ? studentId : initial?.studentId,
      studentName: chosenStudent?.name ?? initial?.studentName,
      name: name.trim() || 'Bloco de treino', structure, slots,
      blockStart, blockEnd: blockEndDate(blockStart, blockWeeks),
      blockWeeks, status, origin,
      createdAt: initial?.createdAt, updatedAt: new Date().toISOString(),
    }
    await onSave(plan, slotWorkouts, libraryCopies, newExercises)
    setBusy(false)
  }

  return (
    <section>
      <div className="row between gap">
        <h1>{initial ? 'Editar plano' : origin === 'coach' ? 'Novo plano' : 'Meu plano'}</h1>
        <button className="ghost" onClick={onCancel}>Cancelar</button>
      </div>
      <p className="muted">{origin === 'coach'
        ? 'Monte o bloco inteiro do aluno. Toque numa posição para montar o treino direto, sem passar pela biblioteca.'
        : 'Monte seu bloco inteiro. Toque numa posição para montar o treino direto. Ele fica separado de qualquer plano do coach.'}</p>
      <div className="card">
        {origin === 'coach' && <label className="field">Aluno
          <select value={studentId} onChange={(e) => setStudentId(e.target.value)}>
            <option value="">Escolha o aluno…</option>
            {students.map((st) =>
              <option key={st.id} value={st.id}>{st.name}</option>)}
          </select></label>}
        <label className="field">Nome do bloco
          <input value={name} onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: Bloco de força" /></label>
        <div className="grid2">
          <label className="field">Início
            <input type="date" value={blockStart}
              onChange={(e) => setBlockStart(e.target.value)} /></label>
          <div>
            <p className="muted small" style={{ margin: '0 0 6px' }}>Duração</p>
            <div className="chips">
              {([4, 8] as BlockWeeks[]).map((n) => (
                <button key={n} className={blockWeeks === n ? 'chip on' : 'chip'}
                  onClick={() => setBlockWeeks(n)}>{n} semanas</button>))}
            </div>
          </div>
        </div>
        <p className="muted small">Vai de {fmtDate(blockStart)} até{' '}
          {fmtDate(blockEndDate(blockStart, blockWeeks))}. A semana vale
          para o plano inteiro.</p>
      </div>
      <div className="card">
        <h2>Estrutura da semana</h2>
        <div className="chips">
          {[...PLAN_STRUCTURES, 'Personalizado'].map((option) => (
            <button key={option}
              className={structure === option ? 'chip on' : 'chip'}
              onClick={() => applyStructure(option)}>{option}</button>))}
        </div>
        <p className="muted small">A B A B são dois treinos repetidos na
          semana. Editar uma ocorrência reflete na outra.</p>
        <div className="plan-editor-slots">
          {slots.map((slot, i) => {
            const w = slot.workoutKey ? slotWorkouts[slot.workoutKey] : undefined
            const repeated = slots.filter((x) => x.label === slot.label).length > 1
            return (
              <div className="plan-editor-slot" key={slot.id}>
                <button className="plan-editor-main"
                  onClick={() => setEditingSlot(i)}>
                  <span className="plan-slot-label">{slot.label}</span>
                  <span className="plan-slot-main">
                    <b>{w?.name ?? `Montar Treino ${slot.label}`}</b>
                    <span className="muted small">{w
                      ? `${isCond(w) ? 'Só condicionamento' : `${w.items.length} exercícios`} · ${slot.source === 'biblioteca' ? 'cópia da biblioteca' : 'individual'}`
                      : 'Toque para montar direto'}</span>
                  </span>
                  <span aria-hidden="true">›</span>
                </button>
                <div className="plan-editor-actions">
                  <button disabled={i === 0} onClick={() => moveSlot(i, -1)}
                    aria-label={`Subir Treino ${slot.label}`}>↑</button>
                  <button disabled={i === slots.length - 1}
                    onClick={() => moveSlot(i, 1)}
                    aria-label={`Descer Treino ${slot.label}`}>↓</button>
                  <button onClick={() => {
                    setSlots([...slots.slice(0, i + 1),
                      { ...slot, id: uid() }, ...slots.slice(i + 1)])
                    setStructure('Personalizado')
                  }}>Repetir</button>
                  {repeated && w && <button onClick={() => separateSlot(i)}>
                    Separar</button>}
                  <button disabled={slots.length <= 1} onClick={() => {
                    setSlots(slots.filter((_, j) => j !== i))
                    setStructure('Personalizado')
                  }}>Tirar</button>
                </div>
              </div>
            )
          })}
        </div>
        <button className="ghost big" onClick={() => {
          setSlots([...slots, { id: uid(), label: nextSlotLabel(slots) }])
          setStructure('Personalizado')
        }}>+ Adicionar dia</button>
      </div>
      {!allFilled && <p className="muted small">Monte todos os treinos para
        {origin === 'coach' ? ' enviar' : ' ativar'} o plano. Você pode
        salvar como rascunho e terminar depois.</p>}
      <button className="primary big" disabled={busy || !allFilled ||
        (origin === 'coach' && !studentId)}
        onClick={() => void save('ativo')}>
        {busy ? 'Salvando…' : origin === 'coach'
          ? `Enviar plano${chosenStudent ? ` para ${chosenStudent.name}` : ''}`
          : 'Ativar meu plano'}</button>
      <button className="ghost big" disabled={busy ||
        (origin === 'coach' && !studentId)}
        onClick={() => void save('rascunho')}>Salvar rascunho</button>
    </section>
  )
}

/* ---------------- Coach: meus alunos ---------------- */
function Students({ profile, coachId, students, setStudents, toast, create, go, state, edit, send, assignments, setAssignments, plans, createPlan, editPlan, duplicatePlan, archivePlan }: {
  profile: Profile; coachId: string; students: StudentInfo[]
  setStudents: (s: StudentInfo[]) => void; toast: (s: string) => void
  create: () => void; go: (t: Tab) => void; state: AppState
  edit: (w: Workout) => void; send: (w: Workout) => void
  assignments: AssignmentInfo[]; setAssignments: (a: AssignmentInfo[]) => void
  plans: TrainingPlan[]
  createPlan: (student?: StudentInfo) => void
  editPlan: (plan: TrainingPlan) => void
  duplicatePlan: (plan: TrainingPlan) => void
  archivePlan: (plan: TrainingPlan) => void
}) {
  const [sessions, setSessions] = useState<StudentSession[]>([])
  const [notes, setNotes] = useState<CommentMsg[]>([])
  const [loading, setLoading] = useState(true)
  const [openStudent, setOpenStudent] = useState<StudentInfo | null>(null)
  const [incentive, setIncentive] = useState<{ student: StudentInfo; text: string } | null>(null)
  const [sendingIncentive, setSendingIncentive] = useState(false)
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const sts = await fetchStudents(coachId)
        if (!alive) return
        setStudents(sts)
        const [sess, asg, nts] = await Promise.all([
          fetchStudentSessions(sts), fetchCoachAssignments(coachId, sts),
          fetchStudentNotes(coachId).catch(() => [] as CommentMsg[])])
        if (!alive) return
        setSessions(sess); setAssignments(asg); setNotes(nts)
      } catch { /* mantém o que já tinha */ }
      if (alive) setLoading(false)
    })()
    return () => { alive = false }
  }, [coachId])

  const lastByStudent = (id: string) => sessions.find((x) => x.studentId === id)
  const expiring = assignments.filter((a) => daysToExpire(a.blockEnd) <= 7)
  const unread = notes.filter((n) => !n.readAt).length
  const studentName = (id: string) => students.find((x) => x.id === id)?.name ?? 'Aluno'

  async function renew(a: AssignmentInfo) {
    try {
      const updated = await renewAssignment(a)
      setAssignments(assignments.map((x) => x.id === a.id ? updated : x))
      toast(`Bloco de ${a.studentName} renovado até ${fmtDate(updated.blockEnd)}! 🔁`)
    } catch { toast('Não consegui renovar. Tente de novo.') }
  }

  if (openStudent)
    return <StudentDetail student={openStudent} coachId={coachId} state={state}
      assignments={assignments.filter((a) => a.studentId === openStudent.id)}
      plans={plans.filter((plan) => plan.studentId === openStudent.id)}
      createPlan={() => createPlan(openStudent)} editPlan={editPlan}
      duplicatePlan={duplicatePlan} archivePlan={archivePlan}
      renew={renew} edit={edit} send={send} toast={toast}
      back={() => setOpenStudent(null)}
      unlinkStudent={async () => {
        await unlink(coachId, openStudent.id).catch(() => {})
        setStudents(students.filter((x) => x.id !== openStudent.id))
        setOpenStudent(null); toast('Aluno desvinculado.')
      }} />

  const attention = students.map((student) => {
    const plan = plans.filter((x) => x.origin === 'coach' &&
      x.studentId === student.id && x.status === 'ativo')
      .sort((a, b) => b.blockEnd.localeCompare(a.blockEnd))[0]
    if (!plan) return { student, plan: undefined, done: 0, total: 0,
      week: 0, needs: false, ended: false }
    const week = planWeek(plan)
    const [start, end] = planWeekRange(plan, week)
    const workoutIds = new Set(plan.slots.map((slot) => slot.remoteWorkoutId)
      .filter((x): x is string => !!x))
    const done = sessions.filter((session) => session.studentId === student.id &&
      session.date >= start && session.date <= end &&
      (session.planId === plan.remoteId || session.planId === plan.id ||
        (session.workoutId && workoutIds.has(session.workoutId)))).length
    const ended = planEnded(plan)
    return { student, plan, done: Math.min(done, plan.slots.length),
      total: plan.slots.length, week, ended,
      needs: ended || done < plan.slots.length }
  })
  async function sendIncentive() {
    if (!incentive?.text.trim()) return
    setSendingIncentive(true)
    try {
      await postComment({ coachId, studentId: incentive.student.id,
        authorId: coachId, authorRole: 'coach', text: incentive.text.trim() })
      void notify('recado', [incentive.student.id], { text: incentive.text.trim() })
      toast(`Incentivo enviado para ${incentive.student.name}! 📩`)
      setIncentive(null)
    } catch {
      toast('Não consegui enviar o incentivo. Tente de novo.')
    }
    setSendingIncentive(false)
  }

  return (
    <section>
      <h1>Meus alunos</h1>
      <div className="card hero">
        <div className="muted small">SEU CÓDIGO DE CONVITE</div>
        <div className="invite-code">{profile.inviteCode ?? '—'}</div>
        <p className="muted">Passe este código para o aluno. No app dele, em
          “Tem um coach?”, ele digita o código e fica vinculado a você.</p>
        <button className="ghost" onClick={() => {
          void navigator.clipboard?.writeText(profile.inviteCode ?? '')
          toast('Código copiado!')
        }}>Copiar código</button>
      </div>

      {expiring.length > 0 && <div className="card alert">
        <h2>⏰ Blocos vencendo ou vencidos ({expiring.length})</h2>
        {expiring.map((a) => (
          <div className="row between line" key={a.id}>
            <span><b>{a.studentName}</b> · {a.workoutName}<br />
              <span className="warn small">{expiryText(a.blockEnd)}</span></span>
            <button className="primary" onClick={() => void renew(a)}>
              Renovar +{a.blockWeeks} sem.</button>
          </div>
        ))}
        <p className="muted small">Renovar estende o bloco pelo mesmo tamanho
          (4 ou 8 semanas). Para trocar o treino, abra a ficha do aluno.</p>
      </div>}

      <div className="card attention-panel">
        <div className="row between gap wrap">
          <h2>Precisa de atenção</h2>
          <button className="primary" onClick={() => createPlan()}>
            + Novo plano</button>
        </div>
        <p className="muted small">Quem fez quantos treinos do bloco nesta
          semana. Incentive em um toque, sem precisar abrir a ficha.</p>
        {attention.map(({ student, plan, done, total, week, needs, ended }) => (
          <div className="line attention-line" key={student.id}>
            <div className="row between gap wrap">
              <span><b>{student.name}</b><br />
                <span className={needs ? 'warn small' : 'muted small'}>
                  {plan
                    ? ended ? `Bloco “${plan.name}” terminado — aluno avisado para olhar a evolução`
                      : `Semana ${week} de ${plan.blockWeeks}: ${done} de ${total} treinos`
                    : 'Ainda sem plano/bloco ativo'}
                </span></span>
              <span className="row gap wrap">
                {plan && <button className="ghost" onClick={() => editPlan(plan)}>
                  Abrir plano</button>}
                {!plan && <button className="ghost" onClick={() => createPlan(student)}>
                  Montar plano</button>}
                <button className="primary" onClick={() => setIncentive({
                  student,
                  text: ended
                    ? `${student.name.split(' ')[0]}, bloco concluído! Dá uma olhada na sua evolução e me conta o que achou.`
                    : done >= total && total > 0
                      ? `${student.name.split(' ')[0]}, semana fechada! Constância é o que constrói resultado. Parabéns!`
                      : `${student.name.split(' ')[0]}, bora fechar os treinos desta semana? Qualquer dúvida, me chama por aqui.`,
                })}>Incentivar</button>
              </span>
            </div>
            {plan && <CadenceProgress done={done} total={Math.max(1, total)}
              label={`${done} de ${total} treinos nesta semana`} />}
          </div>
        ))}
        {!students.length && <p className="muted">Vincule um aluno pelo código
          para montar o primeiro plano.</p>}
        {incentive && <div className="note-box">
          <b>Incentivo para {incentive.student.name}</b>
          <textarea rows={3} value={incentive.text}
            onChange={(e) => setIncentive({ ...incentive, text: e.target.value })} />
          <div className="row gap wrap">
            <button className="primary grow" disabled={sendingIncentive || !incentive.text.trim()}
              onClick={() => void sendIncentive()}>
              {sendingIncentive ? 'Enviando…' : 'Enviar incentivo'}</button>
            <button className="ghost" onClick={() => setIncentive({
              ...incentive,
              text: `${incentive.student.name.split(' ')[0]}, vi sua evolução e fiquei orgulhoso. Segue firme!`,
            })}>Elogiar evolução</button>
            <button className="ghost" onClick={() => setIncentive(null)}>Cancelar</button>
          </div>
        </div>}
      </div>

      {notes.length > 0 && <>
        <h2>Observações dos alunos{unread ? ` (${unread} nova(s))` : ''}</h2>
        <div className="card">
          {notes.slice(0, 10).map((n) => (
            <button className="line note-line" key={n.id}
              onClick={() => { const st = students.find((x) => x.id === n.studentId); if (st) setOpenStudent(st) }}>
              <span>{!n.readAt && <b className="warn">● </b>}<b>{studentName(n.studentId)}</b>
                {n.workoutName ? ` · ${n.workoutName}` : ''}
                {n.exerciseName ? ` · ${n.exerciseName}` : ''}<br />
                <span className="muted">{n.text}</span></span>
              <span className="muted small">{fmtDate(n.createdAt.slice(0, 10))}</span>
            </button>
          ))}
          <p className="muted small">Toque numa observação para abrir a ficha do aluno e responder.</p>
        </div>
      </>}

      <button className="primary big" onClick={() => createPlan()}>+ Novo plano para aluno</button>
      <button className="ghost big" onClick={create}>Criar treino avulso e enviar</button>
      <button className="ghost big" onClick={() => go('treinos')}>Enviar um treino que já existe</button>

      <h2>Alunos vinculados ({students.length})</h2>
      {loading && <p className="muted">Carregando…</p>}
      {!loading && !students.length &&
        <div className="card"><p className="muted">Nenhum aluno ainda. Compartilhe seu código de convite.</p></div>}
      {students.map((st) => {
        const last = lastByStudent(st.id)
        const mine = assignments.filter((a) => a.studentId === st.id)
        const soon = mine.filter((a) => daysToExpire(a.blockEnd) <= 7)
        return (
          <button className="card pick" key={st.id} onClick={() => setOpenStudent(st)}>
            <span className="row gap"><Avatar person={st.person} size={40} />
              <b>{st.name}{soon.length ? ' ⏰' : ''}</b></span>
            {personLine(st.person) && <span className="muted small">{personLine(st.person)}</span>}
            <span className="muted">{last
              ? `Último treino: ${fmtDate(last.date)} · ${last.workoutName}` +
                (last.effortDone != null ? ` · esforço ${last.effortDone}/10` : '')
              : 'Ainda não registrou treino.'}</span>
            {mine.map((a) => (
              <span className="muted small" key={a.id}>{a.workoutName}: bloco até {fmtDate(a.blockEnd)}
                {expiryText(a.blockEnd) ? <span className="warn"> · {expiryText(a.blockEnd)}</span> : ''}</span>
            ))}
            <span className="muted small">Toque para ver evolução, comentar e ajustar ›</span>
          </button>
        )
      })}

      {sessions.length > 0 && <>
        <h2>Treinos recentes dos alunos</h2>
        <div className="card"><ul className="plain">
          {sessions.slice(0, 15).map((x, i) => (
            <li key={i}><span>{fmtDate(x.date)} · {x.studentName} · {x.workoutName}</span>
              <b>{x.effortDone != null ? `esforço ${x.effortDone}/10` : ''}</b></li>
          ))}
        </ul></div>
      </>}
    </section>
  )
}

/* ---------------- Coach: ficha do aluno ---------------- */
function StudentDetail({ student, coachId, state, assignments, plans, createPlan, editPlan, duplicatePlan, archivePlan, renew, edit, send, toast, back, unlinkStudent }: {
  student: StudentInfo; coachId: string; state: AppState
  assignments: AssignmentInfo[]; plans: TrainingPlan[]
  createPlan: () => void; editPlan: (plan: TrainingPlan) => void
  duplicatePlan: (plan: TrainingPlan) => void
  archivePlan: (plan: TrainingPlan) => void
  renew: (a: AssignmentInfo) => Promise<void>
  edit: (w: Workout) => void; send: (w: Workout) => void
  toast: (s: string) => void; back: () => void; unlinkStudent: () => Promise<void>
}) {
  const [sessions, setSessions] = useState<StudentSessionFull[]>([])
  const [comments, setComments] = useState<CommentMsg[]>([])
  const [person, setPerson] = useState<PersonProfile | null>(student.person ?? null)
  const [measures, setMeasures] = useState<Measurement[]>([])
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const [sess, comms, per, meas] = await Promise.all([
          fetchStudentSessionsFull(student.id), fetchComments(coachId, student.id),
          fetchPersonOf(student.id).catch(() => null),
          fetchMeasurements(student.id).catch(() => [] as Measurement[])])
        if (!alive) return
        setSessions(sess); setComments(comms)
        if (per) setPerson(per)
        setMeasures(meas)
        const unreadIds = comms.filter((c) => c.authorRole === 'aluno' && !c.readAt).map((c) => c.id)
        if (unreadIds.length) {
          await markCommentsRead(unreadIds).catch(() => {})
          if (alive) setComments(comms.map((c) =>
            unreadIds.includes(c.id) ? { ...c, readAt: new Date().toISOString() } : c))
        }
      } catch { /* mantém vazio */ }
      if (alive) setLoading(false)
    })()
    return () => { alive = false }
  }, [coachId, student.id])

  const exName = (id: string) => state.exercises.find((e) => e.id === id)?.name
    ?? id.replace(/-[a-z0-9]{4}$/, '').replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())
  const withEffort = sessions.filter((x) => x.effortDone != null)
  const avg = withEffort.length
    ? (withEffort.reduce((a, x) => a + (x.effortDone ?? 0), 0) / withEffort.length).toFixed(1) : null
  const over = sessions.filter((x) => x.effortDone != null && x.effortExpected
    && x.effortDone > x.effortExpected[1]).length
  const prs: Record<string, { value: number; text: string; date: string }> = {}
  for (const sess of [...sessions].reverse())
    for (const set of sess.sets) {
      if (!set.done) continue
      const value = parseFloat((set.load || set.result).replace(',', '.')) || 0
      if (value > 0 && value >= (prs[set.exerciseId]?.value ?? 0))
        prs[set.exerciseId] = { value, date: sess.date,
          text: set.load ? `${set.load} kg${set.result ? ` × ${set.result}` : ''}` : set.result }
    }

  return (
    <section>
      <div className="row between"><h1>{student.name}</h1>
        <button className="ghost" onClick={back}>‹ Alunos</button></div>
      {loading && <p className="muted">Carregando ficha…</p>}
      <div className="card">
        <div className="row gap">
          <Avatar person={person} size={64} />
          <div><b>{student.name}</b>
            <div className="muted">{personLine(person) ?? 'Perfil ainda não preenchido pelo aluno.'}</div></div>
        </div>
        {measures.length > 0 && <>
          <h2 style={{ marginTop: 14 }}>📏 Medidas</h2>
          {measures.slice(0, 3).map((m, i) => {
            const prev = measures[i + 1]
            return <div className="line" key={m.id}>
              <b>{fmtDate(m.date)}</b>
              <ul className="plain">
                {MEASURE_FIELDS.filter(([key]) => m.values[key] != null).map(([key, label]) => {
                  const v = m.values[key]!; const before = prev?.values[key]
                  const diff = before != null ? v - before : null
                  return <li key={key}><span>{label}</span>
                    <b>{fmtNum(v)} cm{diff != null && diff !== 0
                      ? ` (${diff > 0 ? '+' : ''}${fmtNum(diff)} cm)` : ''}</b></li>
                })}
              </ul>
            </div>
          })}
        </>}
      </div>

      <div className="card">
        <h2>Evolução</h2>
        {sessions.length ? <>
          <div className="grid2">
            <div className="stat"><b>{sessions.length}</b><span>treinos registrados</span></div>
            <div className="stat"><b>{avg ?? '—'}</b><span>esforço médio (de 10)</span></div>
          </div>
          <p className="muted">{over
            ? `${over} treino(s) acima do esforço esperado — fique de olho em fadiga.`
            : 'Treinando dentro do esforço esperado.'}</p>
          <ul className="plain">{sessions.slice(0, 8).map((x) => (
            <li key={x.id}><span>{fmtDate(x.date)} · {x.workoutName}
              {x.week ? <span className="muted small"> · semana {x.week}
                {x.blockWeeks ? ` de ${x.blockWeeks}` : ''}</span> : null}</span>
              <b>{x.effortDone != null
                ? `esforço ${x.effortDone}/10${x.effortExpected ? ` (esperado ${x.effortExpected[0]}–${x.effortExpected[1]})` : ''}`
                : ''}</b></li>))}</ul>
          {Object.keys(prs).length > 0 && <>
            <h2>PRs do aluno</h2>
            <ul className="plain">{Object.entries(prs).slice(0, 10).map(([id, pr]) => (
              <li key={id}><span>{exName(id)}</span><b>{pr.text} · {fmtDate(pr.date)}</b></li>))}</ul>
          </>}
        </> : <p className="muted">Ainda não registrou treino.</p>}
      </div>

      <div className="row between gap wrap">
        <h2>Planos/blocos</h2>
        <button className="primary" onClick={createPlan}>+ Novo plano</button>
      </div>
      {plans.length ? plans.map((plan) => (
        <PlanCard key={plan.id} plan={plan} state={state}
          title={plan.origin === 'coach' ? 'Plano do coach' : 'Plano próprio do aluno'}
          edit={plan.origin === 'coach' ? editPlan : undefined}
          duplicate={plan.origin === 'coach' ? duplicatePlan : undefined}
          archive={plan.origin === 'coach' ? archivePlan : undefined} />
      )) : <div className="card"><p className="muted">
        Nenhum plano ainda. Monte o bloco inteiro com estrutura A B, A B C,
        A B C D ou A B A B.</p></div>}

      <div className="card">
        <h2>Treinos enviados e bloco</h2>
        {assignments.length ? assignments.map((a) => {
          const w = state.workouts.find((x) => x.remoteId === a.workoutId)
          return (
            <div className="line" key={a.id}>
              <div className="row between"><b>{a.workoutName}</b>
                <span className="muted small">bloco de {a.blockWeeks} semanas ·{' '}
                  {fmtDate(a.blockStart)} a {fmtDate(a.blockEnd)}</span></div>
              {expiryText(a.blockEnd) && <p className="warn small">{expiryText(a.blockEnd)}</p>}
              <div className="row gap wrap">
                <button className="ghost" onClick={() => void renew(a)}>
                  Renovar +{a.blockWeeks} semanas</button>
                {w && <button className="ghost" onClick={() => edit(w)}>Ajustar treino</button>}
                {w && <button className="ghost" onClick={() => send(w)}>Reenviar / mudar datas</button>}
              </div>
            </div>
          )
        }) : <p className="muted">Nenhum treino enviado ainda. Crie em Treinos e envie para {student.name}.</p>}
      </div>

      <CommentThread title={`Conversa com ${student.name}`} comments={comments}
        placeholder="Comentar para o aluno: elogio, ajuste, orientação…"
        onSend={async (text) => {
          const msg = await postComment({ coachId, studentId: student.id,
            authorId: coachId, authorRole: 'coach', text })
          void notify('recado', [student.id], { text })
          setComments([msg, ...comments]); toast('Comentário enviado para o aluno! 📩')
        }} />

      <button className="ghost danger big" onClick={() => {
        if (confirm(`Desvincular ${student.name}? Ele deixa de receber seus treinos.`))
          void unlinkStudent()
      }}>Desvincular aluno</button>
    </section>
  )
}

/* ---------------- Conversa coach <-> aluno ---------------- */
function CommentThread({ title, comments, placeholder, onSend }: {
  title: string; comments: CommentMsg[]; placeholder: string
  onSend: (text: string) => Promise<void>
}) {
  const [text, setText] = useState(''); const [busy, setBusy] = useState(false)
  return (
    <div className="card">
      <h2>{title}</h2>
      <textarea placeholder={placeholder} value={text} rows={2}
        onChange={(e) => setText(e.target.value)} />
      <button className="primary big" disabled={busy || !text.trim()} onClick={async () => {
        setBusy(true)
        try { await onSend(text.trim()); setText('') } catch { /* mantém o texto */ }
        setBusy(false)
      }}>{busy ? 'Enviando…' : 'Enviar'}</button>
      {comments.length ? comments.map((c) => (
        <p className="line" key={c.id}>
          <b>{c.authorRole === 'coach' ? 'Coach' : 'Aluno'}</b>
          {c.workoutName ? <span className="muted"> · {c.workoutName}</span> : null}
          {c.exerciseName ? <span className="muted"> · {c.exerciseName}</span> : null}
          <span className="muted small"> · {fmtDate(c.createdAt.slice(0, 10))}</span><br />
          {c.text}
        </p>
      )) : <p className="muted">Nenhuma mensagem ainda.</p>}
    </div>
  )
}

/* ---------------- Aluno: escrever observação ---------------- */
function NoteComposer({ label, placeholder, exercises, onSend }: {
  label: string; placeholder: string; exercises?: string[]
  onSend: (text: string, exerciseName?: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(''); const [exercise, setExercise] = useState('')
  if (!open) return <button className="ghost" onClick={() => setOpen(true)}>{label}</button>
  return (
    <div className="note-box">
      {exercises && exercises.length > 0 && (
        <select value={exercise} onChange={(e) => setExercise(e.target.value)}>
          <option value="">Sobre o treino todo</option>
          {exercises.map((name) => <option key={name} value={name}>Sobre: {name}</option>)}
        </select>)}
      <textarea placeholder={placeholder} value={text} rows={2}
        onChange={(e) => setText(e.target.value)} />
      <div className="row gap">
        <button className="primary grow" disabled={!text.trim()} onClick={() => {
          onSend(text.trim(), exercise || undefined); setText(''); setOpen(false)
        }}>Enviar observação</button>
        <button className="ghost" onClick={() => setOpen(false)}>Cancelar</button>
      </div>
    </div>
  )
}

/* ---------------- Aluno: vincular ao coach pelo código ---------------- */
function LinkCoachCard({ toast, onLinked }: { toast: (s: string) => void; onLinked: () => Promise<void> }) {
  const [code, setCode] = useState(''); const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <div className="card">
      <h2>Tem um coach?</h2>
      <p className="muted">Digite o código de convite que seu coach passou e os
        treinos que ele montar aparecem aqui, no seu perfil.</p>
      <div className="row gap">
        <input className="grow code-input" placeholder="Ex.: ABC234" maxLength={6}
          value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
        <button className="primary" disabled={busy || code.trim().length < 4} onClick={async () => {
          setBusy(true); setError('')
          try {
            const coachName = await linkToCoach(code.trim())
            await onLinked()
            toast(`Vinculado ao coach ${coachName}! 🎉`)
          } catch (e) { setError(e instanceof Error ? e.message : 'Não consegui vincular.') }
          setBusy(false)
        }}>{busy ? '…' : 'Vincular'}</button>
      </div>
      {error && <p className="warn">{error}</p>}
    </div>
  )
}

/* ---------------- PRs (maior valor por exercício) ---------------- */
export function prMap(state: AppState) {
  const map: Record<string, { value: number; result: string; load: string; date: string }> = {}
  for (const s of [...state.sessions].reverse())
    for (const set of s.sets) {
      if (!set.done) continue
      const ex = state.exercises.find((e) => e.id === set.exerciseId)
      const value = parseFloat((ex?.unit === 'kg' ? set.load : set.result).replace(',', '.')) || 0
      if (value > 0 && value >= (map[set.exerciseId]?.value ?? 0))
        map[set.exerciseId] = { value, result: set.result, load: set.load, date: s.date }
    }
  return map
}
const prText = (state: AppState, id: string) => {
  const pr = prMap(state)[id]; if (!pr) return 'sem PR ainda'
  const ex = state.exercises.find((e) => e.id === id)
  return ex?.unit === 'kg' ? `${pr.load} kg${pr.result ? ` × ${pr.result}` : ''}` : `${pr.result} ${ex?.unit ?? ''}`
}

/* ---------------- Início ---------------- */
function Home({ state, week, go, start, create, togglePlan, movePlan, profile, myCoach, toast, onLinked, coachComments, expiringCount, markRead, startPlan, createOwnPlan, editPlan, duplicatePlan, archivePlan, onNote }: {
  state: AppState; week: number; go: (t: Tab) => void; start: (w: Workout) => void; create: () => void
  togglePlan: (w: Workout) => void; movePlan: (w: Workout, dir: -1 | 1) => void
  profile: Profile | null; myCoach: { id: string; name: string } | null
  toast: (s: string) => void; onLinked: () => Promise<void>
  coachComments: CommentMsg[]; expiringCount: number; markRead: () => Promise<void>
  startPlan: (plan: TrainingPlan, slot: PlanSlot) => void
  createOwnPlan: () => void; editPlan: (plan: TrainingPlan) => void
  duplicatePlan: (plan: TrainingPlan) => void
  archivePlan: (plan: TrainingPlan) => void
  onNote: (text: string) => void
}) {
  const coachWorkout = state.workouts.find((w) => w.origin === 'coach')
  const today = coachWorkout ?? state.workouts[state.sessions.length % Math.max(1, state.workouts.length)]
  // Planejamento pessoal: os treinos escolhidos, na ordem da pessoa.
  const myWorkouts = (state.myPlan ?? [])
    .map((k) => state.workouts.find((w) => planKey(w) === k))
    .filter((w): w is Workout => !!w)
  const thisWeek = state.sessions.filter((s) => s.week === week).length
  const exp = today ? workoutExpected(today, state) : null
  const expiringMine = state.workouts.filter((w) => w.origin === 'coach' && expiryText(w.blockEnd))
  const unreadCoach = coachComments.filter((c) => !c.readAt).length
  const coachPlan = currentPlan(state.plans ?? [], 'coach')
  const ownPlan = currentPlan(state.plans ?? [], 'proprio')
  const ownDraft = (state.plans ?? []).find((plan) =>
    plan.origin === 'proprio' && plan.status === 'rascunho')
  const endedPlans = (state.plans ?? []).filter((plan) =>
    plan.status === 'ativo' && planEnded(plan))
  // Prévia dos Meus treinos: só um cartão aberto por vez.
  const [openPlan, setOpenPlan] = useState<string | null>(null)
  // Semana espiada na prévia de cada treino (padrão: a semana atual).
  const [peek, setPeek] = useState<Record<string, number>>({})
  return (
    <section>
      <NightCover variant="entrada" title="Treino com direção"
        sub="Constância, esforço certo e acompanhamento de perto." />
      <h1>O que você vai treinar hoje?</h1>
      {week >= (state.blockWeeks ?? 8) && (
        <RespiroBanner text="Você está na semana de descarga do bloco: esforço mais leve para o corpo recuperar e voltar mais forte no próximo bloco." />
      )}
      {profile?.role === 'aluno' && expiringMine.map((w) => (
        <div className="card alert" key={w.id}>
          <b>⏰ {expiryText(w.blockEnd)}</b>
          <p className="muted">Seu treino “{w.name}”{w.coachName ? ` do coach ${w.coachName}` : ''} está
            no fim do bloco de {workoutBlockWeeks(w)} semanas. Fale com seu coach para renovar ou receber o próximo.</p>
        </div>
      ))}
      {profile?.role === 'coach' && expiringCount > 0 && (
        <button className="card pick alert" onClick={() => go('alunos')}>
          <b>⏰ {expiringCount} bloco(s) de aluno vencendo ou vencido(s)</b>
          <span className="muted">Toque para ver quem é e renovar o bloco</span>
        </button>
      )}
      {profile?.role === 'aluno' && coachComments.length > 0 && (
        <div className="card">
          <div className="row between"><h2>Recados do seu coach{unreadCoach ? ` (${unreadCoach} novo(s))` : ''}</h2>
            {unreadCoach > 0 && <button className="ghost" onClick={() => void markRead()}>Marcar lidos</button>}</div>
          {coachComments.slice(0, 5).map((c) => (
            <p className="line" key={c.id}>{!c.readAt && <b className="warn">● </b>}{c.text}
              <span className="muted small"> · {fmtDate(c.createdAt.slice(0, 10))}</span></p>
          ))}
          <NoteComposer label="Responder ao coach"
            placeholder="Conte como foi, tire uma dúvida ou agradeça o incentivo…"
            onSend={(text) => onNote(text)} />
        </div>
      )}
      {endedPlans.map((plan) => (
        <PlanCard key={plan.id} plan={plan} state={state}
          title={plan.origin === 'coach' ? 'Plano do coach' : 'Meu plano'}
          edit={plan.origin === 'proprio' ? editPlan : undefined}
          duplicate={plan.origin === 'proprio' ? duplicatePlan : undefined}
          archive={plan.origin === 'proprio' ? archivePlan : undefined}
          goEvolution={() => go('evolucao')} />
      ))}
      {coachPlan && !planEnded(coachPlan) &&
        <PlanCard plan={coachPlan} state={state} title="Plano do coach"
          startSlot={startPlan} goEvolution={() => go('evolucao')} />}
      {ownPlan && !planEnded(ownPlan) &&
        <PlanCard plan={ownPlan} state={state} title="Meu plano"
          startSlot={startPlan} edit={editPlan} duplicate={duplicatePlan}
          archive={archivePlan} goEvolution={() => go('evolucao')} />}
      {!ownPlan && ownDraft &&
        <button className="card pick" onClick={() => editPlan(ownDraft)}>
          <b>Continuar meu plano</b>
          <span className="muted">Você tem um rascunho de bloco salvo.
            Toque para terminar de montar.</span></button>}
      {!ownPlan && !ownDraft && profile?.role !== 'coach' &&
        <button className="card pick" onClick={createOwnPlan}>
          <b>Montar meu plano</b>
          <span className="muted">Crie seu bloco de 4 semanas com estrutura
            A B, A B C, A B C D ou A B A B, mesmo sem coach. Se você tem
            coach, ele fica separado do plano dele.</span></button>}
      {!ownPlan && !ownDraft && profile?.role === 'coach' &&
        <button className="card pick" onClick={createOwnPlan}>
          <b>Montar meu plano</b>
          <span className="muted">Seu bloco pessoal, separado dos planos
            que você monta para os alunos.</span></button>}
      {myWorkouts.length > 0 && <>
        <h2>⭐ Meus treinos</h2>
        <p className="muted small plan-intro">Seu planejamento, na sua ordem.
          Toque num treino para ver o que tem dentro antes de começar.</p>
        <div className="plan-list">
        {myWorkouts.map((w, i) => {
          const wExp = workoutExpected(w, state)
          const key = planKey(w)
          const open = openPlan === key
          const wWeek = workoutWeek(w, state)
          const peekWeek = peek[key] ?? wWeek
          const blocks = [w.warmup, w.conditioning, w.accessories]
            .filter((t) => t?.trim()).length
          const summary = isCond(w)
            ? `Só condicionamento · ${blocks} bloco${blocks === 1 ? '' : 's'}`
            : `Força · ${w.items.length} exercício${w.items.length === 1 ? '' : 's'}` +
              (blocks ? ` · ${blocks} bloco${blocks === 1 ? '' : 's'}` : '')
          return (
            <div className={`card plan-card${open ? ' open' : ''}`} key={w.id}>
              <button className="plan-head" aria-expanded={open}
                onClick={() => setOpenPlan(open ? null : key)}>
                <span className="plan-num">{i + 1}</span>
                <span className="plan-main">
                  <span className="plan-title">{w.name}
                    {w.origin === 'coach' && <span className="badge coach plan-coach">
                      Coach{w.coachName ? ` · ${w.coachName}` : ''}</span>}
                  </span>
                  <span className="plan-meta">{summary} · esforço {wExp[0]}–{wExp[1]}/10
                    {' '}({EFFORTS[w.effort].label.toLowerCase()})
                    {!isCond(w) && <> · <b>{weekBadge(w, state)}</b></>}</span>
                  {expiryText(w.blockEnd) &&
                    <span className="plan-meta warn">⏰ {expiryText(w.blockEnd)}</span>}
                </span>
                <span className="plan-chevron" aria-hidden="true">⌄</span>
              </button>
              {open && <div className="plan-preview">
                <NightCover variant={isCond(w) ? 'condicionamento' : 'forca'}
                  title={isCond(w) ? 'Só condicionamento' : 'Força'} />
                {!isCond(w) && <CadenceStaff weeks={workoutBlockWeeks(w)} week={wWeek} />}
                {!isCond(w) && wWeek >= workoutBlockWeeks(w) && (
                  <RespiroBanner text="Semana de descarga deste treino: carga e esforço mais leves, sem parar." />
                )}
                {blockLine(w) && <p className="muted small plan-blockline">{blockLine(w)}</p>}
                {!isCond(w) && <div className="peek-weeks">
                  <span className="muted small">Você está na <b>semana {wWeek} de{' '}
                    {workoutBlockWeeks(w)}</b>. Espiar outra semana:</span>
                  <span className="chips peek-chips">
                    {Array.from({ length: workoutBlockWeeks(w) }, (_, n) => n + 1)
                      .map((n) => (
                        <button key={n}
                          className={peekWeek === n ? 'chip on' : 'chip'}
                          onClick={() => setPeek({ ...peek, [key]: n })}>
                          S{n}{n === wWeek ? ' · atual' : ''}</button>))}
                  </span>
                </div>}
                <Blocks w={w} only={['warmup']} />
                {!isCond(w) && (w.items.length > 0
                  ? <ul className="plain plan-exercises">
                      {w.items.map((it, j) => {
                        const eff = effectiveItem(it, w.progression, peekWeek)
                        const guide = loadGuideText(eff)
                        return (
                        <li key={j}>
                          <span>{state.exercises.find((e) => e.id === it.exerciseId)?.name ?? it.exerciseId}</span>
                          <b>{eff.sets}×{eff.target.replace(/ [Rr]eps?$/, '')}
                            <span className="muted"> · descanso {eff.restSec}s
                              {guide ? ` · ${guide}` : ''}
                              {eff.rpeDefined && eff.rpe != null
                                ? ` · RPE ${fmtNum(eff.rpe)}` : ''}</span></b>
                        </li>
                        )
                      })}
                    </ul>
                  : <p className="muted small">Sem exercícios de força neste treino.</p>)}
                <Blocks w={w} only={['conditioning', 'accessories']} />
                {isCond(w) && blocks === 0 &&
                  <p className="muted small">Treino de condicionamento sem blocos escritos.</p>}
                <button className="primary plan-start" onClick={() => start(w)}>
                  Começar {w.name}{!isCond(w) ? ` · semana ${wWeek}` : ''}</button>
                <div className="plan-tools">
                  <button disabled={i === 0} title="Subir na ordem"
                    onClick={() => movePlan(w, -1)}>↑ Subir</button>
                  <button disabled={i === myWorkouts.length - 1} title="Descer na ordem"
                    onClick={() => movePlan(w, 1)}>↓ Descer</button>
                  <span className="grow" />
                  <button onClick={() => togglePlan(w)}>Tirar dos meus treinos</button>
                </div>
              </div>}
            </div>
          )
        })}
        </div>
      </>}
      {myWorkouts.length === 0 && state.workouts.length > 0 && (
        <button className="card pick" onClick={() => go('treinos')}>
          <b>⭐ Monte seus Meus treinos</b>
          <span className="muted">Em Treinos, toque em “Incluir nos meus
            treinos” nos treinos do seu planejamento. Eles ficam aqui na
            tela inicial, na sua ordem, prontos para começar.</span>
        </button>
      )}
      {myWorkouts.length === 0 && (today ? (
        <div className="card hero">
          <NightCover variant={isCond(today) ? 'condicionamento' : 'forca'}
            title={isCond(today) ? 'Só condicionamento' : 'Força'} />
          {!isCond(today) && <CadenceStaff weeks={workoutBlockWeeks(today)}
            week={workoutWeek(today, state)} />}
          <div className="muted small">{today.origin === 'coach'
            ? `TREINO DO COACH${today.coachName ? ` · ${today.coachName.toUpperCase()}` : ''}`
            : 'TREINO DE HOJE'}</div>
          <h2>{today.name}</h2>
          <p className="muted">{isCond(today) ? 'Só condicionamento' : `${today.items.length} exercícios`} · esforço esperado {exp![0]}–{exp![1]} de 10 ({EFFORTS[today.effort].label.toLowerCase()})
            {!isCond(today) && <> · <b>{weekBadge(today, state)}</b></>}</p>
          <Blocks w={today} only={['warmup']} />
          {blockLine(today) && <p className="muted small">{blockLine(today)}
            {expiryText(today.blockEnd) && <span className="warn"> · {expiryText(today.blockEnd)}</span>}</p>}
          {!isCond(today) && <ul className="plain">
            {today.items.map((it, i) => {
              const eff = effectiveItem(it, today.progression, workoutWeek(today, state))
              const guide = loadGuideText(eff)
              return (
              <li key={i}><span>{state.exercises.find((e) => e.id === it.exerciseId)?.name}</span>
                <b>{eff.sets}×{eff.target.replace(/ [Rr]eps?$/, '')}
                  {guide && <span className="muted"> · {guide}</span>}
                  {eff.rpeDefined && eff.rpe != null &&
                    <span className="muted"> · RPE {fmtNum(eff.rpe)}</span>}</b></li>
              )
            })}
          </ul>}
          <Blocks w={today} only={['conditioning', 'accessories']} />
          <button className="primary big" onClick={() => start(today)}>Começar treino de hoje</button>
        </div>
      ) : <div className="card">
          <h2>Nenhum treino ainda</h2>
          {profile?.role === 'aluno' && myCoach
            ? <p className="muted">Seu coach {myCoach.name} ainda não enviou um treino para você.
                Quando ele enviar, aparece aqui. Se quiser, você também pode criar um treino seu.</p>
            : profile?.role === 'aluno'
            ? <p className="muted">Se você tem um coach, vincule pelo código de convite dele no cartão
                abaixo e o treino que ele enviar aparece aqui. Ou crie um treino seu agora.</p>
            : profile?.role === 'coach'
            ? <p className="muted">Crie seu primeiro treino e envie para os seus alunos. Eles recebem
                no perfil deles, com bloco de 4 ou 8 semanas.</p>
            : <p className="muted">Crie seu primeiro treino para começar. Tem modelos prontos para
                ajudar, e dá para montar do zero também.</p>}
          <button className="primary big" onClick={create}>
            {profile?.role === 'coach' ? 'Criar treino para meus alunos' : 'Criar meu primeiro treino'}</button>
        </div>)}
      <div className="grid2">
        <button className="card stat" onClick={() => go('evolucao')}>
          <b>{thisWeek}</b><span>treinos nesta semana</span></button>
        <button className="card stat" onClick={() => go('prs')}>
          <b>{Object.keys(prMap(state)).length}</b><span>PRs registradas</span></button>
      </div>
      {profile?.role === 'aluno' && !myCoach &&
        <LinkCoachCard toast={toast} onLinked={onLinked} />}
      {profile?.role === 'aluno' && myCoach &&
        <div className="card"><p>Seu coach: <b>{myCoach.name}</b>. Os treinos que ele
          enviar aparecem aqui e em Treinos, marcados como “do seu coach”.</p></div>}
      {profile?.role === 'coach' &&
        <button className="card pick" onClick={() => go('alunos')}>
          <b>Área do coach</b>
          <span className="muted">Seu código de convite, seus alunos e quem já treinou</span></button>}
      <Hub state={state} week={week} go={go} />
      {!(state.plans ?? []).some((plan) => plan.status === 'ativo') &&
      <details className="card">
        <summary>O bloco inteiro ({state.blockWeeks ?? 8} semanas)</summary>
        <p className="muted">Você está na semana {week} de {state.blockWeeks ?? 8}. O esforço
          esperado sobe aos poucos e alivia na última semana, para o corpo
          recuperar. Depois é só começar um bloco novo em Perfil → Ajustes.</p>
        <CadenceStaff weeks={state.blockWeeks ?? 8} week={week} />
      </details>}
    </section>
  )
}

/* ---------------- Hub pessoal no fim do Início ---------------- */
function Hub({ state, week, go }: { state: AppState; week: number; go: (t: Tab) => void }) {
  const person = state.person
  const bmi = bmiOf(person.weightKg, person.heightCm)
  const measures = [...state.measurements].sort((a, b) => b.date.localeCompare(a.date))
  const last = measures[0]; const prev = measures[1]
  let biggest: string | null = null
  if (last && prev) {
    let best = 0
    for (const [key, label] of MEASURE_FIELDS) {
      const a = last.values[key]; const b = prev.values[key]
      if (a != null && b != null && Math.abs(a - b) > Math.abs(best)) {
        best = a - b; biggest = `${label} ${best > 0 ? '+' : ''}${fmtNum(best)} cm`
      }
    }
  }
  const weekSessions = state.sessions.filter((x) => x.week === week)
  const avgDone = weekSessions.length
    ? weekSessions.reduce((a, x) => a + x.effortDone, 0) / weekSessions.length : null
  const expAvg = weekSessions.length
    ? weekSessions[0].effortExpected : null
  const prs = prMap(state)
  const latestPr = Object.entries(prs).sort((a, b) => b[1].date.localeCompare(a[1].date))[0]
  return <>
    <h2>Seu painel</h2>
    <button className="card pick hub-cadence" onClick={() => go('evolucao')}>
      <b>Seu bloco em cadência</b>
      <CadenceStaff weeks={state.blockWeeks ?? 8} week={week} />
      <span className="muted">Semana leve no começo, descarga no fim.
        Toque para ver a Evolução.</span>
    </button>
    <div className="grid2">
      <button className="card pick" onClick={() => go('perfil')}>
        <b>{person.weightKg ? `${fmtNum(person.weightKg)} kg` : 'Peso e IMC'}</b>
        <span className="muted">{bmi
          ? `IMC ${fmtNum(bmi.value)} · ${bmi.label}`
          : 'Preencha peso e altura no Perfil'}</span></button>
      <button className="card pick" onClick={() => go('perfil')}>
        <b>Medidas</b>
        <span className="muted">{last
          ? `Última avaliação ${fmtDate(last.date)}${biggest ? ` · maior variação: ${biggest}` : ''}`
          : 'Registre sua primeira avaliação'}</span></button>
      <button className="card pick cadence-card" onClick={() => go('evolucao')}>
        <b>Evolução</b>
        <span className="muted">{avgDone != null && expAvg
          ? `Esforço da semana ${fmtNum(avgDone)} de 10 (esperado ${expAvg[0]}–${expAvg[1]})`
          : 'Registre um treino para ver seu esforço'}</span></button>
      <button className="card pick cadence-card" onClick={() => go('prs')}>
        <b>{latestPr ? prText(state, latestPr[0]) : 'PRs'}</b>
        <span className="muted">{latestPr
          ? `PR mais recente: ${state.exercises.find((e) => e.id === latestPr[0])?.name ?? ''}`
          : 'Suas maiores marcas aparecem aqui'}</span></button>
    </div>
  </>
}

/* ---------------- Treinos (biblioteca do coach/admin) ---------------- */
function Workouts({ state, start, create, remove, isCoach, canLibrary, profile, myCoach,
  students, assignments,
  edit, send, onNote, duplicate, togglePlan, updateLibrary, createFolder, renameFolder,
  deleteFolder, seedM10, goExercises, createOwnPlan, editPlan, startPlan }: {
  state: AppState; start: (w: Workout) => void; create: () => void
  remove: (w: Workout) => void; isCoach: boolean; canLibrary: boolean
  profile: Profile | null; myCoach: { id: string; name: string } | null
  students: StudentInfo[]; assignments: AssignmentInfo[]
  edit: (w: Workout) => void; send: (w: Workout) => void
  onNote: (text: string, w: Workout, exerciseName?: string) => void
  duplicate: (w: Workout) => void
  togglePlan: (w: Workout) => void
  updateLibrary: (w: Workout, patch: Partial<Workout>) => void
  createFolder: (name: string) => void
  renameFolder: (f: WorkoutFolder, name: string) => void
  deleteFolder: (f: WorkoutFolder) => void
  seedM10?: () => void; goExercises: () => void
  createOwnPlan: () => void; editPlan: (plan: TrainingPlan) => void
  startPlan: (plan: TrainingPlan, slot: PlanSlot) => void
}) {
  const [q, setQ] = useState('')
  const [kindFilter, setKindFilter] = useState<'todos' | WorkoutKind>('todos')
  const [folderFilter, setFolderFilter] = useState<string>('todas')
  const [tagFilter, setTagFilter] = useState<string>('todas')
  const [studentFilter, setStudentFilter] = useState<string>('todos')
  const [sort, setSort] = useState<'recentes' | 'nome'>('recentes')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [organizeOpen, setOrganizeOpen] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [sentOnly, setSentOnly] = useState(false)
  const [newFolder, setNewFolder] = useState('')
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [tagDraft, setTagDraft] = useState<Record<string, string>>({})

  const libraryWorkouts = state.workouts.filter((w) => w.inLibrary !== false)
  const allTags = [...new Set(libraryWorkouts.flatMap((w) => w.tags ?? []))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'))
  const folderName = (w: Workout) =>
    state.folders.find((f) => f.id === w.folderId)?.name
  const assignedStudentIds = (w: Workout) => w.remoteId
    ? assignments.filter((a) => a.workoutId === w.remoteId).map((a) => a.studentId)
    : []
  const selectedStudent = students.find((st) => st.id === studentFilter)
  const exerciseName = (id: string) =>
    state.exercises.find((e) => e.id === id)?.name ?? id
  const matchesSearch = (w: Workout) => {
    const term = norm(q.trim())
    if (!term) return true
    const haystack = [
      w.name, folderName(w) ?? '', ...(w.tags ?? []),
      ...w.items.flatMap((it) => {
        const ex = state.exercises.find((e) => e.id === it.exerciseId)
        return [ex?.name ?? it.exerciseId, ex?.aliases ?? '']
      }),
      ...assignedStudentIds(w).map((id) =>
        students.find((st) => st.id === id)?.name ?? ''),
    ].join(' ')
    return norm(haystack).includes(term)
  }
  const activeFilters = [
    studentFilter !== 'todos', folderFilter !== 'todas',
    tagFilter !== 'todas', sentOnly, sort !== 'recentes',
  ].filter(Boolean).length
  const clearFilters = () => {
    setStudentFilter('todos'); setFolderFilter('todas')
    setTagFilter('todas'); setSentOnly(false); setSort('recentes')
  }
  const visible = !canLibrary
    ? state.workouts.filter((w) => w.inLibrary !== false || w.origin === 'coach')
    : libraryWorkouts
    .filter((w) => studentFilter === 'todos'
      || assignedStudentIds(w).includes(studentFilter))
    .filter((w) => !sentOnly || assignedStudentIds(w).length > 0)
    .filter(matchesSearch)
    .filter((w) => kindFilter === 'todos' || (w.kind ?? 'forca') === kindFilter)
    .filter((w) => folderFilter === 'todas'
      || (folderFilter === 'sem' ? !w.folderId : w.folderId === folderFilter))
    .filter((w) => tagFilter === 'todas' || (w.tags ?? []).includes(tagFilter))
    .sort((a, b) => sort === 'nome'
      ? a.name.localeCompare(b.name, 'pt-BR')
      : (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))

  const addTag = (w: Workout) => {
    const tag = (tagDraft[w.id] ?? '').trim().toLowerCase()
    if (!tag) return
    if (!(w.tags ?? []).includes(tag))
      updateLibrary(w, { tags: [...(w.tags ?? []), tag] })
    setTagDraft({ ...tagDraft, [w.id]: '' })
  }


  const workoutDetail = (w: Workout) => (<>
          <NightCover variant={isCond(w) ? 'condicionamento' : 'forca'}
            title={isCond(w) ? 'Só condicionamento' : 'Força'} />
          {!isCond(w) && <CadenceStaff weeks={workoutBlockWeeks(w)}
            week={workoutWeek(w, state)} />}
          {!isCond(w) && workoutWeek(w, state) >= workoutBlockWeeks(w) && (
            <RespiroBanner text="Semana de descarga deste treino: carga e esforço mais leves, sem parar." />
          )}
          {canLibrary && w.origin !== 'coach' && <p className="muted small">
            {folderName(w) ? `📁 ${folderName(w)}` : 'Sem pasta'}
            {(w.tags ?? []).length ? ` · ${(w.tags ?? []).map((t) => `🏷️ ${t}`).join(' ')}` : ''}
          </p>}
          {blockLine(w) && <p className="muted small">{blockLine(w)}
            {expiryText(w.blockEnd) && <span className="warn"> · {expiryText(w.blockEnd)} — fale com seu coach</span>}</p>}
          <Blocks w={w} only={['warmup']} />
          {!isCond(w) && <ul className="plain">
            {w.items.map((it, i) => (
              <li key={i}><span>{state.exercises.find((e) => e.id === it.exerciseId)?.name ?? it.exerciseId}
                {hasProgression(w) && <span className="muted small"><br />
                  {progressionSummary(it, w.progression, workoutBlockWeeks(w))}</span>}</span>
                <b>{it.sets}×{it.target.replace(/ [Rr]eps?$/, '')}</b></li>
            ))}
          </ul>}
          <Blocks w={w} only={['conditioning', 'accessories']} />
          <div className="row gap wrap">
            <button className="primary grow" onClick={() => start(w)}>Começar</button>
            {(state.myPlan ?? []).includes(planKey(w))
              ? <button className="ghost" onClick={() => togglePlan(w)}>
                  ⭐ Nos meus treinos — tirar</button>
              : <button className="ghost" onClick={() => togglePlan(w)}>
                  ➕ Incluir nos meus treinos</button>}
            {isCoach && w.origin !== 'coach' &&
              <button className="ghost" onClick={() => send(w)}>Enviar para alunos</button>}
            {canLibrary && w.origin !== 'coach' &&
              <button className="ghost" onClick={() => duplicate(w)}>Duplicar</button>}
            {w.origin !== 'coach' &&
              <button className="ghost" onClick={() => edit(w)}>Editar</button>}
            {w.origin !== 'coach' &&
              <button className="ghost danger" onClick={() =>
                confirm(`Excluir o treino "${w.name}"?` +
                  (w.remoteId ? ' Ele sai da sua conta e dos alunos que receberam.' : ''))
                  && remove(w)}>Excluir</button>}
          </div>
          {canLibrary && w.origin !== 'coach' && <div className="library-tools">
            <label className="field">Pasta
              <select value={w.folderId ?? ''}
                onChange={(e) => updateLibrary(w, { folderId: e.target.value || null })}>
                <option value="">Sem pasta</option>
                {state.folders.map((f) =>
                  <option key={f.id} value={f.id}>{f.name}</option>)}
              </select></label>
            <div className="chips" style={{ marginBottom: 8 }}>
              {(w.tags ?? []).map((t) => (
                <button key={t} className="chip on" title="Toque para tirar a etiqueta"
                  onClick={() => updateLibrary(w,
                    { tags: (w.tags ?? []).filter((x) => x !== t) })}>
                  🏷️ {t} ✕</button>))}
            </div>
            <div className="row gap">
              <input className="grow" placeholder="Nova etiqueta (ex.: pernas)"
                value={tagDraft[w.id] ?? ''}
                onChange={(e) => setTagDraft({ ...tagDraft, [w.id]: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter') addTag(w) }} />
              <button className="ghost" disabled={!(tagDraft[w.id] ?? '').trim()}
                onClick={() => addTag(w)}>+ Etiqueta</button>
            </div>
          </div>}
          {!isCoach && <NoteComposer label="✍️ Observação para o coach"
            placeholder="Ex.: senti o ombro no supino, posso trocar?"
            exercises={w.items.map((it) => state.exercises.find((e) => e.id === it.exerciseId)?.name ?? it.exerciseId)}
            onSend={(text, exerciseName) => onNote(text, w, exerciseName)} />}
  </>)

  return (
    <section>
      <h1>{canLibrary ? 'Biblioteca de treinos' : 'Seus treinos'}</h1>
      <button className="card pick exercises-link" onClick={goExercises}>
        <span><b>☰ Exercícios</b>
          <span className="muted">Buscar e criar exercícios. Na montagem do
            treino eles também aparecem por busca.</span></span>
        <span className="faq-chevron" aria-hidden="true">›</span>
      </button>
      {(() => {
        const own = currentPlan(state.plans ?? [], 'proprio')
        const coach = currentPlan(state.plans ?? [], 'coach')
        return <>
          {coach && !isCoach && <PlanCard plan={coach} state={state}
            title="Plano do coach" startSlot={startPlan} compact />}
          {own ? <PlanCard plan={own} state={state} title="Meu plano"
              startSlot={startPlan} edit={editPlan} />
            : <button className="card pick" onClick={createOwnPlan}>
                <b>Montar meu plano</b>
                <span className="muted">Bloco de 4 semanas com A B, A B C,
                  A B C D ou A B A B. Treino do plano não polui a biblioteca.</span>
              </button>}
        </>
      })()}
      {canLibrary && <>
        <div className="lib-search">
          <span className="lib-search-icon" aria-hidden="true">⌕</span>
          <input className="search lib-search-input"
            placeholder="Buscar por treino, exercício, aluno ou etiqueta…"
            aria-label="Buscar na biblioteca"
            value={q} onChange={(e) => setQ(e.target.value)} />
          {q && <button className="lib-clear" aria-label="Limpar busca"
            onClick={() => setQ('')}>✕</button>}
        </div>
        <div className="lib-row">
          <div className="chips lib-kind">
            {([['todos', 'Todos'], ['forca', 'Força'],
               ['condicionamento', 'Só condicionamento']] as const).map(([v, label]) => (
              <button key={v} className={kindFilter === v ? 'chip on' : 'chip'}
                onClick={() => setKindFilter(v)}>{label}</button>))}
          </div>
          <button className={filtersOpen || activeFilters ? 'chip on lib-filters-btn' : 'chip lib-filters-btn'}
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen(!filtersOpen)}>
            Filtros{activeFilters ? ` · ${activeFilters}` : ''} {filtersOpen ? '▴' : '▾'}
          </button>
        </div>
        {activeFilters > 0 && <div className="chips lib-active">
          {selectedStudent && <button className="chip on"
            onClick={() => setStudentFilter('todos')}>Aluno: {selectedStudent.name} ✕</button>}
          {sentOnly && <button className="chip on"
            onClick={() => setSentOnly(false)}>Enviados ✕</button>}
          {folderFilter !== 'todas' && <button className="chip on"
            onClick={() => setFolderFilter('todas')}>
            {folderFilter === 'sem' ? 'Sem pasta'
              : state.folders.find((f) => f.id === folderFilter)?.name} ✕</button>}
          {tagFilter !== 'todas' && <button className="chip on"
            onClick={() => setTagFilter('todas')}>🏷️ {tagFilter} ✕</button>}
          {sort !== 'recentes' && <button className="chip on"
            onClick={() => setSort('recentes')}>Nome (A–Z) ✕</button>}
          <button className="chip" onClick={clearFilters}>Limpar tudo</button>
        </div>}
        {filtersOpen && <div className="card lib-panel">
          {isCoach && <>
            <p className="lib-panel-label">Por aluno</p>
            <div className="chips">
              <button className={studentFilter === 'todos' ? 'chip on' : 'chip'}
                onClick={() => setStudentFilter('todos')}>Todos os alunos</button>
              {students.map((st) => (
                <button key={st.id}
                  className={studentFilter === st.id ? 'chip on' : 'chip'}
                  onClick={() => setStudentFilter(st.id)}>
                  {st.name} · {assignments.filter((a) => a.studentId === st.id).length}
                </button>))}
            </div>
            {!students.length && <p className="muted small">Nenhum aluno vinculado
              ainda. Quando um aluno entrar pelo seu código e receber um treino,
              ele aparece aqui para filtrar.</p>}
          </>}
          <p className="lib-panel-label">Pasta</p>
          <div className="chips">
            <button className={folderFilter === 'todas' ? 'chip on' : 'chip'}
              onClick={() => setFolderFilter('todas')}>Todas as pastas</button>
            <button className={folderFilter === 'sem' ? 'chip on' : 'chip'}
              onClick={() => setFolderFilter('sem')}>Sem pasta</button>
            {state.folders.map((f) => (
              <button key={f.id} className={folderFilter === f.id ? 'chip on' : 'chip'}
                onClick={() => setFolderFilter(f.id)}>{f.name}</button>))}
          </div>
          {allTags.length > 0 && <>
            <p className="lib-panel-label">Etiqueta</p>
            <div className="chips">
              <button className={tagFilter === 'todas' ? 'chip on' : 'chip'}
                onClick={() => setTagFilter('todas')}>Todas as etiquetas</button>
              {allTags.map((t) => (
                <button key={t} className={tagFilter === t ? 'chip on' : 'chip'}
                  onClick={() => setTagFilter(t)}>🏷️ {t}</button>))}
            </div>
          </>}
          <label className="field">Ordenar por
            <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
              <option value="recentes">Mais recentes</option>
              <option value="nome">Nome (A–Z)</option>
            </select></label>
          {activeFilters > 0 &&
            <button className="ghost" onClick={clearFilters}>Limpar filtros</button>}
        </div>}
        {state.folders.length > 0 && <div className="lib-folders" aria-label="Pastas">
          <button className={folderFilter === 'todas' ? 'lib-folder on' : 'lib-folder'}
            onClick={() => setFolderFilter('todas')}>
            Todas <span>{libraryWorkouts.length}</span></button>
          {state.folders.map((f) => (
            <button key={f.id}
              className={folderFilter === f.id ? 'lib-folder on' : 'lib-folder'}
              onClick={() => setFolderFilter(folderFilter === f.id ? 'todas' : f.id)}>
              📁 {f.name} <span>{state.workouts.filter((w) => w.folderId === f.id).length}</span>
            </button>))}
          <button className={folderFilter === 'sem' ? 'lib-folder on' : 'lib-folder'}
            onClick={() => setFolderFilter(folderFilter === 'sem' ? 'todas' : 'sem')}>
            Sem pasta <span>{libraryWorkouts.filter((w) => !w.folderId).length}</span></button>
        </div>}
        <div className="lib-shortcuts">
          <button className={!sentOnly && studentFilter === 'todos' && sort === 'recentes' ? 'on' : ''}
            onClick={() => { clearFilters() }}>Recentes</button>
          {isCoach && <button className={sentOnly ? 'on' : ''}
            onClick={() => setSentOnly(!sentOnly)}>Enviados</button>}
          {isCoach && <button className={studentFilter !== 'todos' ? 'on' : ''}
            onClick={() => setFiltersOpen(true)}>Por aluno</button>}
          <span className="muted small lib-count">
            {visible.length} de {libraryWorkouts.length} treino(s) na biblioteca</span>
        </div>
      </>}
      {!state.workouts.length && <div className="card">
        <h2>Nenhum treino ainda</h2>
        {profile?.role === 'aluno' && myCoach
          ? <p className="muted">Aguardando o treino do seu coach {myCoach.name}. Quando ele enviar,
              aparece aqui marcado como “do seu coach”. Você também pode criar um treino seu.</p>
          : profile?.role === 'aluno'
          ? <p className="muted">Vincule seu coach pelo código de convite na tela inicial para receber
              o treino dele, ou crie um treino seu agora.</p>
          : profile?.role === 'coach'
          ? <p className="muted">Crie o primeiro treino e envie para os seus alunos pelo botão
              “Enviar para alunos”.</p>
          : <p className="muted">Crie seu primeiro treino. Os modelos prontos ajudam a montar em
              poucos toques.</p>}
      </div>}
      {canLibrary && libraryWorkouts.length > 0 && !visible.length &&
        <div className="card"><p className="muted">{selectedStudent
          ? `Nenhum treino enviado para ${selectedStudent.name} com esses filtros. ` +
            'Limpe o filtro ou envie um treino para esse aluno.'
          : 'Nenhum treino com esses filtros. Limpe a busca ou troque a pasta/etiqueta.'}</p></div>}
      {canLibrary ? <div className="lib-list">
        {visible.map((w) => {
          const open = openId === w.id
          const summary = isCond(w)
            ? [w.warmup && 'Aquecimento', w.conditioning && 'Condicionamento',
               w.accessories && 'Acessórios'].filter(Boolean).join(' · ')
              || 'Treino escrito em blocos'
            : w.items.map((it) => exerciseName(it.exerciseId)).join(' · ')
          return <div className={open ? 'card lib-item open' : 'card lib-item'} key={w.id}>
            <div className="lib-head">
              <button className="lib-main" aria-expanded={open}
                onClick={() => setOpenId(open ? null : w.id)}>
                <span className="lib-title">{w.name}
                  {(state.myPlan ?? []).includes(planKey(w)) &&
                    <span className="badge coach lib-badge">⭐ Meus treinos</span>}
                </span>
                <span className="lib-meta">
                  {isCond(w) ? 'Só condicionamento'
                    : `Força · ${weekBadge(w, state)}`}
                  {` · ${EFFORTS[w.effort].label}`}
                  {folderName(w) ? ` · 📁 ${folderName(w)}` : ''}
                </span>
                <span className="lib-summary">{summary}</span>
                {(assignedStudentIds(w).length > 0 || (w.tags ?? []).length > 0) &&
                  <span className="lib-badges">
                    {isCoach && assignedStudentIds(w).map((id) => {
                      const st = students.find((x) => x.id === id)
                      return st ? <span className="badge student-badge lib-badge" key={id}>
                        {st.name}</span> : null
                    })}
                    {(w.tags ?? []).map((t) =>
                      <span className="badge lib-badge" key={t}>🏷️ {t}</span>)}
                  </span>}
              </button>
              <button className="lib-play" aria-label={`Começar ${w.name}`}
                title="Começar" onClick={() => start(w)}>▶</button>
              <span className="lib-chevron" aria-hidden="true">{open ? '▴' : '▾'}</span>
            </div>
            {open && <div className="lib-detail">{workoutDetail(w)}</div>}
          </div>
        })}
      </div> : visible.map((w) => (
        <div className="card" key={w.id}>
          <div className="row between"><h2>{w.name}</h2>
            <span className="row gap wrap">
              {w.origin === 'coach' && <span className="badge coach">Do seu coach{w.coachName ? ` · ${w.coachName}` : ''}</span>}
              {(state.myPlan ?? []).includes(planKey(w)) &&
                <span className="badge coach">⭐ Nos meus treinos</span>}
              {isCoach && assignedStudentIds(w).map((id) => {
                const st = students.find((x) => x.id === id)
                return st ? <span className="badge student-badge" key={id}>Aluno: {st.name}</span> : null
              })}
              {isCond(w) && <span className="badge">Só condicionamento</span>}
              {!isCond(w) && <span className="badge week-badge">
                Bloco de {workoutBlockWeeks(w)} semanas
                {hasProgression(w) ? ' · progressão' : ''}</span>}
              <span className="badge">{EFFORTS[w.effort].label}</span>
            </span></div>
          {workoutDetail(w)}
        </div>
      ))}
      <button className="primary big" onClick={create}>+ Novo treino</button>
      {canLibrary && <div className="card lib-organize">
        <button className="lib-organize-head" aria-expanded={organizeOpen}
          onClick={() => setOrganizeOpen(!organizeOpen)}>
          <span>Organizar biblioteca</span>
          <span aria-hidden="true">{organizeOpen ? '▴' : '▾'}</span>
        </button>
        {organizeOpen && <div className="lib-organize-body">
          {seedM10 && <div className="line">
            <h2>Treinos padrão da planilha M10</h2>
            <p className="muted">Só você, administrador, vê esses treinos. Outro
              coach ou aluno só recebe se você enviar.</p>
            <button className="ghost big" onClick={seedM10}>
              Criar treinos padrão da planilha M10</button>
          </div>}
          <h2>📁 Pastas</h2>
          {state.folders.map((f) => (
            <div className="line" key={f.id}>
              {renaming?.id === f.id ? <div className="row gap wrap">
                  <input className="grow" value={renaming.name} autoFocus
                    onChange={(e) => setRenaming({ id: f.id, name: e.target.value })} />
                  <button className="primary" onClick={() => {
                    renameFolder(f, renaming.name); setRenaming(null) }}>Salvar</button>
                  <button className="ghost" onClick={() => setRenaming(null)}>Cancelar</button>
                </div>
              : <div className="row between gap wrap">
                  <span><b>{f.name}</b> <span className="muted small">
                    · {libraryWorkouts.filter((w) => w.folderId === f.id).length} treino(s)</span></span>
                  <span className="row gap">
                    <button className="ghost" onClick={() => setRenaming({ id: f.id, name: f.name })}>
                      Renomear</button>
                    <button className="ghost danger" onClick={() =>
                      confirm(`Excluir a pasta "${f.name}"? Os treinos dela não são apagados, ficam sem pasta.`)
                        && deleteFolder(f)}>Excluir</button>
                  </span>
                </div>}
            </div>
          ))}
          {!state.folders.length && <p className="muted">Nenhuma pasta ainda.
            Crie pastas como “Força”, “Iniciantes” ou “Hyrox” para achar o
            treino rápido na hora de enviar.</p>}
          <div className="row gap" style={{ marginTop: 10 }}>
            <input className="grow" placeholder="Nome da nova pasta"
              value={newFolder} onChange={(e) => setNewFolder(e.target.value)} />
            <button className="primary" disabled={!newFolder.trim()} onClick={() => {
              createFolder(newFolder); setNewFolder('') }}>+ Pasta</button>
          </div>
        </div>}
      </div>}
      {state.notes.length > 0 && <div className="card">
        <h2>Minhas observações</h2>
        {state.notes.slice(0, 8).map((n) => (
          <p className="line" key={n.id}>{n.text}
            <span className="muted small"> · {fmtDate(n.date)}
              {n.workoutName ? ` · ${n.workoutName}` : ''}
              {n.exerciseName ? ` · ${n.exerciseName}` : ''}
              {n.sent ? ' · enviada ao coach ✓' : ' · guardada neste aparelho'}</span></p>
        ))}
      </div>}
    </section>
  )
}

/* ---------------- Exercícios ---------------- */
function Exercises({ state, add, back }: { state: AppState; add: (e: Exercise) => void; back: () => void }) {
  const [q, setQ] = useState(''); const [group, setGroup] = useState('Todos')
  const [name, setName] = useState('')
  const list = state.exercises.filter((e) =>
    (group === 'Todos' || e.group === group) && exerciseMatches(e, q))
  return (
    <section>
      <BackBar label="Treinos" back={back} />
      <h1>Exercícios</h1>
      <input className="search" placeholder="Buscar exercício…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="chips">
        {['Todos', ...GROUPS].map((g) => (
          <button key={g} className={group === g ? 'chip on' : 'chip'} onClick={() => setGroup(g)}>{g}</button>))}
      </div>
      <div className="card">
        {list.map((e) => (
          <div className="row between line" key={e.id}>
            <span>{e.name} <span className="muted small">· {e.group}</span></span>
            <span className="badge">{e.unit}</span>
          </div>
        ))}
        {!list.length && <p className="muted">Nada encontrado. Que tal criar abaixo?</p>}
      </div>
      <div className="card">
        <h2>Novo exercício</h2>
        <div className="row gap">
          <input className="grow" placeholder="Nome do exercício" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="primary" disabled={!name.trim()} onClick={() => {
            add({ id: slug(name) + '-' + uid().slice(0, 4), name: name.trim(), group: 'Meus', unit: 'kg' }); setName('')
          }}>Adicionar</button>
        </div>
      </div>
    </section>
  )
}

/* ---------------- Criação guiada de treino ---------------- */
const BLOCK_EXAMPLES = {
  warmup: 'Ex.: 3 rodadas de burpee sem flexão, depois saltos grupados e mobilidade de quadril.',
  conditioning: 'Ex.: EMOM 20 min — min 1: 12 cal remo, min 2: 12 cal bicicleta, min 3: 200m corrida, min 4: descanso. Ou 4 rodadas de 15 cal no simulador de esqui + 15 burpees, descansando 2 min entre rodadas.',
  accessories: 'Ex.: 3 Sets de 10 pés na barra estritos, 10 descidas do banco, 10 extensões reversas no GHD e máximo de flexões. Descanso de 60 a 90s no fim.',
}
function CreateWorkout({ state, onCancel, onSave, initial, canLibrary,
  fixedBlockWeeks, planLabel, saveLabel }: {
  state: AppState; onCancel: () => void; onSave: (w: Workout, newEx: Exercise[]) => void
  initial?: Workout; canLibrary: boolean
  fixedBlockWeeks?: BlockWeeks; planLabel?: string; saveLabel?: string
}) {
  const [kind, setKind] = useState<WorkoutKind>(initial?.kind ?? 'forca')
  const [step, setStep] = useState(0)
  const [name, setName] = useState(initial?.name ?? '')
  const [items, setItems] = useState<WorkoutExercise[]>(initial?.items.map((i) => ({ ...i })) ?? [])
  const [effort, setEffort] = useState<EffortLevel>(initial?.effort ?? 'moderado')
  const [warmup, setWarmup] = useState(initial?.warmup ?? '')
  const [conditioning, setConditioning] = useState(initial?.conditioning ?? '')
  const [accessories, setAccessories] = useState(initial?.accessories ?? '')
  const [warmWarn, setWarmWarn] = useState(false)
  const [folderId, setFolderId] = useState<string>(initial?.folderId ?? '')
  const [tagsText, setTagsText] = useState((initial?.tags ?? []).join(', '))
  // Bloco e progressão: treino novo nasce em 4 semanas; editar um antigo
  // mantém o tamanho dele (sem o campo = 8).
  const [blockWeeks, setBlockWeeks] = useState<BlockWeeks>(
    fixedBlockWeeks ?? (initial ? workoutBlockWeeks(initial) : 4))
  const [progression, setProgression] = useState<Progression>(() =>
    initial?.progression
      ? JSON.parse(JSON.stringify(initial.progression)) as Progression : {})
  const [selWeek, setSelWeek] = useState(1)
  const [q, setQ] = useState(''); const [exGroup, setExGroup] = useState('Todos')
  const [newEx, setNewEx] = useState<Exercise[]>([])
  const allEx = [...state.exercises, ...newEx]
  const exName = (id: string) => allEx.find((e) => e.id === id)?.name ?? id
  const cond = kind === 'condicionamento'
  // Passos: Tipo, Nome, (Exercícios, Séries, Semanas | Blocos), Esforço,
  // Complementos?, Revisar
  const steps = cond
    ? ['Tipo', 'Nome', 'Blocos', 'Esforço', 'Revisar']
    : ['Tipo', 'Nome', 'Exercícios', 'Séries', 'Semanas', 'Esforço', 'Complementos', 'Revisar']
  const lastStep = steps.length - 1
  const blocksStep = cond ? 2 : 6

  const pick = (items0: WorkoutExercise[], name0: string, effort0: EffortLevel, src?: Workout) => {
    setItems(items0.map((i) => ({ ...i }))); setName(name0); setEffort(effort0)
    if (src) {
      setKind(src.kind ?? 'forca'); setWarmup(src.warmup ?? '')
      setConditioning(src.conditioning ?? ''); setAccessories(src.accessories ?? '')
      setFolderId(src.folderId ?? ''); setTagsText((src.tags ?? []).join(', '))
      setBlockWeeks(fixedBlockWeeks ?? workoutBlockWeeks(src))
      setProgression(src.progression
        ? JSON.parse(JSON.stringify(src.progression)) as Progression : {})
    } else { setBlockWeeks(fixedBlockWeeks ?? 4); setProgression({}) }
    setSelWeek(1)
    setStep(1)
  }
  const toggle = (ex: Exercise) => setItems((its) => its.some((i) => i.exerciseId === ex.id)
    ? its.filter((i) => i.exerciseId !== ex.id)
    : [...its, { exerciseId: ex.id, sets: 3, target: ex.unit === 's' ? '30 s' : ex.unit === 'm' ? '40 m' : ex.unit === 'cal' ? '12 cal' : '10 Reps', restSec: 60 }])
  const draft = (): Workout => ({
    id: uid(), name: name.trim(), effort, kind,
    items: cond ? [] : items,
    warmup: warmup.trim() || undefined,
    conditioning: conditioning.trim() || undefined,
    accessories: accessories.trim() || undefined,
    blockWeeks: cond ? undefined : blockWeeks,
    progression: cond ? undefined : cleanProgression(progression, items, blockWeeks),
    folderId: planLabel ? null
      : canLibrary ? (folderId || null) : (initial?.folderId ?? null),
    tags: planLabel ? []
      : canLibrary
      ? [...new Set(tagsText.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))]
      : (initial?.tags ?? []),
    inLibrary: planLabel ? false : initial?.inLibrary,
    planId: initial?.planId, planSlot: initial?.planSlot,
    source: planLabel ? 'individual' : initial?.source,
    createdAt: initial?.createdAt,
  })
  /** Aquecimento "obrigatório com jeitinho": avisa, mas deixa continuar. */
  const leaveBlocks = () => {
    if (!warmup.trim() && !warmWarn) { setWarmWarn(true); return }
    setStep(blocksStep + 1)
  }

  /* ----- Progressão por semana (passo Semanas) ----- */
  const setOverride = (exerciseId: string, week: number,
    patch: Partial<WeekOverride> | null) => {
    setProgression((prog) => {
      const weeks = { ...(prog[exerciseId] ?? {}) }
      if (patch === null) delete weeks[String(week)]
      else {
        const next: WeekOverride = { ...(weeks[String(week)] ?? {}), ...patch }
        for (const k of Object.keys(next) as (keyof WeekOverride)[])
          if (next[k] === undefined) delete next[k]
        if (Object.keys(next).length) weeks[String(week)] = next
        else delete weeks[String(week)]
      }
      const out = { ...prog }
      if (Object.keys(weeks).length) out[exerciseId] = weeks
      else delete out[exerciseId]
      return out
    })
  }
  const bumpTarget = (target: string, delta: number): string | null => {
    const m = target.trim().match(/^(\d+)(.*)$/)
    if (!m) return null
    return `${Math.max(1, Number(m[1]) + delta)}${m[2]}`
  }
  /** Modelo pronto: sobe +1, +2 e volta mais pesado (6→7→8→6), repetindo
   *  no bloco de 8. Aplica em todos os exercícios de uma vez. */
  const applyModel = () => {
    setProgression((prog) => {
      const out: Progression = { ...prog }
      for (const it of items) {
        const weeks: Record<string, WeekOverride> = {}
        for (let w = 2; w <= blockWeeks; w++) {
          const phase = (w - 1) % 4
          const delta = [0, 1, 2, 0][phase]
          const target = bumpTarget(it.target, delta)
          const o: WeekOverride = { ...(prog[it.exerciseId]?.[String(w)] ?? {}) }
          if (target) o.target = target
          if (phase === 3) o.load = 'pesado'
          else if (phase === 0) o.load = 'mesma'
          else { delete o.load; delete o.loadPct }
          if ((o.load as LoadGuide | undefined) !== 'percentual') delete o.loadPct
          weeks[String(w)] = o
        }
        out[it.exerciseId] = weeks
      }
      return out
    })
  }
  /** Descarga na última semana: menos Sets, carga mais leve e RPE menor. */
  const applyDeload = () => {
    setProgression((prog) => {
      const out: Progression = { ...prog }
      for (const it of items) {
        const weeks = { ...(prog[it.exerciseId] ?? {}) }
        const rpeAtual = effectiveItem(it, prog, blockWeeks).rpe ?? baseRpe(effort)
        weeks[String(blockWeeks)] = {
          ...(weeks[String(blockWeeks)] ?? {}),
          sets: Math.max(1, Math.ceil(it.sets * 0.6)),
          target: it.target, load: 'leve',
          rpe: Math.max(4, Math.round((rpeAtual - 2) * 2) / 2),
        }
        delete weeks[String(blockWeeks)].loadPct
        out[it.exerciseId] = weeks
      }
      return out
    })
  }
  const copyPrevWeek = (it: WorkoutExercise) => {
    const prev = effectiveItem(it, progression, selWeek - 1)
    setOverride(it.exerciseId, selWeek, {
      sets: prev.sets, target: prev.target,
      load: prev.load, loadPct: prev.loadPct, rpe: prev.rpe,
    })
  }
  const weekSummary = (it: WorkoutExercise) =>
    progressionSummary(it, progression, blockWeeks)

  const blocksForm = <>
    <p className="muted">Texto livre de orientação, sem registro de carga nem evolução.
      Preencha só o que for usar; bloco vazio não aparece para o aluno.</p>
    <label className="field">🔥 Aquecimento
      <textarea rows={3} placeholder={BLOCK_EXAMPLES.warmup} value={warmup}
        onChange={(e) => { setWarmup(e.target.value); setWarmWarn(false) }} /></label>
    {warmWarn && <div className="card alert">
      <b>Faltou o aquecimento</b>
      <p className="muted">Aquecimento prepara o corpo e evita lesão. Vale escrever
        nem que seja uma direção rápida para o aluno.</p>
      <div className="row gap wrap">
        <button className="primary" onClick={() => setWarmWarn(false)}>Preencher aquecimento</button>
        <button className="ghost" onClick={() => { setWarmWarn(false); setStep(blocksStep + 1) }}>
          Continuar sem aquecimento</button>
      </div>
    </div>}
    <label className="field">🫀 Condicionamento
      <textarea rows={4} placeholder={BLOCK_EXAMPLES.conditioning} value={conditioning}
        onChange={(e) => setConditioning(e.target.value)} /></label>
    <label className="field">🧩 Acessórios
      <textarea rows={4} placeholder={BLOCK_EXAMPLES.accessories} value={accessories}
        onChange={(e) => setAccessories(e.target.value)} /></label>
  </>

  return (
    <section className="workout-builder">
      <div className="row between builder-title"><h1>{planLabel ?? (initial ? 'Editar treino' : 'Novo treino')}</h1>
        <button className="ghost" onClick={onCancel}>Cancelar</button></div>
      <div className="steps">{steps.map((s, i) => (
        <span key={s} className={i === step ? 'step on' : 'step'}>{s}</span>))}</div>

      {step === 0 && <>
        <h2>Que tipo de treino é esse?</h2>
        <button className={kind === 'forca' ? 'card pick sel' : 'card pick'}
          onClick={() => setKind('forca')}>
          <b>💪 Força</b>
          <span className="muted">Exercícios com séries, carga e evolução, mais os blocos
            de aquecimento, condicionamento e acessórios se quiser.</span></button>
        <button className={kind === 'condicionamento' ? 'card pick sel' : 'card pick'}
          onClick={() => setKind('condicionamento')}>
          <b>🫀 Só condicionamento</b>
          <span className="muted">Sem força no dia: o treino é montado só pelos blocos
            escritos, sem carga nem evolução.</span></button>
        {!initial && !cond && <>
          <p className="muted">Comece por um modelo pronto, copie um treino seu ou monte do zero.</p>
          {TEMPLATES.map((t) => (
            <button className="card pick" key={t.name} onClick={() => pick(t.items, t.name, t.effort)}>
              <b>{t.name}</b><span className="muted">{t.desc} · {t.items.length} exercícios</span></button>
          ))}
        </>}
        {!initial && state.workouts.some((w) => w.inLibrary !== false) && <h2>Copiar um treino meu</h2>}
        {!initial && state.workouts.filter((w) => w.inLibrary !== false).map((w) => (
          <button className="card pick" key={w.id}
            onClick={() => pick(w.items, w.name + ' (cópia)', w.effort, w)}>
            <b>{w.name}</b><span className="muted">{isCond(w)
              ? 'Só condicionamento' : `${w.items.length} exercícios`}</span></button>
        ))}
        <Nav back={onCancel} next={() => setStep(1)}
          nextLabel={initial ? 'Continuar' : 'Montar do zero'} />
      </>}

      {step === 1 && <>
        <h2>Como vai se chamar?</h2>
        <input className="search" placeholder={cond ? 'Ex.: Condicionamento de sexta' : 'Ex.: Peito e tríceps'}
          value={name} onChange={(e) => setName(e.target.value)} />
        <Nav back={() => setStep(0)} next={() => setStep(2)} nextLabel="Continuar" disabled={!name.trim()} />
      </>}

      {step === 2 && cond && <>
        <h2>Monte os blocos do treino</h2>
        {blocksForm}
        <Nav back={() => setStep(1)} next={leaveBlocks} nextLabel="Continuar"
          disabled={!warmup.trim() && !conditioning.trim() && !accessories.trim()} />
      </>}

      {step === 2 && !cond && <>
        <h2>Quais exercícios?</h2>
        {items.length > 0 && <div className="card">
          <h2>Escolhidos ({items.length})</h2>
          {items.map((it) => {
            const ex = allEx.find((e) => e.id === it.exerciseId)
            return <div className="row between line" key={it.exerciseId}>
              <span>{exName(it.exerciseId)}
                {ex && <span className="muted small"> · {ex.group}</span>}</span>
              <button className="ghost" aria-label={`Tirar ${exName(it.exerciseId)}`}
                onClick={() => ex && toggle(ex)}>Tirar</button>
            </div>
          })}
        </div>}
        <input className="search" autoFocus
          placeholder="Buscar exercício pelo nome…"
          value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="chips">
          {['Todos', ...GROUPS].map((g) => (
            <button key={g} className={exGroup === g ? 'chip on' : 'chip'}
              onClick={() => setExGroup(g)}>{g}</button>))}
        </div>
        {!q.trim() && exGroup === 'Todos'
          ? <p className="muted">Digite para buscar. A lista completa não aparece
              de uma vez: assim fica fácil achar e incluir o exercício certo.
              A busca entende português e nomes consagrados, como pull-up.</p>
          : (() => {
              const found = allEx.filter((e) =>
                (exGroup === 'Todos' || e.group === exGroup) &&
                (!q.trim() || exerciseMatches(e, q)))
              return <>
                <div className="card">
                  {found.slice(0, 40).map((e) => (
                    <label className="row between line check" key={e.id}>
                      <span>{e.name} <span className="muted small">· {e.group}</span></span>
                      <input type="checkbox"
                        checked={items.some((i) => i.exerciseId === e.id)}
                        onChange={() => toggle(e)} />
                    </label>
                  ))}
                  {!found.length && <p className="muted">Nada encontrado com
                    essa busca{exGroup !== 'Todos' ? ` em ${exGroup}` : ''}.</p>}
                  {found.length > 40 && <p className="muted small">Mostrando
                    os 40 primeiros. Refine a busca para ver os demais.</p>}
                </div>
                {q.trim() && !allEx.some((e) => norm(e.name) === norm(q)) && (
                  <button className="ghost big" onClick={() => {
                    const ex = { id: slug(q) + '-' + uid().slice(0, 4),
                      name: q.trim(), group: 'Meus', unit: 'kg' as const }
                    setNewEx([...newEx, ex]); toggle(ex); setQ('')
                  }}>+ Criar exercício “{q.trim()}”</button>)}
              </>
            })()}
        <Nav back={() => setStep(1)} next={() => setStep(3)} nextLabel={`Continuar (${items.length})`} disabled={!items.length} />
      </>}

      {step === 3 && !cond && <>
        <h2>Sets, Reps e descanso</h2>
        <div className="builder-list">
        {items.map((it, idx) => (
          <div className="card builder-exercise" key={it.exerciseId}>
            <div className="builder-exercise-head">
              <span className="builder-exercise-main">
                <b className="builder-exercise-name">{exName(it.exerciseId)}</b>
                <span className="muted small">{it.sets} Sets de {it.target} · descanso de {fmtRest(it.restSec)}</span>
              </span>
              <button type="button" className="builder-remove"
                aria-label={`Tirar ${exName(it.exerciseId)}`}
                onClick={() => setItems(items.filter((_, i) => i !== idx))}>🗑</button>
            </div>
            <div className="builder-controls builder-controls-two">
              <Stepper label="Sets" value={it.sets} min={1} max={10}
                set={(v) => setItems(items.map((x, i) => i === idx ? { ...x, sets: v } : x))} />
              <TargetStepper target={it.target}
                set={(target) => setItems(items.map((x, i) => i === idx ? { ...x, target } : x))} />
            </div>
            <p className="builder-rest-label">Descanso entre séries</p>
            <div className="builder-rest-chips">
              {restOptions(it.restSec).map((sec) => (
                <button type="button" key={sec}
                  className={it.restSec === sec ? 'builder-rest-chip on' : 'builder-rest-chip'}
                  aria-pressed={it.restSec === sec}
                  aria-label={`Descanso de ${fmtRest(sec)} em ${exName(it.exerciseId)}`}
                  onClick={() => setItems(items.map((x, i) => i === idx ? { ...x, restSec: sec } : x))}>
                  {fmtRest(sec)}</button>))}
            </div>
          </div>
        ))}
        {!items.length && <p className="muted">Nenhum exercício neste treino. Volte e escolha pelo menos um.</p>}
        </div>
        <Nav back={() => setStep(2)} next={() => setStep(4)} nextLabel="Continuar" disabled={!items.length} />
      </>}

      {step === 4 && !cond && <>
        <h2>Progressão semana a semana</h2>
        <p className="muted">{fixedBlockWeeks
          ? `Este treino faz parte de um bloco de ${fixedBlockWeeks} semanas. Ajuste só o que muda em cada semana: Sets, Reps, carga e RPE.`
          : 'Escolha o tamanho do bloco e ajuste só o que muda em cada semana: Sets, Reps, carga e RPE.'}
          {' '}Semana sem ajuste herda a anterior, então não precisa preencher tudo.
          Para o aluno, aparece só a semana dele.</p>
        {!fixedBlockWeeks && <div className="row gap">
          {([4, 8] as BlockWeeks[]).map((n) => (
            <button key={n}
              className={blockWeeks === n ? 'card pick sel grow' : 'card pick grow'}
              onClick={() => { setBlockWeeks(n); setSelWeek(Math.min(selWeek, n)) }}>
              <b>{n} semanas</b>
              <span className="muted">{n === 4 ? 'Padrão, igual à planilha' : 'Bloco mais longo'}</span>
            </button>))}
        </div>}
        <div className="card">
          <h2>Modelos prontos, num toque</h2>
          <div className="row gap wrap">
            <button className="ghost grow" onClick={applyModel}>
              📈 Sobe e volta mais pesado (6→7→8→6)</button>
            <button className="ghost grow" onClick={applyDeload}>
              🌙 Descarga na última semana</button>
            <button className="ghost grow" onClick={() => setProgression({})}>
              Limpar progressão</button>
          </div>
          <p className="muted small">O modelo sobe as repetições +1 e +2 e volta
            à base com carga mais pesada, repetindo no bloco de 8. Depois é
            só ajustar exercício por exercício abaixo.</p>
        </div>
        <div className="chips">
          {Array.from({ length: blockWeeks }, (_, i) => i + 1).map((w) => (
            <button key={w} className={selWeek === w ? 'chip on' : 'chip'}
              onClick={() => setSelWeek(w)}>
              Semana {w}{items.some((it) => progression[it.exerciseId]?.[String(w)]) ? ' •' : ''}
            </button>))}
        </div>
        {selWeek === 1 && <p className="muted small">A semana 1 é a base que você
          acabou de montar. Mudar séries ou meta aqui muda a base do treino.</p>}
        {items.map((it, idx) => {
          const eff = effectiveItem(it, progression, selWeek)
          const hasOverride = !!progression[it.exerciseId]?.[String(selWeek)]
          return (
          <div className="card builder-exercise builder-progression" key={it.exerciseId}>
            <div className="row between"><b className="builder-exercise-name">{exName(it.exerciseId)}</b>
              {hasOverride && selWeek > 1 && <span className="badge">ajustado</span>}</div>
            <p className="muted small week-summary">{weekSummary(it)}</p>
            <div className="builder-controls builder-controls-two">
              <Stepper label="Sets" value={selWeek === 1 ? it.sets : eff.sets}
                min={1} max={10}
                set={(v) => selWeek === 1
                  ? setItems(items.map((x, i) => i === idx ? { ...x, sets: v } : x))
                  : setOverride(it.exerciseId, selWeek, { sets: v })} />
              <TargetStepper target={selWeek === 1 ? it.target : eff.target}
                set={(target) => selWeek === 1
                  ? setItems(items.map((x, i) => i === idx ? { ...x, target } : x))
                  : setOverride(it.exerciseId, selWeek, { target })} />
            </div>
            <p className="muted small" style={{ margin: '10px 0 6px' }}>Carga nesta semana</p>
            <div className="chips" style={{ marginBottom: 6 }}>
              <button className={!eff.load ? 'chip on' : 'chip'}
                onClick={() => setOverride(it.exerciseId, selWeek,
                  { load: undefined, loadPct: undefined })}>Sem orientação</button>
              {(Object.keys(LOAD_GUIDES) as LoadGuide[]).map((g) => (
                <button key={g} className={eff.load === g ? 'chip on' : 'chip'}
                  onClick={() => setOverride(it.exerciseId, selWeek,
                    g === 'percentual'
                      ? { load: g, loadPct: eff.loadPct ?? 5 }
                      : { load: g, loadPct: undefined })}>
                  {g === 'leve' ? 'Mais leve' : g === 'mesma' ? 'Mesma carga'
                    : g === 'pesado' ? 'Mais pesado' : 'Percentual'}</button>))}
            </div>
            {eff.load === 'percentual' && <div className="row gap wrap">
              <Stepper label="Percentual (%)" value={eff.loadPct ?? 5}
                min={-50} max={50} stepBy={1}
                set={(v) => setOverride(it.exerciseId, selWeek, { loadPct: v })} />
              <p className="muted small grow">A carga sugerida é calculada da
                última que o aluno registrou neste exercício.</p>
            </div>}
            <p className="muted small" style={{ margin: '10px 0 6px' }}>
              Esforço esperado (RPE) nesta semana
              {eff.rpeDefined
                ? selWeek > 1 && !progression[it.exerciseId]?.[String(selWeek)]?.rpe
                  ? ' · herdado da semana anterior' : ' · definido pelo coach'
                : ` · usando o esforço base do treino (${fmtNum(baseRpe(effort))})`}
            </p>
            <div className="row gap wrap">
              <Stepper label="RPE" value={eff.rpe ?? baseRpe(effort)}
                min={1} max={10} stepBy={0.5}
                set={(v) => setOverride(it.exerciseId, selWeek, { rpe: v })} />
              <span className="chips" style={{ margin: 0 }}>
                {RPE_SHORTCUTS.map((a) => (
                  <button key={a.label}
                    className={(eff.rpe ?? baseRpe(effort)) === a.value ? 'chip on' : 'chip'}
                    onClick={() => setOverride(it.exerciseId, selWeek, { rpe: a.value })}>
                    {a.label} · {fmtNum(a.value)}</button>))}
              </span>
            </div>
            {eff.rpeDefined && <button className="ghost"
              onClick={() => setOverride(it.exerciseId, selWeek, { rpe: undefined })}>
              Usar o esforço base do treino</button>}
            {selWeek > 1 && <div className="row gap wrap">
              <button className="ghost" onClick={() => copyPrevWeek(it)}>
                Copiar semana anterior</button>
              {hasOverride && <button className="ghost"
                onClick={() => setOverride(it.exerciseId, selWeek, null)}>
                Limpar ajuste desta semana</button>}
            </div>}
          </div>
          )
        })}
        <Nav back={() => setStep(3)} next={() => setStep(5)} nextLabel="Continuar" />
      </>}

      {step === (cond ? 3 : 5) && <>
        <h2>Quão puxado esse treino deve ser?</h2>
        <p className="muted">É o esforço esperado. O Ritmo ajusta a faixa ao longo
          {cond ? ' do bloco' : ` das ${blockWeeks} semanas do bloco`}
          {' '}e compara com o esforço que a pessoa registrar.</p>
        {(Object.keys(EFFORTS) as EffortLevel[]).map((k) => (
          <button key={k} className={effort === k ? 'card pick sel' : 'card pick'} onClick={() => setEffort(k)}>
            <b>{EFFORTS[k].label}</b><span className="muted">{EFFORTS[k].desc}</span></button>
        ))}
        <Nav back={() => setStep(cond ? 2 : 4)} next={() => setStep(cond ? 4 : 6)}
          nextLabel={cond ? 'Revisar' : 'Complementos'} />
      </>}

      {step === 6 && !cond && <>
        <h2>Complementos do treino</h2>
        {blocksForm}
        <Nav back={() => setStep(5)} next={leaveBlocks} nextLabel="Revisar" />
      </>}

      {step === lastStep && <>
        <h2>Tudo certo?</h2>
        <div className="card">
          <div className="row between"><b>{name}</b>
            <span className="row gap">
              {cond && <span className="badge">Só condicionamento</span>}
              <span className="badge">{EFFORTS[effort].label}</span>
            </span></div>
          {!cond && <p className="muted small">Bloco de {blockWeeks} semanas
            {cleanProgression(progression, items, blockWeeks)
              ? ' · com progressão semana a semana' : ' · mesma prescrição toda semana'}</p>}
          <Blocks w={draft()} only={['warmup']} />
          {!cond && <ul className="plain">{items.map((it) => (
            <li key={it.exerciseId}><span>{exName(it.exerciseId)}
              {cleanProgression(progression, items, blockWeeks) &&
                <span className="muted small"><br />{weekSummary(it)}</span>}</span>
              <b>{it.sets}×{it.target.replace(/ [Rr]eps?$/, '')} · {it.restSec}s</b></li>))}</ul>}
          <Blocks w={draft()} only={['conditioning', 'accessories']} />
        </div>
        {canLibrary && !planLabel && <div className="card">
          <h2>📁 Biblioteca</h2>
          <label className="field">Pasta
            <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
              <option value="">Sem pasta</option>
              {state.folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select></label>
          <label className="field">Etiquetas (separadas por vírgula)
            <input placeholder="Ex.: pernas, iniciante, 30 min" value={tagsText}
              onChange={(e) => setTagsText(e.target.value)} /></label>
        </div>}
        <Nav back={() => setStep(lastStep - 1)} nextLabel={saveLabel ?? 'Salvar treino'}
          next={() => onSave(draft(), newEx)} />
      </>}
    </section>
  )
}
function Nav({ back, next, nextLabel, disabled }: { back: () => void; next: () => void; nextLabel: string; disabled?: boolean }) {
  return <div className="row gap navrow">
    <button className="ghost grow" onClick={back}>Voltar</button>
    <button className="primary grow" disabled={disabled} onClick={next}>{nextLabel}</button></div>
}
function Stepper({ label, value, set, min, max, stepBy = 1, display }: {
  label: string; value: number; set: (v: number) => void; min: number; max: number
  stepBy?: number; display?: string
}) {
  return <label className="field">{label}
    <span className="stepper">
      <button type="button" aria-label={`Diminuir ${label}`}
        onClick={() => set(Math.max(min, value - stepBy))}>−</button>
      <b>{display ?? fmtNum(value)}</b>
      <button type="button" aria-label={`Aumentar ${label}`}
        onClick={() => set(Math.min(max, value + stepBy))}>+</button>
    </span></label>
}

const REST_PRESETS = [30, 60, 90, 120, 180]
const fmtRest = (sec: number) => sec < 60 ? `${sec}s`
  : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} min`
/** Presets do modelo; descanso existente fora deles continua visível e
 *  selecionado, sem conversão silenciosa. */
const restOptions = (current: number) =>
  [...new Set([...REST_PRESETS, current])].sort((a, b) => a - b)
/** Meta numérica vira stepper igual ao modelo (Reps/segundos/metros/cal).
 *  Meta livre ou em faixa continua editável em texto, sem perder o valor. */
function TargetStepper({ target, set }: { target: string; set: (target: string) => void }) {
  const m = target.trim().match(/^(\d+(?:[.,]\d+)?)\s*([A-Za-zÀ-ÿ]*)$/)
  if (!m) return <label className="field">Meta
    <input value={target} onChange={(e) => set(e.target.value)} /></label>
  const value = Number(m[1].replace(',', '.'))
  const suffix = m[2] || 'Reps'
  const unit = suffix.toLowerCase()
  const stepBy = unit === 's' || unit.startsWith('seg') ? 5 : unit === 'm' ? 10 : 1
  const label = unit.startsWith('rep') ? 'Reps'
    : unit === 's' || unit.startsWith('seg') ? 'Segundos'
    : unit === 'm' ? 'Metros' : unit === 'cal' ? 'Calorias' : 'Meta'
  const display = label === 'Reps' ? fmtNum(value)
    : label === 'Segundos' ? `${fmtNum(value)}s`
    : label === 'Metros' ? `${fmtNum(value)}m` : `${fmtNum(value)} ${suffix}`
  return <Stepper label={label} value={value} min={stepBy} max={9999}
    stepBy={stepBy} display={display}
    set={(v) => set(`${fmtNum(v)} ${suffix}`)} />
}

/* ---------------- Registro do treino + timer ---------------- */
function SessionScreen({ workout, state, week, onCancel, onSave, onNote }: {
  workout: Workout; state: AppState; week: number; onCancel: () => void; onSave: (s: Session) => void
  onNote: (text: string, exerciseName?: string) => void
}) {
  const weeks = workoutBlockWeeks(workout)
  // Prescrição desta semana do bloco, já com a progressão aplicada.
  const effItems = workout.items.map((it) =>
    effectiveItem(it, workout.progression, week))
  const rpes = effItems.filter((it) => it.rpeDefined && it.rpe != null)
    .map((it) => it.rpe as number)
  // RPE definido pelo coach manda na faixa esperada (8,5 vira 8–9).
  const exp: [number, number] = rpes.length
    ? [Math.max(1, Math.floor(Math.min(...rpes))),
       Math.min(10, Math.ceil(Math.max(...rpes)))]
    : expectedEffort(workout.effort, week, weeks)
  const [sets, setSets] = useState<SetLog[]>(() => effItems.flatMap((it) => {
    const last = state.sessions.find((s) => s.sets.some((x) => x.exerciseId === it.exerciseId && x.done))
    return Array.from({ length: it.sets }, (_, i) => {
      const prev = last?.sets.filter((x) => x.exerciseId === it.exerciseId)[i]
      const suggested = prev?.load ? suggestedLoad(prev.load, it) : null
      return { exerciseId: it.exerciseId, setIndex: i, result: prev?.result ?? '',
        load: suggested != null ? String(suggested).replace('.', ',') : prev?.load ?? '',
        done: false }
    })
  }))
  const [effortDone, setEffortDone] = useState(Math.round((exp[0] + exp[1]) / 2))
  const [note, setNote] = useState('')
  const [timer, setTimer] = useState<{ left: number; total: number; next: string; paused: boolean } | null>(null)
  const audio = useRef<AudioContext | null>(null)

  useEffect(() => {
    if (!timer || timer.paused) return
    if (timer.left <= 0) {
      try {
        audio.current ??= new AudioContext()
        const o = audio.current.createOscillator(); o.frequency.value = 880
        o.connect(audio.current.destination); o.start(); o.stop(audio.current.currentTime + 0.4)
      } catch { /* sem som */ }
      navigator.vibrate?.([200, 100, 200]); return
    }
    const t = setTimeout(() => setTimer({ ...timer, left: timer.left - 1 }), 1000)
    return () => clearTimeout(t)
  }, [timer])

  const exName = (id: string) => state.exercises.find((e) => e.id === id)?.name ?? id
  const patch = (idx: number, p: Partial<SetLog>) => setSets(sets.map((s, i) => i === idx ? { ...s, ...p } : s))

  function toggleDone(idx: number) {
    const s = sets[idx]; const nowDone = !s.done
    patch(idx, { done: nowDone })
    if (!nowDone) return
    const item = effItems.find((i) => i.exerciseId === s.exerciseId)!
    const remaining = sets.filter((x, i) => i !== idx && !x.done)
    if (remaining.length && item.restSec > 0) {
      const nx = remaining[0]
      setTimer({ left: item.restSec, total: item.restSec, paused: false,
        next: `${exName(nx.exerciseId)} · série ${nx.setIndex + 1}` })
    } else setTimer(null)
  }

  const doneCount = sets.filter((s) => s.done).length
  return (
    <section className="session">
      <div className="row between"><h1>{workout.name}</h1>
        <button className="ghost" onClick={() => confirm('Sair sem salvar este treino?') && onCancel()}>Sair</button></div>
      {!isCond(workout) && <p><span className="badge week-badge">
        Semana {week} de {weeks}</span></p>}
      {!isCond(workout) && <CadenceStaff weeks={weeks} week={week} />}
      {!isCond(workout) && week >= weeks && (
        <RespiroBanner text="Semana de descarga: termine com esforço leve e saia recuperado." />
      )}
      {!isCond(workout) && sets.length > 0 && (
        <CadenceProgress done={doneCount} total={sets.length}
          label={`${doneCount} de ${sets.length} séries concluídas`} />
      )}
      <p className="muted">Esforço esperado hoje: <b>{exp[0]}–{exp[1]} de 10</b> ({EFFORTS[workout.effort].label.toLowerCase()}).
        {rpes.length > 0 && <> RPE definido pelo coach para a semana {week}:{' '}
          <b>{[...new Set(rpes)].map((r) => fmtNum(r)).join(', ')}</b>.</>}
        {isCond(workout)
          ? ' Siga os blocos abaixo e conclua com o esforço que você fez.'
          : ' As cargas já vêm preenchidas com a última vez. Ao terminar cada série, toque no botão verde “Concluir série”: o descanso começa sozinho.'}</p>
      <Blocks w={workout} only={['warmup']} />

      {effItems.map((it) => (
        <div className="card" key={it.exerciseId}>
          <div className="row between"><b>{exName(it.exerciseId)}</b>
            <span className="muted small">meta {it.sets}×{it.target} · descanso {it.restSec}s
              {loadGuideText(it) ? ` · ${loadGuideText(it)}` : ''}
              {it.rpeDefined && it.rpe != null
                ? ` · RPE ${fmtNum(it.rpe)} definido pelo coach` : ''}</span></div>
          {it.load === 'percentual' && (() => {
            const last = state.sessions.find((x) =>
              x.sets.some((y) => y.exerciseId === it.exerciseId && y.done && y.load))
            const lastLoad = last?.sets.find((y) =>
              y.exerciseId === it.exerciseId && y.done && y.load)?.load
            const suggested = lastLoad ? suggestedLoad(lastLoad, it) : null
            return suggested != null
              ? <p className="muted small">Carga sugerida: <b>{fmtNum(suggested)} kg</b>
                  {' '}({loadGuideText(it)} sobre os {lastLoad} kg da última vez,
                  já preenchida abaixo).</p>
              : <p className="muted small">Orientação: {loadGuideText(it)}.
                  Sem carga registrada antes, escolha uma que caiba no esforço.</p>
          })()}
          {(it.load === 'pesado' || it.load === 'leve') &&
            <p className="muted small">Orientação desta semana: {loadGuideText(it)}.</p>}
          <NoteComposer label="✍️ Observação neste exercício"
            placeholder={`Algo sobre ${exName(it.exerciseId)}? Dor, dúvida, troca…`}
            onSend={(text) => onNote(text, exName(it.exerciseId))} />
          {sets.map((s, idx) => s.exerciseId !== it.exerciseId ? null : (
            <div key={idx}>
              <div className={s.done ? 'setrow done' : 'setrow'}>
                <button className="setnum" onClick={() => toggleDone(idx)}
                  aria-label={s.done ? `Desfazer série ${s.setIndex + 1}` : `Concluir série ${s.setIndex + 1}`}>
                  {s.done ? '✓' : s.setIndex + 1}</button>
                <input inputMode="decimal" placeholder="Resultado" value={s.result}
                  onChange={(e) => patch(idx, { result: e.target.value })} />
                <input inputMode="decimal" placeholder="Carga (kg)" value={s.load}
                  onChange={(e) => patch(idx, { load: e.target.value })} />
              </div>
              <button className={s.done ? 'conclude-set done' : 'conclude-set'}
                onClick={() => toggleDone(idx)}>
                {s.done ? '✓ Série concluída — tocar para desfazer'
                  : `Concluir série ${s.setIndex + 1}`}</button>
            </div>
          ))}
          {sets.filter((x) => x.exerciseId === it.exerciseId).every((x) => x.done) && (() => {
            const pos = effItems.findIndex((x) => x.exerciseId === it.exerciseId)
            const next = effItems[pos + 1]
            return <p className="next-step">{next
              ? `✅ Exercício concluído. Próximo: ${exName(next.exerciseId)} ↓`
              : '✅ Último exercício concluído. Agora é só marcar o esforço abaixo e finalizar o treino.'}</p>
          })()}
        </div>
      ))}

      <Blocks w={workout} only={['conditioning', 'accessories']} />
      <div className="card">
        <b>Quão puxado foi, de verdade? {effortDone} de 10</b>
        <input type="range" min={1} max={10} value={effortDone} className="range"
          onChange={(e) => setEffortDone(Number(e.target.value))} />
        <div className="row between muted small"><span>1 · leve</span><span>10 · no limite</span></div>
        {effortDone > exp[1] && <p className="warn">Acima do esperado ({exp[0]}–{exp[1]}). Se isso se repetir,
          pode ser sinal de fadiga acumulando.</p>}
      </div>

      <div className="card">
        <b>Observação sobre o treino</b>
        <p className="muted small">Vai direto para seu coach (ou fica guardada aqui, se você ainda não tem coach vinculado).</p>
        <NoteComposer label="✍️ Escrever observação"
          placeholder="Ex.: treino rendeu bem, mas o último exercício pesou…"
          onSend={(text) => onNote(text)} />
      </div>
      {isCond(workout) && <div className="card">
        <b>Como foi?</b>
        <textarea rows={2} placeholder="Observação sobre o condicionamento (opcional)…"
          value={note} onChange={(e) => setNote(e.target.value)} />
      </div>}
      <button className="primary big" disabled={!isCond(workout) && !doneCount} onClick={() => onSave({
        id: uid(), workoutId: workout.id, workoutName: workout.name,
        date: new Date().toISOString().slice(0, 10), week,
        blockWeeks: isCond(workout) ? undefined : weeks,
        effortDone, effortExpected: exp, sets: isCond(workout) ? [] : sets,
        note: note.trim() || undefined,
      })}>{isCond(workout) ? 'Concluir treino' : `Salvar treino (${doneCount}/${sets.length} séries)`}</button>

      {timer && (
        <div className={timer.left <= 0 ? 'timerbar ring' : 'timerbar'}>
          <svg viewBox="0 0 72 56" className="timer-arc" aria-hidden="true" focusable="false">
            <path d="M10 50 V28 a24 24 0 0 1 48 0" fill="none" stroke="#6d28d9"
              strokeWidth="3.5" strokeLinecap="round" opacity=".65" />
            <circle cx="58" cy="50" r="4" fill="#65a30d" />
          </svg>
          <div className="timer-main">
            <div className="timerclock">{timer.left <= 0 ? 'Vai!' :
              `${Math.floor(timer.left / 60)}:${String(timer.left % 60).padStart(2, '0')}`}</div>
            <div className="small"><span className="respiro-label">Descanso · respiro</span>
              {' '}· próximo: {timer.next}</div>
            <div className="bar"><i style={{ width: `${Math.max(0, timer.left / timer.total) * 100}%` }} /></div>
            <div className="timer-ticks" aria-hidden="true">
              {Array.from({ length: 10 }, (_, i) => (
                <span key={i} className={
                  i / 10 < (timer.total ? timer.left / timer.total : 0) ? 'on' : ''} />
              ))}
            </div>
          </div>
          <div className="row gap">
            <button onClick={() => setTimer({ ...timer, left: Math.max(0, timer.left - 15) })}>−15s</button>
            <button onClick={() => setTimer({ ...timer, paused: !timer.paused })}>{timer.paused ? '▶' : '⏸'}</button>
            <button onClick={() => setTimer({ ...timer, left: timer.left + 15, total: timer.total + 15 })}>+15s</button>
            <button onClick={() => setTimer(null)}>Pular</button>
          </div>
        </div>
      )}
    </section>
  )
}

/* ---------------- Evolução ---------------- */
function Evolution({ state, week, back }: { state: AppState; week: number; back: () => void }) {
  const [exId, setExId] = useState('')
  const [planId, setPlanId] = useState('')
  const plans = (state.plans ?? []).filter((plan) => plan.status !== 'arquivado')
    .sort((a, b) => b.blockEnd.localeCompare(a.blockEnd))
  const plan = plans.find((x) => x.id === planId) ?? plans[0]
  const planExerciseIds = plan ? [...new Set(plan.slots.flatMap((slot) =>
    planSlotWorkout(state, slot)?.items.map((item) => item.exerciseId) ?? []))] : []
  const evolutionExercises = plan
    ? state.exercises.filter((e) => planExerciseIds.includes(e.id))
    : state.exercises
  const sessions = plan ? planSessions(state, plan) : state.sessions
  const blockWeeks = plan?.blockWeeks ?? Math.max(state.blockWeeks ?? 8,
    ...state.sessions.map((x) => x.blockWeeks ?? 0)) as BlockWeeks
  const currentPlanWeek = plan ? planWeek(plan) : week
  const weeks = Array.from({ length: blockWeeks }, (_, i) => i + 1).map((w) => {
    const ss = sessions.filter((s) => s.week === w)
    return { w, done: ss.length ? ss.reduce((a, s) => a + s.effortDone, 0) / ss.length : null,
      exp: ss.length ? ss[0].effortExpected : expectedEffort('puxado', w, blockWeeks) }
  })
  const over = sessions.filter((s) => s.effortDone > s.effortExpected[1]).length
  const reading = !sessions.length
    ? 'Registre seu primeiro treino para ver a leitura do bloco aqui.'
    : over >= 3 ? 'Você tem treinado acima do esforço esperado com frequência: pode estar acumulando fadiga. Considere aliviar uma semana.'
    : over >= 1 ? 'Na maior parte do tempo você está dentro do esperado, com alguns treinos acima. Fique de olho na recuperação.'
    : 'Você está dentro do esforço esperado. É assim que a evolução acontece: constância sem se quebrar.'
  const chosen = evolutionExercises.some((e) => e.id === exId) ? exId
    : evolutionExercises.find((e) => prMap(state)[e.id])?.id
      || evolutionExercises[0]?.id || ''
  const history = [...sessions].reverse().flatMap((s) =>
    s.sets.filter((x) => x.exerciseId === chosen && x.done).map((x) => ({ date: s.date, ...x })))
  const ex = state.exercises.find((e) => e.id === chosen)
  const vals = history.map((h) => parseFloat((ex?.unit === 'kg' ? h.load : h.result).replace(',', '.')) || 0)
  const max = Math.max(10, ...vals)

  return (
    <section>
      <BackBar label="Início" back={back} />
      <h1>Evolução</h1>
      <div className="card">
        <h2>Esforço do bloco — feito × esperado</h2>
        <CadenceStaff weeks={blockWeeks} week={Math.min(currentPlanWeek, blockWeeks)} />
        <svg viewBox={`0 0 ${blockWeeks === 4 ? 176 : 320} 150`} className="chart" role="img" aria-label="Gráfico de esforço por semana">
          <path className="chart-thread" d={weeks.map(({ done }, i) => done === null ? '' :
            `${weeks.slice(0, i).some((x) => x.done !== null) ? 'L' : 'M'}${29 + i * 38} ${132 - done * 12}`).join(' ')} />
          {weeks.map(({ w, done, exp }, i) => {
            const x = 18 + i * 38, y = (v: number) => 132 - v * 12
            return <g key={w}>
              <rect x={x} y={y(exp[1])} width="22" height={Math.max(3, y(exp[0]) - y(exp[1]))} className="band" rx="3" />
              {done !== null && <circle cx={x + 11} cy={y(done)} r="5" className={done > exp[1] ? 'dot over' : 'dot'} />}
              <text x={x + 11} y="147" textAnchor="middle" className="axis">S{w}</text>
            </g>
          })}
        </svg>
        <p className="muted small">A faixa violeta é o esforço esperado; o ponto verde é o que você fez, e o vermelho indica acima do esperado.
          Semana atual: {currentPlanWeek} de {blockWeeks}.</p>
        <p>{reading}</p>
      </div>

      <div className="card">
        <h2>Progresso por exercício</h2>
        {plans.length > 0 && <>
          <label className="field">Bloco
            <select value={plan?.id ?? ''} onChange={(e) => {
              setPlanId(e.target.value); setExId('')
            }}>
              {plans.map((x) => <option key={x.id} value={x.id}>
                {x.origin === 'coach' ? 'Plano do coach' : 'Meu plano'} · {x.name}
              </option>)}
            </select></label>
          <p className="muted small">Só aparecem exercícios dos treinos
            deste bloco.</p>
        </>}
        <select className="search" value={chosen} onChange={(e) => setExId(e.target.value)}>
          {evolutionExercises.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        {!evolutionExercises.length &&
          <p className="muted">Este bloco ainda não tem exercícios de força.</p>}
        <p>PR atual: <b>{prText(state, chosen)}</b></p>
        {history.length ? <>
          <div className="bars">{vals.map((v, i) => (
            <div key={i} className="barcol" title={`${fmtDate(history[i].date)}: ${v}`}>
              <i style={{ height: `${(v / max) * 100}%` }} /><span>{fmtDate(history[i].date)}</span></div>))}
          </div>
          <ul className="plain">{[...history].reverse().slice(0, 8).map((h, i) => (
            <li key={i}><span>{fmtDate(h.date)} · série {h.setIndex + 1}</span>
              <b>{h.result}{h.load ? ` × ${h.load} kg` : ''}</b></li>))}</ul>
        </> : <p className="muted">Sem registros deste exercício ainda.</p>}
      </div>

      <div className="card">
        <h2>Histórico</h2>
        {sessions.length ? <ul className="plain">{sessions.slice(0, 12).map((s) => (
          <li key={s.id}><span>{fmtDate(s.date)} · {s.workoutName}
            {s.blockWeeks && <span className="muted small"> · semana {s.week} de {s.blockWeeks}</span>}</span>
            <b>esforço {s.effortDone}/10</b></li>))}</ul>
          : <p className="muted">Nenhum treino registrado ainda.</p>}
      </div>
    </section>
  )
}

/* ---------------- PRs ---------------- */
function Prs({ state, week, back }: { state: AppState; week: number; back: () => void }) {
  const [q, setQ] = useState(''); const [sort, setSort] = useState<'recentes' | 'nome' | 'grupo'>('recentes')
  const prs = prMap(state)
  let list = state.exercises.filter((e) => norm(e.name).includes(norm(q)))
  if (!q) list = list.filter((e) => prs[e.id])
  list = [...list].sort((a, b) => sort === 'nome' ? a.name.localeCompare(b.name)
    : sort === 'grupo' ? a.group.localeCompare(b.group) || a.name.localeCompare(b.name)
    : (prs[b.id]?.date ?? '').localeCompare(prs[a.id]?.date ?? ''))
  return (
    <section>
      <BackBar label="Início" back={back} />
      <h1>Suas PRs <span aria-hidden="true">🏆</span></h1>
      <p className="muted">Os maiores valores que você já registrou, atualizados sozinhos a cada treino.</p>
      <div className="card pr-cadence">
        <CadenceStaff weeks={state.blockWeeks ?? 8} week={week} />
      </div>
      <input className="search" placeholder="Buscar exercício…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="chips">
        {([['recentes', 'Mais recentes'], ['nome', 'Nome'], ['grupo', 'Grupo']] as const).map(([k, label]) => (
          <button key={k} className={sort === k ? 'chip on' : 'chip'} onClick={() => setSort(k)}>{label}</button>))}
      </div>
      <div className="card">
        {list.map((e) => (
          <div className="row between line" key={e.id}>
            <span>{e.name} <span className="muted small">· {e.group}</span></span>
            <b>{prs[e.id] ? prText(state, e.id) : <span className="muted">sem PR ainda</span>}</b>
          </div>
        ))}
        {!list.length && <p className="muted">Nenhuma PR ainda. Registre um treino e ela aparece aqui.</p>}
      </div>
    </section>
  )
}

/* ---------------- Ajustes ---------------- */
function Settings({ state, setState, toast, profile, userId, myCoach, demo, signOut, enterAccount, back }: {
  state: AppState; setState: React.Dispatch<React.SetStateAction<AppState>>; toast: (s: string) => void
  back: () => void
  profile: Profile | null; userId: string | null
  myCoach: { id: string; name: string } | null; demo: boolean
  signOut: () => Promise<void>; enterAccount: (mode: 'entrar' | 'criar') => void
}) {
  const [stars, setStars] = useState(5); const [text, setText] = useState('')
  const [showFaq, setShowFaq] = useState(false)
  if (showFaq) return <Faq back={() => setShowFaq(false)} onOpinion={() => {
    setShowFaq(false)
    setTimeout(() => document.getElementById('sua-opiniao')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }} />
  return (
    <section>
      <BackBar label="Perfil" back={back} />
      <h1>Ajustes</h1>
      <div className="card">
        <h2>Sua conta</h2>
        {profile ? <>
          <p><b>{profile.name}</b> · perfil <b>{profile.role === 'coach' ? 'Coach' : 'Aluno'}</b>
            {profile.isAdmin && <> · <b>administrador</b> (Administração em Perfil)</>}</p>
          {profile.role === 'coach' && <p className="muted">Seu código de convite para alunos:
            {' '}<b className="code-inline">{profile.inviteCode}</b> (também está em Alunos)</p>}
          {profile.role === 'aluno' && <p className="muted">{myCoach
            ? <>Seu coach: <b>{myCoach.name}</b></>
            : 'Você ainda não está vinculado a um coach. Na tela inicial dá para digitar o código dele.'}</p>}
          <button className="ghost" onClick={() => void signOut()}>Sair da conta</button>
        </> : supabaseEnabled ? <>
          <p className="muted">Você está no <b>modo demonstração</b>: tudo fica só neste
            aparelho, sem coach e sem alunos. Ao criar conta ou entrar, o modo
            demonstração termina e seus treinos e registros deste aparelho
            continuam visíveis, junto com os da sua conta.</p>
          <div className="row gap wrap">
            <button className="primary" onClick={() => enterAccount('criar')}>Criar conta</button>
            <button className="ghost" onClick={() => enterAccount('entrar')}>Já tenho conta / Entrar</button>
          </div>
        </> : <>
          <p className="muted">Você está no <b>modo demonstração</b>: tudo fica só neste
            aparelho. As contas de coach e aluno ativam quando o banco de dados
            (Supabase) for conectado — o passo a passo está no README do projeto.</p>
        </>}
      </div>
      <button className="card pick faq-link" onClick={() => setShowFaq(true)}>
        <span><b>❓ {textos.perguntasFrequentes}</b>
          <span className="muted">RPE, PR, blocos, coach, notificações e mais</span></span>
        <span className="faq-chevron" aria-hidden="true">›</span>
      </button>
      <Notifications profile={profile} userId={userId} toast={toast} />
      <div className="card">
        <h2>Aparência</h2>
        <div className="chips">
          {([['claro', 'Claro'], ['escuro', 'Escuro'], ['sistema', 'Sistema']] as const).map(([k, label]) => (
            <button key={k} className={state.theme === k ? 'chip on' : 'chip'}
              onClick={() => setState((st) => ({ ...st, theme: k }))}>{label}</button>))}
        </div>
      </div>
      <div className="card">
        <h2>Seu bloco de treino</h2>
        <label className="field">Nome do bloco
          <input value={state.blockName} onChange={(e) => setState((st) => ({ ...st, blockName: e.target.value }))} /></label>
        <label className="field">Início do bloco
          <input type="date" value={state.blockStart}
            onChange={(e) => setState((st) => ({ ...st, blockStart: e.target.value }))} /></label>
        <p className="muted small" style={{ margin: '10px 0 6px' }}>Tamanho do seu bloco</p>
        <div className="chips">
          {([4, 8] as BlockWeeks[]).map((n) => (
            <button key={n}
              className={(state.blockWeeks ?? 8) === n ? 'chip on' : 'chip'}
              onClick={() => setState((st) => ({ ...st, blockWeeks: n }))}>
              {n} semanas</button>))}
        </div>
        <p className="muted small">Dados: {profile
          ? 'conta ativa; seus treinos registrados são salvos na sua conta' +
            (profile.role === 'aluno' ? ' e seu coach consegue acompanhar.' : '.')
          : 'modo demonstração — tudo fica salvo neste aparelho, sem conta.'}</p>
      </div>
      <div className="card" id="sua-opiniao">
        <h2>Sua opinião</h2>
        <div className="stars">{[1, 2, 3, 4, 5].map((n) => (
          <button key={n} className={n <= stars ? 'star on' : 'star'} onClick={() => setStars(n)}>★</button>))}</div>
        <textarea placeholder="O que você achou do Ritmo? O que travou ou confundiu?" value={text}
          onChange={(e) => setText(e.target.value)} rows={3} />
        <button className="primary big" disabled={!text.trim()} onClick={() => {
          const f = { id: uid(), date: new Date().toISOString().slice(0, 10), stars, text: text.trim() }
          setState((st) => ({ ...st, feedback: [f, ...st.feedback] })); void pushFeedback(f)
          setText(''); toast('Opinião registrada. Obrigado!')
        }}>Enviar opinião</button>
        {state.feedback.map((f) => (
          <p key={f.id} className="line">{'★'.repeat(f.stars)} {f.text}
            <span className="muted small"> · {fmtDate(f.date)}</span></p>))}
      </div>
      <div className="card">
        <h2>Dados neste aparelho</h2>
        <button className="ghost danger" onClick={() => {
          if (confirm('Apagar treinos, registros e opiniões deste aparelho e começar do zero, sem nenhum treino?')) {
            setState(initialState()); toast('Pronto: aparelho limpo, sem nenhum treino.')
          }
        }}>Apagar dados e começar do zero</button>
      </div>
    </section>
  )
}

/* ---------------- Ajustes: perguntas frequentes ---------------- */
function Faq({ back, onOpinion }: { back: () => void; onOpinion: () => void }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const perguntas = textos.faq.map((item) =>
    item.pergunta === textos.contatoAdminTitulo
      ? { ...item, resposta: CONTATO_ADMIN
          ? textos.contatoAdminConfigurado(CONTATO_ADMIN)
          : textos.contatoAdminPendente }
      : item)
  const visible = perguntas.filter((item) =>
    !q.trim() || norm(item.pergunta).includes(norm(q)) ||
    norm(item.resposta).includes(norm(q)))
  return (
    <section>
      <div className="row between"><h1>{textos.perguntasFrequentes}</h1>
        <button className="ghost" onClick={back}>{textos.voltarAjustes}</button></div>
      <input className="search" placeholder={textos.buscarPergunta}
        value={q} onChange={(e) => setQ(e.target.value)} />
      {visible.map((item) => {
        const isOpen = open === item.pergunta
        return <div className="card faq-item" key={item.pergunta}>
          <button className="faq-question" aria-expanded={isOpen}
            onClick={() => setOpen(isOpen ? null : item.pergunta)}>
            <span>{item.pergunta}</span>
            <span className={isOpen ? 'faq-chevron open' : 'faq-chevron'}
              aria-hidden="true">›</span>
          </button>
          {isOpen && <>
            <p className="muted faq-answer">{item.resposta}</p>
            {item.pergunta === textos.contatoAdminTitulo && !CONTATO_ADMIN &&
              <button className="primary" onClick={onOpinion}>
                {textos.irParaSuaOpiniao}</button>}
          </>}
        </div>
      })}
      {!visible.length && <div className="card">
        <p className="muted">{textos.nenhumaPergunta}</p></div>}
      <button className="ghost big" onClick={back}>{textos.voltarAjustes}</button>
    </section>
  )
}

/* ---------------- Ajustes: notificações ---------------- */
const DAY_LABELS: [number, string][] = [
  [1, 'Seg'], [2, 'Ter'], [3, 'Qua'], [4, 'Qui'], [5, 'Sex'], [6, 'Sáb'], [0, 'Dom'],
]
function Notifications({ profile, userId, toast }: {
  profile: Profile | null; userId: string | null; toast: (s: string) => void
}) {
  const [state, setState] = useState<PushState | 'loading'>('loading')
  const [busy, setBusy] = useState(false)
  const [draftIds] = useState<Record<string, string>>({})
  const [reminder, setReminder] = useState<ReminderPrefs>(defaultReminder())
  const [reminderLoaded, setReminderLoaded] = useState(false)

  useEffect(() => { void pushState().then(setState).catch(() => setState('off')) }, [])
  useEffect(() => {
    if (!userId) return
    void fetchReminder(userId)
      .then((r) => { setReminder(r); setReminderLoaded(true) })
      .catch(() => setReminderLoaded(true))
  }, [userId])

  async function toggle(on: boolean) {
    if (!userId) return
    setBusy(true)
    try {
      if (on) { await enablePush(userId); setState('on'); toast('Notificações ativadas neste aparelho! 🔔') }
      else { await disablePush(userId); setState('off'); toast('Notificações desativadas neste aparelho.') }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Não consegui mudar as notificações.')
      setState(await pushState().catch(() => 'off' as PushState))
    }
    setBusy(false)
  }

  async function saveReminderPrefs(next: ReminderPrefs) {
    setReminder(next)
    if (!userId || !reminderLoaded) return
    try { await saveReminder(userId, next); toast('Lembrete salvo! ⏰') }
    catch (e) { toast(e instanceof Error ? e.message : 'Não consegui salvar o lembrete.') }
  }

  return (
    <div className="card">
      <h2>🔔 Notificações</h2>
      {!profile || !userId ? (
        <p className="muted">Com conta, o Ritmo avisa neste aparelho quando
          {profile?.role === 'coach' ? ' um aluno manda observação' : ' seu coach envia treino ou recado'}.
          No modo demonstração não há notificações.</p>
      ) : state === 'unsupported' ? (
        <p className="muted">{isIOS() && !isStandalone()
          ? <>No iPhone, notificação só funciona com o Ritmo <b>instalado na
              tela inicial</b> (botão Compartilhar → <b>Adicionar à Tela de
              Início</b>) e iOS atualizado. Instale, abra pelo ícone e volte
              aqui para ativar.</>
          : 'Este navegador não suporta notificações do Ritmo. No celular, use o Chrome (Android) ou instale na tela inicial (iPhone).'}</p>
      ) : state === 'denied' ? (
        <p className="muted">As notificações estão <b>bloqueadas</b> para o
          Ritmo neste aparelho. Libere nas configurações do aparelho
          (Notificações → Ritmo) e volte aqui.</p>
      ) : <>
        <p className="muted">{profile.role === 'coach'
          ? 'Avise-me quando um aluno mandar uma observação.'
          : 'Avise-me quando meu coach enviar treino ou recado.'}
          {isIOS() && !isStandalone()
            ? ' No iPhone, instale o Ritmo na tela inicial para receber.'
            : ''}</p>
        {state === 'on' ? <>
          <p><b>Ativadas neste aparelho ✅</b></p>
          <div className="row gap wrap">
            <button className="ghost" disabled={busy}
              onClick={() => void notify('teste', [userId])
                .then(() => toast('Teste enviado! Deve chegar em instantes.'))}>
              Enviar notificação de teste</button>
            <button className="ghost danger" disabled={busy}
              onClick={() => void toggle(false)}>Desativar neste aparelho</button>
          </div>
        </> : (
          <button className="primary big" disabled={busy || state === 'loading'}
            onClick={() => void toggle(true)}>
            {busy ? 'Ativando…' : 'Ativar notificações neste aparelho'}</button>
        )}
        <h2 style={{ marginTop: 18 }}>⏰ Lembrete de hora de treinar</h2>
        <label className="row between line check">
          <span>Lembrar de treinar</span>
          <input type="checkbox" checked={reminder.enabled}
            onChange={(e) => void saveReminderPrefs({ ...reminder, enabled: e.target.checked })} />
        </label>
        {reminder.enabled && <>
          <label className="field">Horário
            <input type="time" value={reminder.time}
              onChange={(e) => setReminder({ ...reminder, time: e.target.value })}
              onBlur={() => void saveReminderPrefs(reminder)} /></label>
          <div className="chips">
            {DAY_LABELS.map(([day, label]) => (
              <button key={day} className={reminder.days.includes(day) ? 'chip on' : 'chip'}
                onClick={() => void saveReminderPrefs({ ...reminder,
                  days: reminder.days.includes(day)
                    ? reminder.days.filter((d) => d !== day)
                    : [...reminder.days, day].sort() })}>{label}</button>))}
          </div>
          <p className="muted small">O lembrete chega neste aparelho (e nos
            outros onde você ativar) perto do horário escolhido, nos dias
            marcados. {state !== 'on'
              ? 'Ative as notificações acima para ele tocar.'
              : ''}</p>
        </>}
      </>}
    </div>
  )
}

/* ---------------- Perfil: foto, dados, IMC e medidas ---------------- */
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : uid() + uid())
async function shrinkPhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url
    })
    const size = 512
    const scale = Math.min(1, size / Math.max(img.width, img.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(img.width * scale)
    canvas.height = Math.round(img.height * scale)
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.82)
  } finally { URL.revokeObjectURL(url) }
}

function ProfileScreen({ state, setState, profile, userId, toast, onProfileName, go }: {
  state: AppState; setState: React.Dispatch<React.SetStateAction<AppState>>
  profile: Profile | null; userId: string | null; toast: (s: string) => void
  onProfileName: (name: string) => void; go: (t: Tab) => void
}) {
  const person = state.person
  const [name, setName] = useState(person.name || profile?.name || '')
  const [birthDate, setBirthDate] = useState(person.birthDate)
  const [weight, setWeight] = useState(person.weightKg ? String(person.weightKg).replace('.', ',') : '')
  const [height, setHeight] = useState(person.heightCm ? String(person.heightCm / 100).replace('.', ',') : '')
  const [photo, setPhoto] = useState(person.photo)
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  // Se os dados da conta chegarem depois da tela abrir, preenche o
  // formulário (sem atropelar o que a pessoa já digitou nesta visita).
  const syncedRef = useRef(JSON.stringify(person))
  useEffect(() => {
    const key = JSON.stringify(person)
    if (key === syncedRef.current) return
    const untouched = JSON.stringify({ name, birthDate,
      weightKg: parseNum(weight), heightCm: parseHeightCm(height), photo })
      === syncedRef.current
    syncedRef.current = key
    if (!untouched) return
    setName(person.name || profile?.name || ''); setBirthDate(person.birthDate)
    setWeight(person.weightKg ? String(person.weightKg).replace('.', ',') : '')
    setHeight(person.heightCm ? String(person.heightCm / 100).replace('.', ',') : '')
    setPhoto(person.photo)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [person])
  const age = ageFrom(birthDate)
  const bmi = bmiOf(parseNum(weight), parseHeightCm(height))

  async function save() {
    const weightKg = weight.trim() ? parseNum(weight) : null
    const heightCm = height.trim() ? parseHeightCm(height) : null
    if (weight.trim() && (!weightKg || weightKg > 500)) {
      setError('Confira o peso: use um número em kg, ex.: 96,5.'); return
    }
    if (height.trim() && !heightCm) {
      setError('Confira a altura: pode ser 1,90 ou 190.'); return
    }
    if (birthDate && ageFrom(birthDate) == null) {
      setError('Confira a data de nascimento.'); return
    }
    setError(''); setBusy(true)
    const next: PersonProfile = { name: name.trim(), birthDate, weightKg, heightCm, photo }
    setState((st) => ({ ...st, person: next }))
    if (next.name) onProfileName(next.name)
    try {
      if (userId && profile) await updatePersonProfile(userId, next)
      syncedRef.current = JSON.stringify(next)
      toast(userId && profile ? 'Perfil salvo e sincronizado! ✅' : 'Perfil salvo neste aparelho!')
    } catch (e) {
      // Falha de sincronização aparece na tela e fica, não só num aviso rápido.
      setError(e instanceof Error ? e.message
        : 'Não consegui sincronizar o perfil com a conta. Tente de novo.')
    }
    setBusy(false)
  }

  return (
    <section>
      <h1>Perfil</h1>
      <div className="card">
        <div className="row gap">
          <Avatar person={{ ...person, name, photo }} size={84} />
          <div>
            <b>{name.trim() || 'Seu nome'}</b>
            <div className="muted small">
              {profile ? (profile.role === 'coach' ? 'Coach' : 'Aluno') : 'Modo demonstração'}
              {age != null ? ` · ${age} anos` : ''}</div>
            <div className="row gap wrap" style={{ marginTop: 8 }}>
              <label className="ghost file-btn">{photo ? 'Trocar foto' : 'Enviar foto'}
                <input type="file" accept="image/*" hidden onChange={async (e) => {
                  const f = e.target.files?.[0]; if (!f) return
                  try { setPhoto(await shrinkPhoto(f)) }
                  catch { setError('Não consegui ler essa foto. Tente outra.') }
                }} /></label>
              {photo && <button className="ghost" onClick={() => setPhoto('')}>Remover</button>}
            </div>
          </div>
        </div>
        <label className="field" style={{ marginTop: 14 }}>Nome
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Seu nome" /></label>
        <label className="field">Data de nascimento
          <input type="date" value={birthDate} max={todayIso()}
            onChange={(e) => setBirthDate(e.target.value)} /></label>
        {age != null && <p className="muted small">Idade: <b>{age} anos</b></p>}
        <div className="row gap wrap">
          <label className="field">Peso atual (kg)
            <input inputMode="decimal" placeholder="Ex.: 96,5" value={weight}
              onChange={(e) => setWeight(e.target.value)} /></label>
          <label className="field">Altura (m ou cm)
            <input inputMode="decimal" placeholder="Ex.: 1,90 ou 190" value={height}
              onChange={(e) => setHeight(e.target.value)} /></label>
        </div>
        {bmi && <p>IMC: <b>{fmtNum(bmi.value)}</b> · {bmi.label}
          <span className="muted small"> (referência: abaixo de 18,5 abaixo do peso;
            18,5 a 24,9 peso saudável; 25 a 29,9 sobrepeso; 30 ou mais obesidade.
            É só um número de referência, não um diagnóstico.)</span></p>}
        {error && <p className="warn">{error}</p>}
        <button className="primary big" disabled={busy} onClick={() => void save()}>
          {busy ? 'Salvando…' : 'Salvar perfil'}</button>
        <p className="muted small">{userId && profile
          ? 'Foto e dados ficam na sua conta e aparecem em outro aparelho' +
            (profile.role === 'aluno' ? '; seu coach vinculado consegue ver.' : '.')
          : 'No modo demonstração, fica só neste aparelho.'}</p>
      </div>
      <Measures state={state} setState={setState} userId={profile ? userId : null} toast={toast} />
      <h2>Seu progresso e sua conta</h2>
      <div className="grid2">
        <button className="card pick cadence-card" onClick={() => go('evolucao')}>
          <b>↗ Evolução</b>
          <span className="muted">Esforço do bloco, progresso e histórico</span></button>
        <button className="card pick cadence-card" onClick={() => go('prs')}>
          <b>★ PRs</b>
          <span className="muted">{Object.keys(prMap(state)).length} marca(s) registrada(s)</span></button>
        <button className="card pick" onClick={() => go('ajustes')}>
          <b>⚙ Ajustes</b>
          <span className="muted">Conta, notificações, tema, bloco e opinião</span></button>
        {profile?.isAdmin && <button className="card pick" onClick={() => go('admin')}>
          <b>🛡️ Administração</b>
          <span className="muted">Usuários e treinos padrão M10</span></button>}
      </div>
    </section>
  )
}

function Measures({ state, setState, userId, toast }: {
  state: AppState; setState: React.Dispatch<React.SetStateAction<AppState>>
  userId: string | null; toast: (s: string) => void
}) {
  const list = [...state.measurements].sort((a, b) => b.date.localeCompare(a.date))
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<Measurement | null>(null)
  const [date, setDate] = useState(todayIso())
  const [vals, setVals] = useState<Record<string, string>>({})
  const open = (m?: Measurement) => {
    setEditing(m ?? { id: newId(), date: todayIso(), values: {} })
    setDate(m?.date ?? todayIso())
    setVals(Object.fromEntries(MEASURE_FIELDS.map(([key]) =>
      [key, m?.values[key] != null ? String(m.values[key]).replace('.', ',') : ''])))
  }
  async function save() {
    if (!editing) return
    const values: Measurement['values'] = {}
    for (const [key] of MEASURE_FIELDS) {
      const n = parseNum(vals[key] ?? '')
      if (n && n < 400) values[key] = n
    }
    if (!Object.keys(values).length) { toast('Preencha pelo menos uma medida em cm.'); return }
    const m: Measurement = { id: editing.id, date, values }
    setState((st) => ({ ...st, measurements: [
      m, ...st.measurements.filter((x) => x.id !== m.id)] }))
    setEditing(null)
    if (userId) {
      try { await saveMeasurementRemote(userId, m); toast('Avaliação salva e sincronizada! ✅') }
      catch (e) {
        setError(e instanceof Error ? e.message
          : 'Não consegui sincronizar a avaliação com a conta. Ela ficou neste aparelho.')
      }
    } else toast('Avaliação salva neste aparelho!')
  }
  async function remove(m: Measurement) {
    if (!confirm(`Excluir a avaliação de ${fmtDate(m.date)}?`)) return
    setState((st) => ({ ...st, measurements: st.measurements.filter((x) => x.id !== m.id) }))
    if (userId) {
      try { await deleteMeasurementRemote(m.id) }
      catch (e) {
        setError(e instanceof Error ? e.message
          : 'A avaliação saiu deste aparelho, mas não consegui excluir da conta.')
        return
      }
    }
    toast('Avaliação excluída.')
  }
  return (
    <div className="card">
      <div className="row between"><h2>📏 Medidas</h2>
        {!editing && <button className="primary" onClick={() => open()}>+ Nova avaliação</button>}</div>
      <p className="muted small">Medidas em centímetros, por data. Cada avaliação compara
        automaticamente com a anterior.</p>
      {error && <p className="warn">{error}</p>}
      {editing && <div className="note-box">
        <label className="field">Data da avaliação
          <input type="date" value={date} max={todayIso()}
            onChange={(e) => setDate(e.target.value)} /></label>
        <div className="grid2">
          {MEASURE_FIELDS.map(([key, label]) => (
            <label className="field" key={key}>{label} (cm)
              <input inputMode="decimal" placeholder="—" value={vals[key] ?? ''}
                onChange={(e) => setVals({ ...vals, [key]: e.target.value })} /></label>))}
        </div>
        <div className="row gap">
          <button className="primary grow" onClick={() => void save()}>Salvar avaliação</button>
          <button className="ghost" onClick={() => setEditing(null)}>Cancelar</button>
        </div>
      </div>}
      {!list.length && !editing &&
        <p className="muted">Nenhuma avaliação ainda. Registre a primeira para acompanhar a evolução.</p>}
      {list.map((m, i) => {
        const prev = list[i + 1]
        return (
          <div className="line" key={m.id}>
            <div className="row between">
              <b>{fmtDate(m.date)}</b>
              <span className="row gap">
                <button className="ghost" onClick={() => open(m)}>Editar</button>
                <button className="ghost danger" onClick={() => void remove(m)}>Excluir</button>
              </span>
            </div>
            <ul className="plain">
              {MEASURE_FIELDS.filter(([key]) => m.values[key] != null).map(([key, label]) => {
                const v = m.values[key]!; const before = prev?.values[key]
                const diff = before != null ? v - before : null
                return <li key={key}><span>{label}</span>
                  <b>{fmtNum(v)} cm{diff != null && diff !== 0
                    ? <span className={diff < 0 ? 'diff-down' : 'diff-up'}>
                        {' '}({before != null ? `${fmtNum(before)} → ${fmtNum(v)}, ` : ''}
                        {diff > 0 ? '+' : ''}{fmtNum(diff)} cm)</span>
                    : diff === 0 ? <span className="muted"> (igual)</span> : null}</b></li>
              })}
            </ul>
          </div>
        )
      })}
    </div>
  )
}
