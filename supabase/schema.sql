-- Ritmo — banco de dados (Supabase / PostgreSQL)
-- =====================================================================
-- Como usar: no painel do Supabase, abra SQL Editor, cole este arquivo
-- inteiro e clique em Run. Pode rodar de novo sem duplicar nada
-- (as tabelas são criadas só se não existirem; as políticas são recriadas).
--
-- Modelo:
--   profiles       quem é a pessoa: nome, perfil (coach ou aluno) e,
--                  para o coach, o código de convite de 6 caracteres.
--   coach_students vínculo coach <-> aluno (criado pelo código de convite).
--   workouts       treinos criados por um coach.
--   assignments    treino enviado para um aluno, com bloco de 8 semanas
--                  (block_start/block_end) e aviso de vencimento.
--   comments       comentários do coach e observações do aluno.
--   sessions       treinos registrados (série a série) por cada pessoa.
--   feedback       opiniões enviadas pela tela de Ajustes.
--
-- Segurança (RLS): aluno só vê os próprios dados e os treinos enviados
-- a ele; coach só vê os alunos vinculados a ele, os treinos que criou
-- e as sessões desses alunos. Ninguém lê dados de terceiros.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  name        text not null,
  role        text not null check (role in ('coach', 'aluno')),
  invite_code text unique,
  created_at  timestamptz not null default now()
);

create table if not exists public.coach_students (
  coach_id   uuid not null references public.profiles (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (coach_id, student_id),
  check (coach_id <> student_id)
);

create table if not exists public.workouts (
  id         uuid primary key default gen_random_uuid(),
  coach_id   uuid not null references public.profiles (id) on delete cascade,
  name       text not null,
  effort     text not null check (effort in ('leve', 'moderado', 'puxado', 'limite')),
  items      jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.assignments (
  id          uuid primary key default gen_random_uuid(),
  workout_id  uuid not null references public.workouts (id) on delete cascade,
  student_id  uuid not null references public.profiles (id) on delete cascade,
  assigned_by uuid not null references public.profiles (id) on delete cascade,
  block_start date not null default current_date,
  block_end   date not null default (current_date + 55),
  created_at  timestamptz not null default now(),
  unique (workout_id, student_id)
);

create table if not exists public.sessions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  workout_id      uuid references public.workouts (id) on delete set null,
  workout_name    text not null,
  date            date not null,
  week            int,
  effort_done     int,
  effort_expected jsonb,
  sets            jsonb not null default '[]'::jsonb,
  note            text,
  created_at      timestamptz not null default now()
);

create table if not exists public.feedback (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references public.profiles (id) on delete set null,
  stars      int not null check (stars between 1 and 5),
  text       text not null,
  created_at timestamptz not null default now()
);

-- Se você rodou a versão antiga (fase de teste), completa as colunas novas.
alter table public.sessions add column if not exists user_id uuid references public.profiles (id) on delete cascade;
alter table public.sessions add column if not exists workout_id uuid references public.workouts (id) on delete set null;
alter table public.sessions add column if not exists effort_expected jsonb;
alter table public.feedback add column if not exists user_id uuid references public.profiles (id) on delete set null;

create index if not exists idx_coach_students_student on public.coach_students (student_id);
create index if not exists idx_workouts_coach         on public.workouts (coach_id);
create index if not exists idx_assignments_student    on public.assignments (student_id);
create index if not exists idx_sessions_user_date     on public.sessions (user_id, date desc);

-- ---------------------------------------------------------------------
-- Funções auxiliares (security definer para evitar recursão nas políticas)
-- ---------------------------------------------------------------------
create or replace function public.is_my_student(p_student uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.coach_students
    where coach_id = auth.uid() and student_id = p_student
  );
$$;

create or replace function public.is_my_coach(p_coach uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.coach_students
    where student_id = auth.uid() and coach_id = p_coach
  );
$$;

-- Vínculo pelo código de convite: o aluno digita o código do coach e
-- fica vinculado. Roda como definer para o aluno não precisar enxergar
-- a tabela de perfis inteira. Retorna o nome do coach.
create or replace function public.link_to_coach(p_code text)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_coach public.profiles%rowtype;
  v_me    public.profiles%rowtype;
begin
  select * into v_me from public.profiles where id = auth.uid();
  if not found then
    raise exception 'Complete seu cadastro antes de vincular.';
  end if;
  if v_me.role <> 'aluno' then
    raise exception 'Só perfil de aluno pode se vincular a um coach.';
  end if;
  select * into v_coach from public.profiles
   where role = 'coach' and invite_code = upper(trim(p_code));
  if not found then
    raise exception 'Código não encontrado. Confira com seu coach.';
  end if;
  insert into public.coach_students (coach_id, student_id)
  values (v_coach.id, auth.uid())
  on conflict do nothing;
  return v_coach.name;
end;
$$;

revoke all on function public.link_to_coach(text) from public;
grant execute on function public.link_to_coach(text) to authenticated;
revoke all on function public.is_my_student(uuid) from public;
grant execute on function public.is_my_student(uuid) to authenticated;
revoke all on function public.is_my_coach(uuid) from public;
grant execute on function public.is_my_coach(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.profiles       enable row level security;
alter table public.coach_students enable row level security;
alter table public.workouts       enable row level security;
alter table public.assignments    enable row level security;
alter table public.sessions       enable row level security;
alter table public.feedback       enable row level security;

-- Remove políticas antigas da fase de teste, se existirem.
drop policy if exists "teste: enviar sessoes" on public.sessions;
drop policy if exists "teste: enviar opinioes" on public.feedback;

-- profiles: vejo o meu; coach vê o perfil dos alunos vinculados;
-- aluno vê o perfil do coach vinculado. Cadastro/edição só do próprio.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_my_student(id) or public.is_my_coach(id));

drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert to authenticated
  with check (id = auth.uid());

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- coach_students: cada lado vê os próprios vínculos; desfazer vínculo
-- pode ser feito por qualquer um dos dois. Criar vínculo é só pela
-- função link_to_coach (código de convite), por isso não há insert aqui.
drop policy if exists coach_students_select on public.coach_students;
create policy coach_students_select on public.coach_students for select to authenticated
  using (coach_id = auth.uid() or student_id = auth.uid());

drop policy if exists coach_students_delete on public.coach_students;
create policy coach_students_delete on public.coach_students for delete to authenticated
  using (coach_id = auth.uid() or student_id = auth.uid());

-- workouts: coach gerencia os treinos que criou; aluno lê os treinos
-- que foram enviados para ele.
drop policy if exists workouts_coach_all on public.workouts;
create policy workouts_coach_all on public.workouts for all to authenticated
  using (coach_id = auth.uid()) with check (coach_id = auth.uid());

drop policy if exists workouts_student_select on public.workouts;
create policy workouts_student_select on public.workouts for select to authenticated
  using (exists (
    select 1 from public.assignments a
    where a.workout_id = workouts.id and a.student_id = auth.uid()
  ));

-- assignments: coach envia/retira treinos dos alunos vinculados a ele;
-- aluno vê os envios feitos para ele.
drop policy if exists assignments_coach_all on public.assignments;
create policy assignments_coach_all on public.assignments for all to authenticated
  using (assigned_by = auth.uid())
  with check (
    assigned_by = auth.uid()
    and public.is_my_student(student_id)
    and exists (select 1 from public.workouts w
                where w.id = workout_id and w.coach_id = auth.uid())
  );

drop policy if exists assignments_student_select on public.assignments;
create policy assignments_student_select on public.assignments for select to authenticated
  using (student_id = auth.uid());

-- sessions: cada pessoa gerencia as próprias; coach lê as sessões dos
-- alunos vinculados a ele (para acompanhar se treinou).
drop policy if exists sessions_own_all on public.sessions;
create policy sessions_own_all on public.sessions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists sessions_coach_select on public.sessions;
create policy sessions_coach_select on public.sessions for select to authenticated
  using (public.is_my_student(user_id));

-- feedback: pessoa logada envia e vê as próprias opiniões.
drop policy if exists feedback_insert on public.feedback;
create policy feedback_insert on public.feedback for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists feedback_select on public.feedback;
create policy feedback_select on public.feedback for select to authenticated
  using (user_id = auth.uid());

-- ---------------------------------------------------------------------
-- Ajustes: bloco de 8 semanas + comentários/observações
-- (quem já tinha rodado a versão anterior pode rodar só o arquivo
--  supabase/migracao-ajustes.sql; aqui vai o mesmo conteúdo.)
-- ---------------------------------------------------------------------
-- 1. Bloco de 8 semanas nos envios ------------------------------------
alter table public.assignments
  add column if not exists block_start date not null default current_date;
alter table public.assignments
  add column if not exists block_end date not null default (current_date + 55);

-- Envios antigos: bloco começa no dia em que foram enviados.
update public.assignments
   set block_start = created_at::date,
       block_end   = created_at::date + 55
 where block_start = current_date
   and created_at::date <> current_date;

create index if not exists idx_assignments_block_end
  on public.assignments (assigned_by, block_end);

-- 2. Comentários do coach e observações do aluno -----------------------
create table if not exists public.comments (
  id            uuid primary key default gen_random_uuid(),
  coach_id      uuid not null references public.profiles (id) on delete cascade,
  student_id    uuid not null references public.profiles (id) on delete cascade,
  author_id     uuid not null references public.profiles (id) on delete cascade,
  author_role   text not null check (author_role in ('coach', 'aluno')),
  workout_id    uuid references public.workouts (id) on delete set null,
  workout_name  text,
  exercise_id   text,
  exercise_name text,
  text          text not null check (char_length(trim(text)) > 0),
  read_at       timestamptz,
  created_at    timestamptz not null default now(),
  check (coach_id <> student_id),
  check ((author_role = 'coach' and author_id = coach_id)
      or (author_role = 'aluno' and author_id = student_id))
);

create index if not exists idx_comments_pair
  on public.comments (coach_id, student_id, created_at desc);
create index if not exists idx_comments_student
  on public.comments (student_id, created_at desc);

alter table public.comments enable row level security;

-- Só os dois lados da conversa leem.
drop policy if exists comments_select on public.comments;
create policy comments_select on public.comments for select to authenticated
  using (coach_id = auth.uid() or student_id = auth.uid());

-- Escrever: coach comenta para aluno vinculado; aluno observa para o
-- coach vinculado. Autor é sempre quem está logado.
drop policy if exists comments_insert on public.comments;
create policy comments_insert on public.comments for insert to authenticated
  with check (
    author_id = auth.uid()
    and (
      (author_role = 'coach' and coach_id = auth.uid()
        and public.is_my_student(student_id))
      or
      (author_role = 'aluno' and student_id = auth.uid()
        and public.is_my_coach(coach_id))
    )
  );

-- Quem recebeu pode marcar como lido (não edita o texto do outro).
drop policy if exists comments_mark_read on public.comments;
create policy comments_mark_read on public.comments for update to authenticated
  using ((coach_id = auth.uid() or student_id = auth.uid()) and author_id <> auth.uid())
  with check ((coach_id = auth.uid() or student_id = auth.uid()) and author_id <> auth.uid());

-- Autor apaga a própria mensagem.
drop policy if exists comments_delete_own on public.comments;
create policy comments_delete_own on public.comments for delete to authenticated
  using (author_id = auth.uid());
