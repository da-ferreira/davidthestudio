import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router'
import './index.css'
import { naJanela, noLado } from '@/lib/painel'
import '@/lib/theme'
import { Layout } from '@/components/layout'
import { Conexoes } from '@/pages/conexoes'
import { Convite } from '@/pages/entrar'
import { Usuarios } from '@/pages/usuarios'
import { Conta } from '@/pages/conta'
import { Notificacoes } from '@/pages/notificacoes'
import { Demandas } from '@/pages/demandas'
import { Demanda } from '@/pages/demanda'
import { Email } from '@/pages/email'
import { Tutoriais } from '@/pages/tutoriais'
import { NovoTutorial } from '@/pages/novo-tutorial'
import { Tutorial } from '@/pages/tutorial'
import { Terminais } from '@/pages/terminais'
import { Rapido } from '@/pages/rapido'
import { Lousas } from '@/pages/lousas'
import { Memoria } from '@/pages/memoria'
import { Uso } from '@/pages/uso'
import { David } from '@/pages/david'
import { LousaMontador } from '@/pages/lousa-montador'
import { AuthGate } from '@/components/auth-gate'
import { ErrorBoundary } from '@/components/error-boundary'
import { registrarServiceWorker } from '@/lib/push'
import { acompanharTeclado } from '@/lib/teclado'

// No app do Mac a janela não tem barra de título: o CSS abre espaço para os botões da janela.
if (navigator.userAgent.includes('Electron') && !noLado && location.pathname !== '/rapido' && location.pathname !== '/lousa-montador') document.documentElement.dataset.app = 'mac'
if (naJanela) document.documentElement.dataset.janela = ''
registrarServiceWorker()
acompanharTeclado()

// O Excalidraw é pesado: só carrega ao abrir uma lousa.
const LousaEditor = lazy(() => import('@/pages/lousa').then((m) => ({ default: m.LousaEditor })))


createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <Routes>
          <Route path="convite/:token" element={<Convite />} />
          <Route path="lousa-montador" element={<LousaMontador />} />
          <Route
            path="rapido"
            element={
              <AuthGate>
                <Rapido />
              </AuthGate>
            }
          />
          <Route
            element={
              <AuthGate>
                <Layout />
              </AuthGate>
            }
          >
            <Route index element={<David />} />
            <Route path="david/:conversaId" element={<David />} />
            <Route path="conexoes" element={<Conexoes />} />
            <Route path="usuarios" element={<Usuarios />} />
            <Route path="conta" element={<Conta />} />
            <Route path="notificacoes" element={<Notificacoes />} />
            <Route path="terminais" element={<Terminais />} />
            <Route path="demandas" element={<Demandas />} />
            <Route path="demandas/:demandaId" element={<Demanda />} />
            <Route path="email" element={<Email />} />
            <Route path="quadro" element={<Lousas />} />
            <Route
              path="quadro/:lousaId"
              element={
                <Suspense>
                  <LousaEditor />
                </Suspense>
              }
            />
            <Route path="memoria" element={<Memoria />} />
            <Route path="uso" element={<Uso />} />
            <Route path="tutoriais" element={<Tutoriais />} />
            <Route path="tutoriais/novo" element={<NovoTutorial />} />
            <Route path="tutoriais/:tutorialId" element={<Tutorial />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
)
