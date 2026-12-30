-- Ritmo — correção: recursão infinita nas políticas (RLS)
-- =====================================================================
-- Como usar: no painel do Supabase, abra SQL Editor, cole este arquivo
-- inteiro e clique em Run. Uma vez basta; rodar de novo não quebra
-- nada (funções e políticas são recriadas do mesmo jeito). Se aparecer
-- o aviso amarelo de operações destrutivas, clique em Run query: aqui
-- só recriamos regras de segurança, nenhum dado é apagado.
--
-- O erro que isto corrige, ao enviar treino para o aluno:
--   infinite recursion detected in policy for relation "assignments"
--
-- A causa: duas regras se chamavam em círculo.
--   * assignments_coach_all (enviar treino) conferia direto na tabela
--     workouts se o treino era do coach;
--   * workouts_student_select (aluno lê o treino recebido) conferia
--     direto na tabela assignments se o treino foi enviado a ele.
-- Ao inserir em assignments, o banco avaliava a regra de workouts,
-- que avaliava a regra de assignments, que avaliava a de workouts...
--
-- A correção: as duas conferências viram funções "security definer"
-- (mesmo padrão de is_my_student / is_my_coach / is_admin), que leem
-- a outra tabela sem passar pelas políticas dela. O círculo quebra e
-- a segurança fica a mesma: aluno só lê treino enviado a ele; coach
-- só envia treino dele para aluno vinculado a ele.
--
-- Auditoria das demais políticas (profiles, coach_students, sessions,
-- comments, feedback, removed_users): nenhuma consulta outra tabela
-- direto; todas usam só auth.uid() ou funções security definer
-- (is_my_student, is_my_coach, is_admin). Por isso só as duas regras
-- abaixo precisavam mudar.
-- =====================================================================

-- 1. Funções auxiliares (security definer: sem recursão) --------------

-- O treino foi enviado para mim? (aluno lendo o treino recebido)
create or replace function public.is_workout_assigned_to_me(p_workout uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.assignments
    where workout_id = p_workout and student_id = auth.uid()
  );
$$;

-- O treino é meu? (coach enviando um treino que ele criou)
create or replace function public.is_my_workout(p_workout uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.workouts
    where id = p_workout and coach_id = auth.uid()
  );
$$;

-- Só quem está logado executa (as políticas rodam como authenticated).
revoke all on function public.is_workout_assigned_to_me(uuid) from public, anon;
grant execute on function public.is_workout_assigned_to_me(uuid) to authenticated;
revoke all on function public.is_my_workout(uuid) from public, anon;
grant execute on function public.is_my_workout(uuid) to authenticated;

-- 2. Políticas recriadas sem consultar a outra tabela direto ---------

-- workouts: aluno lê os treinos que foram enviados para ele.
drop policy if exists workouts_student_select on public.workouts;
create policy workouts_student_select on public.workouts for select to authenticated
  using (public.is_workout_assigned_to_me(id));

-- assignments: coach envia/retira treinos dos alunos vinculados a ele,
-- e só treinos que ele mesmo criou; aluno vê os envios feitos para ele.
drop policy if exists assignments_coach_all on public.assignments;
create policy assignments_coach_all on public.assignments for all to authenticated
  using (assigned_by = auth.uid())
  with check (
    assigned_by = auth.uid()
    and public.is_my_student(student_id)
    and public.is_my_workout(workout_id)
  );

drop policy if exists assignments_student_select on public.assignments;
create policy assignments_student_select on public.assignments for select to authenticated
  using (student_id = auth.uid());
