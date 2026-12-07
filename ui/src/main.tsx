import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router'
import './index.css'
import '@/lib/theme'
import { Layout } from '@/components/layout'
import { Workspaces } from '@/pages/workspaces'
import { Repositorios } from '@/pages/repositorios'
import { Tickets } from '@/pages/tickets'
import { NovoTicket } from '@/pages/novo-ticket'
import { Ticket } from '@/pages/ticket'
import { Conexoes } from '@/pages/conexoes'
import { Conversar } from '@/pages/conversar'
import { Melhorias } from '@/pages/melhorias'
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
import { LousaMontador } from '@/pages/lousa-montador'
import { AuthGate } from '@/components/auth-gate'
import { ErrorBoundary } from '@/components/error-boundary'

// No app do Mac a janela não tem barra de título: o CSS abre espaço para os botões da janela.
if (navigator.userAgent.includes('Electron') && location.pathname !== '/rapido' && location.pathname !== '/lousa-montador') document.documentElement.dataset.app = 'mac'

// O Excalidraw é pesado: só carrega ao abrir uma lousa.
const LousaEditor = lazy(() => import('@/pages/lousa').then((m) => ({ default: m.LousaEditor })))

// O modo Perguntar virou Conversar; links antigos continuam abrindo a conversa.
function RedirectPerguntar() {
  const { id, conversationId } = useParams()
  return <Navigate replace to={`/w/${id}/conversar${conversationId ? `/${conversationId}` : ''}`} />
}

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
            <Route index element={<Workspaces />} />
            <Route path="conexoes" element={<Conexoes />} />
            <Route path="usuarios" element={<Usuarios />} />
            <Route path="conta" element={<Conta />} />
            <Route path="notificacoes" element={<Notificacoes />} />
            <Route path="terminais" element={<Terminais />} />
            <Route path="demandas" element={<Demandas />} />
            <Route path="demandas/:demandaId" element={<Demanda />} />
            <Route path="email" element={<Email />} />
            <Route path="lousa" element={<Lousas />} />
            <Route
              path="lousa/:lousaId"
              element={
                <Suspense>
                  <LousaEditor />
                </Suspense>
              }
            />
            <Route path="tutoriais" element={<Tutoriais />} />
            <Route path="tutoriais/novo" element={<NovoTutorial />} />
            <Route path="tutoriais/:tutorialId" element={<Tutorial />} />
            <Route path="w/:id/tickets" element={<Tickets />} />
            <Route path="w/:id/tickets/novo" element={<NovoTicket />} />
            <Route path="w/:id/tickets/:ticketId" element={<Ticket />} />
            <Route path="w/:id/conversar" element={<Conversar />} />
            <Route path="w/:id/conversar/:conversationId" element={<Conversar />} />
            <Route path="w/:id/perguntar/:conversationId?" element={<RedirectPerguntar />} />
            <Route path="w/:id/melhorias" element={<Melhorias />} />
            <Route path="w/:id/repos" element={<Repositorios />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
)
