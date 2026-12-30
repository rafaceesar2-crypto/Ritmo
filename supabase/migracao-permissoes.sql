-- Ritmo — migração: permissões de acesso às tabelas (GRANTs)
-- =====================================================================
-- Como usar: no painel do Supabase, abra SQL Editor → + New, cole este
-- arquivo inteiro e clique em Run. Pode rodar de novo sem quebrar nada.
-- Rode DEPOIS do schema.sql e das migrações de ajustes e admin (todas
-- as tabelas precisam já existir).
--
-- Por que isto existe: se o projeto Supabase foi criado com a opção
-- "Grant API access to new tables automatically" DESMARCADA, as tabelas
-- nascem sem permissão de acesso para quem usa o app. Aí, ao entrar,
-- aparece o erro "permission denied for table profiles" — o banco nega
-- antes mesmo de olhar as regras de segurança (RLS). Este arquivo
-- concede só as permissões que o app realmente usa; quem pode ver ou
-- mexer em cada linha continua sendo decidido pelo RLS.
--
-- Quem ganha o quê:
--   authenticated (pessoa logada): só as operações que o app faz em
--     cada tabela (detalhe abaixo). O RLS restringe as linhas.
--   anon (sem login): NADA. Sem conta, o Ritmo roda em modo
--     demonstração no aparelho e não acessa tabela nenhuma — nem a de
--     opiniões, que só é enviada com a pessoa logada.
-- Não há sequences para liberar: os ids são uuid gerados no banco.
-- =====================================================================

-- Acesso ao schema para quem está logado.
grant usage on schema public to authenticated;

-- Zera qualquer permissão anterior nestas tabelas para os papéis do
-- app, para o resultado ser exatamente o mínimo abaixo (não mexe no
-- dono das tabelas nem no service_role do painel).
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

-- profiles: ler o próprio perfil (e o de coach/aluno vinculado, via
-- RLS), criar no cadastro e editar o próprio. Apagar perfil é só pela
-- função de administrador, por isso não há delete aqui.
grant select, insert, update on public.profiles to authenticated;

-- coach_students: ver os próprios vínculos e desfazer vínculo. Criar
-- vínculo é só pela função link_to_coach (código de convite).
grant select, delete on public.coach_students to authenticated;

-- workouts: coach cria/edita/apaga os treinos dele; aluno lê os que
-- recebeu. O RLS separa os dois casos.
grant select, insert, update, delete on public.workouts to authenticated;

-- assignments: coach envia (insert/update no reenvio), renova o bloco
-- (update) e lê os envios; aluno lê os envios feitos para ele.
grant select, insert, update on public.assignments to authenticated;

-- sessions: registrar o treino feito e ler o histórico (o próprio e,
-- para o coach, o dos alunos vinculados; admin lê para a visão geral).
grant select, insert on public.sessions to authenticated;

-- comments: ler a conversa, escrever comentário/observação e marcar
-- como lido.
grant select, insert, update on public.comments to authenticated;

-- feedback: enviar opinião pela tela de Ajustes (só logado).
grant insert on public.feedback to authenticated;

-- removed_users: admin lê a lista de contas removidas. Remover e
-- desfazer são pelas funções admin_*, por isso só leitura aqui.
grant select on public.removed_users to authenticated;

-- Funções chamadas pelo app (RPC) e auxiliares usadas nas políticas
-- de RLS: só quem está logado pode executar. As funções admin_* e
-- link_to_coach conferem por dentro quem está chamando.
revoke all on function public.link_to_coach(text) from public, anon;
grant execute on function public.link_to_coach(text) to authenticated;
revoke all on function public.is_my_student(uuid) from public, anon;
grant execute on function public.is_my_student(uuid) to authenticated;
revoke all on function public.is_my_coach(uuid) from public, anon;
grant execute on function public.is_my_coach(uuid) to authenticated;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
revoke all on function public.admin_set_role(uuid, text) from public, anon;
grant execute on function public.admin_set_role(uuid, text) to authenticated;
revoke all on function public.admin_set_admin(uuid, boolean) from public, anon;
grant execute on function public.admin_set_admin(uuid, boolean) to authenticated;
revoke all on function public.admin_remove_user(uuid) from public, anon;
grant execute on function public.admin_remove_user(uuid) to authenticated;
revoke all on function public.admin_restore_user(uuid) from public, anon;
grant execute on function public.admin_restore_user(uuid) to authenticated;
