-- Ritmo — migração: progressão por semana + bloco de 4 ou 8 semanas
-- =====================================================================
-- Como usar: no painel do Supabase, abra SQL Editor, cole este arquivo
-- inteiro e clique em Run (se aparecer o aviso amarelo, Run query).
-- Rode UMA vez, antes de subir a atualização do app no GitHub.
-- É idempotente: rodar de novo não quebra nem apaga dados.
-- Pressupõe as migrações anteriores já rodadas.
--
-- O que entra:
--   workouts.block_weeks    tamanho do bloco do treino: 4 (padrão em
--                           treino novo) ou 8. Treino antigo entra
--                           como 8, igual ao que já valia.
--   workouts.progression    progressão semana a semana dos exercícios
--                           de força, em JSON: por exercício e semana,
--                           o que muda (Sets, meta, orientação de
--                           carga e RPE esperado da semana). Semana sem ajuste herda a anterior;
--                           o app resolve isso, o banco só guarda.
--   assignments.block_weeks tamanho do bloco do envio ao aluno. A data
--                           de fim já respeita o tamanho; esta coluna
--                           guarda o 4 ou 8 para renovar igual e para
--                           o aluno ver "semana X de Y". Envio antigo
--                           é inferido das datas (até 35 dias = 4).
--   sessions.block_weeks    tamanho do bloco em que a sessão foi feita
--                           (a semana já era guardada em sessions.week).
--
-- Permissões: nenhuma tabela nova, então nenhuma regra nova. As
-- políticas que já existem valem para as colunas novas: coach só mexe
-- nos treinos dele, aluno só lê o treino que foi enviado para ele
-- (com a progressão junto), sessão só do dono e do coach dele.
-- =====================================================================

-- 1. Treino: tamanho do bloco + progressão ------------------------------
alter table public.workouts
  add column if not exists block_weeks int not null default 8;
alter table public.workouts
  add column if not exists progression jsonb not null default '{}'::jsonb;

-- Trava os valores possíveis (4 ou 8), sem quebrar se já existir.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'workouts_block_weeks_check'
      and conrelid = 'public.workouts'::regclass
  ) then
    alter table public.workouts
      add constraint workouts_block_weeks_check check (block_weeks in (4, 8));
  end if;
end $$;

-- 2. Envio ao aluno: tamanho do bloco ------------------------------------
alter table public.assignments
  add column if not exists block_weeks int not null default 8;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'assignments_block_weeks_check'
      and conrelid = 'public.assignments'::regclass
  ) then
    alter table public.assignments
      add constraint assignments_block_weeks_check check (block_weeks in (4, 8));
  end if;
end $$;

-- Envio antigo com bloco curto (4 semanas = 28 dias) marca 4; o resto
-- continua 8, como sempre foi. Rodar de novo não muda envio já marcado.
update public.assignments
   set block_weeks = 4
 where block_weeks = 8
   and block_end - block_start between 20 and 35;

-- 3. Sessão: tamanho do bloco em que foi feita ----------------------------
alter table public.sessions
  add column if not exists block_weeks int;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'sessions_block_weeks_check'
      and conrelid = 'public.sessions'::regclass
  ) then
    alter table public.sessions
      add constraint sessions_block_weeks_check
        check (block_weeks is null or block_weeks in (4, 8));
  end if;
end $$;

-- 4. Permissões (GRANTs), no padrão da migracao-permissoes ---------------
-- Nenhuma tabela nova: os GRANTs de workouts, assignments e sessions
-- já cobrem as colunas novas. Reafirmados aqui só por garantia, sem
-- abrir nada para anon/public.
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.workouts to authenticated;
grant select, insert, update on public.assignments to authenticated;
grant select, insert on public.sessions to authenticated;
