import { getClient } from './supabase'

/**
 * Notificações no celular (Web Push).
 *
 * A pessoa ativa em Ajustes neste aparelho: o navegador cria uma
 * "inscrição" e ela fica gravada na conta (push_subscriptions). Quem
 * envia é a função serverless api/notificar.js na Vercel, que confere
 * a sessão de quem chamou e só avisa pessoas vinculadas (coach/aluno).
 *
 * Limites honestos: no iPhone, notificação web só funciona com o Ritmo
 * instalado na tela inicial e iOS 16.4 ou mais novo. No Android com
 * Chrome funciona instalado ou pelo navegador.
 */

// Chave pública VAPID (pode ficar no código; a privada fica só nas
// variáveis de ambiente da Vercel). Mesma de public/sw.js e api/_push.js.
export const VAPID_PUBLIC_KEY =
  'BJIpfK2Hu_3QFtRH2XAuN0wSp0H06MbQ1iI5W-njukxokt79ahhkl8n_IPBf0zQlOLNj6ucvNWKEsKG_4UHhkzU'

export interface ReminderPrefs {
  enabled: boolean
  /** "HH:MM" no fuso do aparelho. */
  time: string
  /** Dias da semana: 0 = domingo ... 6 = sábado. */
  days: number[]
  timezone: string
}
export const defaultReminder = (): ReminderPrefs => ({
  enabled: false, time: '07:00', days: [1, 2, 3, 4, 5],
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo',
})

export const isIOS = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches ||
  (navigator as { standalone?: boolean }).standalone === true
export const pushSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function applicationServerKey(): Uint8Array {
  const padded = VAPID_PUBLIC_KEY.replace(/-/g, '+').replace(/_/g, '/')
    .padEnd(Math.ceil(VAPID_PUBLIC_KEY.length / 4) * 4, '=')
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null
  const reg = await navigator.serviceWorker.ready
  return reg.pushManager.getSubscription()
}

export type PushState = 'unsupported' | 'denied' | 'on' | 'off'
export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  return (await currentSubscription()) ? 'on' : 'off'
}

async function saveSubscription(userId: string, sub: PushSubscription) {
  const c = getClient()
  if (!c) throw new Error('Contas ainda não ativadas neste Ritmo.')
  const json = sub.toJSON()
  const { data, error } = await c.from('push_subscriptions').upsert({
    user_id: userId, endpoint: sub.endpoint,
    p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '',
    user_agent: navigator.userAgent.slice(0, 200),
    updated_at: new Date().toISOString(),
  }, { onConflict: 'endpoint' }).select('id')
  if (error) throw new Error(/push_subscriptions/.test(error.message)
    ? 'Para ativar notificações, rode a migração supabase/migracao-notificacoes.sql no Supabase.'
    : error.message)
  if (!data?.length) throw new Error(
    'O banco não aceitou gravar este aparelho. Rode a migração ' +
    'supabase/migracao-notificacoes.sql no Supabase e tente de novo.')
}

/** Ativa notificações neste aparelho e grava a inscrição na conta. */
export async function enablePush(userId: string) {
  if (!pushSupported())
    throw new Error(isIOS() && !isStandalone()
      ? 'No iPhone, primeiro instale o Ritmo na tela inicial (Compartilhar → Adicionar à Tela de Início) e abra pelo ícone.'
      : 'Este navegador não suporta notificações do Ritmo.')
  const permission = await Notification.requestPermission()
  if (permission !== 'granted')
    throw new Error('Notificações não permitidas. Libere nas configurações do aparelho e tente de novo.')
  const reg = await navigator.serviceWorker.ready
  const sub = (await reg.pushManager.getSubscription()) ??
    await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey() as BufferSource,
    })
  await saveSubscription(userId, sub)
}

/** Desativa neste aparelho: cancela a inscrição e apaga da conta. */
export async function disablePush(userId: string) {
  const sub = await currentSubscription()
  if (sub) {
    const c = getClient()
    if (c) await c.from('push_subscriptions').delete()
      .eq('user_id', userId).eq('endpoint', sub.endpoint)
    await sub.unsubscribe().catch(() => {})
  }
}

/** Se já há permissão e inscrição, garante que ela está na conta
 *  (ex.: inscrição renovada pelo navegador). Silencioso de propósito. */
export async function syncPushSubscription(userId: string) {
  try {
    if (!pushSupported() || Notification.permission !== 'granted') return
    const sub = await currentSubscription()
    if (sub) await saveSubscription(userId, sub)
  } catch { /* tenta de novo na próxima abertura */ }
}

/* ---------------- Lembrete de hora de treinar ---------------- */
export async function fetchReminder(userId: string): Promise<ReminderPrefs> {
  const c = getClient()
  if (!c) return defaultReminder()
  const { data, error } = await c.from('notification_prefs')
    .select('reminder_enabled,reminder_time,reminder_days,timezone')
    .eq('user_id', userId).maybeSingle()
  if (error || !data) return defaultReminder()
  return {
    enabled: !!data.reminder_enabled,
    time: (data.reminder_time as string | null)?.slice(0, 5) ?? '07:00',
    days: Array.isArray(data.reminder_days) ? data.reminder_days : [1, 2, 3, 4, 5],
    timezone: data.timezone || defaultReminder().timezone,
  }
}

export async function saveReminder(userId: string, prefs: ReminderPrefs) {
  const c = getClient()
  if (!c) throw new Error('Contas ainda não ativadas neste Ritmo.')
  const { data, error } = await c.from('notification_prefs').upsert({
    user_id: userId, reminder_enabled: prefs.enabled,
    reminder_time: prefs.enabled ? prefs.time : null,
    reminder_days: prefs.days,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || prefs.timezone,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' }).select('user_id')
  if (error) throw new Error(/notification_prefs/.test(error.message)
    ? 'Para salvar o lembrete, rode a migração supabase/migracao-notificacoes.sql no Supabase.'
    : error.message)
  if (!data?.length) throw new Error('O banco não aceitou salvar o lembrete.')
}

/* ---------------- Disparo a partir do app ---------------- */
export type NotifyType = 'treino' | 'plano' | 'recado' | 'observacao' | 'teste'
/**
 * Pede para a função da Vercel avisar as pessoas. Nunca bloqueia o fluxo:
 * se a notificação falhar, o treino/recado já foi salvo do mesmo jeito.
 * O servidor confere a sessão e o vínculo; aqui só vai o pedido.
 */
export async function notify(type: NotifyType, recipientIds: string[],
  extra?: { workoutName?: string; text?: string }) {
  try {
    const c = getClient()
    if (!c || !recipientIds.length) return
    const { data } = await c.auth.getSession()
    const token = data.session?.access_token
    if (!token) return
    await fetch('/api/notificar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ type, recipientIds, ...extra }),
    })
  } catch { /* notificação é bônus; o conteúdo já está no app */ }
}

/** Ao sair da conta, tira este aparelho da conta (sem cancelar a
 *  permissão): a próxima pessoa no mesmo aparelho não recebe avisos
 *  da anterior, e ao entrar de novo a inscrição volta sozinha. */
export async function removePushFromAccount(userId: string) {
  try {
    const sub = await currentSubscription()
    const c = getClient()
    if (sub && c) await c.from('push_subscriptions').delete()
      .eq('user_id', userId).eq('endpoint', sub.endpoint)
  } catch { /* sair da conta não pode travar por causa disto */ }
}
