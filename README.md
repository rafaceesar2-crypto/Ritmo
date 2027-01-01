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
  **Treinos → Enviar para alunos**, e editar treinos já criados.
  - **Montagem compacta**: no passo **Sets, Reps e descanso**, cada
    exercício fica num cartão enxuto com Sets e Reps lado a lado e o
    descanso em opções de largura total (30s a 3:00 min), igual ao
    modelo aprovado; descanso fora dessas opções continua visível.
  - **Bloco de 4 ou 8 semanas**: o treino novo nasce em bloco de 4
    semanas (padrão da planilha) e o coach pode trocar para 8 no passo
    **Semanas** da criação; o envio vale pelo tamanho do bloco do treino
    (o coach pode ajustar a data de início ao enviar). Faltando 7 dias
    ou menos para vencer — ou já vencido — o coach vê o aviso na aba
    **Alunos** e na tela inicial, e o aluno vê o aviso no aplicativo dele pedindo
    para falar com o coach. O coach renova com um toque, pelo mesmo
    tamanho (**Renovar +4 sem.** ou **+8 sem.**).
  - **Progressão por semana**: no passo **Semanas**, o coach ajusta só o
    que muda em cada semana de cada exercício — Sets, Reps/meta,
    orientação de carga (mais leve, mesma carga, mais pesado ou
    percentual, com a carga sugerida calculada da última registrada)
    e **RPE esperado da semana** (de meio em meio ponto, com atalhos
    Leve/Moderado/Puxado/No limite; a descarga baixa o RPE).
    Semana sem ajuste herda a anterior. Modelos prontos num toque:
    sobe e volta mais pesado (6→7→8→6, repetindo no bloco de 8) e
    descarga na última semana, além de copiar a semana anterior. Para
    o aluno nada complica: ele vê o selo **"Semana X de Y"**, a
    prescrição da semana dele já ajustada no registro e na prévia dos
    Meus treinos (com espiar as outras semanas), e a sessão guarda a
    semana do bloco em que foi feita.
  - **Ficha do aluno**: tocar num aluno na aba **Alunos** abre a ficha dele:
    evolução (treinos registrados, esforço feito × esperado, PRs), treinos
    enviados com datas do bloco, renovar, ajustar o treino e desvincular.
  - **Comentários**: na ficha, o coach comenta para o aluno (elogio, ajuste,
    orientação) e o recado aparece na tela inicial do aluno.
- **Aluno** — cria a conta como **Aluno**, digita o código do coach na tela
  inicial ("Tem um coach?") e fica vinculado. Os treinos que o coach enviar
  aparecem no perfil dele, em destaque na tela inicial e marcados como
  **"Do seu coach"** em Treinos, com as datas do bloco e aviso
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
   4 ou 8 semanas, sessões, comentários/observações, opiniões) e as permissões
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
   - **Erro "permission denied for table profiles" ao entrar?** Isso
     acontece quando o projeto foi criado com a opção **"Grant API
     access to new tables automatically"** desmarcada: as tabelas
     nascem sem permissão de acesso para o app, e o banco nega antes
     mesmo de olhar as regras de segurança (RLS). Rode só a
     [`supabase/migracao-permissoes.sql`](supabase/migracao-permissoes.sql)
     no SQL Editor (uma vez; rodar de novo não quebra nada) e tente
     entrar de novo. Quem rodar o `schema.sql` atual já recebe essas
     permissões junto e não precisa da migração.
   - **Atualização de perfil, medidas e blocos (quem já publicou)?**
     Rode só a
     [`supabase/migracao-perfil-blocos.sql`](supabase/migracao-perfil-blocos.sql)
     no SQL Editor **antes** de subir a atualização do app no GitHub
     (uma vez; rodar de novo não quebra nada). Ela adiciona tipo e
     blocos aos treinos, foto/nascimento/peso/altura ao perfil e a
     tabela de medidas. Quem rodar o `schema.sql` atual já recebe tudo
     junto e não precisa da migração.
   - **Erro "infinite recursion detected in policy for relation
     \"assignments\"" ao enviar treino para o aluno?** As regras de
     segurança (RLS) de treinos e de envios se chamavam em círculo.
     Rode só a
     [`supabase/migracao-recursao.sql`](supabase/migracao-recursao.sql)
     no SQL Editor (uma vez; rodar de novo não quebra nada) e tente
     enviar de novo. Quem rodar o `schema.sql` atual já recebe a
     correção junto e não precisa da migração.
   - **Perfil ou medidas preenchidos num aparelho não aparecem no
     outro?** Rode só a
     [`supabase/migracao-sincronia-perfil.sql`](supabase/migracao-sincronia-perfil.sql)
     no SQL Editor (uma vez; rodar de novo não quebra nada), suba a
     atualização do app e abra o Ritmo no aparelho onde os dados estão
     preenchidos: o app sobe o que falta para a conta sozinho e aí
     aparece nos outros aparelhos.
   - **Atualização da biblioteca de treinos (quem já publicou)?** Rode só a
     [`supabase/migracao-biblioteca.sql`](supabase/migracao-biblioteca.sql)
     no SQL Editor **antes** de subir a atualização do app no GitHub
     (uma vez; rodar de novo não quebra nada). Ela cria as pastas da
     biblioteca e a pasta/etiquetas nos treinos. Sem ela, a biblioteca
     funciona só neste aparelho. Quem rodar o `schema.sql` atual já
     recebe tudo junto e não precisa da migração.
   - **Atualização das notificações (quem já publicou)?** Rode só a
     [`supabase/migracao-notificacoes.sql`](supabase/migracao-notificacoes.sql)
     no SQL Editor **antes** de subir a atualização do app no GitHub
     (uma vez; rodar de novo não quebra nada). Ela cria as tabelas de
     aparelhos inscritos e do lembrete de treino. Depois siga a seção
     **Notificações no celular**, abaixo, para cadastrar as variáveis
     na Vercel. Quem rodar o `schema.sql` atual já recebe as tabelas
     junto e não precisa da migração.
   - **Atualização dos Meus treinos (quem já publicou)?** Rode só a
     [`supabase/migracao-meus-treinos.sql`](supabase/migracao-meus-treinos.sql)
     no SQL Editor **antes** de subir a atualização do app no GitHub
     (uma vez; rodar de novo não quebra nada). Ela cria a tabela da
     seleção pessoal. Sem ela, os Meus treinos funcionam só neste
     aparelho e o app avisa na tela. Quem rodar o `schema.sql` atual
     já recebe tudo junto e não precisa da migração.
   - **Atualização da progressão por semana (quem já publicou)?** Rode
     só a
     [`supabase/migracao-progressao.sql`](supabase/migracao-progressao.sql)
     no SQL Editor **antes** de subir a atualização do app no GitHub
     (uma vez; rodar de novo não quebra nada). Ela adiciona o tamanho
     do bloco (4 ou 8) e a progressão aos treinos, o tamanho do bloco
     aos envios e à sessão. Treino e envio antigos continuam em 8
     semanas. Sem ela, o app segue funcionando e o treino com
     progressão fica só neste aparelho, com aviso na tela ao salvar.
     Quem rodar o `schema.sql` atual já recebe tudo junto e não
     precisa da migração. O RPE por semana, as perguntas frequentes, a
     busca de exercícios e a localização pt-BR **não pedem migração
     nova**: o RPE viaja dentro da progressão que essa migração criou.
   - **Atualização dos planos/blocos (quem já publicou)?** Rode só a
     [`supabase/migracao-planos.sql`](supabase/migracao-planos.sql) no SQL
     Editor (uma vez; rodar de novo não quebra nada e não apaga dados).
     Ela cria a tabela de planos, marca treino individual fora da
     biblioteca e liga sessão ao plano. Sem ela, plano fica só neste
     aparelho e o app avisa na tela; dados existentes continuam. Quem
     rodar o `schema.sql` atual já recebe tudo junto.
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

## Notificações no celular (Web Push)

O Ritmo avisa no aparelho da pessoa quando:

- o **coach envia um treino** ou manda um **recado** (avisa o aluno);
- o **aluno manda uma observação** (avisa o coach);
- chega a **hora de treinar** escolhida pela pessoa em
  **Perfil → Ajustes → Notificações → Lembrete de hora de treinar** (horário e dias).

Cada pessoa ativa em **Perfil → Ajustes → Notificações → Ativar notificações
neste aparelho**. Vale por aparelho: quem usa celular e computador
ativa nos dois, se quiser. Tem botão de **notificação de teste** para
conferir na hora.

**Limite do iPhone:** notificação web só funciona com o Ritmo
**instalado na tela inicial** (Compartilhar → Adicionar à Tela de
Início), aberto pelo ícone, e iOS 16.4 ou mais novo. Pelo Safari sem
instalar, não chega. No **Android com Chrome** funciona instalado ou
pelo navegador.

### Passo a passo para ligar (uma vez)

1. Rode a migração
   [`supabase/migracao-notificacoes.sql`](supabase/migracao-notificacoes.sql)
   no SQL Editor do Supabase (ou o `schema.sql` completo, se for
   instalação nova).
2. Na **Vercel**, abra o projeto → **Settings → Environment
   Variables** e cadastre três variáveis novas (Production):
   - `VAPID_PRIVATE_KEY` = a chave privada VAPID que acompanha esta
     entrega (arquivo separado, fora do código). **Nunca** coloque
     essa chave no GitHub nem no app: a pública já está no código.
   - `SUPABASE_SERVICE_ROLE_KEY` = a chave **secret** do Supabase, em
     **Settings → API** (a que fica escondida, não a anon public).
     Ela só existe aqui no servidor da Vercel; nunca no site.
   - `CRON_SECRET` = um segredo que você inventa (uma frase longa sem
     espaços, ex.: `ritmo-lembrete-2026-troque-isto`). Guarde: ele é
     usado de novo no passo 4.
3. Suba a atualização no **GitHub** (arraste os arquivos por cima e
   **Commit changes**). A Vercel republica sozinha, já com as funções
   de envio (`api/`) e as variáveis novas. Se cadastrar as variáveis
   depois do deploy, faça **Deployments → ⋯ → Redeploy**.
4. **Lembrete na hora certa (recomendado):** no plano gratuito a
   Vercel só permite cron **1 vez por dia** — o `vercel.json` já traz
   esse cron diário de reserva, mas o lembrete pode atrasar algumas
   horas. Para sair perto da hora escolhida, use o agendador gratuito
   do próprio Supabase: no fim da
   [`supabase/migracao-notificacoes.sql`](supabase/migracao-notificacoes.sql)
   há um bloco comentado; tire os `--`, troque `TROQUE-ESTE-SEGREDO`
   pelo mesmo valor do `CRON_SECRET` e rode no SQL Editor. Ele chama
   a função de lembretes a cada 15 minutos.
5. **Testar:** abra o Ritmo no celular (instalado na tela inicial),
   entre na sua conta, vá em **Perfil → Ajustes → Notificações → Ativar**,
   aceite a permissão e toque em **Enviar notificação de teste**.
   Depois, como coach, envie um treino para um aluno que já ativou:
   o aviso chega no aparelho dele e, tocando, abre na aba Treinos.

Segurança do envio: quem pede o aviso prova quem é com a sessão do
Supabase, e o servidor só avisa quem está vinculado a essa pessoa
(coach ↔ aluno). Não dá para mandar notificação para estranhos nem
com texto livre de spam: título e texto são montados no servidor.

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

- **Navegação enxuta**: a barra inferior tem só o essencial — aluno:
  **Início, Treinos e Perfil**; coach: **Início, Treinos, Alunos e
  Perfil**. **Evolução** e **PRs** ficam no hub do Início e em Perfil
  (e PR nova aparece numa tela de celebração ao salvar o treino, com
  antes/depois); **Exercícios** fica dentro de Treinos e na montagem do
  treino; **Ajustes** e **Administração** (só administrador) ficam
  dentro de Perfil. Nenhuma tela foi removida.

- **Início**: no topo, **⭐ Meus treinos**, o planejamento pessoal da
  pessoa: lista compacta dos treinos que ela escolheu, na ordem dela,
  com número, tipo, resumo e esforço esperado. Tocar num treino abre a
  prévia ali mesmo (selo **"Semana X de Y"**, prescrição da semana já
  ajustada pela progressão, com espiar as outras semanas; exercícios
  com séries × meta, descanso e orientação de carga, blocos de
  aquecimento/condicionamento/acessórios) e só então o botão de
  começar; subir/descer e tirar da seleção ficam discretos dentro da
  prévia. Sem seleção, aparece o treino do dia em destaque (o do
  coach, quando houver) e o convite para montar os Meus treinos.
  Depois: semana do bloco pessoal, vínculo com o coach para o
  aluno e, no fim da tela, o **hub pessoal**: cartões de peso/IMC,
  medidas, evolução e PR mais recente.
- **Meus treinos (planejamento pessoal)**: em **Treinos**, cada treino
  tem **"➕ Incluir nos meus treinos"** (coach e administrador escolhem
  da biblioteca — ex.: os quatro da planilha M10 ficam na tela inicial;
  aluno inclui os próprios se quiser). Treino **recebido do coach entra
  automaticamente** nos Meus treinos do aluno, na ordem enviada; se ele
  tirar, não volta sozinho. A seleção e a ordem sincronizam na conta
  (celular e PC iguais), cada pessoa só vê a própria, e erro de
  sincronização aparece na tela em vez de fingir que salvou. No modo
  demonstração a seleção fica só neste aparelho.
- **Treinos / Biblioteca**: para **coach e administrador**, a aba vira
  biblioteca redesenhada para achar treino rápido: busca em destaque por
  nome, exercício, aluno ou etiqueta; fileira Todos/Força/Só
  condicionamento; botão **Filtros** recolhível (aluno, pasta, etiqueta e
  ordenação, com selo de filtros ativos, chips removíveis e limpar num
  toque); pastas em fileira fina com contagens; atalhos Recentes,
  Enviados e Por aluno; lista densa com botão verde de começar e detalhe
  completo ao tocar (semanas, blocos, enviar, duplicar, editar, excluir,
  mover de pasta e etiquetas); e **Organizar biblioteca** recolhido no
  fim, onde ficam pastas (criar, renomear, excluir sem apagar treinos) e
  os treinos padrão M10 do administrador. O filtro por aluno usa os
  alunos reais vinculados pelo código e os envios existentes; treino
  enviado para mais de um aluno aparece no filtro de cada um. Pastas, etiquetas e os treinos do coach sincronizam na conta,
  então a biblioteca é a mesma no celular e no PC; cada coach só vê a
  própria biblioteca. **Aluno** continua criando e editando os próprios
  treinos de forma simples, sem pastas, etiquetas nem filtros, e os
  treinos recebidos seguem destacados com o selo "Do seu coach". No
  modo demonstração a biblioteca fica liberada para testar, com dados
  locais. Sair da conta limpa a biblioteca sincronizada e a seleção
  dos Meus treinos do aparelho.
- **Treinos padrão da planilha M10** (só administrador): botão em **Perfil → Administração** e em Organizar biblioteca cria Força 1, Força 2, os três
  condicionamentos e Acessórios e abdômen na pasta "Planilha M10", com
  etiquetas força/condicionamento/acessórios. São treinos da conta do
  administrador: só ele vê, e outro coach ou aluno só recebe se ele enviar
  para um aluno vinculado. O botão é idempotente por nome: rodar de
  novo não duplica.
- **Administração** (só administrador): visão geral com contadores, lista de
  usuários e gestão de contas (perfil, administrador, remoção).
- **Planos/blocos inteiros**: coach monta o bloco do aluno e qualquer
  pessoa monta o próprio plano, mesmo sem coach. Estrutura da semana
  primeiro (**A B**, **A B C**, **A B C D**, **A B A B** ou personalizada),
  com adicionar, tirar, repetir e reordenar posições; bloco de **4
  semanas** por padrão, 8 opcional. Tocar numa posição abre direto a
  montagem do treino, sem etapa de biblioteca; a biblioteca é só um
  atalho discreto para puxar modelo. Treino do plano nasce **individual**
  e não entra na biblioteca; a opção **"Salvar também na biblioteca para
  reutilizar"**, desligada por padrão, salva uma cópia reutilizável.
  Editar modelo da biblioteca dentro do plano vira cópia individual, sem
  alterar o original. **A B A B** são dois treinos repetidos: editar uma
  ocorrência reflete na outra, com opção de separar. A semana vale para
  o plano inteiro e aparece dentro do plano, na pauta e no detalhe, sem
  selo no topo. Plano próprio e plano do coach ficam claramente
  separados e coexistem. Ao fim do bloco, o aluno recebe aviso para
  olhar a evolução, com atalho; o coach vê bloco terminado/aluno avisado.
  Na Evolução, o seletor mostra só exercícios dos treinos daquele bloco.
- **Alunos** (só coach): painel **Precisa de atenção** com quantos de
  quantos treinos cada aluno fez na semana, incentivo/elogio/resposta de
  um toque com texto editável, código de convite, avisos de bloco
  vencendo com renovação, observações dos alunos, lista de alunos e ficha
  de cada um (planos, evolução, PRs, comentários, ajustes). Se o aluno
  não completa os treinos da semana, o coach é notificado pelo lembrete
  diário; o aluno vê o incentivo no Início e responde com observação.
- **Criação guiada**: primeiro o **tipo do treino** — **Força** (modelo
  pronto, copiar ou do zero → nome → exercícios (por busca, sem lista completa) → Sets/descanso →
  **Semanas** → esforço esperado → **Complementos** → revisar) ou **Só
  condicionamento** (nome → blocos escritos → esforço → revisar, sem
  carga nem evolução nem progressão; no registro a pessoa conclui com
  esforço e observação). Editar um treino permite converter o tipo.
- **Semanas (progressão)**: bloco de **4 semanas** como padrão do treino
  novo, ou 8, escolhido na montagem. Cartões por exercício, sem tabela
  gigante: escolhe a semana e ajusta Sets, meta, carga e RPE só do que
  muda; o resumo de cada cartão mostra a linha inteira (ex.: S1 5×6 ·
  S2 5×7 · S3 5×8 · S4 5×6↑). O esforço esperado se adapta ao tamanho
  do bloco, subindo aos poucos e aliviando na última semana.
- **Blocos complementares**: cada treino pode ter **Aquecimento**,
  **Condicionamento** e **Acessórios** em texto livre de orientação
  (ex.: EMOM, rodadas, trabalho acessório), sem registro de evolução. O
  aquecimento é pedido no fluxo; deixar vazio gera um aviso amigável,
  com a opção consciente de continuar sem. Bloco vazio não aparece
  para o aluno; copiar/duplicar e enviar para alunos leva os blocos junto.
- **Perfil**: destino no fim da barra inferior, com foto (reduzida no
  aparelho e sincronizada na conta), nome, data de nascimento com
  idade calculada, peso atual, altura (aceita 1,90 ou 190) e **IMC**
  com a faixa de referência. Inclui **Medidas**: avaliações por data em
  cm (cintura, quadril, peito, ombros, braços, antebraços, coxas e
  panturrilhas, sem dobras), com comparação automática com a avaliação
  anterior. O coach vinculado vê foto, idade, peso, altura, IMC e
  medidas na ficha do aluno.
- **Registro Set a Set**: cargas pré-preenchidas com a última vez e
  um botão grande **"Concluir série"** em cada Set (alvo fácil com a
  mão suada; tocar no número do Set continua funcionando, e tocar de
  novo desfaz). Concluir dispara o cronômetro de descanso automático
  (pausar, −15s/+15s, pular, vibração e som no fim); ao fechar um
  exercício, a tela aponta o próximo ou a finalização do treino.
  Esforço realizado comparado ao esperado.
- **Exercícios** (dentro de Treinos): biblioteca com busca e grupos em linguagem leiga, criação
  de exercício novo. Na criação/edição do treino não há lista completa:
  escolhidos no topo, busca em destaque com resultados só depois de
  digitar, filtro de grupo discreto e atalho para criar exercício novo.
  A busca entende o nome em português e apelidos consagrados em inglês
  (ex.: pull-up acha barra fixa).
- **Evolução** (hub do Início e Perfil): gráfico do bloco (esforço feito × faixa esperada) com
  leitura de evolução/fadiga, progresso por exercício e histórico.
- **PRs** (hub do Início e Perfil): maiores valores por exercício, automáticos, com busca e ordenação.
- **Ajustes** (dentro de Perfil): sua conta (perfil, código do coach, sair), item discreto
  **Perguntas frequentes** abrindo tela própria com busca e 17 perguntas
  em linguagem simples (RPE, PR, blocos, coach, notificações, privacidade
  e contato do administrador), notificações, tema claro/escuro/sistema,
  bloco de treino, seção "Sua opinião" e restauração dos dados do aparelho.
- **Identidade visual A+B** (aprovada por Rafael em 2027-01-01, sem o
  Caminho C): **A · Noite violeta** como atmosfera — entrada e Início com
  arcos escuros, crepúsculo violeta, fio verde de luz e sombra de
  kettlebell, sem nenhuma pessoa treinando — e **B · Cadência viva** como
  grafismo do sistema: pauta de semanas do bloco (semana leve e descarga
  rotuladas), arcos, ticks em intervalos e fio verde no hub, no progresso,
  na Evolução, nas PRs, na barra inferior e no descanso. Descarga, descanso
  e respiro na mesma linguagem A+B leve e aberta (violeta lavado, arco
  aberto, cadência espaçada, fio verde suave, rótulo "Descarga · respiro"),
  sem natureza, trilha ou neblina. Capas por tipo só no Início e no detalhe
  do treino (força: kettlebell violeta; só condicionamento: arcos
  desenhados); a biblioteca segue densa, sem imagem por item. Tudo em
  SVG/CSS, sem imagem pesada: as fotos antigas com pessoa
  (`public/images/capa-noturna.webp` e `kettlebell-biblioteca.webp`) foram
  removidas. Base mantida: tema escuro grafite-esverdeado, verde claro vivo
  nas ações, violeta nos selos/seleções/conquistas, sem laranja, tema claro
  em creme/verde fechado/violeta fechado e ícone kettlebell/R.
- **Idioma**: interface em **português brasileiro**, mantendo em inglês só
  os termos consagrados que o Rafael pediu: **coach, workout, Sets, Reps
  e RPE** (e PR, explicado nas perguntas frequentes). Os textos ficam
  organizados em `src/textos.ts` por idioma, prontos para o inglês entrar
  como segundo idioma depois, sem trocar agora. O contato do administrador
  do FAQ é configurável em `CONTATO_ADMIN` nesse arquivo; vazio, o FAQ
  avisa e direciona para "Sua opinião".

## Estrutura

```
src/
  App.tsx       telas e fluxos (inclui login, aba Alunos e envio de treino)
  account.ts    contas coach/aluno: cadastro, vínculo, envio, sessões
  data.ts       tipos, biblioteca de exercícios, modelos de treino, esforço esperado (aplicativo começa sem treinos)
  textos.ts     textos da interface por idioma (pt-BR; inglês depois) e perguntas frequentes
  store.ts      estado salvo no aparelho (localStorage)
  supabase.ts   conexão opcional com o Supabase (desligada sem variáveis)
  push.ts       notificações neste aparelho (ativar/desativar, lembrete)
  styles.css    visual mobile-first, tema claro/escuro
public/
  manifest.webmanifest, sw.js, icons/   PWA instalável (sw.js também
                        mostra a notificação e abre a aba certa)
api/                    funções serverless da Vercel (só servidor)
  notificar.js          avisa coach/aluno vinculados (treino, recado,
                        observação, teste), conferindo a sessão
  lembretes.js          lembrete de hora de treinar (cron)
  _push.js              envio Web Push (VAPID) compartilhado
vercel.json             cron diário de reserva do lembrete
supabase/
  schema.sql            tabelas, vínculo por código e permissões (RLS)
  migracao-ajustes.sql  só o delta (bloco de 8 semanas + comentários),
                        para quem já rodou o schema.sql antes
  migracao-admin.sql    só o delta do administrador (marca is_admin,
                        leitura geral, gestão de contas) + comando
                        para promover a sua conta pelo e-mail
  migracao-permissoes.sql  permissões de acesso às tabelas (GRANTs),
                        para projeto criado sem "Grant API access
                        to new tables automatically" (erro
                        "permission denied for table profiles")
  migracao-perfil-blocos.sql  perfil (foto, nascimento, peso, altura),
                        medidas em cm, tipo de treino e blocos
                        Aquecimento/Condicionamento/Acessórios
  migracao-recursao.sql  correção da recursão infinita nas regras
                        de segurança ao enviar treino (erro
                        "infinite recursion detected in policy
                        for relation assignments")
  migracao-sincronia-perfil.sql  garante colunas de perfil, medidas,
                        regras e permissões para o perfil sincronizar
                        entre aparelhos
  migracao-biblioteca.sql  biblioteca do coach/admin: pastas por dono,
                        pasta e etiquetas nos treinos, regras por
                        perfil (aluno não categoriza)
  migracao-notificacoes.sql  aparelhos inscritos para notificação e
                        lembrete de treino (+ agendamento opcional
                        a cada 15 min pelo pg_cron do Supabase)
  migracao-meus-treinos.sql  seleção pessoal "Meus treinos" (quais
                        treinos ficam na tela inicial e em que ordem;
                        remoção guardada para o treino do coach não
                        voltar sozinho)
  migracao-progressao.sql  progressão por semana e bloco de 4 ou 8
  migracao-planos.sql   planos/blocos do coach e do próprio aluno,
                        treino individual fora da biblioteca e sessão
                        ligada ao plano (idempotente, sem apagar dados)
                        semanas (treino, envio e sessão; antigo
                        continua em 8)
```

## Limites conhecidos desta versão

- A semana atual de um treino próprio usa a data de início do bloco
  pessoal (Ajustes, com tamanho 4 ou 8); a do treino do coach usa a
  data de início do envio. Se o bloco vencer e ninguém renovar, a
  semana fica travada na última até renovar ou começar um bloco novo.

- O histórico (sessões, PRs) fica salvo no aparelho e também na conta;
  ao entrar em outro aparelho, as sessões da conta são trazidas de volta.
  A biblioteca do coach/admin (pastas, etiquetas e treinos dele), os
  treinos criados pelo próprio aluno e a seleção dos Meus treinos
  sincronizam na conta. Exercícios personalizados ainda vivem só no
  aparelho (o nome deles é reconstruído a partir do treino).
- O aluno pode ter mais de um coach vinculado; os treinos recebidos de
  todos entram nos Meus treinos dele.
- A foto de perfil é guardada reduzida (JPEG base64, até ~512px) na
  própria tabela de perfis, para não precisar configurar Storage no
  Supabase. Funciona bem nesse tamanho; fotos grandes são reduzidas
  no aparelho antes de enviar.
- Notificação no iPhone só com o Ritmo instalado na tela inicial e
  iOS 16.4+; pelo Safari sem instalar, não chega. O lembrete de treino
  sai perto da hora escolhida com o agendamento do pg_cron (passo 4 da
  seção de notificações); só com o cron gratuito da Vercel (1x/dia),
  ele pode atrasar algumas horas — e a função desiste se passar de 3h
  do horário, para não avisar de madrugada.
- Ainda não há recuperação de senha pela tela do app (dá para redefinir
  pelo painel do Supabase, em Authentication → Users).
- Remover um usuário em Perfil → Administração apaga o perfil e os dados dele no app,
  mas a conta de login continua no Supabase; apagar de vez é no painel,
  em Authentication → Users. A lista de usuários não mostra e-mails
  (eles ficam só no sistema de login).
