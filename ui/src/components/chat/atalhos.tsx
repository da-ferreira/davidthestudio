import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'

const GRUPOS: [string, [string, string][]][] = [
  [
    'Escrever',
    [
      ['Enter', 'Enviar, ou pôr na fila'],
      ['⌘ Enter', 'Enviar já, sem esperar a fila'],
      ['⇧ Enter', 'Pular linha'],
      ['↑ ↓', 'Suas mensagens anteriores; com fila, traz de volta'],
      ['⌃ R', 'Procurar no que você já mandou'],
      ['Tab', 'Usar a sugestão ou completar'],
      ['⌃ S', 'Guardar o rascunho e devolver depois'],
      ['Esc Esc', 'Apagar o rascunho (↑ traz de volta)'],
      ['/  @  !', 'Comando, arquivo, terminal'],
    ],
  ],
  [
    'Enquanto ele trabalha',
    [
      ['Esc', 'Parar'],
      ['⌃ B', 'Deixar o comando em segundo plano'],
      ['⌘ ;', 'Perguntar à parte'],
      ['1 a 9', 'Escolher a resposta'],
      ['⇧ Tab', 'Trocar o modo, ou responder “Sempre”'],
    ],
  ],
  [
    'Conversa',
    [
      ['Esc Esc', 'Voltar no tempo, com a caixa vazia'],
      ['⌘ F', 'Buscar na conversa'],
      ['⌃ O', 'Abrir ou recolher todos os passos'],
      ['⌥ ↑ ↓', 'Pular entre as suas mensagens'],
      ['⌘ ⇧ D', 'Alterações'],
      ['⌘ \\', 'Fechar o painel'],
    ],
  ],
  [
    'Temas e modelo',
    [
      ['⌘ N', 'Novo tema'],
      ['⌃ Tab', 'Próximo tema'],
      ['⌘ ⇧ [ ]', 'Tema anterior e próximo'],
      ['⌥ P', 'Modelo'],
      ['⇧ ↑ ↓', 'Quanto ele pensa, com a caixa vazia'],
      ['⌘ ⇧ M', 'Modo'],
      ['⌘ ⇧ T', 'Terminal'],
      ['⌘ ⇧ B', 'Navegador'],
    ],
  ],
]

export function Atalhos({ onFechar }: { onFechar: () => void }) {
  return (
    <Dialog open onOpenChange={(v) => !v && onFechar()}>
      <DialogContent aria-describedby={undefined} className="max-h-[86vh] overflow-y-auto sm:max-w-[760px]">
        <DialogTitle>Atalhos</DialogTitle>
        <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
          {GRUPOS.map(([nome, linhas]) => (
            <section key={nome}>
              <h3 className="pb-1.5 text-[13px] text-muted-foreground">{nome}</h3>
              {linhas.map(([tecla, oque]) => (
                <div key={tecla + oque} className="flex gap-3 border-b border-line py-1.5 text-[13.5px] last:border-0">
                  <kbd className="w-[72px] shrink-0 font-sans whitespace-nowrap text-muted-foreground">{tecla}</kbd>
                  <span>{oque}</span>
                </div>
              ))}
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
