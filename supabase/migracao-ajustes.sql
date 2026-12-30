-- Ritmo — migração dos ajustes (bloco de 8 semanas + comentários/observações)
-- =====================================================================
-- Para quem JÁ rodou o schema.sql uma vez: abra o SQL Editor do Supabase,
-- cole este arquivo inteiro e clique em Run. É uma vez só, mas pode rodar
-- de novo sem quebrar nada (tudo é "se não existir" / políticas recriadas).
--
-- O que entra:
--   1. assignments ganha block_start/block_end: o treino enviado pelo coach
--      vale por um bloco padrão de 8 semanas. Envios que já existiam ganham
--      início na data do envio e fim 55 dias depois.
--   2. Tabela comments: comentários do coach para o aluno e observações do
--      aluno para o coach (opcionalmente ligadas a um treino/exercício),
--      com marca de lido. RLS: só os dois lados da conversa enxergam.
-- =====================================================================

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
