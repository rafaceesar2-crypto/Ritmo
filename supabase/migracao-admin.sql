-- Ritmo — migração: perfil administrador
-- =====================================================================
-- COMO USAR (você já rodou o schema.sql e a migracao-ajustes.sql):
--   1. No painel do Supabase, abra SQL Editor → + New.
--   2. Cole este arquivo inteiro e clique em Run. Tem que dar "Success".
--      Pode rodar de novo sem quebrar nada (é idempotente).
--   3. Para virar administrador: no fim deste arquivo há um comando
--      comentado. Troque 'SEU-EMAIL-AQUI' pelo e-mail da SUA conta no
--      Ritmo, tire os dois tracinhos "--" do começo da linha, cole só
--      esse comando numa folha nova do SQL Editor e clique em Run.
--      Depois saia e entre de novo no Ritmo: a aba Admin aparece.
--
-- Modelo: administrador é uma marca (is_admin) por cima do perfil
-- normal. A pessoa continua coach ou aluno no dia a dia (abas Alunos,
-- enviar treino etc.) e ganha a aba Admin a mais. Ninguém vira admin
-- pelo cadastro nem pelo app: só por este SQL ou por outro admin.
-- =====================================================================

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

-- =====================================================================
-- 6. VIRAR ADMINISTRADOR (faça depois de rodar tudo acima):
--    troque SEU-EMAIL-AQUI pelo e-mail da sua conta no Ritmo, tire os
--    "--" do começo das duas linhas abaixo, cole numa folha nova do
--    SQL Editor e clique em Run. Tem que atualizar 1 linha.
-- =====================================================================
-- update public.profiles set is_admin = true
--  where id = (select id from auth.users where email = 'SEU-EMAIL-AQUI');
