-- Ritmo — planos/blocos do coach e plano próprio do aluno
-- Rode uma vez no SQL Editor do Supabase. É idempotente e não apaga dados.
--
-- training_plans guarda o bloco inteiro: estrutura da semana (A B C,
-- A B C D, A B A B ou personalizada) em slots (jsonb), início, fim e
-- duração de 4 ou 8 semanas. Treino montado dentro do plano nasce
-- individual (workouts.in_library = false) e não polui a biblioteca;
-- só entra nela a cópia que o coach/aluno marcar para reutilizar.
-- Plano do coach (origin='coach') e plano próprio (origin='proprio')
-- são linhas separadas: um nunca apaga nem mistura com o outro.

create extension if not exists pgcrypto;

alter table public.workouts
  add column if not exists in_library boolean not null default true;
alter table public.workouts
  add column if not exists plan_id uuid;
alter table public.sessions
  add column if not exists plan_id uuid;
alter table public.sessions
  add column if not exists plan_slot text;

create table if not exists public.training_plans (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null references public.profiles (id) on delete cascade,
  coach_id           uuid references public.profiles (id) on delete cascade,
  student_id         uuid not null references public.profiles (id) on delete cascade,
  name               text not null check (char_length(trim(name)) > 0),
  structure          text not null default 'A B C D',
  slots              jsonb not null default '[]'::jsonb,
  block_start        date not null default current_date,
  block_end          date not null,
  block_weeks        int not null default 4 check (block_weeks in (4, 8)),
  status             text not null default 'ativo'
                     check (status in ('rascunho', 'ativo', 'arquivado')),
  origin             text not null check (origin in ('coach', 'proprio')),
  notification_state jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (
    (origin = 'proprio' and coach_id is null and owner_id = student_id)
    or
    (origin = 'coach' and coach_id is not null and owner_id = coach_id
     and coach_id <> student_id)
  )
);

create index if not exists idx_training_plans_coach
  on public.training_plans (coach_id, block_end);
create index if not exists idx_training_plans_student
  on public.training_plans (student_id, block_end);
create index if not exists idx_training_plans_owner
  on public.training_plans (owner_id, block_end);
create index if not exists idx_workouts_plan
  on public.workouts (plan_id);
create index if not exists idx_sessions_plan
  on public.sessions (plan_id, date desc);

alter table public.training_plans enable row level security;

-- Leitura: dono, coach do plano, aluno do plano e administrador.
drop policy if exists training_plans_select on public.training_plans;
create policy training_plans_select on public.training_plans
  for select to authenticated
  using (
    owner_id = auth.uid()
    or coach_id = auth.uid()
    or student_id = auth.uid()
    or public.is_admin()
  );

-- Criar: plano próprio só para si; plano do coach só para aluno vinculado.
drop policy if exists training_plans_insert on public.training_plans;
create policy training_plans_insert on public.training_plans
  for insert to authenticated
  with check (
    owner_id = auth.uid()
    and (
      (origin = 'proprio' and coach_id is null and student_id = auth.uid())
      or
      (origin = 'coach' and coach_id = auth.uid()
       and public.is_my_student(student_id))
    )
  );

-- Editar/arquivar: só o dono (coach no plano dele, pessoa no próprio).
drop policy if exists training_plans_update on public.training_plans;
create policy training_plans_update on public.training_plans
  for update to authenticated
  using (owner_id = auth.uid())
  with check (
    owner_id = auth.uid()
    and (
      (origin = 'proprio' and coach_id is null and student_id = auth.uid())
      or
      (origin = 'coach' and coach_id = auth.uid()
       and public.is_my_student(student_id))
    )
  );

drop policy if exists training_plans_delete on public.training_plans;
create policy training_plans_delete on public.training_plans
  for delete to authenticated
  using (owner_id = auth.uid());

grant usage on schema public to authenticated;
revoke all on table public.training_plans from public, anon, authenticated;
grant select, insert, update, delete on public.training_plans to authenticated;
