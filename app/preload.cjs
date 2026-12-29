// Ponte da tela com o app do Mac; no navegador comum window.studioApp não existe.
const { contextBridge, ipcRenderer } = require('electron')

// Ligado a uma VPS, o navegador é o de lá (a tela mostra ao vivo) e o microfone transcreve aqui.
const remoto = process.argv.includes('--studio-remoto')

contextBridge.exposeInMainWorld('studioApp', {
  remoto,
  servidor: {
    obter: () => ipcRenderer.invoke('app:servidor'),
    definir: (url) => ipcRenderer.invoke('app:servidor:definir', url),
  },
  ...(remoto && {
    voz: {
      preparar: () => ipcRenderer.invoke('voz:preparar'),
      transcrever: (data, vocabulario) => ipcRenderer.invoke('voz:transcrever', { data, vocabulario }),
    },
  }),
  janela: {
    abrir: (path) => ipcRenderer.send('janela:abrir', path),
    fixar: (sim) => ipcRenderer.send('janela:fixar', sim),
  },
  navegador: remoto ? undefined : {
    acao: (op, arg) => ipcRenderer.invoke('nav:acao', { op, arg }),
    layout: (l) => ipcRenderer.send('nav:layout', l),
    onEstado: (fn) => {
      const h = (_e, s) => fn(s)
      ipcRenderer.on('nav:estado', h)
      return () => ipcRenderer.removeListener('nav:estado', h)
    },
  },
})
