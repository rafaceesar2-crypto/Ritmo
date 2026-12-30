-- Ritmo — migração: perfil, medidas, blocos complementares e tipo de treino
-- =====================================================================
-- Como usar: no painel do Supabase, abra SQL Editor, cole este arquivo
-- inteiro e clique em Run (se aparecer o aviso amarelo, Run query).
-- Rode UMA vez, antes de subir a atualização do app no GitHub.
-- É idempotente: rodar de novo não quebra nem apaga dados.
--
-- O que entra:
--   workouts.kind            tipo do treino: 'forca' ou 'condicionamento'
--   workouts.warmup          bloco Aquecimento (texto livre)
--   workouts.conditioning    bloco Condicionamento (texto livre)
--   workouts.accessories     bloco Acessórios (texto livre)
--   profiles.birth_date      data de nascimento (idade é calculada no app)
--   profiles.weight_kg       peso atual
--   profiles.height_cm       altura em cm (IMC é calculado no app)
--   profiles.photo           foto de perfil reduzida no aparelho
--                            (JPEG base64, até ~512px; guardada como texto
--                            para não precisar configurar Storage)
--   measurements             avaliações de medidas em cm, por data
--
-- Segurança (RLS): medidas são do dono (cria/edita/exclui as suas);
-- o coach vinculado lê as medidas do aluno; o admin lê tudo. Os dados
-- de perfil seguem a regra que já existia em profiles (próprio, coach
-- vinculado, aluno vinculado e admin leem).
-- =====================================================================

-- 1. Treino: tipo + blocos complementares -----------------------------
alter table public.workouts
  add column if not exists kind text not null default 'forca';
alter table public.workouts
  add column if not exists warmup text;
alter table public.workouts
  add column if not exists conditioning text;
alter table public.workouts
  add column if not exists accessories text;

-- Garante só os dois tipos (treinos antigos já nascem 'forca').
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'workouts_kind_check'
      and conrelid = 'public.workouts'::regclass
  ) then
    alter table public.workouts
      add constraint workouts_kind_check
      check (kind in ('forca', 'condicionamento'));
  end if;
end $$;

-- 2. Perfil da pessoa --------------------------------------------------
alter table public.profiles
  add column if not exists birth_date date;
alter table public.profiles
  add column if not exists weight_kg numeric;
alter table public.profiles
  add column if not exists height_cm numeric;
alter table public.profiles
  add column if not exists photo text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_person_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_person_check check (
        (weight_kg is null or (weight_kg > 0 and weight_kg < 500))
        and (height_cm is null or (height_cm >= 80 and height_cm <= 260))
        and (photo is null or char_length(photo) < 600000)
      );
  end if;
end $$;

-- 3. Medidas corporais (avaliações em cm, sem dobras) ------------------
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

create index if not exists idx_measurements_user_date
  on public.measurements (user_id, date desc);

alter table public.measurements enable row level security;

-- Dono gerencia as próprias avaliações.
drop policy if exists measurements_own_all on public.measurements;
create policy measurements_own_all on public.measurements for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Coach vinculado lê as medidas do aluno (ficha do aluno).
drop policy if exists measurements_coach_select on public.measurements;
create policy measurements_coach_select on public.measurements for select to authenticated
  using (public.is_my_student(user_id));

-- Admin lê tudo.
drop policy if exists measurements_admin_select on public.measurements;
create policy measurements_admin_select on public.measurements for select to authenticated
  using (public.is_admin());

-- 4. Permissões (GRANTs), no padrão da migracao-permissoes -------------
grant usage on schema public to authenticated;

revoke all on table public.measurements from public, anon, authenticated;
-- measurements: dono cria/edita/exclui as suas; coach/admin leem (RLS decide).
grant select, insert, update, delete on public.measurements to authenticated;
