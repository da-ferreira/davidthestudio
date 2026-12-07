# david the studio

Orquestrador visual de agentes de código por **workspace**: uma pasta com vários repositórios + contexto (CLAUDE.md, AGENTS.md, memórias, skills), como `/Users/almeida/lp/agentia`. Fluxo: workspace → ticket → agente trabalha numa worktree → log/chat → diff → commit/PR.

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

- **Workspace**: pasta registrada no studio. Os repos são subpastas; a lista fica em `workspace.json` na raiz do workspace (nome, remote, branch padrão). O SQLite guarda só onde está cada workspace, não duplica o manifesto.
- **Ticket**: pedido ao agente. Tem repos afetados, modelo, status, `sessionId` do Claude e todos os eventos persistidos (o log sobrevive a reload e reinício do daemon).
- **Pasta da tarefa**: `~/.studio/tasks/<ticket>/` espelha o layout do workspace, com uma git worktree por repo afetado na branch `studio/<ticket>-<slug>`. O agente roda com `cwd` nela, então os caminhos citados no CLAUDE.md do workspace continuam válidos.
- **Terminal** (tela Oficina, rota `/terminais`): Claude interativo num pty, em qualquer pasta (projeto), com demanda opcional. O studio guarda o `sessionId` e retoma com `--resume`; o processo morre quando o daemon fecha. Os de ticket aparecem no projeto do workspace. Fundo sempre preto (#000) com Nerd Font, inclusive no tema claro. Protótipo em `docs/design/terminais.html`.
- **Painel lateral da Oficina** (`daemon/src/oficina.ts`, `ui/src/components/oficina-panel.tsx`), no jeito do app do Claude: Ambiente (pasta; branch, ou "Repositórios" quando há vários; instruções, memória), Contexto (% lida do JSONL da sessão; o detalhamento roda `/context` numa cópia não gravada da conversa), Alterações numa linha (+/− pelo `git diff --numstat` a cada 15 s com a janela visível; o diff completo só é montado ao abrir) e Arquivos embaixo (mostra tudo; pasta que é repo mostra a branch; .gitignore em cinza; botão direito cria, renomeia e apaga arquivo/pasta, apagar pede confirmação). O editor acompanha o arquivo pelo mtime: sem edição pendente recarrega sozinho; com edição, avisa, e o daemon recusa gravar por cima de uma versão mais nova.
- **Lousa** (`daemon/src/lousas.ts`, rota `/lousa`): quadros do Excalidraw por usuário. A IA desenha pelas ferramentas `listar_lousas`, `ver_lousa`, `criar_lousa` e `desenhar_na_lousa`, que estão no MCP "david" (Claude Code e Oficina) e no "Desenhar com IA" da tela. Ela manda esqueleto de elementos ou Mermaid, que ficam pendentes em `lousa_ops`, porque só um navegador converte. Quem monta é o montador (`ui/src/lib/lousa.ts`): no app do Mac, uma janela escondida (`/lousa-montador`); no navegador, a própria tela. O daemon mescla as gravações pela `version` de cada elemento. As fontes do Excalidraw são servidas em `/excalidraw/`.
- **Adaptador de agente**: não reimplementamos o agente. `daemon/src/agents/claude.ts` embrulha o Claude Code (Agent SDK) com a interface `start`, `onEvent`, `sendMessage`, `stop`, `resume`. Um adaptador Codex entra na fase 3 com a mesma interface; até lá não criar abstração extra.

## Git

- Commit com nome e e-mail do usuário do studio que aprovou e `Co-Authored-By` do agente.
- Um PR por repo afetado (`gh pr create`).
- Remover repo do workspace exige checar mudanças não commitadas, branches sem push e tickets ativos.
- Nunca commitar segredos: `.env`, `.pem` e afins ficam fora do git e do contexto.

## Visual

Referência: app da ElevenLabs (`docs/design/referencias/`). Tokens em `docs/design/mockup_build.py`.

- Fundo branco, texto `#0a0a0a`, secundário `#737373`, bordas `#e5e5e5` / `#efefef`.
- Sidebar quase branca (`#fcfcfc`, borda `#f0f0f0`, item ativo `#f2f2f2`), sem contraste forte com o conteúdo.
- Botão primário preto; abas em pílula cinza; badges verdes/azuis/âmbar suaves; tabelas limpas; painel de configuração à direita.
- Inter na interface inteira, Geist Mono para código e caminhos. Logo "david the studio" em Inter semibold minúsculo.
- Componentes vêm do shadcn/ui ajustado a esses tokens; não criar componente próprio quando o shadcn já tem.

## Convenções

- Interface e textos em português do Brasil.
- Escopo exato do pedido; sem mecanismo para problema que ainda não existe. Se parecer faltar algo, propor antes.
- Comentário só para o "por que" não óbvio, 1–2 linhas.
- O usuário quer o mínimo de terminal: tudo que der deve ser feito pela tela.
