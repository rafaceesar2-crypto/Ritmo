export type Unit = 'kg' | 'reps' | 's' | 'm' | 'cal'
export type EffortLevel = 'leve' | 'moderado' | 'puxado' | 'limite'

export interface Exercise { id: string; name: string; group: string; unit: Unit; aliases?: string }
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
  /** RPE esperado nesta semana (1 a 10, de meio em meio ponto). */
  rpe?: number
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
  /** false = treino individual de um plano, fora da biblioteca. */
  inLibrary?: boolean
  /** Plano/bloco ao qual este treino individual pertence. */
  planId?: string; planSlot?: string
  source?: 'biblioteca' | 'individual'
}
/** Uma posição da semana dentro do plano: A, B, C, D... Em A B A B,
 *  duas posições apontam para o mesmo treino (mesmo workoutKey). */
export interface PlanSlot {
  id: string; label: string
  workoutKey?: string; remoteWorkoutId?: string
  source?: 'biblioteca' | 'individual'
}
/** Plano/bloco inteiro de um aluno (do coach) ou da própria pessoa. */
export interface TrainingPlan {
  id: string; remoteId?: string
  ownerId?: string; coachId?: string; studentId?: string; studentName?: string
  name: string; structure: string; slots: PlanSlot[]
  blockStart: string; blockEnd: string; blockWeeks: BlockWeeks
  status: 'rascunho' | 'ativo' | 'arquivado'
  origin: 'coach' | 'proprio'
  createdAt?: string; updatedAt?: string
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
  planId?: string; planSlot?: string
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
  /** Planos/blocos: do coach para o aluno e plano próprio da pessoa. */
  plans: TrainingPlan[]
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
  /** RPE definido pelo coach para esta semana (herdado das anteriores). */
  rpe?: number; rpeDefined: boolean
}
/** Prescrição de um exercício numa semana: base + ajustes das semanas
 *  até ela, em ordem (semana sem ajuste herda a anterior). */
export function effectiveItem(item: WorkoutExercise,
  progression: Progression | undefined, week: number): EffectiveItem {
  const out: EffectiveItem = { ...item, adjusted: false, rpeDefined: false }
  const weeks = progression?.[item.exerciseId]
  if (!weeks) return out
  for (let w = 1; w <= week; w++) {
    const o = weeks[String(w)]; if (!o) continue
    if (o.sets != null) out.sets = o.sets
    if (o.target) out.target = o.target
    if (o.load) { out.load = o.load; out.loadPct = o.loadPct }
    if (o.rpe != null) { out.rpe = o.rpe; out.rpeDefined = true }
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
/** RPE base de um nível de esforço (meio da faixa), ex.: puxado = 7,5. */
export const baseRpe = (level: EffortLevel): number => {
  const [lo, hi] = EFFORTS[level].base; return (lo + hi) / 2
}
/** Atalhos de RPE no passo Semanas. */
export const RPE_SHORTCUTS: { label: string; value: number }[] = [
  { label: 'Leve', value: 5 }, { label: 'Moderado', value: 6.5 },
  { label: 'Puxado', value: 7.5 }, { label: 'No limite', value: 8.5 },
]
/** Resumo curto da progressão de um exercício, ex.: S1 5×6 · S2 5×7 · RPE 8,5. */
export function progressionSummary(item: WorkoutExercise,
  progression: Progression | undefined, blockWeeks: BlockWeeks): string {
  return Array.from({ length: blockWeeks }, (_, i) => i + 1).map((w) => {
    const eff = effectiveItem(item, progression, w)
    const mark = eff.load === 'pesado' ? '↑' : eff.load === 'leve' ? '↓'
      : eff.load === 'percentual'
        ? ` ${eff.loadPct && eff.loadPct > 0 ? '+' : ''}${eff.loadPct ?? 0}%` : ''
    const rpe = eff.rpeDefined && eff.rpe != null ? ` · RPE ${fmtNum(eff.rpe)}` : ''
    return `S${w} ${eff.sets}×${eff.target.replace(/ [Rr]eps?$/, '')}${mark}${rpe}`
  }).join(' · ')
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
      const raw = weeks[String(w)]; if (!raw) continue
      const o = { ...raw }
      if (o.rpe != null && (!isFinite(o.rpe) || o.rpe < 1 || o.rpe > 10)) delete o.rpe
      else if (o.rpe != null) o.rpe = Math.round(o.rpe * 2) / 2
      if (Object.keys(o).length) kept[String(w)] = o
    }
    if (Object.keys(kept).length) out[it.exerciseId] = kept
  }
  return Object.keys(out).length ? out : undefined
}

/* Nome principal em português; id antigo preservado quando o nome muda,
   e o nome em inglês fica como apelido de busca. */
const E: [string, string, Unit, string?, string?][] = [
  // Peito
  ['Supino reto com barra','Peito','kg'],['Supino inclinado com barra','Peito','kg'],['Supino com halteres','Peito','kg'],
  ['Supino inclinado com halteres','Peito','kg'],['Flexão de braço','Peito','reps'],['Flexão explosiva','Peito','reps'],
  ['Crucifixo com halteres','Peito','kg'],['Crucifixo na polia','Peito','kg','crossover-na-polia','crossover'],['Paralelas','Peito','reps','paralelas-dips','dips'],
  ['Voador','Peito','kg','peck-deck-voador','peck deck'],
  // Costas
  ['Levantamento terra','Costas','kg'],['Barra fixa','Costas','reps','barra-fixa-pull-up','pull-up pull up'],['Puxada alta na polia','Costas','kg'],
  ['Remada unilateral com halter','Costas','kg'],['Remada curvada com barra','Costas','kg'],['Remada baixa na polia','Costas','kg'],
  ['Remada cavalinho','Costas','kg'],['Puxada com braços retos','Costas','kg','pulldown-com-bracos-retos','pulldown straight arm'],['Isometria queixo acima da barra','Costas','s'],
  ['Hiperextensão lombar','Costas','reps'],
  // Pernas
  ['Agachamento livre','Pernas','kg'],['Agachamento frontal','Pernas','kg'],['Agachamento no Smith','Pernas','kg'],
  ['Prensa de pernas 45°','Pernas','kg','leg-press-45','leg press'],['Cadeira extensora','Pernas','kg'],['Mesa flexora','Pernas','kg'],
  ['Terra romeno','Pernas','kg','stiff-terra-romeno','stiff romanian deadlift'],['Elevação pélvica','Pernas','kg','elevacao-pelvica-hip-thrust','hip thrust'],['Afundo com halteres','Pernas','kg'],
  ['Agachamento búlgaro','Pernas','kg'],['Subida no banco','Pernas','kg','step-up-subida-no-banco','step-up step up'],['Panturrilha em pé','Pernas','kg'],
  ['Panturrilha sentado','Pernas','kg'],['Cadeira abdutora','Pernas','kg'],['Cadeira adutora','Pernas','kg'],
  ['Agachamento sumô','Pernas','kg'],['Passada andando','Pernas','reps','passada-andando-walking-lunge','walking lunge'],['Agachamento na caixa','Pernas','kg','box-squat','box squat'],
  // Ombros
  ['Desenvolvimento com barra','Ombros','kg'],['Desenvolvimento com halteres','Ombros','kg'],['Elevação lateral','Ombros','kg'],
  ['Elevação frontal','Ombros','kg'],['Crucifixo inverso','Ombros','kg'],['Encolhimento (trapézio)','Ombros','kg'],
  ['Desenvolvimento sentado no chão','Ombros','kg','z-press','z-press z press'],['Isometria acima da cabeça','Ombros','s','isometria-overhead','overhead hold'],['Flexão em parada de mão','Ombros','reps','handstand-push-up','handstand push-up hspu'],
  ['Remada alta','Ombros','kg'],
  // Braços
  ['Rosca direta com barra','Braços','kg'],['Rosca alternada com halteres','Braços','kg'],['Rosca martelo','Braços','kg'],
  ['Rosca Scott','Braços','kg'],['Tríceps na polia','Braços','kg'],['Tríceps testa','Braços','kg'],
  ['Tríceps banco','Braços','reps'],['Rosca concentrada','Braços','kg'],['Tríceps francês','Braços','kg'],
  ['Rosca 21','Braços','kg'],
  // Core / abdômen
  ['Prancha','Abdômen','s'],['Prancha lateral','Abdômen','s'],['Abdominal supra','Abdômen','reps'],
  ['Elevação de pernas','Abdômen','reps'],['Pés na barra','Abdômen','reps','toes-to-bar','toes-to-bar t2b'],['Torção russa','Abdômen','reps','russian-twist','russian twist'],
  ['Inseto morto','Abdômen','reps','dead-bug','dead bug'],['Posição canoa','Abdômen','s','hollow-hold','hollow hold'],['Rodinha abdominal','Abdômen','reps','ab-wheel-rodinha','ab wheel'],
  ['Escalador','Abdômen','reps','mountain-climber','mountain climber'],
  // CrossFit / levantamento olímpico
  ['Clean','CrossFit','kg','clean','levantamento clean'],['Power clean','CrossFit','kg','power-clean','clean de potência'],['Arranco','CrossFit','kg','snatch','snatch'],['Arranco de potência','CrossFit','kg','power-snatch','power snatch'],
  ['Thruster','CrossFit','kg','thruster','agachamento com desenvolvimento'],['Bola na parede','CrossFit','reps','wall-ball','wall ball'],['Balanço com kettlebell','CrossFit','kg','kettlebell-swing','kettlebell swing'],
  ['Salto na caixa','CrossFit','reps','box-jump','box jump'],['Burpee','CrossFit','reps'],['Salto duplo de corda','CrossFit','reps','double-under','double under'],
  ['Muscle-up','CrossFit','reps','muscle-up','subida na barra'],['Devil press','CrossFit','kg','devil-press','burpee com halteres'],['Caminhada do fazendeiro','CrossFit','m','farmer-carry','farmer carry farmer walk'],
  ['Agachamento acima da cabeça','CrossFit','kg','overhead-squat','overhead squat ohs'],['Desenvolvimento com impulso','CrossFit','kg','push-press','push press'],['Jerk com impulso','CrossFit','kg','push-jerk','push jerk'],
  ['Terra sumô com puxada alta','CrossFit','kg','sumo-deadlift-high-pull','sumo deadlift high pull sdhp'],['Levantamento turco','CrossFit','kg','turkish-get-up','turkish get-up tgu'],
  // Cardio
  ['Corrida','Cardio','m'],['Bike ergométrica','Cardio','cal'],['Remo ergométrico','Cardio','m'],
  ['Bicicleta de braços e pernas','Cardio','cal','air-bike','air bike assault bike'],['Pular corda','Cardio','s'],['Escada','Cardio','s','escada-stairmaster','stairmaster'],
  ['Caminhada inclinada','Cardio','s'],['Simulador de esqui','Cardio','m','ski-erg','ski erg skierg'],['Corrida intervalada','Cardio','s'],
  ['Elíptico','Cardio','s'],
  // Mobilidade
  ['Alongamento de posterior','Mobilidade','s'],['Mobilidade de quadril','Mobilidade','s'],
  ['Mobilidade de ombro com bastão','Mobilidade','s'],['Gato-vaca','Mobilidade','reps','cat-cow-gato-vaca','cat-cow cat cow'],
  ['90/90 de quadril','Mobilidade','s'],['Alongamento de peitoral na parede','Mobilidade','s'],
]

export const GROUPS = [...new Set(E.map((e) => e[1]))]
export const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
export const seedExercises = (): Exercise[] => E.map(([name, group, unit, id, aliases]) =>
  ({ id: id ?? slug(name), name, group, unit, aliases }))

const item = (name: string, sets: number, target: string, restSec = 60): WorkoutExercise =>
  ({ exerciseId: seedExercises().find((e) => e.name === name)?.id ?? slug(name), sets, target, restSec })

export const TEMPLATES: { name: string; desc: string; effort: EffortLevel; items: WorkoutExercise[] }[] = [
  { name: 'Iniciante na academia', desc: 'Corpo todo, simples e seguro', effort: 'moderado', items: [
    item('Prensa de pernas 45°', 3, '10 Reps'), item('Supino com halteres', 3, '10 Reps'),
    item('Puxada alta na polia', 3, '10 Reps'), item('Elevação lateral', 2, '12 Reps'), item('Prancha', 3, '30 s')] },
  { name: 'Peito e tríceps', desc: 'O clássico de segunda-feira', effort: 'puxado', items: [
    item('Supino reto com barra', 4, '8 Reps', 90), item('Supino inclinado com halteres', 3, '10 Reps'),
    item('Crucifixo na polia', 3, '12 Reps'), item('Tríceps na polia', 3, '12 Reps'), item('Tríceps testa', 3, '10 Reps')] },
  { name: 'Costas e bíceps', desc: 'Puxadas e remadas', effort: 'puxado', items: [
    item('Puxada alta na polia', 4, '10 Reps'), item('Remada baixa na polia', 3, '10 Reps'),
    item('Remada unilateral com halter', 3, '10 Reps'), item('Rosca direta com barra', 3, '10 Reps'),
    item('Rosca martelo', 3, '12 Reps')] },
  { name: 'Pernas completo', desc: 'Quadríceps, posterior e panturrilha', effort: 'puxado', items: [
    item('Agachamento livre', 4, '8 Reps', 90), item('Prensa de pernas 45°', 3, '10 Reps'),
    item('Terra romeno', 3, '10 Reps'), item('Mesa flexora', 3, '12 Reps'), item('Panturrilha em pé', 4, '15 Reps')] },
  { name: 'Força estilo CrossFit', desc: 'Levantamentos e ginástica', effort: 'limite', items: [
    item('Power clean', 5, '3 Reps', 120), item('Agachamento frontal', 4, '5 Reps', 90),
    item('Barra fixa', 4, '6 Reps'), item('Balanço com kettlebell', 3, '15 Reps'), item('Pés na barra', 3, '10 Reps')] },
]

export function initialState(): AppState {
  return {
    exercises: seedExercises(), workouts: [], folders: [], sessions: [], feedback: [], notes: [],
    theme: 'escuro', blockStart: new Date().toISOString().slice(0, 10), blockName: 'Meu bloco',
    blockWeeks: 4,
    person: emptyPerson(), measurements: [], myPlan: [], myPlanOff: [], plans: [],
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
  ({ exerciseId, sets, target: `${reps} Reps`, restSec })
/** Exercício que não existe na biblioteca padrão e nasce junto com o seed. */
export const M10_EXTRA_EXERCISES: Exercise[] = [
  { id: 'lateral-squat', name: 'Agachamento lateral', group: 'Pernas', unit: 'kg', aliases: 'lateral squat' },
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
    conditioning: '4 rodadas, descanso de 2 min entre rodadas: 15 cal no simulador de esqui + 15 burpees. Volume médio, intensidade alta.' } },
  { tags: ['condicionamento'], workout: { name: 'Condicionamento moderado EMOM',
    kind: 'condicionamento', effort: 'moderado', items: [],
    conditioning: 'EMOM 20 min, um exercício por minuto, ritmo forte e sustentável: min 1 = 12 cal remo, min 2 = 12 cal bicicleta, min 3 = 200m corrida, min 4 = descanso.' } },
  { tags: ['condicionamento'], workout: { name: 'Condicionamento baixa intensidade',
    kind: 'condicionamento', effort: 'leve', items: [],
    conditioning: '6 rodadas, descanso de 60s entre rodadas, ritmo contínuo: 20m empurrando o trenó + 20m puxando o trenó + 40m caminhada do fazendeiro.' } },
  { tags: ['acessórios'], workout: { name: 'Acessórios e abdômen',
    kind: 'condicionamento', effort: 'moderado', items: [],
    accessories: '3 Sets: 10 pés na barra estritos, 10 descidas do banco, 10 extensões reversas no GHD, máximo de flexões. Descanso 60-90s no fim. Depois abdômen, 3x circuito sem descanso: 10 serras corporais, 10 lenhadores de cada lado, 20 abdominais em V, 20 torções russas.' } },
]


/** Semana atual de um plano inteiro (não de cada treino separado). */
export const planWeek = (plan: TrainingPlan): number =>
  currentWeek(plan.blockStart, plan.blockWeeks)
export const planEnded = (plan: TrainingPlan): boolean => {
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  return today > plan.blockEnd
}
/** Intervalo [início, fim] ISO de uma semana do plano. */
export function planWeekRange(plan: TrainingPlan, week: number): [string, string] {
  const start = new Date(plan.blockStart + 'T12:00:00')
  start.setDate(start.getDate() + (week - 1) * 7)
  const end = new Date(start); end.setDate(end.getDate() + 6)
  return [start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)]
}
