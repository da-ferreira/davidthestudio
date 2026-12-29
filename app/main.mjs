// App do Mac: sobe o daemon (o mesmo do servidor) como processo filho e abre a tela dele numa janela.
// Ligado a uma VPS (servidor.json), não sobe daemon: a janela abre o endereço de lá, como um cliente.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, Notification, screen, session, shell, Tray } from 'electron'
import { createNavegador } from './navegador.mjs'
import { caminhosVoz, vozLocal } from './voz-local.mjs'

const PORT = 4747
const HERE = import.meta.dirname

app.setName('david the studio')
app.setPath('userData', path.join(app.getPath('appData'), 'david the studio'))
const SERVIDOR = path.join(app.getPath('userData'), 'servidor.json')
const REMOTO = (() => {
  try {
    return new URL(JSON.parse(fs.readFileSync(SERVIDOR, 'utf8')).url).origin
  } catch {
    return null
  }
})()
const ORIGIN = REMOTO ?? `http://127.0.0.1:${PORT}`
const DATA = path.join(app.getPath('userData'), 'dados')
const LOG = path.join(app.getPath('userData'), 'daemon.log')
const UI_LOG = path.join(app.getPath('userData'), 'tela.log')
const logUi = (text) => fs.appendFileSync(UI_LOG, `${new Date().toISOString()} ${text}\n`)

// app.quit() não para antes do ready: a segunda cópia chegava a abrir janela usando o daemon da primeira.
if (!app.requestSingleInstanceLock()) app.exit(0)

// Aberto pelo Finder, o app recebe um PATH mínimo; git, gh e docker estão no PATH do shell da pessoa.
function shellPath() {
  try {
    return execFileSync(process.env.SHELL || '/bin/zsh', ['-ilc', 'printf %s "$PATH"'], { encoding: 'utf8', timeout: 10_000 }).trim()
  } catch {
    return `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH}`
  }
}

let daemon
let win
let tray
let quick
let montador
let navegador

function startDaemon() {
  fs.mkdirSync(DATA, { recursive: true })
  const log = fs.openSync(LOG, 'a')
  daemon = spawn(process.execPath, [path.join(HERE, 'daemon', 'index.mjs')], {
    env: { ...process.env, PATH: shellPath(), ELECTRON_RUN_AS_NODE: '1', STUDIO_DATA: DATA, STUDIO_UI_DIR: path.join(HERE, 'ui'), STUDIO_PORT: String(PORT) },
    stdio: ['ignore', log, log, 'ipc'],
  })
  daemon.on('message', (m) => {
    if (m?.kind === 'notify') return showNotification(m)
    if (m?.kind === 'nav') {
      if (!navegador) return daemon?.send({ kind: 'nav', id: m.id, error: 'O navegador ainda não está pronto' })
      return navegador.executar(m.op, m.args).then(
        (result) => daemon?.send({ kind: 'nav', id: m.id, result }),
        (e) => daemon?.send({ kind: 'nav', id: m.id, error: e.message }),
      )
    }
    if (m?.kind !== 'pdf') return
    renderPdf(m.html).then(
      (pdf) => daemon?.send({ kind: 'pdf', id: m.id, pdf: pdf.toString('base64') }),
      (e) => daemon?.send({ kind: 'pdf', id: m.id, error: e.message }),
    )
  })
  daemon.on('exit', (code) => {
    daemon = null
    if (!quitting) {
      dialog.showErrorBox('O studio parou', `O daemon saiu com código ${code}. Detalhes em:\n${LOG}`)
      app.quit()
    }
  })
}

// Largura do conteúdo do tutorial (760 + margens): a página do PDF fica do tamanho dele, sem sobra dos lados.
const PDF_WIDTH = 824
// O PDF não aceita página com mais de 200 polegadas; tutoriais mais longos viram páginas da mesma largura.
const MAX_HEIGHT = 19_000

async function renderPdf(html) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-pdf-')), 'tutorial.html')
  fs.writeFileSync(file, html)
  const w = new BrowserWindow({ show: false, width: PDF_WIDTH, height: 1000, useContentSize: true, webPreferences: { sandbox: true } })
  try {
    await w.loadFile(file)
    const height = await w.webContents.executeJavaScript('Math.ceil(document.documentElement.scrollHeight) + 2')
    const pageHeight = height > MAX_HEIGHT ? Math.round(PDF_WIDTH * 1.414) : height
    return await w.webContents.printToPDF({ printBackground: true, margins: { top: 0, bottom: 0, left: 0, right: 0 }, pageSize: { width: PDF_WIDTH / 96, height: pageHeight / 96 } })
  } finally {
    w.destroy()
    fs.rmSync(path.dirname(file), { recursive: true, force: true })
  }
}

// Avisa pelo macOS mesmo com a janela em foco; o sino da tela mostra o histórico.
// Como no iTerm: sem aviso se a janela está na frente e já mostrando o que o link abre. O terminal visível
// vem da própria tela (data-terminal), porque a Oficina nem sempre põe o terminal aberto no endereço.
async function lookingAt(link) {
  if (!link || !win?.isFocused()) return false
  const to = new URL(link, ORIGIN)
  const terminal = to.searchParams.get('t')
  if (terminal) {
    const shown = await win.webContents.executeJavaScript('document.documentElement.dataset.terminal ?? ""').catch(() => '')
    if (shown === terminal) return true
  }
  const here = new URL(win.webContents.getURL())
  return here.pathname === to.pathname && [...to.searchParams].every(([k, v]) => here.searchParams.get(k) === v)
}

async function showNotification({ id, title, body, link }) {
  if (!Notification.isSupported() || (await lookingAt(link))) return
  const n = new Notification({ title, body })
  n.on('click', () => {
    if (!win) return openWindow(link)
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    win.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('studio-notification', { detail: ${JSON.stringify({ id, link })} }))`)
  })
  n.show()
}

async function waitHealth() {
  for (let i = 0; i < 150; i++) {
    try {
      if ((await fetch(`${ORIGIN}/api/health`)).ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`O daemon não respondeu. Detalhes em:\n${LOG}`)
}

// Sem a barra de título do macOS (fica escura no modo escuro); os três botões ficam sobre a tela.
function studioWindow(opts) {
  const w = new BrowserWindow({
    minWidth: 480,
    minHeight: 360,
    backgroundColor: '#ffffff',
    title: 'david the studio',
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 18, y: 18 },
    webPreferences: { preload: path.join(HERE, 'preload.cjs'), additionalArguments: REMOTO ? ['--studio-remoto'] : [] },
    ...opts,
  })
  // Links de fora (OpenProject, GitHub) abrem no navegador.
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(ORIGIN)) shell.openExternal(url)
    return { action: 'deny' }
  })
  w.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(ORIGIN)) return
    e.preventDefault()
    shell.openExternal(url)
  })
  // Em tela cheia o macOS esconde os botões da janela; a tela tira o espaço reservado a eles.
  const fullscreen = () => !w.isDestroyed() && w.webContents.executeJavaScript(`document.documentElement.toggleAttribute('data-fullscreen', ${w.isFullScreen()})`)
  w.on('enter-full-screen', fullscreen)
  w.on('leave-full-screen', fullscreen)
  w.webContents.on('did-finish-load', fullscreen)
  return w
}

function openWindow(link) {
  win = studioWindow({ width: 1440, height: 900, minWidth: 960, minHeight: 600 })
  watchWindow(win, 'janela')
  win.on('closed', () => (win = null))
  win.loadURL(link ? ORIGIN + link : ORIGIN)
}

// Uma tela do studio numa janela própria (sem o menu), ao lado da principal.
ipcMain.on('janela:abrir', (_e, link) => {
  if (typeof link !== 'string' || !link.startsWith('/')) return
  const w = studioWindow({ width: 1000, height: 760 })
  watchWindow(w, 'destacada')
  w.loadURL(ORIGIN + link)
})
ipcMain.on('janela:fixar', (e, sim) => BrowserWindow.fromWebContents(e.sender)?.setAlwaysOnTop(!!sim, 'floating'))

// Abre um link do studio na janela principal, criando ou trazendo ela para frente.
function openInMain(link) {
  quick?.hide()
  if (!win) return openWindow(link)
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  win.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('studio-open', { detail: ${JSON.stringify(link)} }))`)
}

const QUICK = { width: 420, height: 560 }
// Clicar no ícone com a janelinha aberta tira o foco dela antes do clique chegar; sem isso ela reabriria.
let hiddenAt = 0

// Janelinha do ícone no topo: fica carregada e escondida para abrir na hora.
function createQuick() {
  quick = new BrowserWindow({
    ...QUICK,
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: '#ffffff',
  })
  quick.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  quick.on('blur', () => {
    quick.hide()
    hiddenAt = Date.now()
  })
  quick.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(ORIGIN)) openInMain(url.slice(ORIGIN.length) || '/')
    else shell.openExternal(url)
    return { action: 'deny' }
  })
  // Esc devolve o foco ao app de onde a pessoa veio, como o Spotlight.
  quick.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape') return
    e.preventDefault()
    quick.hide()
    if (!win?.isFocused()) app.hide()
  })
  watchWindow(quick, 'rapido')
  quick.on('closed', () => (quick = null))
  quick.loadURL(`${ORIGIN}/rapido`)
}

// Pelo ícone abre logo abaixo dele; pelo atalho, no alto da tela onde está o mouse.
function showQuick(from) {
  if (!quick) createQuick()
  if (from && Date.now() - hiddenAt < 300) return
  let x, y
  if (from) {
    const display = screen.getDisplayMatching(from)
    x = Math.round(from.x + from.width / 2 - QUICK.width / 2)
    x = Math.max(display.workArea.x + 8, Math.min(x, display.workArea.x + display.workArea.width - QUICK.width - 8))
    y = from.y + from.height + 6
  } else {
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    x = Math.round(workArea.x + (workArea.width - QUICK.width) / 2)
    y = Math.round(workArea.y + workArea.height * 0.18)
  }
  quick.setPosition(x, y)
  quick.webContents.executeJavaScript(`window.dispatchEvent(new Event('studio-quick-show'))`)
  quick.show()
  quick.focus()
}

// Monta os desenhos que a IA manda para a Lousa: o Excalidraw só roda num navegador, e esta janela
// escondida fica aberta mesmo com a principal fechada.
function createMontador() {
  montador = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } })
  watchWindow(montador, 'lousa')
  montador.on('closed', () => (montador = null))
  montador.loadURL(`${ORIGIN}/lousa-montador`)
}

const SHORTCUT = 'Alt+Space'

function createTray() {
  // O sufixo Template faz o macOS pintar o ícone de preto ou branco conforme a barra.
  tray = new Tray(path.join(HERE, 'trayTemplate.png'))
  tray.setToolTip('david the studio')
  // Clicar no ícone com a janelinha aberta fecha; o macOS não tira o foco dela nesse clique.
  tray.on('click', () => {
    if (quick?.isVisible()) {
      quick.hide()
      hiddenAt = Date.now()
    } else showQuick(tray.getBounds())
  })
  tray.on('right-click', () =>
    tray.popUpContextMenu(
      Menu.buildFromTemplate([
        { label: 'Abrir studio', click: () => openInMain('/') },
        { label: 'Busca rápida', accelerator: SHORTCUT, click: () => showQuick(tray.getBounds()) },
        ...(pending ? [{ label: 'Atualizar studio…', click: confirmUpdate }] : []),
        { type: 'separator' },
        { label: 'Sair do studio', click: () => app.quit() },
      ]),
    ),
  )
  globalShortcut.register(SHORTCUT, () => showQuick())
}

// Atualização: o `pnpm app` grava dist/pronto.json no repo ao terminar o build. Quando é uma versão
// diferente da que está rodando, avisa; a troca só acontece depois que a pessoa confirma.
const VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(HERE, 'versao.json'), 'utf8'))
  } catch {
    return null
  }
})()
let pending = null
let notice = null

function readReady() {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(VERSION.repo, 'app/dist/pronto.json'), 'utf8'))
    return v.id !== VERSION.id ? v : null
  } catch {
    return null
  }
}

function checkUpdate() {
  const v = readReady()
  if (v?.id === pending?.id) return
  pending = v
  if (!v || !Notification.isSupported()) return
  // Guardada em variável: sem referência, o Electron pode descartar a notificação e o clique some.
  notice = new Notification({ title: 'Atualização do studio pronta', body: v.commit || 'Clique para atualizar' })
  notice.on('click', confirmUpdate)
  notice.show()
}

async function confirmUpdate() {
  if (!pending) return
  app.focus({ steal: true })
  const { response } = await dialog.showMessageBox({
    type: 'question',
    message: 'Atualizar o david the studio?',
    detail: `${pending.commit}\n\nO app fecha e abre de novo; os terminais abertos são encerrados.`,
    buttons: ['Atualizar agora', 'Depois'],
    defaultId: 0,
    cancelId: 1,
  })
  if (response !== 0 || !pending) return
  const built = path.join(VERSION.repo, 'app/dist/mac-arm64/david the studio.app')
  const target = path.resolve(process.execPath, '../../..')
  // A troca roda fora do app: espera ele fechar, substitui o .app e abre o novo.
  const script = `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done; rm -rf "$2" && ditto "$1" "$2" && open "$2"`
  spawn('/bin/sh', ['-c', script, 'atualizar', built, target], { detached: true, stdio: 'ignore' }).unref()
  app.quit()
}

function watchUpdates() {
  if (!app.isPackaged || !VERSION?.repo) return
  fs.watchFile(path.join(VERSION.repo, 'app/dist/pronto.json'), { interval: 3000 }, checkUpdate)
  checkUpdate()
}

// Erros da tela e quedas do processo da janela vão para o tela.log; sem isso a tela branca não deixa rastro.
let lastReload = 0
function watchWindow(w, name) {
  w.webContents.on('console-message', (e, ...old) => {
    const level = e.level ?? old[0]
    if (level === 'error' || level === 3) logUi(`[${name}] ${e.message ?? old[1]} (${e.sourceId ?? old[3]}:${e.lineNumber ?? old[2]})`)
  })
  w.webContents.on('render-process-gone', (_e, d) => {
    logUi(`[${name}] processo da janela caiu: ${d.reason} (código ${d.exitCode})`)
    // Recarrega sozinho, mas não em loop se a página cair logo de novo.
    if (d.reason === 'clean-exit' || w.isDestroyed() || Date.now() - lastReload < 10_000) return
    lastReload = Date.now()
    w.webContents.reload()
  })
  w.on('unresponsive', () => logUi(`[${name}] janela sem responder`))
}
app.on('child-process-gone', (_e, d) => logUi(`[app] processo ${d.type} caiu: ${d.reason} (código ${d.exitCode})`))

let quitting = false
app.on('before-quit', () => {
  quitting = true
  globalShortcut.unregisterAll()
  daemon?.kill('SIGTERM')
})

app.on('second-instance', () => {
  if (!win) return openWindow()
  if (win.isMinimized()) win.restore()
  win.focus()
})

// No Mac, fechar a janela não encerra o app (o daemon segue rodando os agentes e as notificações).
app.on('window-all-closed', () => {})
app.on('activate', () => {
  if (!win && (daemon || REMOTO)) openWindow()
})

// Ligar a uma VPS ou voltar ao studio deste Mac: grava o endereço e reabre o app.
ipcMain.handle('app:servidor', () => ({ remoto: REMOTO }))
ipcMain.handle('app:servidor:definir', (_e, url) => {
  if (url) {
    const u = new URL(String(url))
    if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') throw new Error('Use um endereço https://')
    fs.writeFileSync(SERVIDOR, JSON.stringify({ url: u.origin }))
  } else fs.rmSync(SERVIDOR, { force: true })
  app.relaunch()
  app.quit()
})

// Ligado a uma VPS, o microfone transcreve aqui mesmo, se o modelo já estiver baixado neste Mac.
const voz = vozLocal(caminhosVoz(HERE, DATA))
ipcMain.handle('voz:preparar', () => voz.preparar())
ipcMain.handle('voz:transcrever', (_e, { data, vocabulario }) => voz.transcrever(data, vocabulario))

// Ligado a uma VPS, os avisos chegam pelo WebSocket da tela (com os cookies dela) e viram notificação do macOS,
// mesmo com a janela fechada, como fazia o daemon local.
async function ouvirAvisos() {
  const cookies = await session.defaultSession.cookies.get({ url: ORIGIN })
  const ws = new WebSocket(`${ORIGIN.replace(/^http/, 'ws')}/ws/notifications`, { headers: { cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; ') } })
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.kind === 'notification') showNotification({ id: m.notification.id, title: m.notification.title, body: m.notification.body, link: m.notification.link })
    if (m.kind === 'sistema') showNotification(m)
  }
  ws.onclose = () => setTimeout(ouvirAvisos, 5000)
  ws.onerror = () => {}
}

app.whenReady().then(async () => {
  if (REMOTO) {
    openWindow()
    createTray()
    createQuick()
    createMontador()
    watchUpdates()
    ouvirAvisos()
    return
  }
  startDaemon()
  try {
    await waitHealth()
  } catch (e) {
    dialog.showErrorBox('O studio não abriu', e.message)
    return app.quit()
  }
  openWindow()
  // A Oficina não troca sozinha para o navegador: a aba Navegador ganha um ponto e a pessoa vai quando quiser.
  navegador = createNavegador({ getWin: () => win })
  createTray()
  createQuick()
  createMontador()
  watchUpdates()
})
