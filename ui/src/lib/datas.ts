// "hoje 15:00", "amanhã 9:30" ou "seg, 15/12 10:00".
export function quando(iso: string, allDay = false) {
  const d = new Date(iso)
  const hoje = new Date()
  hoje.setHours(0, 0, 0, 0)
  const dias = Math.floor((d.getTime() - hoje.getTime()) / 864e5)
  const dia = dias === 0 ? 'hoje' : dias === 1 ? 'amanhã' : d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })
  return allDay ? dia : `${dia} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
}
