-- Ritmo — migração: notificações no celular (Web Push)
-- =====================================================================
-- Como usar: no painel do Supabase, abra SQL Editor, cole este arquivo
-- inteiro e clique em Run (se aparecer o aviso amarelo, Run query).
-- Rode UMA vez, antes de subir a atualização do app no GitHub.
-- É idempotente: rodar de novo não quebra nem apaga dados.
--
-- O que entra:
--   push_subscriptions   aparelhos que aceitaram notificação, por conta
--   notification_prefs   lembrete de hora de treinar (horário e dias)
--
-- Como o aviso chega: o app grava aqui a "inscrição" do aparelho; quem
-- envia de verdade é a função serverless na Vercel (api/notificar.js),
-- que confere quem está chamando (sessão do Supabase) e só avisa quem
-- está vinculado a essa pessoa (coach <-> aluno). O lembrete de treino
-- é disparado por api/lembretes.js, chamado a cada 15 minutos pelo
-- pg_cron do próprio Supabase (passo opcional no fim deste arquivo).
--
-- Permissões: cada pessoa só vê e mexe nas próprias inscrições e
-- preferências. A função de envio usa a chave service_role, que fica
-- SÓ nas variáveis de ambiente da Vercel — nunca no app nem no GitHub.
-- =====================================================================

-- 1. Aparelhos inscritos para receber notificação ----------------------
create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_push_subscriptions_user
  on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

drop policy if exists push_subscriptions_own_all on public.push_subscriptions;
create policy push_subscriptions_own_all on public.push_subscriptions
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- 2. Preferências do lembrete de hora de treinar ------------------------
-- reminder_days: dias da semana, 0 = domingo ... 6 = sábado.
-- timezone: fuso do aparelho da pessoa (ex.: America/Sao_Paulo).
-- last_reminder_on: último dia em que o lembrete foi enviado, para não
-- repetir no mesmo dia.
create table if not exists public.notification_prefs (
  user_id          uuid primary key references public.profiles (id) on delete cascade,
  reminder_enabled boolean not null default false,
  reminder_time    time,
  reminder_days    int[] not null default '{}',
  timezone         text not null default 'America/Sao_Paulo',
  last_reminder_on date,
  updated_at       timestamptz not null default now()
);

alter table public.notification_prefs enable row level security;

drop policy if exists notification_prefs_own_all on public.notification_prefs;
create policy notification_prefs_own_all on public.notification_prefs
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- 3. Permissões (GRANTs), no padrão da migracao-permissoes -------------
grant usage on schema public to authenticated;

revoke all on table public.push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;

revoke all on table public.notification_prefs from public, anon, authenticated;
grant select, insert, update, delete on public.notification_prefs to authenticated;

-- =====================================================================
-- 4. OPCIONAL, mas é o que faz o lembrete tocar na hora certa:
--    agendar a chamada do lembrete a cada 15 minutos.
--
-- Por que não só o cron da Vercel? No plano gratuito (Hobby) a Vercel
-- só permite cron 1 vez por dia, então o lembrete das 7h só sairia no
-- horário fixo do cron. O pg_cron do Supabase (gratuito) chama a
-- função a cada 15 minutos e o lembrete sai perto da hora escolhida.
-- O vercel.json do projeto já traz um cron diário de reserva: sem o
-- pg_cron, o lembrete ainda sai, mas só uma vez ao dia e pode atrasar
-- até algumas horas (a função ignora lembrete com mais de 3h de atraso
-- para não acordar ninguém de madrugada).
--
-- Para ativar, tire os "--" das linhas abaixo, troque
-- TROQUE-ESTE-SEGREDO pelo mesmo valor que você cadastrou na variável
-- CRON_SECRET da Vercel e, se o seu link for outro, ajuste a URL.
-- Rode uma vez; rodar de novo só atualiza o agendamento.
-- =====================================================================
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
-- select cron.schedule(
--   'ritmo-lembretes',
--   '*/15 * * * *',
--   $$
--   select net.http_post(
--     url := 'https://ritmo-indol-one.vercel.app/api/lembretes',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-cron-secret', 'TROQUE-ESTE-SEGREDO'),
--     body := '{}'::jsonb
--   );
--   $$
-- );
