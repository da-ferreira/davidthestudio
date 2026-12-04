import { Component, type ReactNode } from 'react'
import { RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

type Props = { children: ReactNode; resetKey?: string }
type State = { error: Error | null; key?: string }

// Sem isto, um erro em qualquer tela desmonta o app inteiro e sobra a janela branca.
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  // Trocar de tela tira o erro: a próxima página tenta de novo.
  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    // No app do Mac os erros do console vão para o tela.log.
    console.error(`[tela] ${location.pathname}: ${error.stack ?? error.message}${info.componentStack ?? ''}`)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="m-auto flex max-w-[560px] flex-col items-center gap-3 p-8 text-center">
        <span className="font-medium">Algo deu errado nesta tela</span>
        <span className="font-mono text-[12px] break-all text-muted-foreground">{this.state.error.message}</span>
        <Button size="sm" variant="outline" onClick={() => location.reload()}>
          <RotateCw />
          Recarregar
        </Button>
      </div>
    )
  }
}
