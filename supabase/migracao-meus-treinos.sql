-- Ritmo — migração: Meus treinos (planejamento pessoal)
-- =====================================================================
-- Como usar: no painel do Supabase, abra SQL Editor, cole este arquivo
-- inteiro e clique em Run (se aparecer o aviso amarelo, Run query).
-- Rode UMA vez, antes de subir a atualização do app no GitHub.
-- É idempotente: rodar de novo não quebra nem apaga dados.
-- Pressupõe as migrações anteriores já rodadas (em especial a de
-- recursão, que cria is_my_workout e is_workout_assigned_to_me).
--
-- O que entra:
--   my_workouts  a seleção pessoal de cada pessoa ("Meus treinos"):
--                quais treinos ficam na tela inicial dela e em que
--                ordem. Vale para coach, administrador e aluno.
--
-- Como funciona:
--   * included = true   o treino está nos Meus treinos, na posição
--                       indicada (0, 1, 2...).
--   * included = false  a pessoa tirou o treino dos Meus treinos.
--                       A linha fica guardada de propósito: o treino
--                       que o coach enviou NÃO volta sozinho para a
--                       tela inicial no próximo login. Para voltar,
--                       é só incluir de novo em Treinos.
--   * Treino recebido do coach entra automaticamente nos Meus
--     treinos do aluno (o app cria a linha ao abrir); treino próprio
--     entra quando a pessoa toca em "Incluir nos meus treinos".
--   * Tirar da seleção não apaga o treino: ele continua na biblioteca
--     do coach ou na lista do aluno. Excluir o treino de verdade
--     apaga a linha da seleção junto (cascade).
--
-- Permissões (RLS):
--   * Cada pessoa só vê e mexe na própria seleção.
--   * Só dá para incluir treino próprio ou treino enviado para você
--     pelo seu coach — ninguém monta a tela inicial com treino
--     alheio nem enxerga a seleção de outra pessoa.
-- =====================================================================

-- 1. Seleção pessoal ----------------------------------------------------
create table if not exists public.my_workouts (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  workout_id uuid not null references public.workouts (id) on delete cascade,
  position   int  not null default 0,
  included   boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, workout_id)
);

create index if not exists idx_my_workouts_user
  on public.my_workouts (user_id, position);

alter table public.my_workouts enable row level security;

-- Dono gerencia só a própria seleção, e só com treino próprio ou
-- enviado para ele. is_my_workout / is_workout_assigned_to_me são
-- security definer (migração de recursão), então a regra não consulta
-- workouts "por dentro" das políticas de workouts.
drop policy if exists my_workouts_own_all on public.my_workouts;
create policy my_workouts_own_all on public.my_workouts
  for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and (public.is_my_workout(workout_id)
         or public.is_workout_assigned_to_me(workout_id))
  );

-- 2. Permissões (GRANTs), no padrão da migracao-permissoes -------------
grant usage on schema public to authenticated;

revoke all on table public.my_workouts from public, anon, authenticated;
-- my_workouts: cada pessoa lê/grava a própria seleção (RLS decide).
grant select, insert, update, delete on public.my_workouts to authenticated;
