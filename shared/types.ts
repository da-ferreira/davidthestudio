export type Health = { ok: true; version: string }

export type User = { id: string; username: string; name: string; email: string; admin: boolean }

// suggested: nome e e-mail do git da máquina, para preencher o primeiro cadastro.
// setupCode: o cadastro inicial pede o código mostrado no fim da instalação.
export type AuthState = { user: User | null; needsSetup: boolean; setupCode?: boolean; suggested?: { name: string; email: string } }

export type NewUser = { username: string; name: string; email: string; password: string }

export type Invite = { id: string; createdAt: string; expiresAt: string }

// login: entrada pela assinatura em andamento. O Claude devolve um código para colar aqui;
// o Codex mostra um código para digitar no site dele.
export type AgentStatus = {
  connected: boolean
  method: 'subscription' | 'apikey' | null
  // Conta ou final da chave, para a pessoa saber com o que está conectada.
  account: string | null
  login: { url: string; code: string | null } | null
  // Admin sem containers: usa o login do Claude/Codex desta máquina.
  machine: boolean
}

export type Connections = { claude: AgentStatus; codex: AgentStatus; github: GithubStatus }

// machine: sem token próprio, o admin usa o git e o gh já autenticados na máquina.
export type GithubStatus = { connected: boolean; account: string | null; machine: boolean }

// Modelo de voz do microfone; porcento é o quanto já baixou.
export type VozEstado = { pronto: boolean; porcento: number }

// IA da Apple (modelo do próprio Mac); motivo diz por que não está disponível.
// motor: no Mac é o modelo da Apple; na VPS as mesmas tarefas vão ao Claude Haiku.
export type AppleIaStatus = { disponivel: boolean; motivo: 'desligada' | 'sem-suporte' | 'baixando' | 'indisponivel' | 'so-mac' | null; motor: 'apple' | 'haiku' }

// url: endereço base do OpenProject; account: nome do usuário lá.
export type OpenProjectStatus = { connected: boolean; url: string | null; account: string | null }

// link: rota da própria tela (ticket, demanda) para onde o clique leva.
export type StudioNotification = {
  id: string
  source: 'studio' | 'openproject' | 'github' | 'email'
  title: string
  body: string
  link: string | null
  read: boolean
  createdAt: string
}

export type NotificationList = { items: StudioNotification[]; unread: number }

// Demandas vêm do OpenProject (id numérico, o da origem) ou de kanbans do GitHub (id "gh-" + id do item no board).
export type DemandaOrigem = 'openproject' | 'github'

export type DemandaRef = { id: string; name: string }

// Ligação guardada em ticket e tutorial; label (ex.: "#891", "api#246") falta nos antigos, que são do OpenProject.
export type DemandaLink = { id: string; url: string; label?: string }

// Kanbans (GitHub Projects) que a pessoa escolheu acompanhar, por organização.
export type GithubKanban = { id: string; title: string; url: string; selected: boolean }
export type GithubKanbans = { orgs: { login: string; kanbans: GithubKanban[] }[] }

// Quem dá para marcar com @ num comentário: membros do projeto da demanda.
export type DemandaPerson = { id: string; name: string; type: 'user' | 'group' }
// testing: status de teste (pelo nome); saem de Abertas e ganham aba própria.
export type DemandaStatus = DemandaRef & { closed: boolean; testing: boolean; color: string | null; description?: string | null }
// scopes: os recortes de "escopo" que a origem sabe filtrar.
export type DemandasMeta = { statuses: DemandaStatus[]; types: DemandaRef[]; priorities: DemandaRef[]; projects: (DemandaRef & { url?: string; columns?: string[] })[]; scopes: NonNullable<DemandaQuery['escopo']>[] }

export type Demanda = {
  id: string
  origem: DemandaOrigem
  // Como a demanda aparece na tela: "#891" no OpenProject, "repo#246" no GitHub.
  label: string
  subject: string
  project: DemandaRef | null
  type: DemandaRef | null
  status: DemandaRef | null
  priority: DemandaRef | null
  // Em pessoas o id é o href do OpenProject (usuário, grupo ou marcador) ou o login do GitHub.
  assignee: DemandaRef | null
  responsible: DemandaRef | null
  startDate: string | null
  dueDate: string | null
  // Dias úteis entre início e término, como o OpenProject calcula.
  durationDays: number | null
  percentDone: number | null
  createdAt: string
  updatedAt: string
  // Endereço da demanda na origem, para abrir lá.
  url: string
}

// Filtros da lista, iguais aos parâmetros da URL da tela.
export type DemandaQuery = {
  origem?: DemandaOrigem
  // outras: dos projetos que vejo, sem estar atribuída a mim nem sob minha responsabilidade.
  escopo?: 'atribuidas' | 'responsavel' | 'observando' | 'criadas' | 'todas' | 'outras'
  situacao?: 'abertas' | 'teste' | 'fechadas' | 'todas'
  status?: string
  projeto?: string
  tipo?: string
  prioridade?: string
  prazo?: 'atrasadas' | 'hoje' | 'semana' | 'sem'
  q?: string
  ordem?: 'atualizacao' | 'prazo' | 'prioridade' | 'id' | 'criacao'
  pagina?: number
  // kanban: todas as situações e sem paginação, para montar as colunas.
  visao?: 'lista' | 'kanban'
  // Ignora o cache do daemon (a pessoa recarregou a tela).
  fresco?: string
}

export type DemandaPage = { items: Demanda[]; total: number; pageSize: number }

// comment: texto do comentário (markdown); details: mudanças de campo já descritas pela origem.
export type DemandaActivity = {
  id: string
  author: string | null
  createdAt: string
  comment: string
  details: string[]
  // Para editar: o texto como foi escrito, com as marcações de volta a "@Nome", e quem estava marcado.
  edit: { text: string; mentions: DemandaPerson[] } | null
}

export type DemandaAttachment = { id: string; fileName: string; size: number; contentType: string; author: string | null; createdAt: string }

export type DemandaDetail = Demanda & {
  description: string
  // Para editar, no mesmo formato do comentário.
  descriptionEdit: { text: string; mentions: DemandaPerson[] }
  author: string | null
  activities: DemandaActivity[]
  attachments: DemandaAttachment[]
  // Versão para o OpenProject recusar a edição se alguém mudou a demanda nesse meio-tempo; o GitHub não tem (0).
  lockVersion: number
  can: { edit: boolean; comment: boolean; attach: boolean }
  // null: a origem não deixa observar esta demanda.
  watching: boolean | null
}

export type DemandaField = 'subject' | 'description' | 'status' | 'priority' | 'assignee' | 'responsible' | 'startDate' | 'dueDate' | 'percentDone'

// Só os campos que a origem deixa editar agora; options para os de escolha.
export type DemandaEditOptions = Partial<Record<DemandaField, { options?: DemandaRef[] }>>

export type DemandaPatch = {
  // Sem lockVersion (mudança rápida pela lista) vale a versão atual da origem.
  lockVersion?: number
  subject?: string
  description?: { text: string; mentions: DemandaPerson[] }
  status?: string
  priority?: string
  assignee?: string | null
  responsible?: string | null
  startDate?: string | null
  dueDate?: string | null
  percentDone?: number | null
}

// Onde dá para criar demanda no GitHub: kanbans que a pessoa edita, com os repos ligados ou já usados neles.
export type DemandaCreateOptions = { kanbans: { id: string; name: string; repos: string[]; statuses: DemandaRef[]; priorities: DemandaRef[] }[] }
// repo null cria rascunho no kanban; com repo, cria a issue lá e põe no kanban.
export type NewDemanda = { kanban: string; repo: string | null; subject: string; description: string; status?: string; priority?: string }

// E-mail por IMAP (ler) e SMTP (enviar); os servidores saem do MX do domínio quando não vêm informados.
// Cada pessoa pode ter várias contas; as chamadas de /api/email dizem qual pelo id ("conta").
export type EmailServer = { host: string; port: number }
// senha: IMAP/SMTP com senha. microsoft: Microsoft 365, que só aceita login pela conta Microsoft.
export type EmailAccount = { id: string; address: string; login: 'senha' | 'microsoft'; imap: EmailServer; smtp: EmailServer; unread: number }
export type MicrosoftLogin = { waiting: boolean; error: string | null; warning: string | null }
export type EmailStatus = { accounts: EmailAccount[]; microsoft: { available: boolean; login: MicrosoftLogin | null } }
export type EmailFolder = { path: string; name: string; special: 'inbox' | 'drafts' | 'sent' | 'junk' | 'trash' | 'archive' | null; unread: number; total: number }
export type EmailAddress = { name: string; address: string }
// Feita pela IA da Apple quando o e-mail chega na Caixa de entrada.
export type EmailTriagem = { categoria: 'importante' | 'convite' | 'newsletter' | 'outro'; resumo: string }
export type EmailSummary = { uid: number; from: EmailAddress | null; to: EmailAddress[]; subject: string; date: string; seen: boolean; flagged: boolean; answered: boolean; hasAttachments: boolean; triagem?: EmailTriagem }
export type EmailPage = { items: EmailSummary[]; total: number; pageSize: number }
export type EmailAttachment = { index: number; fileName: string; contentType: string; size: number }
// html já com as imagens embutidas (cid:) trocadas por data:, para mostrar isolado num iframe.
export type EmailMessage = EmailSummary & {
  // A mesma mensagem no webmail do provedor, quando ele tem endereço por mensagem.
  web: { name: string; url: string } | null
  cc: EmailAddress[]; replyTo: EmailAddress[]; html: string | null; text: string; attachments: EmailAttachment[]
  invite: (EmailInvite & { index: number }) | null }
// Convite de agenda (anexo text/calendar), já lido do ICS.
export type EmailInvite = {
  method: 'convite' | 'cancelado' | 'resposta'
  title: string
  start: string
  end: string | null
  allDay: boolean
  location: string | null
  link: string | null
  recurring: boolean
  organizer: { name: string; address: string } | null
  attendees: { name: string; address: string; status?: string }[]
}
export type EmailRef = { pasta: string; uid: number }
// to, cc e bcc como digitados ("a@x.com, Nome <b@y.com>"). reply/forward: o daemon cita o original e põe os cabeçalhos.
export type EmailOutgoing = {
  conta: string
  to: string
  cc: string
  bcc: string
  subject: string
  text: string
  reply?: EmailRef
  forward?: EmailRef
  files: { fileName: string; contentType: string; data: string }[]
}

export type ApiError = { error: string; reasons?: string[] }

export type AgentKind = 'claude' | 'codex'

// Modelo que a conta conectada oferece. No Codex, id vazio é o padrão da conta.
export type AgentModel = { id: string; label: string }

// Evento do agente já traduzido pelo adaptador; é o que fica gravado e vai para a UI.
export type AgentEvent =
  // images: ids das imagens anexadas; ausente nos eventos antigos.
  | { type: 'user'; text: string; images?: string[] }
  | { type: 'start'; sessionId: string; model: string }
  | { type: 'text'; text: string }
  | { type: 'tool'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; id: string; error: boolean; output: string }
  // Claude informa custo em US$; Codex, só tokens.
  | { type: 'result'; ok: boolean; costUsd?: number; tokens?: number; durationMs: number; turns: number; error?: string }
  | { type: 'ask'; id: string; ask: Ask }
  | { type: 'answer'; id: string; reply: Reply }
  // Ações do próprio studio (commit, PR), para ficarem no histórico do ticket.
  | { type: 'note'; text: string; url?: string }
  // Conversar: o agente propôs um ticket; vira cartão que a pessoa confirma ou descarta.
  | { type: 'proposal'; id: string; proposal: TicketProposal }
  // ticketId ausente: descartada.
  | { type: 'proposal_done'; id: string; ticketId?: string }

export type TicketProposal = { title: string; description: string; repos: string[]; improvementId?: string }

export type Question = {
  question: string
  header: string
  options: { label: string; description: string }[]
  multiSelect: boolean
}

// O que o agente pede ao humano no meio da execução.
export type Ask =
  | { kind: 'permission'; tool: string; title: string; detail: string }
  | { kind: 'question'; questions: Question[] }

// answers: texto da pergunta -> resposta (várias opções separadas por vírgula).
export type Reply = { allow: boolean; answers?: Record<string, string> }

// O que vai para o agente numa mensagem: texto e ids das imagens anexadas.
export type Prompt = { text: string; images: string[] }

export type UploadedImage = { id: string }

export type WsMessage =
  | { kind: 'notification'; notification: StudioNotification }
  | { kind: 'notifications' }
  | { kind: 'lousa'; id: string }
  // Aviso do sistema (também os que não entram no sino), para o app do Mac ligado a uma VPS.
  | { kind: 'sistema'; id: string; title: string; body: string; link: string | null }

// Mensagens do WebSocket /ws/terminal. Do daemon: saída do pty, fim do processo ou erro ao abrir.
export type TerminalOut = { type: 'ready' } | { type: 'data'; data: string } | { type: 'exit'; code: number } | { type: 'error'; message: string }
export type TerminalIn = { type: 'input'; data: string } | { type: 'resize'; cols: number; rows: number } | { type: 'kill' }

export type FileChange = { path: string; status: 'A' | 'M' | 'D'; additions: number; deletions: number; patch: string }

// Janela de limite da assinatura como o provedor informa. key: five_hour, seven_day, primary...
export type UsageWindow = { key: string; label: string; utilization: number; resetsAt: string | null }

// Gasto somado dos eventos result do usuário. null: nenhum evento trouxe o valor.
export type UsageSpend = { unit: 'usd' | 'tokens'; today: number | null; week: number | null }

// apikey: conectado por chave, sem limite de assinatura. error: não deu para ler os limites.
export type ProviderUsage = {
  agent: AgentKind
  account: string | null
  state: 'ok' | 'disconnected' | 'apikey' | 'error'
  windows: UsageWindow[]
  spend: UsageSpend
}

export type Usage = { claude: ProviderUsage; codex: ProviderUsage }

// planning: o agente lista os prints; shots: esperando as imagens; writing: o agente monta o tutorial.
export type TutorialStatus = 'planning' | 'shots' | 'writing' | 'done' | 'error'

// image: id em /api/images; null enquanto a pessoa não anexou (ou decidiu pular).
export type TutorialShot = { description: string; image: string | null }

export type Tutorial = {
  id: string
  num: number
  title: string
  prompt: string
  model: string
  demanda: DemandaLink | null
  status: TutorialStatus
  shots: TutorialShot[]
  error: string | null
  ready: boolean
  author: string | null
  createdAt: string
  updatedAt: string
}

export type NewTutorial = { title: string; prompt: string; model: string; demanda?: string }

export type TerminalDemanda = { id: string; label: string; subject: string; url: string }

// Um Claude guardado pelo studio: avulso numa pasta qualquer ou o terminal de um ticket.
export type TerminalAtencao = { kind: 'fim' | 'permissao'; message: string; at: string }
export type StudioTerminal = {
  id: string
  folder: string
  title: string
  demanda: TerminalDemanda | null
  running: boolean
  // Aberto no terminal (pty); senão, a conversa é pelo chat.
  terminal: boolean
  // Desde quando o Claude está trabalhando no chat.
  trabalhando: string | null
  mudancas: ChatMudancas | null
  atencao: TerminalAtencao | null
  archived: boolean
  updatedAt: string
}

// Oficina em modo chat: cada tema é uma linha de `terminals`, e o histórico é o arquivo da sessão do Claude.
export type ChatMudancas = { arquivos: number; mais: number; menos: number }
export type ChatEvento = { id: string; at: string } & (
  | { type: 'user'; text: string; images?: string[] }
  | { type: 'text'; text: string }
  | { type: 'pensamento'; text: string }
  | { type: 'tool'; tool: string; name: string; input: Record<string, unknown> }
  // patch: trechos do diff quando a ferramenta editou um arquivo.
  | { type: 'tool_result'; tool: string; error: boolean; output: string; patch?: string }
  // Saída de um comando que a pessoa rodou (! ou /).
  | { type: 'saida'; text: string; error?: boolean }
  | { type: 'aviso'; text: string; error?: boolean }
)
export type ChatPergunta = { id: string } & (
  | { kind: 'question'; questions: Question[] }
  // sempre: até onde vale o "Sempre"; null quando o Claude não oferece.
  | { kind: 'permission'; tool: string; title: string; detail: string; sempre: 'projeto' | 'tema' | null }
  | { kind: 'plan'; plan: string }
)
// text: o que a pessoa escreveu em vez de escolher.
export type ChatResposta = { allow: boolean; sempre?: boolean; answers?: Record<string, string>; text?: string }
export type ChatModo = 'default' | 'acceptEdits' | 'plan' | 'auto'
// null: o padrão do Claude Code da pessoa.
export type ChatPrefs = { modo: ChatModo; modelo: string | null; esforco: string | null }
export type ChatFila = { id: string; text: string; images: string[] }
// Comando ou ajudante que segue rodando enquanto a conversa continua.
export type ChatTarefa = { id: string; descricao: string; comando: boolean; desde: string }
export type ChatEstado = {
  vivo: boolean
  terminal: boolean
  trabalhando: string | null
  resumindo: boolean
  perguntas: ChatPergunta[]
  fila: ChatFila[]
  prefs: ChatPrefs | null
  contexto: number | null
  mudancas: ChatMudancas | null
  tarefas: ChatTarefa[]
  // O que o Claude acha que a pessoa vai pedir agora.
  sugestao: string | null
}
export type ChatAparte = { pergunta: string; resposta: string }
export type ChatMensagem = { text: string; images?: string[]; prefs?: ChatPrefs }
export type ChatParcial = { text: string; pensando: string; passo: { name: string; input: Record<string, string>; linhas: number } | null }
export type ChatWs =
  | { kind: 'estado'; estado: ChatEstado }
  // anteriores: mensagens da pessoa que ficaram de fora do trecho enviado.
  | { kind: 'historico'; eventos: ChatEvento[]; anteriores: number }
  | { kind: 'evento'; evento: ChatEvento }
  // O que está saindo agora: texto da resposta, resumo do pensamento ou uma ferramenta ainda sendo escrita.
  | ({ kind: 'parcial' } & ChatParcial)
export type ChatComando = { name: string; description: string; hint: string }
export type ChatModelo = { value: string; label: string; esforcos: string[] }
export type ChatCapacidades = { comandos: ChatComando[]; modelos: ChatModelo[]; modelo: string; esforco: string | null }
export type ChatFerramenta = { name: string; status: 'connected' | 'failed' | 'needs-auth' | 'pending' | 'disabled'; ferramentas: number; escopo: string | null; error?: string }
export type ChatAchado = { id: string; title: string; trecho: string | null; updatedAt: string }
export type ChatRegra = { arquivo: 'global' | 'projeto' | 'local'; tipo: 'allow' | 'deny' | 'ask'; regra: string }
export type ChatAlteracoes = { repos: OficinaRepo[]; outros: number }
export type ChatCommit = { mensagem: string; push: boolean; arquivos: { repo: string; path: string }[] }
export type ChatCommitFeito = { repo: string; sha: string | null; enviado: boolean; error?: string }

// path é a pasta com ~.
export type TerminalProject = { folder: string; path: string; name: string }
export type TerminalList = { projects: TerminalProject[]; terminals: StudioTerminal[] }
export type TerminalFolder = { folder: string; path: string; name: string }
export type NewTerminal = { folder: string; demanda?: string; name?: string }
// demanda null desliga.
export type TerminalPatch = { name?: string; demanda?: string | null; archived?: boolean }

// Cores no formato do tema do xterm.js (background, foreground, black…brightWhite).
export type TerminalTheme = Record<string, string>

// Fonte e cores do perfil padrão do iTerm2, para o terminal do studio ficar igual; null usa as do studio.
export type TerminalLook = { fonts: string[]; size: number; theme: { light: TerminalTheme; dark: TerminalTheme } | null } | null

// Painel lateral da Oficina. Caminhos absolutos; ignored = no .gitignore, changed = com mudança no git.
export type OficinaEntry = { name: string; path: string; dir: boolean; ignored: boolean; changed: boolean; branch?: string }
// mtime: versão do arquivo no disco, para perceber quando o Claude mexe nele com o editor aberto.
export type OficinaFile = { path: string; content: string | null; mtime: number; reason?: 'binary' | 'too-big' }
export type OficinaRepo = { name: string; branch: string | null; files: FileChange[] }
// Resumo barato (numstat com o índice do git), para a linha de Alterações que atualiza sozinha.
export type OficinaRepoSummary = { name: string; branch: string | null; files: number; added: number; removed: number }
export type OficinaContext = { used: number; window: number } | null
export type OficinaDoc = { label: string; path: string; description?: string }
// Saída do /context do Claude Code: categorias e listas (ferramentas MCP, memória, agentes, skills).
export type OficinaContextCategory = { name: string; tokens: number; deferred: boolean }
export type OficinaContextSection = { title: string; rows: { name: string; detail: string; tokens: string }[] }
export type OficinaContextDetail = { model: string; used: number; window: number; categories: OficinaContextCategory[]; sections: OficinaContextSection[] }

// Lousa (Excalidraw). A cena é o JSON do Excalidraw, gravado só pela tela.
// Chat central (david): uma conversa com tudo do studio, por pessoa.
export type DavidStatus = 'running' | 'idle' | 'error' | 'interrupted'
export type DavidConversa = { id: string; title: string; model: string; status: DavidStatus; createdAt: string; updatedAt: string }
export type DavidEvento = { seq: number; at: string; event: AgentEvent }
export type NovaDavidConversa = { text: string; model: string; images?: string[] }
export type DavidDia = {
  demandas: { origem: string; abertas: number; vencendo: number }[]
  ontem: { projetos: string[]; commits: number }
  emails: number
  convite: { title: string; start: string; allDay: boolean; location: string | null; link: string | null; email: string } | null
}
export type DavidWs = { kind: 'conversa'; conversa: DavidConversa } | { kind: 'evento'; evento: DavidEvento }

// Memória do david: o que ele sabe da pessoa e usa em toda conversa.
export type MemoriaCategoria = 'trabalho' | 'projetos' | 'pessoas' | 'rotina'
// projeto: pasta do projeto da Oficina; null vale para tudo.
export type Memoria = { id: string; categoria: MemoriaCategoria; texto: string; projeto: string | null; origem: string; createdAt: string; updatedAt: string }
export type NovaMemoria = { categoria: MemoriaCategoria; texto: string; projeto?: string | null }

export type LousaScene = { elements: unknown[]; appState?: Record<string, unknown>; files?: Record<string, unknown> }
// O que a IA manda desenhar. Os elementos simplificados e o Mermaid só viram desenho num navegador:
// ficam pendentes até o montador (janela escondida do app, ou a tela aberta) converter e gravar.
export type LousaOp = { id: number; modo: 'acrescentar' | 'substituir'; elementos?: unknown[]; mermaid?: string; remover?: string[] }
export type LousaSummary = { id: string; name: string; thumbnail: string | null; pending: number; createdAt: string; updatedAt: string }
export type Lousa = LousaSummary & { scene: LousaScene | null; ops: LousaOp[] }
// applied: id da última alteração da IA já aplicada na cena.
export type LousaSave = { scene: LousaScene; thumbnail?: string | null; applied?: number }

export type UsoTipo = 'tela' | 'acao'
// dias: em quantos dias do período apareceu; ultimo: o dia mais recente (AAAA-MM-DD).
export type UsoItem = { nome: string; vezes: number; dias: number; ultimo: string }
export type UsoResumo = { telas: UsoItem[]; acoes: UsoItem[]; acoesConhecidas: string[]; desde: string | null }

// Navegador do studio: o estado é o mesmo no app do Mac e na VPS.
export type NavTab = { id: string; title: string; url: string; loading: boolean }
export type NavEstado = { tabs: NavTab[]; ativa: string | null; voltar: boolean; avancar: boolean; agente: boolean; log: string[]; erros: number }
// /ws/navegador (VPS): a tela manda as ações da barra, o tamanho da área e o mouse e o teclado sobre a imagem.
export type NavRemotoIn =
  | { tipo: 'acao'; op: string; arg?: string }
  | { tipo: 'ver'; ligado: boolean }
  | { tipo: 'tamanho'; width: number; height: number }
  | { tipo: 'mouse'; evento: 'move' | 'down' | 'up'; x: number; y: number; botao: 'left' | 'right' | 'middle' }
  | { tipo: 'rolar'; dx: number; dy: number }
  | { tipo: 'tecla'; tecla: string }
  | { tipo: 'texto'; texto: string }
export type NavRemotoOut = { tipo: 'estado'; estado: NavEstado } | { tipo: 'quadro'; jpeg: string }
