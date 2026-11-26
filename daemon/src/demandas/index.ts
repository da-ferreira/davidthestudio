import type { DemandaOrigem, DemandaPatch, DemandaPerson, DemandaQuery } from '@studio/shared'
import * as github from './github.ts'
import * as openproject from './openproject.ts'

// Cada origem de demandas tem a mesma interface; o id diz de onde a demanda vem.
type Owner = { id: string; admin: boolean }
type File = { fileName: string; contentType: string; data: string }

export const NOME: Record<DemandaOrigem, string> = { openproject: 'OpenProject', github: 'GitHub' }
export const origem = (id: string): DemandaOrigem => (github.isGithubId(id) ? 'github' : 'openproject')
const by = (id: string) => (github.isGithubId(id) ? github : openproject)
const byOrigem = (o?: DemandaOrigem) => (o === 'github' ? github : openproject)

export const demandasMeta = (user: Owner, o?: DemandaOrigem) => byOrigem(o).demandasMeta(user)
export const listDemandas = (user: Owner, q: DemandaQuery) => byOrigem(q.origem).listDemandas(user, q)
export const getDemanda = (user: Owner, id: string) => by(id).getDemanda(user, id)
export const demandaEditOptions = (user: Owner, id: string) => by(id).demandaEditOptions(user, id)
export const updateDemanda = (user: Owner, id: string, p: DemandaPatch) => by(id).updateDemanda(user, id, p)
export const demandaPeople = (user: Owner, id: string) => by(id).demandaPeople(user, id)
export const addDemandaComment = (user: Owner, id: string, text: string, mentions?: DemandaPerson[]) => by(id).addDemandaComment(user, id, text, mentions)
export const commentDemanda = (user: Owner, id: string, text: string, mentions?: DemandaPerson[]) => by(id).commentDemanda(user, id, text, mentions)
export const editDemandaComment = (user: Owner, id: string, activityId: string, text: string, mentions?: DemandaPerson[]) =>
  by(id).editDemandaComment(user, id, activityId, text, mentions)
export const demandaLink = async (user: Owner, id: string) => by(id).demandaLink(user, id)
export const uploadAttachment = (user: Owner, id: string, file: File) => by(id).uploadAttachment(user, id, file)
export const attachToDemanda = (user: Owner, id: string, file: File) => by(id).attachToDemanda(user, id, file)
export const watchDemanda = (user: Owner, id: string, watch: boolean) => by(id).watchDemanda(user, id, watch)

export function startNotificationPolling() {
  openproject.startNotificationPolling()
  github.startNotificationPolling()
}

export async function markNotificationsRead(user: Owner, source: string, externalIds: string[]) {
  if (source === 'openproject') await openproject.markNotificationsRead(user, externalIds)
  if (source === 'github') await github.markNotificationsRead(user, externalIds)
}
