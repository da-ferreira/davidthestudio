// Navegador do studio: abas nativas (WebContentsView) desenhadas sobre a área da Oficina.
// A tela diz onde ficam e se aparecem; o Claude controla pelas ferramentas navegador_* do daemon.
import { ipcMain, session, WebContentsView } from 'electron'

const MAX_CONSOLE = 200
const MAX_TEXTO = 8000

// Marca os elementos clicáveis e campos visíveis com data-studio-ref e devolve um resumo da página.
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

const achar = (ref, texto) => `(() => {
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

export function createNavegador({ getWin, revelar }) {
  const ses = session.fromPartition('persist:navegador')
  const tabs = []
  let seq = 0
  let ativa = null
  let visivel = false
  let area = null
  let agenteEm = 0
  const log = []

  const tab = (id = ativa) => tabs.find((t) => t.id === id)
  const estado = () => ({
    tabs: tabs.map((t) => ({ id: t.id, title: t.view.webContents.getTitle() || 'Nova aba', url: t.view.webContents.getURL(), loading: t.view.webContents.isLoading() })),
    ativa,
    voltar: !!tab()?.view.webContents.navigationHistory.canGoBack(),
    avancar: !!tab()?.view.webContents.navigationHistory.canGoForward(),
    agente: Date.now() - agenteEm < 10_000,
    log: log.slice(-5),
    erros: tab()?.console.filter((c) => c.level === 'error').length ?? 0,
  })
  const avisar = () => getWin()?.webContents.send('nav:estado', estado())

  function aplicar() {
    const win = getWin()
    if (!win) return
    const filhos = win.contentView.children
    for (const t of tabs) {
      const mostra = visivel && area && t.id === ativa
      if (mostra) {
        if (!filhos.includes(t.view)) win.contentView.addChildView(t.view)
        t.view.setBounds(area)
      } else if (filhos.includes(t.view)) win.contentView.removeChildView(t.view)
    }
  }

  function novaAba(url) {
    const view = new WebContentsView({ webPreferences: { session: ses, sandbox: true } })
    // Sem tamanho a página não tem layout: o Claude leria uma página vazia antes de a tela mostrar o navegador.
    view.setBounds(area ?? { x: 0, y: 0, width: 1280, height: 800 })
    const t = { id: String(++seq), view, console: [] }
    const wc = view.webContents
    for (const ev of ['page-title-updated', 'did-navigate', 'did-navigate-in-page', 'did-start-loading', 'did-stop-loading']) wc.on(ev, avisar)
    wc.on('console-message', (e) => {
      t.console.push({ level: e.level, text: e.message, at: new Date().toISOString().slice(11, 19), onde: `${e.sourceId?.split('/').pop() ?? ''}:${e.lineNumber ?? ''}` })
      if (t.console.length > MAX_CONSOLE) t.console.shift()
      if (e.level === 'error') avisar()
    })
    // Popup e target=_blank viram aba nova aqui dentro.
    wc.setWindowOpenHandler(({ url: u }) => {
      novaAba(u)
      return { action: 'deny' }
    })
    tabs.push(t)
    ativa = t.id
    if (url) wc.loadURL(url).catch(() => {})
    aplicar()
    avisar()
    return t
  }

  function fechar(id) {
    const i = tabs.findIndex((t) => t.id === id)
    if (i < 0) return
    const [t] = tabs.splice(i, 1)
    getWin()?.contentView.removeChildView(t.view)
    t.view.webContents.close()
    if (ativa === id) ativa = tabs[Math.min(i, tabs.length - 1)]?.id ?? null
    aplicar()
    avisar()
  }

  const comHttp = (u) => (/^[a-z]+:\/\//i.test(u) ? u : /^(localhost|127\.|\d+\.\d+\.\d+\.\d+)/.test(u) ? `http://${u}` : `https://${u}`)

  // Ações da tela (barra de endereço, abas, voltar).
  ipcMain.handle('nav:acao', (_e, { op, arg }) => {
    const wc = tab()?.view.webContents
    if (op === 'estado') return estado()
    if (op === 'ir') (wc ? wc.loadURL(comHttp(arg)) : Promise.resolve(novaAba(comHttp(arg)))).catch(() => {})
    if (op === 'nova') novaAba(arg ? comHttp(arg) : 'about:blank')
    if (op === 'fechar') fechar(arg)
    if (op === 'selecionar') {
      ativa = arg
      aplicar()
    }
    if (op === 'voltar') wc?.navigationHistory.goBack()
    if (op === 'avancar') wc?.navigationHistory.goForward()
    if (op === 'recarregar') wc?.reload()
    if (op === 'externo' && wc) import('electron').then(({ shell }) => shell.openExternal(wc.getURL()))
    avisar()
    return estado()
  })
  ipcMain.on('nav:layout', (_e, l) => {
    visivel = !!l?.visivel
    area = l?.area ? { x: Math.round(l.area.x), y: Math.round(l.area.y), width: Math.round(l.area.width), height: Math.round(l.area.height) } : null
    aplicar()
  })

  const esperar = (wc) =>
    new Promise((r) => {
      if (!wc.isLoading()) return setTimeout(r, 400)
      const fim = () => setTimeout(r, 300)
      wc.once('did-stop-loading', fim)
      setTimeout(r, 15_000)
    })

  function registrar(texto) {
    agenteEm = Date.now()
    log.push(texto)
    if (log.length > 20) log.shift()
    avisar()
    setTimeout(avisar, 10_500)
  }

  // Pedidos do Claude (via daemon): devolvem texto, ou { image } para a captura de tela.
  async function executar(op, a = {}) {
    if (op === 'abrir') {
      revelar()
      const t = a.nova_aba || !tab() ? novaAba() : tab()
      const url = comHttp(String(a.url ?? ''))
      registrar(`abriu ${url}`)
      await t.view.webContents.loadURL(url).catch((e) => {
        if (!String(e.message).includes('ERR_ABORTED')) throw e
      })
      await esperar(t.view.webContents)
      return `Aberto: ${t.view.webContents.getTitle()} (${t.view.webContents.getURL()}). Use navegador_ler para ver os elementos.`
    }
    const t = tab()
    if (!t) throw new Error('Nenhuma página aberta: use navegador_abrir primeiro')
    const wc = t.view.webContents
    if (op === 'ler') return await wc.executeJavaScript(LER)
    if (op === 'clicar') {
      const ok = await wc.executeJavaScript(`(() => { const el = ${achar(a.ref, a.texto)}; if (!el) return false; el.click(); return (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 60) || true })()`)
      if (!ok) throw new Error('Elemento não encontrado; leia a página de novo com navegador_ler')
      registrar(`clicou em “${ok === true ? a.ref ?? a.texto : ok}”`)
      await esperar(wc)
      return `Clicou. Página: ${wc.getTitle()} (${wc.getURL()})`
    }
    if (op === 'digitar') {
      const ok = await wc.executeJavaScript(`(() => { const el = ${achar(a.ref, a.texto_do_elemento)}; if (!el) return false; el.focus(); if ('select' in el) el.select(); return true })()`)
      if (!ok) throw new Error('Campo não encontrado; leia a página de novo com navegador_ler')
      // insertText dispara os eventos de digitação de verdade, que React e afins escutam.
      await wc.insertText(String(a.texto ?? ''))
      if (a.enter) for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: 'Return' })
      registrar(`digitou no campo ${a.ref ?? ''}`)
      await esperar(wc)
      return 'Digitado.'
    }
    if (op === 'print') {
      registrar('tirou um print da página')
      let img = await wc.capturePage()
      if (img.getSize().width > 1400) img = img.resize({ width: 1400 })
      return { image: img.toPNG().toString('base64') }
    }
    if (op === 'console') {
      const itens = t.console.slice(-Number(a.quantos ?? 50))
      const nivel = { debug: 'debug', info: 'log', warning: 'aviso', error: 'erro' }
      return itens.length ? itens.map((c) => `${c.at} ${nivel[c.level] ?? c.level} ${c.text} (${c.onde})`).join('\n') : 'Console vazio.'
    }
    if (op === 'js') {
      registrar('rodou um script na página')
      const r = await wc.executeJavaScript(String(a.codigo ?? ''))
      return typeof r === 'string' ? r : JSON.stringify(r, null, 2) ?? 'undefined'
    }
    if (op === 'voltar') {
      wc.navigationHistory.goBack()
      await esperar(wc)
      return `Voltou: ${wc.getURL()}`
    }
    throw new Error(`Ação desconhecida: ${op}`)
  }

  return { executar, aplicar }
}
