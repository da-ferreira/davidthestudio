import type { EmailInvite } from '@studio/shared'

type Prop = { name: string; params: Record<string, string>; value: string }

function props(ics: string): Prop[] {
  // Linhas longas do ICS continuam na seguinte, começando com espaço.
  return ics
    .replace(/\r?\n[ \t]/g, '')
    .split(/\r?\n/)
    .map((line) => {
      const colon = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/)
      if (colon < 0) return null
      const [name, ...rest] = line.slice(0, colon).split(';')
      const params: Record<string, string> = {}
      for (const p of rest) {
        const eq = p.indexOf('=')
        if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '')
      }
      return { name: name.toUpperCase(), params, value: line.slice(colon + 1) }
    })
    .filter((p): p is Prop => !!p)
}

const unescape = (v: string) => v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1')

// Data do ICS para ISO. Com TZID usa o deslocamento do VTIMEZONE do próprio arquivo (o Exchange manda nomes do Windows).
function date(p: Prop | undefined, offsets: Record<string, string>): { iso: string; allDay: boolean } | null {
  if (!p) return null
  const m = p.value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/)
  if (!m) return null
  const [, y, mo, d, h, mi, s, z] = m
  if (!h) return { iso: `${y}-${mo}-${d}`, allDay: true }
  const off = z ? 'Z' : (offsets[p.params.TZID ?? ''] ?? '')
  return { iso: `${y}-${mo}-${d}T${h}:${mi}:${s}${off}`, allDay: false }
}

const person = (p: Prop) => ({ name: p.params.CN ? unescape(p.params.CN) : '', address: p.value.replace(/^mailto:/i, ''), status: p.params.PARTSTAT?.toLowerCase() })

export function parseInvite(ics: string): EmailInvite | null {
  const all = props(ics)
  const offsets: Record<string, string> = {}
  let tz = ''
  let inStandard = false
  for (const p of all) {
    if (p.name === 'TZID' && !inStandard) tz = p.value
    if (p.name === 'BEGIN' && p.value === 'STANDARD') inStandard = true
    if (p.name === 'END' && p.value === 'STANDARD') inStandard = false
    if (p.name === 'TZOFFSETTO' && inStandard && tz) offsets[tz] = p.value.replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')
  }
  const start = all.findIndex((p) => p.name === 'BEGIN' && p.value === 'VEVENT')
  if (start < 0) return null
  const end = all.findIndex((p, i) => i > start && p.name === 'END' && p.value === 'VEVENT')
  const ev = all.slice(start, end < 0 ? undefined : end)
  const get = (n: string) => ev.find((p) => p.name === n)
  const begin = date(get('DTSTART'), offsets)
  if (!begin) return null
  const description = get('DESCRIPTION') ? unescape(get('DESCRIPTION')!.value) : ''
  const link =
    get('X-MICROSOFT-SKYPETEAMSMEETINGURL')?.value ??
    description.match(/https:\/\/(?:teams\.microsoft\.com\/l\/meetup-join|teams\.live\.com\/meet|meet\.google\.com|[\w.-]*zoom\.us\/j)\/[^\s>"]+/)?.[0] ??
    null
  const organizer = get('ORGANIZER')
  const method = all.find((p) => p.name === 'METHOD')?.value.toUpperCase() ?? 'REQUEST'
  return {
    method: method === 'CANCEL' || get('STATUS')?.value.toUpperCase() === 'CANCELLED' ? 'cancelado' : method === 'REPLY' ? 'resposta' : 'convite',
    title: unescape(get('SUMMARY')?.value ?? '(sem título)'),
    start: begin.iso,
    end: date(get('DTEND'), offsets)?.iso ?? null,
    allDay: begin.allDay,
    location: get('LOCATION') ? unescape(get('LOCATION')!.value) : null,
    link,
    recurring: !!get('RRULE') || !!get('RECURRENCE-ID'),
    organizer: organizer ? person(organizer) : null,
    attendees: ev.filter((p) => p.name === 'ATTENDEE').map(person),
  }
}
