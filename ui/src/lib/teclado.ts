// No iPhone o teclado cobre a página sem encolhê-la, e o iOS a empurra para cima: o cabeçalho sumiria.
// Nas telas de altura cheia (data-tela), a altura vira a do espaço acima do teclado e a página volta ao topo.
export function acompanharTeclado() {
  const vv = window.visualViewport
  if (!vv) return
  const html = document.documentElement
  const ajustar = () => {
    const aberto = vv.scale === 1 && html.clientHeight - vv.height > 120 && !!document.activeElement?.closest('[data-tela]')
    html.toggleAttribute('data-teclado', aberto)
    if (!aberto) return html.style.removeProperty('--tela')
    html.style.setProperty('--tela', `${vv.height}px`)
    if (vv.offsetTop || window.scrollY) window.scrollTo(0, 0)
  }
  vv.addEventListener('resize', ajustar)
  vv.addEventListener('scroll', ajustar)
  document.addEventListener('focusin', ajustar)
}
