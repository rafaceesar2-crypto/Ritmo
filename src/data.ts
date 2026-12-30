export type Unit = 'kg' | 'reps' | 's' | 'm' | 'cal'
export type EffortLevel = 'leve' | 'moderado' | 'puxado' | 'limite'

export interface Exercise { id: string; name: string; group: string; unit: Unit }
export interface WorkoutExercise { exerciseId: string; sets: number; target: string; restSec: number }
export type WorkoutKind = 'forca' | 'condicionamento'
/** Tamanho do bloco do treino: 4 semanas (padrão em treino novo) ou 8. */
export type BlockWeeks = 4 | 8
/** Orientação de carga numa semana da progressão. */
export type LoadGuide = 'leve' | 'mesma' | 'pesado' | 'percentual'
/** Ajuste de um exercício numa semana; campo ausente herda a semana
 *  anterior (ou a base, na semana 1). */
export interface WeekOverride {
  sets?: number; target?: string; load?: LoadGuide; loadPct?: number
}
/** Progressão por semana: exerciseId -> semana (1..8) -> ajuste. */
export type Progression = Record<string, Record<string, WeekOverride>>
export interface Workout {
  id: string; name: string; effort: EffortLevel; items: WorkoutExercise[]
  /** Tipo do treino; ausente = força (treinos antigos). */
  kind?: WorkoutKind
  /** Blocos complementares em texto livre (orientação, sem evolução). */
  warmup?: string; conditioning?: string; accessories?: string
  /** Preenchido quando o treino veio do coach (conta logada). */
  origin?: 'coach'; coachName?: string
  /** Id do treino no banco, quando ele existe no Supabase. */
  remoteId?: string
  /** Bloco do treino enviado pelo coach (datas ISO). */
  coachId?: string; assignmentId?: string; blockStart?: string; blockEnd?: string
  /** Biblioteca do coach/admin: pasta e etiquetas (aluno não categoriza). */
  folderId?: string | null; tags?: string[]
  /** Criação (ISO), para ordenar a biblioteca por mais recentes. */
  createdAt?: string
  /** Bloco de 4 ou 8 semanas; ausente = 8 (treinos antigos). */
  blockWeeks?: BlockWeeks
  /** Progressão por semana dos exercícios de força. */
  progression?: Progression
}
/** Pasta da biblioteca de treinos do coach/admin. */
export interface WorkoutFolder { id: string; name: string; remoteId?: string }
/** Observação guardada neste aparelho (enviada ao coach ou aguardando vínculo). */
export interface LocalNote {
  id: string; date: string; text: string; sent: boolean
  workoutName?: string; exerciseName?: string
}
export interface SetLog { exerciseId: string; setIndex: number; result: string; load: string; done: boolean }
export interface Session {
  id: string; workoutId: string; workoutName: string; date: string
  /** Semana do bloco em que a sessão foi feita (1..blockWeeks). */
  week: number; blockWeeks?: BlockWeeks
  effortDone: number; effortExpected: [number, number]; sets: SetLog[]; note?: string
}
export interface Feedback { id: string; date: string; stars: number; text: string }
export interface PersonProfile {
  name: string; birthDate: string; weightKg: number | null
  heightCm: number | null; photo: string
}
export const MEASURE_FIELDS = [
  ['waist', 'Cintura'], ['hip', 'Quadril'], ['chest', 'Peito/tórax'],
  ['shoulders', 'Ombros'], ['armRight', 'Braço direito'], ['armLeft', 'Braço esquerdo'],
  ['forearmRight', 'Antebraço direito'], ['forearmLeft', 'Antebraço esquerdo'],
  ['thighRight', 'Coxa direita'], ['thighLeft', 'Coxa esquerda'],
  ['calfRight', 'Panturrilha direita'], ['calfLeft', 'Panturrilha esquerda'],
] as const
export type MeasureKey = typeof MEASURE_FIELDS[number][0]
export interface Measurement {
  id: string; date: string; values: Partial<Record<MeasureKey, number>>
}
export interface AppState {
  exercises: Exercise[]; workouts: Workout[]; folders: WorkoutFolder[]
  sessions: Session[]; feedback: Feedback[]; notes: LocalNote[]
  theme: 'claro' | 'escuro' | 'sistema'; blockStart: string; blockName: string
  /** Tamanho do bloco pessoal (Ajustes); padrão 4 em aparelho novo. */
  blockWeeks: BlockWeeks
  person: PersonProfile; measurements: Measurement[]
  /** Planejamento pessoal ("Meus treinos"): chaves ordenadas dos treinos
   *  escolhidos (remoteId quando existe no banco, senão o id local). */
  myPlan: string[]
  /** Treinos tirados dos Meus treinos: o do coach não volta sozinho. */
  myPlanOff: string[]
}
export const emptyPerson = (): PersonProfile =>
  ({ name: '', birthDate: '', weightKg: null, heightCm: null, photo: '' })

export function ageFrom(birthDate: string): number | null {
  if (!birthDate) return null
  const b = new Date(birthDate + 'T12:00:00'); if (isNaN(b.getTime())) return null
  const now = new Date(); let age = now.getFullYear() - b.getFullYear()
  if (now.getMonth() < b.getMonth() ||
      (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) age--
  return age >= 0 && age < 130 ? age : null
}
export function bmiOf(weightKg: number | null, heightCm: number | null) {
  if (!weightKg || !heightCm || weightKg <= 0 || heightCm <= 0) return null
  const m = heightCm / 100; const value = weightKg / (m * m)
  const label = value < 18.5 ? 'abaixo do peso'
    : value < 25 ? 'peso saudável' : value < 30 ? 'sobrepeso' : 'obesidade'
  return { value, label }
}
/** Aceita "96,5" / "96.5". */
export const parseNum = (v: string): number | null => {
  const n = parseFloat(v.replace(',', '.')); return isFinite(n) && n > 0 ? n : null
}
/** Altura aceitando 1,90 (m) ou 190 (cm); devolve cm. */
export const parseHeightCm = (v: string): number | null => {
  const n = parseNum(v); if (!n) return null
  const cm = n < 3 ? n * 100 : n
  return cm >= 80 && cm <= 260 ? Math.round(cm * 10) / 10 : null
}
export const fmtNum = (n: number) =>
  n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })

export const EFFORTS: Record<EffortLevel, { label: string; desc: string; base: [number, number] }> = {
  leve: { label: 'Leve', desc: 'Dá pra conversar durante o treino', base: [4, 6] },
  moderado: { label: 'Moderado', desc: 'Cansa, mas você termina bem', base: [6, 7] },
  puxado: { label: 'Puxado', desc: 'Perto do seu limite, com técnica', base: [7, 8] },
  limite: { label: 'No limite', desc: 'Quase não sobra nada no tanque', base: [8, 9] },
}

/** Faixa de esforço esperado na semana do bloco (sobe aos poucos, alivia
 *  na última). Adapta-se ao bloco de 4 ou 8 semanas; no de 8 o
 *  comportamento é o de sempre. */
export function expectedEffort(level: EffortLevel, week: number,
  blockWeeks: BlockWeeks = 8): [number, number] {
  const [lo, hi] = EFFORTS[level].base
  const step = blockWeeks === 4 ? 2 : 3
  const bump = week >= blockWeeks ? -1 : Math.floor((week - 1) / step) * 0.5
  return [Math.max(1, lo + bump), Math.min(10, hi + bump)]
}

/* ---------------- Progressão por semana ---------------- */
/** Tamanho do bloco de um treino (antigo sem o campo = 8 semanas). */
export const workoutBlockWeeks = (w: Workout): BlockWeeks =>
  w.blockWeeks === 4 ? 4 : 8
export const hasProgression = (w: Workout): boolean =>
  !!w.progression && Object.values(w.progression)
    .some((weeks) => Object.values(weeks).some((o) => o && Object.keys(o).length))
export interface EffectiveItem extends WorkoutExercise {
  load?: LoadGuide; loadPct?: number; adjusted: boolean
}
/** Prescrição de um exercício numa semana: base + ajustes das semanas
 *  até ela, em ordem (semana sem ajuste herda a anterior). */
export function effectiveItem(item: WorkoutExercise,
  progression: Progression | undefined, week: number): EffectiveItem {
  const out: EffectiveItem = { ...item, adjusted: false }
  const weeks = progression?.[item.exerciseId]
  if (!weeks) return out
  for (let w = 1; w <= week; w++) {
    const o = weeks[String(w)]; if (!o) continue
    if (o.sets != null) out.sets = o.sets
    if (o.target) out.target = o.target
    if (o.load) { out.load = o.load; out.loadPct = o.loadPct }
    out.adjusted = true
  }
  return out
}
export const LOAD_GUIDES: Record<LoadGuide, string> = {
  leve: 'carga mais leve', mesma: 'mesma carga',
  pesado: 'carga mais pesada', percentual: 'percentual da última carga',
}
/** Texto curto da orientação de carga, ex.: "carga +5%". */
export function loadGuideText(eff: EffectiveItem): string | null {
  if (!eff.load) return null
  if (eff.load === 'percentual')
    return `carga ${eff.loadPct && eff.loadPct > 0 ? '+' : ''}${eff.loadPct ?? 0}%`
  return LOAD_GUIDES[eff.load]
}
/** Carga sugerida pelo percentual sobre a última registrada (kg). */
export function suggestedLoad(lastLoad: string, eff: EffectiveItem): number | null {
  if (eff.load !== 'percentual' || eff.loadPct == null) return null
  const last = parseFloat(lastLoad.replace(',', '.'))
  if (!isFinite(last) || last <= 0) return null
  return Math.round(last * (1 + eff.loadPct / 100) * 2) / 2
}
/** Limpa a progressão para salvar: só exercícios do treino, semanas do
 *  bloco e ajustes com algum campo. Devolve undefined se sobrar nada. */
export function cleanProgression(progression: Progression | undefined,
  items: WorkoutExercise[], blockWeeks: BlockWeeks): Progression | undefined {
  if (!progression) return undefined
  const out: Progression = {}
  for (const it of items) {
    const weeks = progression[it.exerciseId]; if (!weeks) continue
    const kept: Record<string, WeekOverride> = {}
    for (let w = 1; w <= blockWeeks; w++) {
      const o = weeks[String(w)]
      if (o && Object.keys(o).length) kept[String(w)] = o
    }
    if (Object.keys(kept).length) out[it.exerciseId] = kept
  }
  return Object.keys(out).length ? out : undefined
}

const E: [string, string, Unit][] = [
  // Peito
  ['Supino reto com barra','Peito','kg'],['Supino inclinado com barra','Peito','kg'],['Supino com halteres','Peito','kg'],
  ['Supino inclinado com halteres','Peito','kg'],['Flexão de braço','Peito','reps'],['Flexão explosiva','Peito','reps'],
  ['Crucifixo com halteres','Peito','kg'],['Crossover na polia','Peito','kg'],['Paralelas (dips)','Peito','reps'],
  ['Peck deck (voador)','Peito','kg'],
  // Costas
  ['Levantamento terra','Costas','kg'],['Barra fixa (pull-up)','Costas','reps'],['Puxada alta na polia','Costas','kg'],
  ['Remada unilateral com halter','Costas','kg'],['Remada curvada com barra','Costas','kg'],['Remada baixa na polia','Costas','kg'],
  ['Remada cavalinho','Costas','kg'],['Pulldown com braços retos','Costas','kg'],['Isometria queixo acima da barra','Costas','s'],
  ['Hiperextensão lombar','Costas','reps'],
  // Pernas
  ['Agachamento livre','Pernas','kg'],['Agachamento frontal','Pernas','kg'],['Agachamento no Smith','Pernas','kg'],
  ['Leg press 45°','Pernas','kg'],['Cadeira extensora','Pernas','kg'],['Mesa flexora','Pernas','kg'],
  ['Stiff (terra romeno)','Pernas','kg'],['Elevação pélvica (hip thrust)','Pernas','kg'],['Afundo com halteres','Pernas','kg'],
  ['Agachamento búlgaro','Pernas','kg'],['Step-up (subida no banco)','Pernas','kg'],['Panturrilha em pé','Pernas','kg'],
  ['Panturrilha sentado','Pernas','kg'],['Cadeira abdutora','Pernas','kg'],['Cadeira adutora','Pernas','kg'],
  ['Agachamento sumô','Pernas','kg'],['Passada andando (walking lunge)','Pernas','reps'],['Box squat','Pernas','kg'],
  // Ombros
  ['Desenvolvimento com barra','Ombros','kg'],['Desenvolvimento com halteres','Ombros','kg'],['Elevação lateral','Ombros','kg'],
  ['Elevação frontal','Ombros','kg'],['Crucifixo inverso','Ombros','kg'],['Encolhimento (trapézio)','Ombros','kg'],
  ['Z-press','Ombros','kg'],['Isometria overhead','Ombros','s'],['Handstand push-up','Ombros','reps'],
  ['Remada alta','Ombros','kg'],
  // Braços
  ['Rosca direta com barra','Braços','kg'],['Rosca alternada com halteres','Braços','kg'],['Rosca martelo','Braços','kg'],
  ['Rosca Scott','Braços','kg'],['Tríceps na polia','Braços','kg'],['Tríceps testa','Braços','kg'],
  ['Tríceps banco','Braços','reps'],['Rosca concentrada','Braços','kg'],['Tríceps francês','Braços','kg'],
  ['Rosca 21','Braços','kg'],
  // Core / abdômen
  ['Prancha','Abdômen','s'],['Prancha lateral','Abdômen','s'],['Abdominal supra','Abdômen','reps'],
  ['Elevação de pernas','Abdômen','reps'],['Toes-to-bar','Abdômen','reps'],['Russian twist','Abdômen','reps'],
  ['Dead bug','Abdômen','reps'],['Hollow hold','Abdômen','s'],['Ab wheel (rodinha)','Abdômen','reps'],
  ['Mountain climber','Abdômen','reps'],
  // CrossFit / levantamento olímpico
  ['Clean','CrossFit','kg'],['Power clean','CrossFit','kg'],['Snatch','CrossFit','kg'],['Power snatch','CrossFit','kg'],
  ['Thruster','CrossFit','kg'],['Wall ball','CrossFit','reps'],['Kettlebell swing','CrossFit','kg'],
  ['Box jump','CrossFit','reps'],['Burpee','CrossFit','reps'],['Double under','CrossFit','reps'],
  ['Muscle-up','CrossFit','reps'],['Devil press','CrossFit','kg'],['Farmer carry','CrossFit','m'],
  ['Overhead squat','CrossFit','kg'],['Push press','CrossFit','kg'],['Push jerk','CrossFit','kg'],
  ['Sumo deadlift high pull','CrossFit','kg'],['Turkish get-up','CrossFit','kg'],
  // Cardio
  ['Corrida','Cardio','m'],['Bike ergométrica','Cardio','cal'],['Remo ergométrico','Cardio','m'],
  ['Air bike','Cardio','cal'],['Pular corda','Cardio','s'],['Escada (stairmaster)','Cardio','s'],
  ['Caminhada inclinada','Cardio','s'],['Ski erg','Cardio','m'],['Corrida intervalada','Cardio','s'],
  ['Elíptico','Cardio','s'],
  // Mobilidade
  ['Alongamento de posterior','Mobilidade','s'],['Mobilidade de quadril','Mobilidade','s'],
  ['Mobilidade de ombro com bastão','Mobilidade','s'],['Cat-cow (gato-vaca)','Mobilidade','reps'],
  ['90/90 de quadril','Mobilidade','s'],['Alongamento de peitoral na parede','Mobilidade','s'],
]

export const GROUPS = [...new Set(E.map((e) => e[1]))]
export const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
export const seedExercises = (): Exercise[] => E.map(([name, group, unit]) => ({ id: slug(name), name, group, unit }))

const item = (name: string, sets: number, target: string, restSec = 60): WorkoutExercise =>
  ({ exerciseId: slug(name), sets, target, restSec })

export const TEMPLATES: { name: string; desc: string; effort: EffortLevel; items: WorkoutExercise[] }[] = [
  { name: 'Iniciante na academia', desc: 'Corpo todo, simples e seguro', effort: 'moderado', items: [
    item('Leg press 45°', 3, '10 reps'), item('Supino com halteres', 3, '10 reps'),
    item('Puxada alta na polia', 3, '10 reps'), item('Elevação lateral', 2, '12 reps'), item('Prancha', 3, '30 s')] },
  { name: 'Peito e tríceps', desc: 'O clássico de segunda-feira', effort: 'puxado', items: [
    item('Supino reto com barra', 4, '8 reps', 90), item('Supino inclinado com halteres', 3, '10 reps'),
    item('Crossover na polia', 3, '12 reps'), item('Tríceps na polia', 3, '12 reps'), item('Tríceps testa', 3, '10 reps')] },
  { name: 'Costas e bíceps', desc: 'Puxadas e remadas', effort: 'puxado', items: [
    item('Puxada alta na polia', 4, '10 reps'), item('Remada baixa na polia', 3, '10 reps'),
    item('Remada unilateral com halter', 3, '10 reps'), item('Rosca direta com barra', 3, '10 reps'),
    item('Rosca martelo', 3, '12 reps')] },
  { name: 'Pernas completo', desc: 'Quadríceps, posterior e panturrilha', effort: 'puxado', items: [
    item('Agachamento livre', 4, '8 reps', 90), item('Leg press 45°', 3, '10 reps'),
    item('Stiff (terra romeno)', 3, '10 reps'), item('Mesa flexora', 3, '12 reps'), item('Panturrilha em pé', 4, '15 reps')] },
  { name: 'Força estilo CrossFit', desc: 'Levantamentos e ginástica', effort: 'limite', items: [
    item('Power clean', 5, '3 reps', 120), item('Agachamento frontal', 4, '5 reps', 90),
    item('Barra fixa (pull-up)', 4, '6 reps'), item('Kettlebell swing', 3, '15 reps'), item('Toes-to-bar', 3, '10 reps')] },
]

export function initialState(): AppState {
  return {
    exercises: seedExercises(), workouts: [], folders: [], sessions: [], feedback: [], notes: [],
    theme: 'sistema', blockStart: new Date().toISOString().slice(0, 10), blockName: 'Meu bloco',
    blockWeeks: 4,
    person: emptyPerson(), measurements: [], myPlan: [], myPlanOff: [],
  }
}

export function currentWeek(blockStart: string, blockWeeks: BlockWeeks = 8): number {
  const days = Math.floor((Date.now() - new Date(blockStart + 'T12:00:00').getTime()) / 86400000)
  return Math.min(blockWeeks, Math.max(1, Math.floor(days / 7) + 1))
}

/** Fim do bloco: início + (semanas × 7 − 1) dias. Bloco de 8 = +55,
 *  como sempre; bloco de 4 = +27. */
export function blockEndDate(startIso: string, blockWeeks: BlockWeeks = 8): string {
  const d = new Date(startIso + 'T12:00:00'); d.setDate(d.getDate() + blockWeeks * 7 - 1)
  return d.toISOString().slice(0, 10)
}
/** Dias até o bloco vencer (negativo = já venceu). */
export function daysToExpire(endIso: string): number {
  const today = new Date(); today.setHours(12, 0, 0, 0)
  return Math.round((new Date(endIso + 'T12:00:00').getTime() - today.getTime()) / 86400000)
}

/* ---------------- Treinos padrão da planilha M10 (só admin) ---------------- */
const m10Item = (exerciseId: string, sets: number, reps: number, restSec: number): WorkoutExercise =>
  ({ exerciseId, sets, target: `${reps} reps`, restSec })
/** Exercício que não existe na biblioteca padrão e nasce junto com o seed. */
export const M10_EXTRA_EXERCISES: Exercise[] = [
  { id: 'lateral-squat', name: 'Lateral squat', group: 'Pernas', unit: 'kg' },
]
export interface M10Seed { workout: Omit<Workout, 'id' | 'folderId'>; tags: string[] }
export const M10_FOLDER = 'Planilha M10'
export const M10_WORKOUTS: M10Seed[] = [
  { tags: ['força'], workout: { name: 'Força 1', kind: 'forca', effort: 'puxado', blockWeeks: 4, items: [
    m10Item('agachamento-livre', 5, 6, 90), m10Item('barra-fixa-pull-up', 5, 6, 90),
    m10Item('desenvolvimento-com-barra', 4, 8, 60), m10Item('mesa-flexora', 4, 8, 60),
    m10Item('lateral-squat', 4, 8, 60), m10Item('elevacao-lateral', 4, 8, 60)] } },
  { tags: ['força'], workout: { name: 'Força 2', kind: 'forca', effort: 'puxado', blockWeeks: 4, items: [
    m10Item('levantamento-terra', 5, 6, 90), m10Item('supino-reto-com-barra', 5, 6, 90),
    m10Item('agachamento-bulgaro', 4, 8, 60), m10Item('remada-curvada-com-barra', 4, 8, 60),
    m10Item('step-up-subida-no-banco', 4, 8, 60), m10Item('paralelas-dips', 4, 8, 60)] } },
  { tags: ['condicionamento'], workout: { name: 'Condicionamento alta intensidade',
    kind: 'condicionamento', effort: 'puxado', items: [],
    conditioning: '4 rounds, descanso de 2 min entre rounds: 15 cal Ski + 15 Burpee. Volume médio, intensidade alta.' } },
  { tags: ['condicionamento'], workout: { name: 'Condicionamento moderado EMOM',
    kind: 'condicionamento', effort: 'moderado', items: [],
    conditioning: 'EMOM 20 min, um exercício por minuto, ritmo forte e sustentável: min 1 = 12 cal remo, min 2 = 12 cal bike, min 3 = 200m corrida, min 4 = descanso.' } },
  { tags: ['condicionamento'], workout: { name: 'Condicionamento baixa intensidade',
    kind: 'condicionamento', effort: 'leve', items: [],
    conditioning: '6 rounds, descanso de 60s entre rounds, ritmo contínuo: 20m sled push + 20m sled pull + 40m farmer walk.' } },
  { tags: ['acessórios'], workout: { name: 'Acessórios e core',
    kind: 'condicionamento', effort: 'moderado', items: [],
    accessories: '3 sets: 10 strict toes-to-bar, 10 step down, 10 reverse GHD, max push up. Descanso 60-90s no fim. Depois core 3x circuito sem descanso: 10 body saw, 10 woodchopper cada lado, 20 V-up, 20 Russian twist.' } },
]
