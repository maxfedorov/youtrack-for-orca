import { atom, read, set } from 'orca'
import { setFilter } from '../worker/filters.mjs'
import { appliedQuery, runSearch, whenSearched } from './listState'
import { call, query, server } from './state'
import type { FilterField, FilterTerm, FilterValue } from './protocol'

/** How long typing pauses before the server is asked for matching values. */
const TYPED_MS = 300

/** The filters of one query of one server, as YouTrack reads it; null until known. */
export const filters = atom<{ server: string; query: string; fields: FilterField[]; terms: FilterTerm[]; editable: boolean } | null>(null)
/** Why those of a server could not be read; searching goes on without them. */
export const filtersError = atom<{ server: string; message: string } | null>(null)

/** The filter being chosen: first its field (null), then its values. Nothing changes until Apply. */
export type FilterDraft = {
  field: FilterField | null
  /** Text the fields or values are narrowed by. */
  text: string
  chosen: string[]
  exclude: boolean
  status: 'loading' | 'ok' | 'error'
  values: FilterValue[]
  /** The server has more values than it answered, so typing asks it again. */
  cut: boolean
  error: string
}
export const draft = atom<FilterDraft | null>(null)

let seq = 0
let valuesSeq = 0
let typedTimer: ReturnType<typeof setTimeout> | null = null

export function closeFilter(): void {
  valuesSeq++
  if (typedTimer) clearTimeout(typedTimer)
  typedTimer = null
  set(draft, null)
}

export async function loadFilters(): Promise<void> {
  const current = read(server)
  const text = read(appliedQuery)
  if (!current) return
  const mine = ++seq
  const shown = read(filters)
  if (shown?.server !== current || shown.query !== text) closeFilter()
  const answer = await call('yt.filters', { server: current, query: text })
  if (mine !== seq) return
  set(filtersError, answer.ok ? null : { server: current, message: answer.message })
  set(filters, answer.ok ? { server: current, query: text, ...answer.data } : null)
}
whenSearched(() => void loadFilters())

/** The filters, while they are those of the query in the box; a query being typed is never rewritten. */
export function currentFilters() {
  const known = read(filters)
  return known && known.server === read(server) && known.query === read(query) && known.query === read(appliedQuery) ? known : null
}

const edit = (next: Partial<FilterDraft>) => {
  const now = read(draft)
  if (now) set(draft, { ...now, ...next })
}

export function chooseField(): void {
  closeFilter()
  set(draft, { field: null, text: '', chosen: [], exclude: false, status: 'ok', values: [], cut: false, error: '' })
}

export async function loadValues(text = ''): Promise<void> {
  const current = read(server)
  const field = read(draft)?.field
  if (!current || !field) return
  const mine = ++valuesSeq
  edit({ status: 'loading', error: '' })
  const answer = await call('yt.filters.values', { server: current, field: field.id, text })
  if (mine !== valuesSeq) return
  // Whether there are more is told by the whole list: a narrowed one is short because of the text.
  if (answer.ok) edit({ status: 'ok', values: answer.data.values, ...(text ? {} : { cut: answer.data.cut }) })
  else edit({ status: 'error', error: answer.message })
  // Text typed before it was known that there are more is asked for now.
  const now = read(draft)
  if (!text && now?.cut && now.text.trim()) typeFilter(now.text)
}

/** Opens the values of a field, with those the query already has chosen. */
export function openFilter(field: FilterField): void {
  const mine = currentFilters()?.terms.filter((term) => term.field === field.id) ?? []
  closeFilter()
  set(draft, { field, text: '', chosen: [...new Set(mine.flatMap((term) => term.values))], exclude: mine.length > 0 && mine.every((term) => term.exclude), status: 'loading', values: [], cut: false, error: '' })
  void loadValues()
}

export function typeFilter(text: string): void {
  edit({ text })
  if (typedTimer) clearTimeout(typedTimer)
  typedTimer = null
  const now = read(draft)
  if (now?.field && now.cut) typedTimer = setTimeout(() => void loadValues(text.trim().slice(0, 100)), TYPED_MS)
}

export function toggleValue(value: string): void {
  const chosen = read(draft)?.chosen ?? []
  edit({ chosen: chosen.includes(value) ? chosen.filter((other) => other !== value) : [...chosen, value] })
}
export const setExclude = (exclude: boolean) => edit({ exclude })

function write(field: string, values: string[], exclude: boolean): void {
  const known = currentFilters()
  if (!known?.editable) return
  closeFilter()
  void runSearch(setFilter(known.query, known.terms, field, values, exclude))
}
export const removeFilter = (field: string) => write(field, [], false)
export function applyFilter(): void {
  const now = read(draft)
  if (now?.field) write(now.field.id, now.chosen, now.exclude)
}
