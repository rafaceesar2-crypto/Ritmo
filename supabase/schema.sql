-- Ritmo — banco de dados (Supabase / PostgreSQL)
-- =====================================================================
-- Como usar: no painel do Supabase, abra SQL Editor, cole este arquivo
-- inteiro e clique em Run. Pode rodar de novo sem duplicar nada
-- (as tabelas são criadas só se não existirem; as políticas são recriadas).
--
-- Modelo:
--   profiles       quem é a pessoa: nome, perfil (coach ou aluno), para
--                  o coach o código de convite de 6 caracteres, e a
--                  marca is_admin do administrador (só via SQL).
--   coach_students vínculo coach <-> aluno (criado pelo código de convite).
--   workouts       treinos criados por um coach.
--   assignments    treino enviado para um aluno, com bloco de 8 semanas
--                  (block_start/block_end) e aviso de vencimento.
--   comments       comentários do coach e observações do aluno.
--   sessions       treinos registrados (série a série) por cada pessoa.
--   feedback       opiniões enviadas pela tela de Ajustes.
--   measurements   avaliações de medidas em cm, por data.
--   workout_folders pastas da biblioteca do coach/admin; workouts
--                  também guarda folder_id e tags (etiquetas).
--   workouts também guarda tipo (forca/condicionamento) e os blocos
--   Aquecimento/Condicionamento/Acessórios; profiles guarda foto,
--   nascimento, peso e altura da aba Perfil.
--
-- Segurança (RLS): aluno só vê os próprios dados e os treinos enviados
-- a ele; coach só vê os alunos vinculados a ele, os treinos que criou
-- e as sessões desses alunos. O administrador (is_admin) lê tudo para
-- a visão geral e gerencia contas pelas funções admin_*; ninguém vira
-- admin pelo cadastro, só pelo comando no fim deste arquivo.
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

-- O treino foi enviado para mim? / O treino é meu? Estas duas também
-- são security definer de propósito: se as políticas de workouts e de
-- assignments consultassem a outra tabela direto, uma chamaria a outra
-- em círculo ("infinite recursion detected in policy for relation
-- assignments" ao enviar treino). Quem já rodou a versão anterior pode
-- rodar só supabase/migracao-recursao.sql.
create or replace function public.is_workout_assigned_to_me(p_workout uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.assignments
    where workout_id = p_workout and student_id = auth.uid()
  );
$$;

create or replace function public.is_my_workout(p_workout uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.workouts
    where id = p_workout and coach_id = auth.uid()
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
revoke all on function public.is_workout_assigned_to_me(uuid) from public;
grant execute on function public.is_workout_assigned_to_me(uuid) to authenticated;
revoke all on function public.is_my_workout(uuid) from public;
grant execute on function public.is_my_workout(uuid) to authenticated;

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
  using (public.is_workout_assigned_to_me(id));

-- assignments: coach envia/retira treinos dos alunos vinculados a ele;
-- aluno vê os envios feitos para ele.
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

-- ---------------------------------------------------------------------
-- Administrador: marca is_admin, leitura geral e gestão de contas
-- (quem já tinha rodado as versões anteriores pode rodar só o arquivo
--  supabase/migracao-admin.sql; aqui vai o mesmo conteúdo.)
-- ---------------------------------------------------------------------
-- 1. Marca de administrador -------------------------------------------
alter table public.profiles
  add column if not exists is_admin boolean not null default false;

-- Contas removidas pelo admin: o perfil some do app e a pessoa não
-- consegue recriar o perfil ao entrar de novo (a conta de login em si
-- continua existindo no Supabase; para apagar de vez, use o painel em
-- Authentication → Users). O admin pode desfazer a remoção no app.
create table if not exists public.removed_users (
  user_id    uuid primary key,
  removed_by uuid references public.profiles (id) on delete set null,
  removed_at timestamptz not null default now()
);
alter table public.removed_users enable row level security;

-- 2. Função is_admin (security definer: sem recursão nas políticas) ---
create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select is_admin from public.profiles where id = auth.uid()), false);
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

-- 3. Trava: ninguém se promove sozinho --------------------------------
-- Usuário comum não consegue mudar o próprio is_admin, role nem código
-- de convite direto pela API; só admin (pelas funções abaixo) ou o SQL
-- Editor (auth.uid() nulo) mexem nisso. Também barra recriar perfil de
-- conta removida pelo admin.
create or replace function public.guard_profile_privileges()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if exists (select 1 from public.removed_users where user_id = new.id) then
      raise exception 'Esta conta foi removida do Ritmo pelo administrador.';
    end if;
    new.is_admin := false;
  else
    new.is_admin    := old.is_admin;
    new.role        := old.role;
    new.invite_code := old.invite_code;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_profile_privileges on public.profiles;
create trigger guard_profile_privileges
  before insert or update on public.profiles
  for each row execute function public.guard_profile_privileges();

-- 4. Admin enxerga tudo (só leitura; gestão é pelas funções abaixo) ---
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_my_student(id) or public.is_my_coach(id)
         or public.is_admin());

drop policy if exists coach_students_select on public.coach_students;
create policy coach_students_select on public.coach_students for select to authenticated
  using (coach_id = auth.uid() or student_id = auth.uid() or public.is_admin());

drop policy if exists workouts_admin_select on public.workouts;
create policy workouts_admin_select on public.workouts for select to authenticated
  using (public.is_admin());

drop policy if exists assignments_admin_select on public.assignments;
create policy assignments_admin_select on public.assignments for select to authenticated
  using (public.is_admin());

drop policy if exists sessions_admin_select on public.sessions;
create policy sessions_admin_select on public.sessions for select to authenticated
  using (public.is_admin());

drop policy if exists comments_select on public.comments;
create policy comments_select on public.comments for select to authenticated
  using (coach_id = auth.uid() or student_id = auth.uid() or public.is_admin());

drop policy if exists feedback_select on public.feedback;
create policy feedback_select on public.feedback for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists removed_users_admin on public.removed_users;
create policy removed_users_admin on public.removed_users for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- 5. Ações de gestão (só admin; conferidas aqui no banco) -------------

-- Trocar perfil coach <-> aluno. Virar coach gera código de convite.
create or replace function public.admin_set_role(p_user uuid, p_role text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_code text;
  v_try  int := 0;
begin
  if not public.is_admin() then
    raise exception 'Só o administrador pode fazer isso.';
  end if;
  if p_role not in ('coach', 'aluno') then
    raise exception 'Perfil inválido.';
  end if;
  if p_role = 'coach' then
    select invite_code into v_code from public.profiles where id = p_user;
    while v_code is null and v_try < 20 loop
      v_try := v_try + 1;
      v_code := (
        select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
                                 1 + floor(random() * 32)::int, 1), '')
        from generate_series(1, 6));
      if exists (select 1 from public.profiles where invite_code = v_code) then
        v_code := null;
      end if;
    end loop;
    update public.profiles set role = 'coach', invite_code = v_code where id = p_user;
  else
    update public.profiles set role = 'aluno' where id = p_user;
  end if;
  if not found then
    raise exception 'Usuário não encontrado.';
  end if;
end;
$$;

-- Dar ou tirar o administrador. Não dá para tirar o próprio nem
-- deixar o Ritmo sem nenhum admin.
create or replace function public.admin_set_admin(p_user uuid, p_admin boolean)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Só o administrador pode fazer isso.';
  end if;
  if not p_admin then
    if p_user = auth.uid() then
      raise exception 'Você não pode tirar o seu próprio administrador.';
    end if;
    if (select count(*) from public.profiles where is_admin) <= 1 then
      raise exception 'O Ritmo precisa de pelo menos um administrador.';
    end if;
  end if;
  update public.profiles set is_admin = p_admin where id = p_user;
  if not found then
    raise exception 'Usuário não encontrado.';
  end if;
end;
$$;

-- Remover a pessoa do app: apaga o perfil e, em cascata, vínculos,
-- treinos criados, envios, sessões e comentários dela. A conta de
-- login continua no Supabase (apagar de vez é no painel, em
-- Authentication → Users), mas ela não recria o perfil ao entrar.
create or replace function public.admin_remove_user(p_user uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Só o administrador pode fazer isso.';
  end if;
  if p_user = auth.uid() then
    raise exception 'Você não pode remover a sua própria conta.';
  end if;
  if (select is_admin from public.profiles where id = p_user)
     and (select count(*) from public.profiles where is_admin) <= 1 then
    raise exception 'O Ritmo precisa de pelo menos um administrador.';
  end if;
  insert into public.removed_users (user_id, removed_by)
  values (p_user, auth.uid()) on conflict do nothing;
  delete from public.profiles where id = p_user;
  if not found then
    raise exception 'Usuário não encontrado.';
  end if;
end;
$$;

-- Desfazer a remoção: a pessoa volta a conseguir entrar e o perfil é
-- recriado no próximo login (os dados antigos não voltam).
create or replace function public.admin_restore_user(p_user uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Só o administrador pode fazer isso.';
  end if;
  delete from public.removed_users where user_id = p_user;
end;
$$;

revoke all on function public.admin_set_role(uuid, text) from public;
grant execute on function public.admin_set_role(uuid, text) to authenticated;
revoke all on function public.admin_set_admin(uuid, boolean) from public;
grant execute on function public.admin_set_admin(uuid, boolean) to authenticated;
revoke all on function public.admin_remove_user(uuid) from public;
grant execute on function public.admin_remove_user(uuid) to authenticated;
revoke all on function public.admin_restore_user(uuid) from public;
grant execute on function public.admin_restore_user(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Permissões de acesso às tabelas (GRANTs)
-- (quem já tinha rodado as versões anteriores pode rodar só o arquivo
--  supabase/migracao-permissoes.sql; aqui vai o mesmo conteúdo.)
--
-- Sem isto, se o projeto Supabase foi criado com "Grant API access to
-- new tables automatically" desmarcado, o app recebe "permission
-- denied for table profiles" ao entrar: o banco nega antes mesmo de
-- olhar o RLS. Aqui vai só o mínimo que o app usa, para quem está
-- logado (authenticated); o RLS continua decidindo as linhas. Sem
-- login (anon) não ganha nada: em modo demonstração o app não acessa
-- tabela nenhuma. Não há sequences: os ids são uuid.
-- ---------------------------------------------------------------------
grant usage on schema public to authenticated;

revoke all on table
  public.profiles,
  public.coach_students,
  public.workouts,
  public.assignments,
  public.sessions,
  public.comments,
  public.feedback,
  public.removed_users
from public, anon, authenticated;

-- profiles: ler/criar/editar o próprio perfil (apagar é só via admin_*).
grant select, insert, update on public.profiles to authenticated;
-- coach_students: ver e desfazer vínculos (criar é via link_to_coach).
grant select, delete on public.coach_students to authenticated;
-- workouts: coach gerencia os dele; aluno lê os recebidos.
grant select, insert, update, delete on public.workouts to authenticated;
-- assignments: enviar/reenviar, renovar bloco e ler envios.
grant select, insert, update on public.assignments to authenticated;
-- sessions: registrar treino e ler histórico.
grant select, insert on public.sessions to authenticated;
-- comments: ler, escrever e marcar como lido.
grant select, insert, update on public.comments to authenticated;
-- feedback: enviar opinião (só logado).
grant insert on public.feedback to authenticated;
-- removed_users: admin lê a lista (remover/desfazer é via admin_*).
grant select on public.removed_users to authenticated;

-- Funções do app (RPC) e auxiliares do RLS: só logado executa.
revoke all on function public.link_to_coach(text) from public, anon;
grant execute on function public.link_to_coach(text) to authenticated;
revoke all on function public.is_my_student(uuid) from public, anon;
grant execute on function public.is_my_student(uuid) to authenticated;
revoke all on function public.is_my_coach(uuid) from public, anon;
grant execute on function public.is_my_coach(uuid) to authenticated;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
revoke all on function public.is_workout_assigned_to_me(uuid) from public, anon;
grant execute on function public.is_workout_assigned_to_me(uuid) to authenticated;
revoke all on function public.is_my_workout(uuid) from public, anon;
grant execute on function public.is_my_workout(uuid) to authenticated;
revoke all on function public.admin_set_role(uuid, text) from public, anon;
grant execute on function public.admin_set_role(uuid, text) to authenticated;
revoke all on function public.admin_set_admin(uuid, boolean) from public, anon;
grant execute on function public.admin_set_admin(uuid, boolean) to authenticated;
revoke all on function public.admin_remove_user(uuid) from public, anon;
grant execute on function public.admin_remove_user(uuid) to authenticated;
revoke all on function public.admin_restore_user(uuid) from public, anon;
grant execute on function public.admin_restore_user(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Perfil, medidas, blocos complementares e tipo de treino
-- (quem já tinha rodado as versões anteriores pode rodar só o arquivo
--  supabase/migracao-perfil-blocos.sql; aqui vai o mesmo conteúdo.
--  A foto de perfil é guardada como texto base64 reduzido no aparelho,
--  para não precisar configurar Storage.)
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- Biblioteca de treinos do coach/admin: pastas e etiquetas
-- (quem já tinha rodado as versões anteriores pode rodar só o arquivo
--  supabase/migracao-biblioteca.sql; aqui vai o mesmo conteúdo.
--  Biblioteca é do coach e do administrador; aluno cria treino simples,
--  sem categorizar. Cada um só vê as próprias pastas/etiquetas, e os
--  treinos padrão da planilha M10 são treinos da conta do admin, que
--  só ele vê até enviar para um aluno vinculado.)
-- ---------------------------------------------------------------------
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


-- =====================================================================
-- Notificações no celular (Web Push) — mesmo conteúdo de
-- supabase/migracao-notificacoes.sql; aqui vai junto para instalação nova.
-- O passo opcional do pg_cron (lembrete a cada 15 min) está comentado
-- no fim da migração; descomente lá trocando o segredo.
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
-- Meus treinos (planejamento pessoal) — mesmo conteúdo de
-- supabase/migracao-meus-treinos.sql; aqui vai junto para instalação
-- nova. A seleção pessoal de cada pessoa (quais treinos ficam na tela
-- inicial e em que ordem); included=false guarda a remoção para o
-- treino do coach não voltar sozinho. Cada um só vê a própria seleção
-- e só inclui treino próprio ou enviado para ele.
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



-- =====================================================================
-- Progressão por semana + bloco de 4 ou 8 semanas — mesmo conteúdo de
-- supabase/migracao-progressao.sql; aqui vai junto para instalação
-- nova. Treino antigo entra como bloco de 8; treino novo nasce em 4
-- pelo aplicativo. O RPE por semana viaja dentro da progressão
-- (JSON), sem coluna nova. Nenhuma tabela nova: as políticas existentes valem.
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


-- =====================================================================
-- 6. VIRAR ADMINISTRADOR (faça depois de rodar tudo acima):
--    troque SEU-EMAIL-AQUI pelo e-mail da sua conta no Ritmo, tire os
--    "--" do começo das duas linhas abaixo, cole numa folha nova do
--    SQL Editor e clique em Run. Tem que atualizar 1 linha.
-- =====================================================================
-- update public.profiles set is_admin = true
--  where id = (select id from auth.users where email = 'SEU-EMAIL-AQUI');

-- ---------------------------------------------------------------------
-- Planos/blocos do coach e plano próprio do aluno
-- (quem já tinha rodado as versões anteriores pode rodar só o arquivo
--  supabase/migracao-planos.sql; aqui vai o mesmo conteúdo.)
-- ---------------------------------------------------------------------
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
