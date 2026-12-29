// Ponte da tela com o app do Mac; no navegador comum window.studioApp não existe.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('studioApp', {
  janela: {
    abrir: (path) => ipcRenderer.send('janela:abrir', path),
    fixar: (sim) => ipcRenderer.send('janela:fixar', sim),
  },
  ditado: () => ipcRenderer.send('ditado'),
  navegador: {
    acao: (op, arg) => ipcRenderer.invoke('nav:acao', { op, arg }),
    layout: (l) => ipcRenderer.send('nav:layout', l),
    onEstado: (fn) => {
      const h = (_e, s) => fn(s)
      ipcRenderer.on('nav:estado', h)
      return () => ipcRenderer.removeListener('nav:estado', h)
    },
    onRevelar: (fn) => {
      const h = () => fn()
      ipcRenderer.on('nav:revelar', h)
      return () => ipcRenderer.removeListener('nav:revelar', h)
    },
  },
})
