import { atom, read, set } from 'orca'
import { call, server, type Unwrapped } from './state'
import { rerunSearch } from './listState'
import { whenSettingsOpen } from './settingsState'
import type { ServerField } from './protocol'

/** Option value of "the plugin finds the status field itself" (an option cannot have an empty value). */
export const AUTO = '__auto__'

type Status = 'idle' | 'loading' | 'ok' | 'error'

export const fieldsStatus = atom<Status>('idle')
/** Why the server's fields could not be listed. */
export const fieldsError = atom('')
/** The custom fields of the server. */
export const serverFields = atom<ServerField[]>([])
/** The fields shown in the list, as the columns setting names them. */
export const shownFields = atom<string[]>([])
/** The status fields the plugin found itself. */
export const autoStatus = atom<string[]>([])
/** The status field chosen for the server; null when it is found automatically. */
export const statusField = atom<string | null>(null)
export const fieldsBusy = atom(false)
/** Why the last choice could not be saved. */
export const fieldsSaveError = atom('')

let seq = 0

export async function loadFields(): Promise<void> {
  const current = read(server)
  if (!current) return
  const mine = ++seq
  set(fieldsStatus, 'loading')
  set(fieldsError, '')
  const answer = await call('yt.fields', { server: current })
  if (mine !== seq) return
  if (!answer.ok) {
    set(fieldsError, answer.message)
    set(fieldsStatus, 'error')
    return
  }
  set(serverFields, answer.data.fields)
  set(shownFields, answer.data.columns)
  set(autoStatus, answer.data.status)
  set(statusField, answer.data.statusField)
  set(fieldsError, answer.data.fieldsError ?? '')
  set(fieldsStatus, 'ok')
}

whenSettingsOpen(() => {
  set(fieldsSaveError, '')
  void loadFields()
})

/** One choice at a time: saved, then the issues are read again with it. */
async function save<T>(request: () => Promise<Unwrapped<T>>, show: (data: T) => void): Promise<void> {
  if (read(fieldsBusy)) return
  set(fieldsBusy, true)
  set(fieldsSaveError, '')
  const answer = await request()
  set(fieldsBusy, false)
  if (!answer.ok) return void set(fieldsSaveError, answer.message)
  show(answer.data)
  await rerunSearch()
}

export const showFields = (columns: string[]) => save(() => call('yt.fields.show', { columns }), (data) => set(shownFields, data.columns))

export async function chooseStatus(value: string): Promise<void> {
  const current = read(server)
  if (!current) return
  const field = value === AUTO ? null : value
  await save(() => call('yt.fields.status', { server: current, field }), () => set(statusField, field))
}
