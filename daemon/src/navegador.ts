import { randomUUID } from 'node:crypto'
import * as servidor from './navegador-servidor.ts'
import type { Tool, ToolResult } from './studio-tools.ts'

// Dentro do app do Mac o navegador é dele (app/navegador.mjs) e o daemon só repassa o pedido pelo canal do processo;
// sem o app (VPS), é o Chromium do próprio daemon.
export const doApp = !!process.send
const TIMEOUT_MS = 60_000
const waiting = new Map<string, { resolve: (r: ToolResult) => void; reject: (e: Error) => void }>()

process.on('message', (m: { kind?: string; id: string; result?: ToolResult; error?: string }) => {
  if (m?.kind !== 'nav') return
  const w = waiting.get(m.id)
  if (!w) return
  waiting.delete(m.id)
  if (m.error) w.reject(new Error(m.error))
  else w.resolve(m.result ?? '')
})

function pedir(op: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  if (!doApp) return servidor.executar(op, args)
  const id = randomUUID()
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    process.send!({ kind: 'nav', id, op, args })
    setTimeout(() => {
      if (waiting.delete(id)) reject(new Error('O navegador não respondeu a tempo'))
    }, TIMEOUT_MS).unref()
  })
}

const ONDE =
  'O navegador fica dentro do david the studio (Oficina → Navegador), com logins próprios, e a pessoa vê o que você faz, no Mac ou no celular. ' +
  'Prefira estas ferramentas ao Claude in Chrome: elas não mexem no Chrome da pessoa.'

export const NAVEGADOR_TOOLS: Tool<unknown>[] = [
  {
    name: 'navegador_abrir',
    description: `Abre um endereço no navegador do studio (na aba atual, ou numa nova com nova_aba). ${ONDE}`,
    inputSchema: { type: 'object', properties: { url: { type: 'string' }, nova_aba: { type: 'boolean' } }, required: ['url'] },
    run: (a) => pedir('abrir', a),
  },
  {
    name: 'navegador_ler',
    description: 'Lê a página aberta: título, endereço, os elementos clicáveis e campos numerados e o texto. Leia de novo depois de navegar, porque os números mudam.',
    inputSchema: { type: 'object', properties: {} },
    run: () => pedir('ler'),
  },
  {
    name: 'navegador_clicar',
    description: 'Clica num elemento pelo número que navegador_ler deu (ref) ou pelo texto visível dele.',
    inputSchema: { type: 'object', properties: { ref: { type: 'string' }, texto: { type: 'string' } } },
    run: (a) => pedir('clicar', a),
  },
  {
    name: 'navegador_digitar',
    description: 'Digita num campo (ref de navegador_ler), substituindo o que havia. enter: aperta Enter no fim.',
    inputSchema: { type: 'object', properties: { ref: { type: 'string' }, texto: { type: 'string' }, enter: { type: 'boolean' } }, required: ['ref', 'texto'] },
    run: (a) => pedir('digitar', a),
  },
  {
    name: 'navegador_print',
    description: 'Tira um print da página aberta, para ver o layout.',
    inputSchema: { type: 'object', properties: {} },
    run: () => pedir('print'),
  },
  {
    name: 'navegador_console',
    description: 'Mensagens do console da página aberta (erros, avisos e logs), as mais recentes por último.',
    inputSchema: { type: 'object', properties: { quantos: { type: 'number' } } },
    run: (a) => pedir('console', a),
  },
  {
    name: 'navegador_js',
    description: 'Roda JavaScript na página aberta e devolve o resultado (o valor da última expressão; pode ser uma Promise).',
    inputSchema: { type: 'object', properties: { codigo: { type: 'string' } }, required: ['codigo'] },
    run: (a) => pedir('js', a),
  },
  {
    name: 'navegador_voltar',
    description: 'Volta para a página anterior.',
    inputSchema: { type: 'object', properties: {} },
    run: () => pedir('voltar'),
  },
]
