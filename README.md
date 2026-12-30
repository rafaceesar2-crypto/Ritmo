# Ritmo — versão própria (web/PWA)

Registrador de treino simples, feito para qualquer aluno usar sem aprender
nada antes: montar o treino com ajuda, registrar série a série com timer de
descanso automático e ver a evolução (esforço feito × esperado, PRs) sem
planilha.

É um site que se comporta como aplicativo: abre no navegador do celular e
pode ser adicionado à tela inicial (PWA).

## Perfis: coach, aluno e administrador

- **Administrador** — é uma marca por cima do perfil normal: a pessoa
  continua coach ou aluno no dia a dia e ganha a aba **Admin**, com a
  visão geral (quantos coaches, alunos, treinos, sessões e comentários),
  a lista de usuários e a gestão de contas: trocar perfil coach/aluno,
  dar ou tirar o administrador de outra pessoa e remover alguém do app
  (apaga o perfil e os dados dela no Ritmo e impede recriar o perfil ao
  entrar; dá para desfazer a remoção, mas os dados apagados não voltam).
  Ninguém vira administrador pelo cadastro: só pelo SQL abaixo ou por
  outro administrador. O admin não consegue tirar o próprio
  administrador nem deixar o Ritmo sem nenhum.

  **Como virar administrador** (depois de rodar o `schema.sql` ou a
  [`supabase/migracao-admin.sql`](supabase/migracao-admin.sql)):
  1. Crie sua conta no Ritmo normalmente (coach, se for o seu caso).
  2. No Supabase, **SQL Editor → + New**, cole o comando que está
     comentado no fim da migração, trocando `SEU-EMAIL-AQUI` pelo e-mail
     da sua conta e tirando os `--` do começo das linhas. Clique em
     **Run** (tem que atualizar 1 linha).
  3. Saia e entre de novo no Ritmo: a aba **Admin** aparece.

  Limite: remover do app não apaga a conta de login no Supabase (isso é
  no painel, em **Authentication → Users**); a pessoa removida só não
  consegue mais usar o Ritmo.

Com o banco conectado (Supabase, passo a passo abaixo), o Ritmo ganha contas:

- **Coach** — cria a conta escolhendo o perfil **Coach** e recebe um
  **código de convite** de 6 caracteres (fica na aba **Alunos**). Ele monta
  treinos no fluxo guiado de sempre e, ao salvar, escolhe para quais alunos
  enviar (um, vários ou todos). Também dá para enviar depois, em
  **Treinos → Enviar p/ alunos**, e editar treinos já criados.
  - **Bloco de 8 semanas**: todo treino enviado vale por um bloco padrão de
    8 semanas (o coach pode ajustar a data de início ao enviar). Faltando
    7 dias ou menos para vencer — ou já vencido — o coach vê o aviso na aba
    **Alunos** e na tela inicial, e o aluno vê o aviso no app dele pedindo
    para falar com o coach. O coach renova com um toque (**Renovar +8 sem.**).
  - **Ficha do aluno**: tocar num aluno na aba **Alunos** abre a ficha dele:
    evolução (treinos registrados, esforço feito × esperado, PRs), treinos
    enviados com datas do bloco, renovar, ajustar o treino e desvincular.
  - **Comentários**: na ficha, o coach comenta para o aluno (elogio, ajuste,
    orientação) e o recado aparece na tela inicial do aluno.
- **Aluno** — cria a conta como **Aluno**, digita o código do coach na tela
  inicial ("Tem um coach?") e fica vinculado. Os treinos que o coach enviar
  aparecem no perfil dele, em destaque na tela inicial e marcados como
  **"Do seu coach"** em Treinos, com as datas do bloco de 8 semanas e aviso
  quando estiver para vencer. Ele registra série a série normalmente
  (timer, esforço, PRs, evolução) e também pode criar os próprios treinos.
  - **Observações para o coach**: na tela do treino, durante o registro
    (num exercício específico ou no treino todo) o aluno escreve uma
    observação e ela vai direto para o coach, que vê na caixa de
    observações da aba **Alunos** e na ficha do aluno, podendo responder.
    Sem coach vinculado, a observação fica guardada no aparelho e é enviada
    automaticamente quando ele vincular pelo código.
- O coach acompanha na aba **Alunos** quem está vinculado, os blocos
  vencendo, as observações recentes e os treinos de cada aluno.

Cada pessoa só vê os próprios dados: o aluno vê os treinos enviados a ele;
o coach vê os alunos vinculados a ele e as sessões deles. Isso é garantido
pelas permissões do banco (RLS), não só pela tela.

## Modo demonstração (sem conta)

Sem nenhuma configuração, o Ritmo roda no **modo demonstração**: abre direto,
sem login, e os dados ficam salvos **no navegador daquele aparelho**. Serve
para testar a experiência na hora. Nesse modo não há coach nem alunos, e a
tela de Ajustes explica que as contas ativam quando o banco for conectado.

Mesmo com o banco conectado, quem quiser pode tocar em
**"Continuar em modo demonstração"** na tela de entrada e usar sem conta.

## Rodar no seu computador

Pré-requisito: [Node.js](https://nodejs.org) 18 ou mais novo.

```bash
npm install
npm run dev
```

Abra o endereço que aparecer (geralmente http://localhost:5173).

Para gerar a versão de produção e conferir o resultado:

```bash
npm run build
npm run preview
```

## Publicar: GitHub + Vercel + Supabase

São três contas gratuitas. Faça nesta ordem:

### 1. Supabase (banco de dados e contas)

1. Crie uma conta gratuita em [supabase.com](https://supabase.com) e clique
   em **New project**. Dê um nome (ex.: `ritmo`), crie uma senha do banco
   (guarde) e escolha a região mais perto (ex.: São Paulo).
2. Com o projeto aberto, vá em **SQL Editor**, cole o conteúdo inteiro de
   [`supabase/schema.sql`](supabase/schema.sql) e clique em **Run**.
   Isso cria as tabelas (perfis, vínculos, treinos, envios com bloco de
   8 semanas, sessões, comentários/observações, opiniões) e as permissões
   de segurança.
   - **Já rodou o `schema.sql` antes destes ajustes?** Não precisa rodar de
     novo: cole só o arquivo
     [`supabase/migracao-ajustes.sql`](supabase/migracao-ajustes.sql) no
     SQL Editor e clique em **Run** (uma vez; rodar de novo não quebra
     nada). Ele adiciona as datas do bloco aos envios e a tabela de
     comentários/observações.
   - **Já rodou tudo e quer o administrador?** Rode só a
     [`supabase/migracao-admin.sql`](supabase/migracao-admin.sql) do mesmo
     jeito e depois o comando de promoção no fim dela (passo a passo na
     seção de perfis, acima).
3. Vá em **Settings → API** e copie dois valores: a **Project URL** e a
   chave **anon public**. Você vai usar os dois na Vercel.
4. (Recomendado para teste) Em **Authentication → Providers → Email**,
   você pode desligar **Confirm email** para o cadastro entrar direto,
   sem precisar confirmar pelo e-mail. Para uso de verdade, deixe ligado.

A chave `anon` é pública por natureza (vai no código do site); a proteção
vem das permissões do banco criadas pelo `schema.sql`. Nunca coloque a
chave `service_role` no site.

### 2. GitHub (guardar o código)

1. Crie uma conta gratuita em [github.com](https://github.com).
2. Clique em **+ → New repository**, nome `ritmo`, e **Create repository**
   (público ou privado, tanto faz).
3. Na página do repositório, clique em **uploading an existing file** e
   arraste todos os arquivos desta pasta (sem `node_modules` e sem `dist`).
   Depois clique em **Commit changes**.

### 3. Vercel (publicar o site)

1. Crie uma conta gratuita em [vercel.com](https://vercel.com) entrando
   com o GitHub.
2. **Add New → Project**, escolha o repositório `ritmo` e clique em
   **Import**. A Vercel reconhece o projeto sozinha.
3. Antes de publicar, abra **Environment Variables** e cadastre:
   - `VITE_SUPABASE_URL` = a Project URL do Supabase
   - `VITE_SUPABASE_ANON_KEY` = a chave anon public
4. Clique em **Deploy**. Em um ou dois minutos sai o link público, algo
   como `https://ritmo.vercel.app`. É esse link que você manda para coaches
   e alunos: abre no navegador do celular, sem instalar nada, e pode ser
   adicionado à tela inicial.

Se publicar sem as variáveis do Supabase, o site abre em modo demonstração.
Para ativar as contas depois, cadastre as variáveis em
**Settings → Environment Variables** na Vercel e faça um novo deploy
(**Deployments → ⋯ → Redeploy**).

Cada atualização que você subir no GitHub republica o site automaticamente.

Domínio próprio (opcional, depois): compre um domínio (ex.: ritmo.com.br)
e adicione em **Settings → Domains** no projeto da Vercel.

## Como testar o fluxo coach → aluno

1. Abra o link e crie uma conta como **Coach**. Anote o código de convite
   na aba **Alunos**.
2. Em outro navegador (ou janela anônima), crie uma conta como **Aluno** e
   digite o código em "Tem um coach?" na tela inicial.
3. Como coach, crie um treino e envie para esse aluno.
4. Como aluno, o treino aparece em destaque na tela inicial. Registre e
   salve.
5. Como coach, veja na aba **Alunos** o treino recente do aluno. Toque no
   aluno para abrir a ficha: evolução, bloco com datas, renovar e comentar.
6. Como aluno, escreva uma observação num exercício durante o registro e
   confira, como coach, a observação na aba **Alunos**.

## O que tem no app

- **Início**: treino do dia em destaque (o do coach, quando houver), semana
  do bloco de 8 semanas, vínculo com o coach para o aluno.
- **Treinos**: lista com selo "Do seu coach", começar, criar, editar e
  excluir os próprios; coach envia para alunos daqui também.
- **Admin** (só administrador): visão geral com contadores, lista de
  usuários e gestão de contas (perfil, administrador, remoção).
- **Alunos** (só coach): código de convite, avisos de bloco vencendo com
  renovação, observações dos alunos, lista de alunos e ficha de cada um
  (evolução, PRs, comentários, ajustes).
- **Criação guiada**: modelo pronto, copiar ou do zero → nome → exercícios
  → séries/descanso → esforço esperado em linguagem simples → revisar →
  (coach) escolher alunos.
- **Registro série a série**: cargas pré-preenchidas com a última vez,
  timer de descanso automático ao concluir a série (pausar, −15s/+15s,
  pular, vibração e som no fim), esforço realizado comparado ao esperado.
- **Exercícios**: biblioteca com busca e grupos em linguagem leiga, criação
  de exercício novo.
- **Evolução**: gráfico do bloco (esforço feito × faixa esperada) com
  leitura de evolução/fadiga, progresso por exercício e histórico.
- **PRs**: maiores valores por exercício, automáticos, com busca e ordenação.
- **Ajustes**: sua conta (perfil, código do coach, sair), tema
  claro/escuro/sistema, bloco de treino, seção "Sua opinião" e restauração
  dos dados do aparelho.

## Estrutura

```
src/
  App.tsx       telas e fluxos (inclui login, aba Alunos e envio de treino)
  account.ts    contas coach/aluno: cadastro, vínculo, envio, sessões
  data.ts       tipos, biblioteca de exercícios, modelos de treino, esforço esperado (app começa sem treinos)
  store.ts      estado salvo no aparelho (localStorage)
  supabase.ts   conexão opcional com o Supabase (desligada sem variáveis)
  styles.css    visual mobile-first, tema claro/escuro
public/
  manifest.webmanifest, sw.js, icons/   PWA instalável
supabase/
  schema.sql            tabelas, vínculo por código e permissões (RLS)
  migracao-ajustes.sql  só o delta (bloco de 8 semanas + comentários),
                        para quem já rodou o schema.sql antes
  migracao-admin.sql    só o delta do administrador (marca is_admin,
                        leitura geral, gestão de contas) + comando
                        para promover a sua conta pelo e-mail
```

## Limites conhecidos desta versão

- O histórico (sessões, PRs) fica salvo no aparelho e também na conta;
  ao entrar em outro aparelho, as sessões da conta são trazidas de volta.
  Treinos criados pelo próprio aluno e exercícios personalizados ainda
  vivem só no aparelho.
- O aluno pode ter mais de um coach vinculado; a tela inicial mostra o
  treino mais recente recebido.
- Ainda não há recuperação de senha pela tela do app (dá para redefinir
  pelo painel do Supabase, em Authentication → Users).
- Remover um usuário na aba Admin apaga o perfil e os dados dele no app,
  mas a conta de login continua no Supabase; apagar de vez é no painel,
  em Authentication → Users. A lista de usuários não mostra e-mails
  (eles ficam só no sistema de login).
