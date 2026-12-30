-- Ritmo — migração: biblioteca de treinos do coach/admin
-- =====================================================================
-- Como usar: no painel do Supabase, abra SQL Editor, cole este arquivo
-- inteiro e clique em Run (se aparecer o aviso amarelo, Run query).
-- Rode UMA vez, antes de subir a atualização do app no GitHub.
-- É idempotente: rodar de novo não quebra nem apaga dados.
-- Pressupõe as migrações anteriores já rodadas (em especial a do
-- administrador, que cria profiles.is_admin).
--
-- O que entra:
--   workout_folders   pastas da biblioteca, uma lista por coach/admin
--   workouts.folder_id pasta do treino (excluir a pasta solta o treino,
--                      não apaga: ele volta para "Sem pasta")
--   workouts.tags     etiquetas livres do treino (ex.: pernas, hyrox)
--
-- Permissões (decisão de produto):
--   * Biblioteca é ferramenta do coach e do administrador. Aluno cria
--     treino simples, sem pastas/etiquetas, e o banco barra aluno
--     criando pasta mesmo se tentar por fora do app.
--   * Cada coach só vê as próprias pastas e etiquetas; o admin vê as
--     dele. Ninguém enxerga a biblioteca de outro coach.
--   * Os treinos padrão da planilha M10 são treinos comuns da conta do
--     admin (criados pelo botão na aba Admin): só ele vê, e outro
--     coach/aluno só recebe se o admin enviar para um aluno vinculado.
-- =====================================================================

-- 1. Pastas da biblioteca ----------------------------------------------
create table if not exists public.workout_folders (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles (id) on delete cascade,
  name       text not null check (char_length(trim(name)) > 0),
  created_at timestamptz not null default now()
);

-- Uma pasta de cada nome por dono (sem diferenciar maiúsculas).
create unique index if not exists idx_workout_folders_owner_name
  on public.workout_folders (owner_id, lower(name));
create index if not exists idx_workout_folders_owner
  on public.workout_folders (owner_id);

-- 2. Quem pode ter biblioteca: coach ou administrador ------------------
-- security definer para a regra não consultar profiles "por dentro"
-- das políticas de profiles (evita recursão entre regras).
create or replace function public.is_coach_or_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and (role = 'coach' or is_admin)
  );
$$;

-- A pasta é minha? (para o treino só entrar em pasta do próprio dono)
create or replace function public.is_my_folder(p_folder uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.workout_folders
    where id = p_folder and owner_id = auth.uid()
  );
$$;

revoke all on function public.is_coach_or_admin() from public, anon;
grant execute on function public.is_coach_or_admin() to authenticated;
revoke all on function public.is_my_folder(uuid) from public, anon;
grant execute on function public.is_my_folder(uuid) to authenticated;

alter table public.workout_folders enable row level security;

-- Dono (coach ou admin) gerencia só as próprias pastas. Sem leitura
-- geral do admin aqui de propósito: a biblioteca de cada coach é dele.
drop policy if exists workout_folders_own_all on public.workout_folders;
create policy workout_folders_own_all on public.workout_folders
  for all to authenticated
  using (owner_id = auth.uid() and public.is_coach_or_admin())
  with check (owner_id = auth.uid() and public.is_coach_or_admin());

-- 3. Pasta e etiquetas no treino ----------------------------------------
alter table public.workouts
  add column if not exists folder_id uuid
    references public.workout_folders (id) on delete set null;
alter table public.workouts
  add column if not exists tags text[] not null default '{}';

create index if not exists idx_workouts_folder on public.workouts (folder_id);
create index if not exists idx_workouts_tags on public.workouts using gin (tags);

-- Treino só entra em pasta do próprio dono. As demais regras de
-- workouts continuam: dono gerencia os dele, aluno lê os enviados
-- para ele, admin lê tudo para a visão geral.
drop policy if exists workouts_coach_all on public.workouts;
create policy workouts_coach_all on public.workouts for all to authenticated
  using (coach_id = auth.uid())
  with check (
    coach_id = auth.uid()
    and (folder_id is null or public.is_my_folder(folder_id))
  );

-- 4. Permissões (GRANTs), no padrão da migracao-permissoes -------------
grant usage on schema public to authenticated;

revoke all on table public.workout_folders from public, anon, authenticated;
-- workout_folders: dono cria/renomeia/exclui as suas (RLS decide).
grant select, insert, update, delete on public.workout_folders to authenticated;
