import path from 'node:path'
import { chromium, type BrowserContext, type CDPSession, type Page } from 'playwright-core'
import type { NavEstado, NavRemotoIn, NavRemotoOut } from '@studio/shared'
import { DATA_DIR } from './db.ts'
import type { ToolResult } from './studio-tools.ts'

// Navegador do studio na VPS: um Chromium sem janela, com os logins na pasta de dados. A tela vê a aba ativa
// ao vivo (screencast do DevTools) e manda clique, rolagem e teclado; o Claude usa as mesmas ações do app do Mac.
const MAX_CONSOLE = 200
const MAX_TEXTO = 8000

// Iguais aos do app/navegador.mjs, que roda no Electron.
const LER = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' }
  const nome = (el) => (el.getAttribute('aria-label') || el.labels?.[0]?.innerText || el.placeholder || el.innerText || el.value || el.title || el.name || '').trim().replace(/\\s+/g, ' ').slice(0, 80)
  let n = 0
  const linhas = []
  for (const el of document.querySelectorAll('a[href], button, input, textarea, select, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [contenteditable=true]')) {
    if (!vis(el) || el.disabled) continue
    const ref = String(++n)
    el.setAttribute('data-studio-ref', ref)
    const tipo = el.tagName === 'INPUT' ? 'campo ' + (el.type || 'text') : el.tagName === 'A' ? 'link' : el.tagName === 'TEXTAREA' ? 'campo texto' : el.tagName === 'SELECT' ? 'lista' : 'botão'
    linhas.push('[' + ref + '] ' + tipo + ' "' + nome(el) + '"' + (el.tagName === 'INPUT' && el.value && el.type !== 'password' ? ' = "' + el.value.slice(0, 60) + '"' : ''))
    if (n >= 300) break
  }
  const texto = document.body ? document.body.innerText.replace(/\\n{3,}/g, '\\n\\n') : ''
  return 'Título: ' + document.title + '\\nEndereço: ' + location.href + '\\n\\nElementos (use o número em navegador_clicar e navegador_digitar):\\n' + linhas.join('\\n') + '\\n\\nTexto da página:\\n' + texto.slice(0, ${MAX_TEXTO})
})()`

const achar = (ref: unknown, texto: unknown) => `(() => {
  const ref = ${JSON.stringify(ref ?? null)}, texto = ${JSON.stringify(texto ?? null)}
  let el = ref ? document.querySelector('[data-studio-ref="' + ref + '"]') : null
  if (!el && texto) {
    const t = texto.toLowerCase()
    el = [...document.querySelectorAll('a, button, [role=button], [role=link], [role=tab], label, input[type=submit]')].find((e) => (e.innerText || e.value || e.getAttribute('aria-label') || '').trim().toLowerCase().includes(t))
  }
  if (!el) return null
  el.scrollIntoView({ block: 'center' })
  return el
})()`

type Aba = { id: string; page: Page; console: { level: string; text: string; at: string; onde: string }[] }

let contexto: Promise<BrowserContext> | null = null
const abas: Aba[] = []
let ativa: string | null = null
let seq = 0
let agenteEm = 0
const log: string[] = []
// Cada tela conectada; só as que estão com o painel aberto (ver) recebem a imagem.
const telas = new Map<(m: NavRemotoOut) => void, { ver: boolean }>()
const olhando = () => [...telas.values()].some((t) => t.ver)
let tamanho = { width: 1280, height: 800 }

const aba = (id = ativa) => abas.find((a) => a.id === id)
const comHttp = (u: string) => (/^[a-z]+:\/\//i.test(u) ? u : /^(localhost|127\.|\d+\.\d+\.\d+\.\d+)/.test(u) ? `http://${u}` : `https://${u}`)

async function abrirContexto() {
  contexto ??= chromium.launchPersistentContext(path.join(DATA_DIR, 'navegador'), { headless: true, viewport: tamanho, locale: 'pt-BR' }).then((c) => {
    c.on('close', () => {
      contexto = null
      abas.splice(0)
      ativa = null
    })
    return c
  })
  return contexto
}

async function estado(): Promise<NavEstado> {
  const a = aba()
  return {
    tabs: await Promise.all(abas.map(async (t) => ({ id: t.id, title: (await t.page.title().catch(() => '')) || 'Nova aba', url: t.page.url(), loading: false }))),
    ativa,
    voltar: !!a,
    avancar: !!a,
    agente: Date.now() - agenteEm < 10_000,
    log: log.slice(-5),
    erros: a?.console.filter((c) => c.level === 'error').length ?? 0,
  }
}

const avisar = () => {
  if (!telas.size) return
  void estado().then((e) => telas.forEach((_, f) => f({ tipo: 'estado', estado: e })))
}

function registrar(texto: string) {
  agenteEm = Date.now()
  log.push(texto)
  if (log.length > 20) log.shift()
  avisar()
  setTimeout(avisar, 10_500)
}

async function novaAba(url?: string) {
  const c = await abrirContexto()
  // A primeira aba do perfil já vem aberta e vazia.
  const vazia = c.pages().find((p) => p.url() === 'about:blank' && !abas.some((a) => a.page === p))
  const page = vazia ?? (await c.newPage())
  const t: Aba = { id: String(++seq), page, console: [] }
  page.on('console', (m) => {
    const l = m.location()
    t.console.push({ level: m.type() === 'warning' ? 'warning' : m.type(), text: m.text(), at: new Date().toISOString().slice(11, 19), onde: `${l.url.split('/').pop() ?? ''}:${l.lineNumber}` })
    if (t.console.length > MAX_CONSOLE) t.console.shift()
    if (m.type() === 'error') avisar()
  })
  page.on('framenavigated', (f) => f === page.mainFrame() && avisar())
  page.on('load', avisar)
  // Popup e target=_blank viram aba nova aqui dentro.
  page.on('popup', async (p) => {
    const u = p.url()
    await p.close().catch(() => {})
    void novaAba(u)
  })
  page.on('close', () => {
    const i = abas.indexOf(t)
    if (i >= 0) abas.splice(i, 1)
    if (ativa === t.id) ativa = abas[Math.min(i, abas.length - 1)]?.id ?? null
    void transmitir()
    avisar()
  })
  abas.push(t)
  ativa = t.id
  if (url) await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {})
  void transmitir()
  avisar()
  return t
}

const esperar = (p: Page) => p.waitForLoadState('domcontentloaded', { timeout: 15_000 }).catch(() => {}).then(() => p.waitForTimeout(400))

// Pedidos do Claude: devolvem texto, ou { image } para a captura de tela.
export async function executar(op: string, a: Record<string, unknown> = {}): Promise<ToolResult> {
  if (op === 'abrir') {
    const url = comHttp(String(a.url ?? ''))
    registrar(`abriu ${url}`)
    const t = a.nova_aba || !aba() ? await novaAba() : aba()!
    await t.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch((e: Error) => {
      if (!e.message.includes('ERR_ABORTED')) throw e
    })
    await esperar(t.page)
    return `Aberto: ${await t.page.title()} (${t.page.url()}). Use navegador_ler para ver os elementos.`
  }
  const t = aba()
  if (!t) throw new Error('Nenhuma página aberta: use navegador_abrir primeiro')
  const p = t.page
  if (op === 'ler') return (await p.evaluate(LER)) as string
  if (op === 'clicar') {
    const ok = await p.evaluate(`(() => { const el = ${achar(a.ref, a.texto)}; if (!el) return false; el.click(); return (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 60) || true })()`)
    if (!ok) throw new Error('Elemento não encontrado; leia a página de novo com navegador_ler')
    registrar(`clicou em “${ok === true ? (a.ref ?? a.texto) : ok}”`)
    await esperar(p)
    return `Clicou. Página: ${await p.title()} (${p.url()})`
  }
  if (op === 'digitar') {
    const ok = await p.evaluate(`(() => { const el = ${achar(a.ref, a.texto_do_elemento)}; if (!el) return false; el.focus(); if ('select' in el) el.select(); return true })()`)
    if (!ok) throw new Error('Campo não encontrado; leia a página de novo com navegador_ler')
    await p.keyboard.insertText(String(a.texto ?? ''))
    if (a.enter) await p.keyboard.press('Enter')
    registrar(`digitou no campo ${a.ref ?? ''}`)
    await esperar(p)
    return 'Digitado.'
  }
  if (op === 'print') {
    registrar('tirou um print da página')
    return { image: (await p.screenshot({ type: 'png' })).toString('base64') }
  }
  if (op === 'console') {
    const itens = t.console.slice(-Number(a.quantos ?? 50))
    const nivel: Record<string, string> = { debug: 'debug', info: 'log', log: 'log', warning: 'aviso', error: 'erro' }
    return itens.length ? itens.map((c) => `${c.at} ${nivel[c.level] ?? c.level} ${c.text} (${c.onde})`).join('\n') : 'Console vazio.'
  }
  if (op === 'js') {
    registrar('rodou um script na página')
    const r = await p.evaluate(String(a.codigo ?? ''))
    return typeof r === 'string' ? r : (JSON.stringify(r, null, 2) ?? 'undefined')
  }
  if (op === 'voltar') {
    await p.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {})
    return `Voltou: ${p.url()}`
  }
  throw new Error(`Ação desconhecida: ${op}`)
}

// Transmite a aba ativa para quem está olhando; sem ninguém olhando, nada é capturado.
let cdp: { aba: Aba; s: CDPSession } | null = null
async function transmitir() {
  const t = olhando() ? aba() : undefined
  if (cdp && cdp.aba === t) return
  const antes = cdp
  cdp = null
  await antes?.s.detach().catch(() => {})
  if (!t) return
  const s = await t.page.context().newCDPSession(t.page)
  cdp = { aba: t, s }
  s.on('Page.screencastFrame', (f: { data: string; sessionId: number }) => {
    s.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
    telas.forEach((v, fn) => v.ver && fn({ tipo: 'quadro', jpeg: f.data }))
  })
  await s.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: tamanho.width, maxHeight: tamanho.height }).catch(() => {})
}

const TECLAS = new Set(['Enter', 'Backspace', 'Tab', 'Escape', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'])

// O que a tela manda: ações da barra (as mesmas do app do Mac) e o mouse e o teclado sobre a imagem.
async function daTela(m: NavRemotoIn, quem: { ver: boolean }) {
  if (m.tipo === 'ver') {
    quem.ver = m.ligado
    await transmitir()
    return
  }
  if (m.tipo === 'acao') {
    const t = aba()
    const { op, arg } = m
    if (op === 'ir') t ? await t.page.goto(comHttp(String(arg)), { waitUntil: 'domcontentloaded' }).catch(() => {}) : await novaAba(comHttp(String(arg)))
    if (op === 'nova') await novaAba(arg ? comHttp(String(arg)) : undefined)
    if (op === 'fechar') await aba(String(arg))?.page.close()
    if (op === 'selecionar' && aba(String(arg))) {
      ativa = String(arg)
      await aba()!.page.bringToFront()
      await transmitir()
    }
    if (op === 'voltar') await t?.page.goBack().catch(() => {})
    if (op === 'avancar') await t?.page.goForward().catch(() => {})
    if (op === 'recarregar') await t?.page.reload().catch(() => {})
    avisar()
    return
  }
  if (m.tipo === 'tamanho') {
    tamanho = { width: Math.max(320, Math.round(m.width)), height: Math.max(240, Math.round(m.height)) }
    await Promise.all(abas.map((t) => t.page.setViewportSize(tamanho).catch(() => {})))
    const t = cdp
    cdp = null
    await t?.s.detach().catch(() => {})
    await transmitir()
    return
  }
  const p = aba()?.page
  if (!p) return
  if (m.tipo === 'mouse') {
    await p.mouse.move(m.x, m.y)
    if (m.evento === 'down') await p.mouse.down({ button: m.botao })
    if (m.evento === 'up') await p.mouse.up({ button: m.botao })
  }
  if (m.tipo === 'rolar') await p.mouse.wheel(m.dx, m.dy)
  if (m.tipo === 'tecla') TECLAS.has(m.tecla) || m.tecla.includes('+') ? await p.keyboard.press(m.tecla) : await p.keyboard.insertText(m.tecla)
  if (m.tipo === 'texto') await p.keyboard.insertText(m.texto)
}

export function conectarTela(enviar: (m: NavRemotoOut) => void) {
  const quem = { ver: false }
  telas.set(enviar, quem)
  void estado().then((e) => enviar({ tipo: 'estado', estado: e }))
  return {
    receber: (m: NavRemotoIn) => void daTela(m, quem).catch(() => {}),
    sair: () => {
      telas.delete(enviar)
      void transmitir()
    },
  }
}
