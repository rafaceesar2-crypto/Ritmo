/**
 * Textos da interface, organizados por idioma.
 *
 * O Ritmo nasce em português brasileiro. Termos consagrados do treino
 * ficam em inglês a pedido do Rafael: coach, workout, Sets, Reps e RPE
 * (além de PR, explicado no FAQ). O restante da interface é pt-BR.
 *
 * Para o inglês virar segundo idioma depois, basta preencher a chave
 * `en` com as mesmas chaves e trocar `IDIOMA_ATUAL`; nenhuma tela
 * precisa mudar de estrutura.
 */
export const IDIOMA_ATUAL = 'pt-BR' as const
export type Idioma = 'pt-BR' | 'en'

/**
 * Contato do administrador exibido no FAQ (e-mail ou endereço).
 * Enquanto estiver vazio, o FAQ avisa com clareza e direciona a pessoa
 * para "Sua opinião" em Perfil → Ajustes. Para configurar, preencha aqui, ex.:
 * 'suporte@exemplo.com.br' ou 'https://exemplo.com.br/contato'.
 */
export const CONTATO_ADMIN = ''

export interface PerguntaFaq { pergunta: string; resposta: string }

const faqPtBr: PerguntaFaq[] = [
  {
    pergunta: 'Para que serve o Ritmo?',
    resposta: 'O Ritmo é um registrador de treino simples, feito para coach e aluno. '
      + 'O coach monta o workout, envia para o aluno e acompanha a evolução; o aluno '
      + 'abre o treino do dia, registra Sets, Reps e carga, e marca o esforço que fez. '
      + 'Com isso dá para saber se a pessoa está evoluindo ou acumulando fadiga, sem '
      + 'planilha complicada.',
  },
  {
    pergunta: 'O que é RPE? E esforço esperado e esforço feito?',
    resposta: 'RPE é a percepção de esforço, de 1 a 10. O esforço esperado é o quanto '
      + 'o treino deveria pesar (o coach pode definir o RPE de cada semana). O esforço '
      + 'feito é o quanto pesou de verdade, e é você quem marca ao terminar. Se o '
      + 'feito fica acima do esperado várias vezes, pode ser sinal de fadiga acumulando.',
  },
  {
    pergunta: 'O que é PR?',
    resposta: 'PR é a sua maior marca num exercício: a maior carga, o maior número de '
      + 'Reps ou o maior tempo já registrado. O Ritmo calcula sozinho a partir dos '
      + 'treinos que você registra e avisa quando você bate uma PR nova. Não precisa '
      + 'cadastrar nada na mão.',
  },
  {
    pergunta: 'O que são aquecimento, condicionamento e acessórios?',
    resposta: 'São blocos escritos que acompanham o treino, sem registro de carga. '
      + 'Aquecimento prepara o corpo antes da força. Condicionamento é a parte de '
      + 'fôlego, como corrida, bicicleta ou circuito. Acessórios são exercícios de '
      + 'apoio, como abdômen e mobilidade. O coach preenche só os blocos que for usar; '
      + 'bloco vazio nem aparece.',
  },
  {
    pergunta: 'Qual a diferença entre treino de força e só condicionamento?',
    resposta: 'No treino de força, cada exercício tem Sets, Reps, carga e descanso, e '
      + 'o Ritmo acompanha a evolução e as PRs. No só condicionamento, não há força '
      + 'no dia: o treino é montado pelos blocos escritos e você conclui marcando o '
      + 'esforço feito e uma observação, se quiser.',
  },
  {
    pergunta: 'Como funciona o plano/bloco de 4 ou 8 semanas?',
    resposta: 'O plano é o bloco inteiro: estrutura da semana (A B, A B C, '
      + 'A B C D, A B A B ou personalizada), data de início e duração de 4 '
      + 'semanas, ou 8 se o coach escolher. A semana vale para o plano inteiro. '
      + 'Na progressão, ajusta-se semana a semana só o que muda: Sets, Reps, '
      + 'orientação de carga e RPE. Semana sem ajuste repete a anterior. Ao fim '
      + 'do bloco, o aluno é avisado para olhar a evolução.',
  },
  {
    pergunta: 'Posso montar meu próprio plano sem coach?',
    resposta: 'Pode. Em Início ou Treinos, toque em Montar meu plano, escolha '
      + 'a estrutura da semana e monte cada treino tocando na posição A, B, C '
      + 'ou D. Se você também tem coach, seu plano fica separado do plano dele: '
      + 'um não apaga nem mistura com o outro.',
  },
  {
    pergunta: 'Como me vinculo ao meu coach pelo código?',
    resposta: 'Peça o código de convite ao seu coach. No Ritmo, na tela inicial, '
      + 'digite o código no cartão "Tem um coach?" e confirme. A partir daí, os '
      + 'treinos que ele enviar aparecem nos seus Meus treinos, e suas observações '
      + 'vão direto para ele.',
  },
  {
    pergunta: 'Como envio uma observação para o coach?',
    resposta: 'Durante o registro, cada exercício tem "Observação neste exercício" e '
      + 'o treino tem "Observação sobre o treino". Escreva e envie: vai direto para o '
      + 'coach, que responde na sua ficha. Dor, dúvida ou troca de exercício são '
      + 'ótimos motivos para observar.',
  },
  {
    pergunta: 'Qual a diferença entre biblioteca, plano e Meus treinos?',
    resposta: 'A biblioteca guarda só modelos reutilizáveis, em pastas e '
      + 'etiquetas. Treino montado dentro de um plano nasce individual e não '
      + 'entra na biblioteca, a menos que a opção de salvar para reutilizar '
      + 'seja marcada. O plano é o bloco inteiro da semana. Meus treinos é a '
      + 'seleção pessoal em destaque na tela inicial.',
  },
  {
    pergunta: 'Como ativo as notificações?',
    resposta: 'Em Perfil → Ajustes, na seção Notificações, toque em ativar neste aparelho e '
      + 'aceite a permissão. Você passa a receber aviso de treino novo, recado do '
      + 'coach e lembrete de hora de treinar. No iPhone, é preciso ter o Ritmo '
      + 'instalado na tela inicial e abrir pelo ícone; no Android funciona também '
      + 'pelo navegador.',
  },
  {
    pergunta: 'Meus dados estão seguros? Quem vê o quê?',
    resposta: 'Cada pessoa só vê os próprios dados. O aluno vê os treinos dele e os '
      + 'que o coach enviou; o coach vê os alunos vinculados a ele, os treinos que '
      + 'enviou e os registros e observações desses alunos. Ninguém vê a biblioteca '
      + 'nem os dados de quem não está vinculado. Use uma senha só do Ritmo.',
  },
  {
    pergunta: 'Como falo com o administrador?',
    resposta: '', // preenchida na tela conforme CONTATO_ADMIN
  },
  {
    pergunta: 'Como funciona o descanso entre Sets?',
    resposta: 'Ao concluir um Set pelo botão verde, o descanso prescrito começa '
      + 'sozinho, com contagem, pausa e botões de mais ou menos 15 segundos. No fim, '
      + 'o Ritmo vibra e apita. O descanso padrão é de 1 minuto e o coach pode '
      + 'ajustar exercício por exercício.',
  },
  {
    pergunta: 'Registrei errado. Como corrijo?',
    resposta: 'Durante o treino, toque de novo no Set concluído para desfazer e '
      + 'ajustar resultado ou carga antes de salvar. Depois de salvar, avise seu coach '
      + 'por uma observação contando o que ficou errado, para ele considerar na '
      + 'evolução. Confira os valores antes de tocar em salvar.',
  },
  {
    pergunta: 'Não achei um exercício. Como crio um novo?',
    resposta: 'Ao montar o treino, busque pelo nome: se não encontrar, aparece o '
      + 'atalho para criar o exercício com aquele nome, já incluído no treino. Também '
      + 'dá para cadastrar na área de Exercícios dentro de Treinos. A busca entende o nome em português e '
      + 'os nomes consagrados em inglês, como pull-up para barra fixa.',
  },
  {
    pergunta: 'Por que a carga já vem preenchida?',
    resposta: 'Para facilitar: cada Set abre com o resultado e a carga da última vez '
      + 'que você fez aquele exercício. Se o coach definiu percentual na semana, a '
      + 'carga sugerida já vem calculada. É só ajustar se mudou e concluir o Set.',
  },
]

export const TEXTOS = {
  'pt-BR': {
    perguntasFrequentes: 'Perguntas frequentes',
    buscarPergunta: 'Buscar pergunta…',
    voltarAjustes: 'Voltar para os Ajustes',
    nenhumaPergunta: 'Nenhuma pergunta com essa busca. Limpe a busca ou mande sua dúvida em "Sua opinião", em Perfil → Ajustes.',
    contatoAdminTitulo: 'Como falo com o administrador?',
    contatoAdminConfigurado: (contato: string) =>
      `Fale com o administrador pelo contato oficial do Ritmo: ${contato}. `
      + 'Conte o que aconteceu e, se puder, mande uma captura da tela.',
    contatoAdminPendente:
      'O contato direto do administrador ainda não foi configurado neste Ritmo. '
      + 'Por enquanto, mande sua dúvida em "Sua opinião", em Perfil → Ajustes: ela fica '
      + 'registrada para a equipe do aplicativo.',
    irParaSuaOpiniao: 'Ir para "Sua opinião"',
    faq: faqPtBr,
  },
  // Inglês entra depois, com as mesmas chaves. Por enquanto, vazio de
  // propósito: a interface é pt-BR, mantendo coach, workout, Sets,
  // Reps e RPE.
  en: null,
} as const

export const textos = TEXTOS[IDIOMA_ATUAL]
