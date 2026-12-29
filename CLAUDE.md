# david the studio

Estúdio pessoal para trabalhar com agentes de código: a Oficina (Claude interativo por projeto), Demandas (OpenProject e GitHub), e-mail, Quadro e Tutoriais. Projeto é qualquer pasta, com um ou vários repositórios.

O nome é sempre minúsculo: **david the studio**.

## Estado atual

Fase 1 do roadmap: daemon Node + UI React, rodando local, um usuário, só Claude Code.

Roadmap: (1) daemon + UI local, só Claude; (2) etapas SDD + executor de testes; (3) adaptador Codex; (4) multiusuário + containers + EC2. Não antecipar nada de fase posterior sem combinar antes.

## Estrutura

```
daemon/   Node + TypeScript. REST + WebSocket, SQLite, git, adaptador do agente
ui/       React + Vite + Tailwind + shadcn/ui
shared/   tipos trocados entre daemon e UI (eventos, ticket, workspace)
app/      app do Mac (Electron): sobe o daemon embutido e abre a tela; `pnpm app` gera em app/dist e o app instalado avisa por notificação, atualizando só quando o usuário confirma (é o jeito de entregar: não rodar `app:install` de dentro de um terminal do studio, ele derruba o próprio terminal)
docs/design/   referências visuais e tokens do mockup
```

Pacotes com pnpm workspaces. `pnpm dev` na raiz sobe daemon e UI juntos.

## Conceitos

- Workspaces, tickets, Conversar e Melhorias saíram em dez/2026. As tabelas antigas continuam no SQLite sem uso, só `workspaces` é lida: as pastas que eram workspace seguem como projetos da Oficina.
- **Chat da Oficina** (rota `/terminais`; `daemon/src/chat.ts`, `chat-historico.ts`, `ui/src/components/chat/`, `ui/src/lib/chat.ts`): cada projeto é um chat com **temas**, em qualquer pasta, com demanda opcional. Tema = uma linha de `terminals` = uma sessão do Claude. Não há tabela de mensagens: o histórico é o JSONL da sessão, e o que está acontecendo (fila, perguntas, mudanças para revisar) vive na memória do daemon e chega por `/ws/chat/:id`.
  - Escrever continua no tema aberto; "Novo tema" guarda o atual. "Aberto" é o que trabalha, espera a pessoa ou tem mudança sem commit; o resto sai sozinho. Processo ocioso fecha em 30 min e volta com a próxima mensagem.
  - Enquanto trabalha, a tela mostra os últimos passos, a ferramenta ainda sendo escrita e o resumo do pensamento (`ChatParcial`, montado dos `stream_event`; o resumo vem por `--thinking-display summarized`). Mensagem na fila entra entre um passo e outro; "Enviar agora" manda o comando em andamento para segundo plano (`backgroundTasks`) e, se não der, interrompe. Dá para editar ou tirar da fila (`cancelAsyncMessage`).
  - Microfone (`ui/src/lib/ditado.ts`, `daemon/src/voz.ts`, `daemon/native/voz.swift`): no app, a tela grava e o Whisper (large-v3; o turbo é mais leve, mas errou bem mais os termos ditos à brasileira) transcreve no próprio Mac; o áudio não sai da máquina nem vai para o disco. O ditado e o modelo de fala da Apple foram testados e erram os termos de programação. O vocabulário que ele recebe (termos fixos + projeto e suas pastas) é o que acerta os nomes. O `app/voz.mjs` compila o executável em `app/voz` (fora do git; no `pnpm dev`, rodar uma vez); o modelo (1,1 GB) baixa no primeiro uso para `dados/voz` e o processo (uns 2 GB de memória) sai após 5 min parado. No navegador, vale o reconhecimento de voz dele.
  - O `app/build.mjs` assina com requisito pelo id do app: sem isso, o macOS pediria o microfone de novo a cada atualização.
  - Os comandos de `NOSSOS` (`composer.tsx`) são telas nossas, porque no SDK eles não abrem nada; os outros vão para o Claude.
  - Atalhos: os do Claude Code e do Claude Desktop, listados em `chat/atalhos.tsx` (`?` ou ⌘/). Atalho novo entra lá também. Com pergunta na tela e a caixa vazia, 1–9, Esc e Shift+Tab são dela. No terminal, os de Ctrl ficam com o Claude Code.
  - Pergunta à parte (`/btw`, ⌘;) e tirar da fila usam `askSideQuestion` e `cancelAsyncMessage`, que existem no SDK mas não nos tipos: conferir ao atualizar o pacote.
  - Tarefa em segundo plano mantém o processo de pé e, ao terminar, faz o Claude falar sozinho; por isso `trabalhando` também liga no `message_start`. A sugestão da próxima mensagem gasta um pouco do limite; desliga com `promptSuggestionEnabled: false` no `settings.json` do Claude.
  - Tabela que não cabe na largura vira blocos (`Tabela` em `markdown.tsx`, `.tabela` no `index.css`).
  - Voltar no tempo copia a sessão até ali (`forkSession`); a original fica no disco. No JSONL, só `user`, `assistant`, `attachment` e `system` formam a árvore da conversa.
  - "Alterações" mostra os arquivos que as ferramentas de edição do tema tocaram; o que mudou por comando entra por "Incluir mais N arquivos".
- **Terminal** ("Abrir no terminal", ⌘⇧T): o mesmo tema no Claude interativo, num pty. Chat e terminal nunca escrevem na mesma sessão ao mesmo tempo: abrir um encerra o outro. O studio guarda o `sessionId` e retoma com `--resume`; o processo morre quando o daemon fecha. Fundo sempre preto (#000) com Nerd Font, inclusive no tema claro. Protótipo em `docs/design/terminais.html`.
- **Cachorro** (`ui/src/components/cachorro.tsx`): cada ação tem um gesto e ele varia nas esperas longas; fora do trabalho só se mexe quando algo acontece (mouse por cima, fim de um trabalho, commit) ou, devagar, em tela vazia. Botão ocupado continua com o spinner. Respeita "reduzir movimento" do sistema.
- **Projetos da Oficina no menu** (`ui/src/lib/projetos.ts`): com a Oficina aberta, os projetos aparecem como subitens dela no menu (cor/ícone, badge de temas abertos, âmbar se algum espera você); sem tema aberto, o nome do projeto no topo do chat também troca de projeto, para quando o menu está recolhido. A lista de `/terminais` é lida por um só timer e dividida entre o menu e a tela.
- **Telas lado a lado e janela destacada** (`ui/src/lib/painel.ts`, `Lado` em `layout.tsx`): ⌘ clique (ou botão direito → "Abrir ao lado") abre a tela num iframe do próprio studio à direita; ⌥⌘ clique abre numa janela própria do app (`janela:abrir` no `app/main.mjs`, com "Fixar" por cima das outras). Nos dois modos a tela roda sem o menu e sem o navegador embutido (a view nativa só existe na janela principal); o lado conversa com a janela de cima por postMessage e volta aberto ao reabrir.
- **Painel lateral da Oficina** (`daemon/src/oficina.ts`, `ui/src/components/oficina-panel.tsx`; no menu ⋯, "Arquivos e memória", ou na % do contexto), no jeito do app do Claude: Ambiente (pasta; branch, ou "Repositórios" quando há vários; instruções, memória), Contexto (% lida do JSONL da sessão; o detalhamento roda `/context` numa cópia não gravada da conversa), Alterações numa linha (+/− pelo `git diff --numstat` a cada 15 s com a janela visível; o diff completo só é montado ao abrir) e Arquivos embaixo (mostra tudo; pasta que é repo mostra a branch; .gitignore em cinza; botão direito cria, renomeia e apaga arquivo/pasta, apagar pede confirmação). O editor acompanha o arquivo pelo mtime: sem edição pendente recarrega sozinho; com edição, avisa, e o daemon recusa gravar por cima de uma versão mais nova.
- **Quadro** (`daemon/src/lousas.ts`, rota `/quadro`; no código e no banco o nome continua `lousa`): quadros do Excalidraw por usuário. A IA desenha pelas ferramentas `listar_quadros`, `ver_quadro`, `criar_quadro` e `desenhar_no_quadro`, que estão no MCP "david" (Claude Code e Oficina) e no "Desenhar com IA" da tela. Ela manda esqueleto de elementos ou Mermaid, que ficam pendentes em `lousa_ops`, porque só um navegador converte. Quem monta é o montador (`ui/src/lib/lousa.ts`): no app do Mac, uma janela escondida (`/lousa-montador`); no navegador, a própria tela. O daemon mescla as gravações pela `version` de cada elemento. As fontes do Excalidraw são servidas em `/excalidraw/`.
- **david** (`daemon/src/david.ts`, `david-tools.ts`, rota `/`): chat central, uma sessão do Claude só leitura com cwd vazio em `dados/david`, os projetos da Oficina como pastas extras e ferramentas próprias pelo servidor MCP "studio" (resumo do git por projeto, demandas, terminais, abrir na Oficina) mais e-mail, Quadro, memória e navegador. Conversas em `david_conversas`/`david_eventos`.
- **Memória** (`daemon/src/memoria.ts`, rota `/memoria`): preferências e fatos da pessoa por categoria, gerais ou de um projeto (coluna `projeto` com a pasta). Entra nas instruções do david (o geral e cada projeto) e é lida/gravada pelas ferramentas `lembrar`, `esquecer` e `listar_memorias` (também no MCP "david"; com `projeto`, só o geral e o daquele projeto). O terminal da Oficina recebe a do projeto por `--append-system-prompt`.
- **Seu uso** (`daemon/src/uso.ts`, `ui/src/lib/uso.ts`, rota `/uso`, link no fim de Minha conta; fora do menu de propósito): conta por dia quantas vezes cada tela foi aberta e cada ação usada, sem conteúdo, para decidir o que expandir ou tirar. As ações do daemon vêm de `ACOES` (rota → nome); rota nova que seja ação da pessoa entra lá.
- **Navegador** (`app/navegador.mjs`, `app/preload.cjs`, `daemon/src/navegador.ts`, `ui/src/components/navegador-pane.tsx`): só no app do Mac. Abas `WebContentsView` com sessão própria (`persist:navegador`) desenhadas sobre a área da Oficina no modo Navegador (⌘⇧B); a tela manda a posição pelo preload. O Claude usa as ferramentas `navegador_*` (MCP "david" e david), que o daemon repassa ao app pelo canal do processo; quando ele abre uma página, a Oficina mostra o navegador. Nada da tela pode ficar por cima da view nativa.
- **Janelinha do ícone da barra** (`ui/src/pages/rapido.tsx`, ⌥Espaço): pergunta rápida ao david (responde ali; "Continuar no studio" abre a conversa), temas que precisam de você (aviso de fim ou permissão guardado até você responder), os que estão rodando e o resumo do dia. Ícone da barra é o contorno do cachorro (`app/trayTemplate*.png`).
- **IA da Apple** (`daemon/native/apple-ia.swift`, `daemon/src/apple-ia.ts`, `ui/src/lib/apple-ia.ts`): o modelo do próprio Mac (Foundation Models), para tarefas curtas (cabem uns 4 mil tokens). Sozinha: triagem do e-mail que chega (guardada em `email_triagem`; resumo no aviso, badge na lista, newsletter sem aviso do macOS), resumo dos avisos do OpenProject/GitHub e resumo do dia na janelinha. No clique: Revisar (e-mail e comentário) e sugerir commit (Oficina). Estado e lista de usos no cartão de Conexões; os botões só aparecem com ela disponível. O `pnpm app` compila o Swift ao lado do daemon; no `pnpm dev`, ele é compilado na primeira vez. O esquema é montado em código porque as macros `@Generable` só vêm com o Xcode.
- **VPS** (`vps/instalar.sh`, Ubuntu 24.04): o espaço de trabalho da pessoa numa máquina dela, sem containers. O daemon roda como serviço do usuário `studio`, só em 127.0.0.1, atrás de um Cloudflare Tunnel com Cloudflare Access na frente; nenhuma porta aberta além do SSH (só com chave). OpenVPN do trabalho opcional (`openvpn-client@trabalho`). Login do studio com verificação em duas etapas (TOTP, `totp.ts`, ligada em Minha conta). O que era do Mac tem par lá:
  - IA da Apple → Claude Haiku (`viaHaiku` em `apple-ia.ts`), que gasta um pouco do limite da assinatura;
  - Quick Look → LibreOffice (`preview.ts`); PDF dos tutoriais → Chromium do Playwright;
  - navegador → Chromium sem janela do daemon (`navegador-servidor.ts`), com a aba ativa ao vivo na tela por `/ws/navegador` e clique/teclado por ela; dentro do app do Mac continua o do app (`doApp`);
  - microfone → `daemon/native/voz.cpp` (mesmo protocolo do Swift), compilado pelo instalador em `~/.studio/voz`; sem GPU, uns 10–15 s por frase;
  - avisos do macOS → Web Push (`push.ts`, tabela `push_inscricoes`, chaves VAPID em `vapid.json`); no iPhone só com o studio instalado na tela de início.
- **App do Mac como cliente** (Conexões → App do Mac, `servidor.json` na pasta do app): não sobe daemon e abre o endereço da VPS; avisos do macOS pelo `/ws/notifications` com os cookies da janela; o microfone transcreve no Mac (`app/voz-local.mjs`) com a lista de termos de `/api/voz/vocabulario`; o navegador é o da VPS.
- **Adaptador de agente**: não reimplementamos o agente. `daemon/src/agents/claude.ts` embrulha o Claude Code (Agent SDK); é o que roda o Quadro, os Tutoriais e os rascunhos com IA.

## Git

- Nunca commitar segredos: `.env`, `.pem` e afins ficam fora do git e do contexto.

## Visual

Referência: app da ElevenLabs (`docs/design/referencias/`). Tokens em `docs/design/mockup_build.py`.

Redesenho de dez/2026 (Figma "david", página "david the studio"): mais "gordinho", com raios maiores, controles de 36–40 px, botões em pílula semibold e item ativo do menu branco e elevado.

- Fundo branco, texto `#0a0a0a`, secundário `#737373`, bordas `#e5e5e5` / `#efefef`.
- Sidebar `#f7f7f6`; item ativo branco com borda e sombra leve. Logo é o cachorro do ícone do app do Mac (`ui/public/icone.png`).
- Botão primário preto; abas em pílula cinza; badges verdes/azuis/âmbar suaves; tabelas limpas; painel de configuração à direita.
- Inter na interface inteira, Geist Mono para código e caminhos. Logo "david the studio" em Inter semibold minúsculo.
- Componentes vêm do shadcn/ui ajustado a esses tokens; não criar componente próprio quando o shadcn já tem.

## Convenções

- Interface e textos em português do Brasil.
- Escopo exato do pedido; sem mecanismo para problema que ainda não existe. Se parecer faltar algo, propor antes.
- Comentário só para o "por que" não óbvio, 1–2 linhas.
- O usuário quer o mínimo de terminal: tudo que der deve ser feito pela tela.
