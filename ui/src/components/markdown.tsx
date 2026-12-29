import { Children, createContext, isValidElement, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize from 'rehype-sanitize'
import { Link } from 'react-router'
import { Check, ChevronRight, Copy, TriangleAlert, X } from 'lucide-react'
import { cn } from '@/lib/utils'

// No chat da Oficina os blocos de código vêm fechados.
const CodigoFechado = createContext(false)
const LINHAS_A_VISTA = 3
// Quem usa o Markdown decide o que fazer com o caminho de um arquivo clicado.
export const AbrirArquivo = createContext<((caminho: string) => void) | null>(null)
const CAMINHO = /^[\w@.~/[\]-]+\.(?:[cm]?[jt]sx?|json|mdx?|py|css|html|sql|sh|ya?ml|toml|vue|go|rs|java|rb|php|swift|txt|csv|log|conf)(?::\d+(?:-\d+)?)?$/

const components: Components = {
  h1: ({ children }) => <h3 className="text-[16px] font-semibold tracking-[-0.01em]">{children}</h3>,
  h2: ({ children }) => <h4 className="text-[15px] font-semibold tracking-[-0.01em]">{children}</h4>,
  h3: ({ children }) => <h5 className="font-semibold">{children}</h5>,
  h4: ({ children }) => <h6 className="font-medium">{children}</h6>,
  p: ({ children }) => <p>{children}</p>,
  strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
  // Link para uma tela do studio (ex.: /demandas/891) navega aqui mesmo; os outros abrem fora.
  a: ({ href, children }) =>
    href?.startsWith('/') ? (
      <Link to={href} className="font-medium underline decoration-line-strong underline-offset-2 hover:decoration-muted-foreground">
        {children}
      </Link>
    ) : (
      <a href={href} target="_blank" rel="noreferrer" className="underline decoration-line-strong underline-offset-2 hover:decoration-muted-foreground">
        {children}
      </a>
    ),
  // remark-gfm marca checklists (- [ ]) com essas classes; sem bolinha, só a caixa.
  ul: ({ className, children }) => (
    <ul className={cn('flex flex-col gap-1', className === 'contains-task-list' ? 'pl-0.5' : 'list-disc pl-5 marker:text-faint')}>{children}</ul>
  ),
  ol: ({ children }) => <ol className="flex list-decimal flex-col gap-1 pl-5 marker:text-faint">{children}</ol>,
  li: ({ className, children }) => (
    <li className={cn('pl-0.5 [&>ol]:mt-1 [&>ul]:mt-1', className === 'task-list-item' && 'list-none')}>{children}</li>
  ),
  input: ({ checked }) => (
    <span
      className={cn(
        'mr-2 inline-flex size-[15px] translate-y-[2px] items-center justify-center rounded-[4px] border',
        checked ? 'border-primary bg-primary text-primary-foreground' : 'border-line-strong',
      )}
    >
      {checked && <Check className="size-2.5" strokeWidth={3} />}
    </span>
  ),
  blockquote: ({ children }) => <blockquote className="border-l-2 border-border pl-3 text-muted-foreground">{children}</blockquote>,
  hr: () => <hr className="border-line" />,
  img: ({ src, alt }) => <img src={src} alt={alt ?? ''} className="max-w-full rounded-[10px] border border-line" />,
  code: ({ children }) => <Codigo>{children}</Codigo>,
  pre: ({ children }) => {
    const code = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children.props : {}
    const lang = /language-(\S+)/.exec(code.className ?? '')?.[1]
    return <CodeBlock lang={lang} text={String(code.children ?? '').replace(/\n$/, '')} />
  },
  figure: ({ children }) => <>{children}</>,
  table: ({ children }) => <Tabela>{children}</Tabela>,
  th: ({ children, style }) => <th style={style}>{children}</th>,
  td: ({ children, style }) => (
    <td style={style}>
      <div>{comIcone(children)}</div>
    </td>
  ),
}

const ICONES = { '✅': [Check, 'text-success'], '❌': [X, 'text-destructive'], '⚠': [TriangleAlert, 'text-warning'] } as const
function comIcone(children: ReactNode) {
  const [primeiro, ...resto] = Children.toArray(children)
  const m = typeof primeiro === 'string' && primeiro.match(/^\s*(✅|❌|⚠)\uFE0F?\s*/)
  if (!m) return children
  const [Icone, cor] = ICONES[m[1] as keyof typeof ICONES]
  const [palavra, ...outras] = (primeiro as string).slice(m[0].length).split(/(?=\s)/)
  return (
    <>
      {/* O ícone não se separa da primeira palavra. */}
      <span className="whitespace-nowrap">
        <Icone aria-label={m[1]} className={cn('mr-1.5 inline size-[15px] -translate-y-px', cor)} strokeWidth={2.25} />
        {palavra}
      </span>
      {outras.join('')}
      {resto}
    </>
  )
}

// Quando não cabe na largura, cada linha vira um bloco com o nome da coluna ao lado do valor (estilos em index.css).
function Tabela({ children }: { children: ReactNode }) {
  const caixa = useRef<HTMLDivElement>(null)
  const precisa = useRef(0)
  const [empilhada, setEmpilhada] = useState(false)
  useLayoutEffect(() => {
    const c = caixa.current!
    const nomes = [...c.querySelectorAll('thead th')].map((th) => th.textContent ?? '')
    const linhas = [...c.querySelectorAll('tbody tr')]
    c.dataset.colunas = String(nomes.length)
    for (const l of linhas) [...l.children].forEach((td, i) => ((td as HTMLElement).dataset.nome = nomes[i] ?? ''))
    const regular = nomes.length > 1 && linhas.every((l) => l.children.length === nomes.length)
    const medir = () => {
      if (empilhada) return void (c.clientWidth >= precisa.current && setEmpilhada(false))
      if (!regular || c.scrollWidth <= c.clientWidth + 1) return
      precisa.current = c.scrollWidth
      setEmpilhada(true)
    }
    const ro = new ResizeObserver(medir)
    ro.observe(c)
    medir()
    return () => ro.disconnect()
  }, [children, empilhada])
  return (
    <div ref={caixa} data-empilhada={empilhada || undefined} className="tabela overflow-x-auto">
      <table>{children}</table>
    </div>
  )
}

function Codigo({ children }: { children: ReactNode }) {
  const abrir = useContext(AbrirArquivo)
  const classe = 'rounded-[5px] border border-line bg-surface-2 px-[5px] py-px font-mono text-[12.5px] text-body'
  if (!abrir || typeof children !== 'string' || !CAMINHO.test(children)) return <code className={classe}>{children}</code>
  return (
    <button type="button" title="Abrir no editor" onClick={() => abrir(children)} className="inline text-left">
      <code className={cn(classe, 'cursor-pointer hover:border-line-strong hover:text-foreground')}>{children}</code>
    </button>
  )
}

function CodeBlock({ lang, text }: { lang?: string; text: string }) {
  const [copied, setCopied] = useState(false)
  const linhas = text.split('\n').length
  const fechavel = useContext(CodigoFechado) && linhas > LINHAS_A_VISTA
  const [aberto, setAberto] = useState(false)
  const copy = () =>
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  return (
    <div className="group overflow-hidden rounded-[12px] border border-line bg-surface">
      <div className={cn('flex h-8 items-center justify-between pr-1.5 pl-3', (!fechavel || aberto) && 'border-b border-line')}>
        {fechavel ? (
          <button type="button" aria-expanded={aberto} onClick={() => setAberto(!aberto)} className="flex h-full min-w-0 flex-1 items-center gap-1.5 text-left font-mono text-[11.5px] text-muted-foreground hover:text-foreground">
            {lang ?? 'código'}, {linhas} linhas
            <ChevronRight className={cn('size-3.5 transition-transform', aberto && 'rotate-90')} />
          </button>
        ) : (
          <span className="font-mono text-[11.5px] text-muted-foreground">{lang ?? 'código'}</span>
        )}
        <button
          type="button"
          onClick={copy}
          className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-accent hover:text-foreground"
        >
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
          {copied ? 'Copiado' : 'Copiar'}
        </button>
      </div>
      {(!fechavel || aberto) && <pre className="overflow-x-auto px-3 py-2.5 font-mono text-[12px] leading-[1.65] text-body">{text}</pre>}
    </div>
  )
}

export function Markdown({ text, className, codigoFechado = false }: { text: string; className?: string; codigoFechado?: boolean }) {
  return (
    <CodigoFechado value={codigoFechado}>
    <div className={cn('flex min-w-0 flex-col gap-2.5 leading-relaxed break-words', className)}>
      {/* O OpenProject guarda tabelas como HTML dentro do markdown; sanitize tira scripts e atributos perigosos. */}
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw, rehypeSanitize]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
    </CodigoFechado>
  )
}
