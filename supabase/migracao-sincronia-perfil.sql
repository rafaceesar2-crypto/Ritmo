-- Ritmo — migração: sincronia do perfil e das medidas entre aparelhos
-- =====================================================================
-- Como usar: no painel do Supabase, abra SQL Editor, cole este arquivo
-- inteiro e clique em Run (se aparecer o aviso amarelo, Run query).
-- Rode UMA vez. É idempotente: rodar de novo não quebra nem apaga dados.
--
-- Por quê: perfil (foto, nascimento, peso, altura) preenchido num
-- aparelho não aparecia no outro. Esta migração garante, de uma vez,
-- as colunas, as regras de segurança (RLS) e as permissões (GRANTs)
-- de profiles e measurements, mesmo se alguma migração anterior tiver
-- rodado pela metade. Depois de rodar, abra o Ritmo no aparelho onde
-- os dados estão preenchidos: o app sobe o que falta para a conta
-- sozinho, e aí aparece nos outros aparelhos.
-- =====================================================================

-- 1. Colunas do perfil (se alguma faltar) ------------------------------
alter table public.profiles
  add column if not exists birth_date date;
alter table public.profiles
  add column if not exists weight_kg numeric;
alter table public.profiles
  add column if not exists height_cm numeric;
alter table public.profiles
  add column if not exists photo text;

-- 2. Tabela de medidas (se faltar) --------------------------------------
create table if not exists public.measurements (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (id) on delete cascade,
  date          date not null default current_date,
  waist         numeric,
  hip           numeric,
  chest         numeric,
  shoulders     numeric,
  arm_right     numeric,
  arm_left      numeric,
  forearm_right numeric,
  forearm_left  numeric,
  thigh_right   numeric,
  thigh_left    numeric,
  calf_right    numeric,
  calf_left     numeric,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.measurements enable row level security;

-- 3. Regras de segurança (RLS) ------------------------------------------
-- profiles: a própria pessoa lê e atualiza o seu perfil; coach/aluno
-- vinculados e o admin leem.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_my_student(id) or public.is_my_coach(id)
         or public.is_admin());

drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert to authenticated
  with check (id = auth.uid());

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- measurements: dono gerencia as suas; coach vinculado e admin leem.
drop policy if exists measurements_own_all on public.measurements;
create policy measurements_own_all on public.measurements for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists measurements_coach_select on public.measurements;
create policy measurements_coach_select on public.measurements for select to authenticated
  using (public.is_my_student(user_id));

drop policy if exists measurements_admin_select on public.measurements;
create policy measurements_admin_select on public.measurements for select to authenticated
  using (public.is_admin());

-- 4. Permissões (GRANTs) -------------------------------------------------
grant usage on schema public to authenticated;
grant select, insert, update on public.profiles to authenticated;
revoke all on table public.measurements from public, anon;
grant select, insert, update, delete on public.measurements to authenticated;
