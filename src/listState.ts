import { atom, read, set, update } from 'orca'
import { DEFAULT_COLUMNS, parseColumns } from '../worker/query.mjs'
import { locale } from '../worker/i18n/index.mjs'
import { call, env, loadEnv, query, refreshTick, server, view, type Env } from './state'
import { resetArticles } from './articleState'
import type { IssueRow, SavedQuery } from './protocol'

export const PAGE_SIZE = 50
export const MAX_ISSUES = 500

export type ListStatus = 'idle' | 'loading' | 'ok' | 'invalid' | 'error'

/** Loaded rows of the current search; kept while the detail view is open. */
export const issues = atom<IssueRow[]>([])
/** The custom fields shown as columns, as the last search answered (the columns setting). */
export const columns = atom<string[]>(parseColumns(DEFAULT_COLUMNS))
/** Those of the columns that hold the status. */
export const statusColumns = atom<string[]>(['State'])
/** Names of the columns in the account's language, by column key. */
export const fieldLabels = atom<Record<string, string>>({})
/** Number of issues the query matches (rows.length when the worker could not count). */
export const total = atom(0)
/** False when the worker could not count: `total` then only holds the first page's length. */
export const totalKnown = atom(false)
export const hasMore = atom(false)
/** The newest loaded page had PAGE_SIZE rows (more may exist even when `total` is unknown). */
export const lastPageFull = atom(false)
/** The last server switch failed to load its environment; Retry repeats it. */
export const switchFailed = atom(false)
export const listStatus = atom<ListStatus>('idle')
/** Message of the failed search (`invalid` and `error` states). */
export const listError = atom('')
/** The query the rows belong to; `query` is the text being edited. */
export const appliedQuery = atom('')
export const savedQueries = atom<SavedQuery[]>([])
/** The ids of the saved searches shown as quick view buttons, in order. */
export const quickViewIds = atom<string[]>([])
/** The saved searches could not be loaded; searching still works. */
export const savedQueriesFailed = atom(false)
/** Issue id -> workspace id. */
export const links = atom<Record<string, string>>({})
/** The workspace links could not be loaded; rows then offer no Open. */
export const linksFailed = atom(false)
export const selectedIssue = atom<string | null>(null)
/** The issue of the focused workspace; null when there is none or it could not be read. */
export const currentIssue = atom<{ id: string; summary: string; url: string } | null>(null)
export const loadingMore = atom(false)
export const moreError = atom('')

let seq = 0
let seenTick = 0

export const defaultQuery = () => read(env)?.defaultQuery ?? ''

/** Other parts of the list that follow the query it shows. */
const onSearched: (() => void)[] = []
export const whenSearched = (listener: () => void) => void onSearched.push(listener)

/** Runs a search from the first page; only a successful one is remembered as the last query. */
export async function runSearch(text: string, { keepDraft = false }: { keepDraft?: boolean } = {}): Promise<void> {
  const current = read(server)
  if (!current) return
  const mine = ++seq
  if (!keepDraft) set(query, text)
  set(appliedQuery, text)
  set(listStatus, 'loading')
  set(moreError, '')
  const answer = await call('yt.issues.search', { server: current, query: text, offset: 0, limit: PAGE_SIZE })
  if (mine !== seq) return
  if (answer.ok) {
    const seen = new Set<string>()
    set(issues, answer.data.issues.filter((row) => !seen.has(row.id) && Boolean(seen.add(row.id))))
    set(total, answer.data.total ?? answer.data.issues.length)
    set(totalKnown, answer.data.total !== undefined)
    set(lastPageFull, answer.data.issues.length >= PAGE_SIZE)
    set(hasMore, answer.data.hasMore)
    if (answer.data.columns) set(columns, answer.data.columns)
    if (answer.data.status) set(statusColumns, answer.data.status)
    set(fieldLabels, answer.data.labels ?? {})
    set(listError, '')
    set(listStatus, 'ok')
    void call('yt.setQuery', { server: current, query: text })
    for (const listener of onSearched) listener()
    return
  }
  set(listError, answer.message)
  if (answer.code === 'QUERY_INVALID') {
    set(issues, [])
    set(total, 0)
    set(totalKnown, false)
    set(hasMore, false)
    set(listStatus, 'invalid')
  } else {
    set(listStatus, 'error')
  }
}

/** Runs the applied search again from the first page; the query being typed stays as it is. */
export const rerunSearch = () => runSearch(read(appliedQuery) || read(query), { keepDraft: true })

/** The columns with those only the next page has, each after the one it follows there. */
function mergeColumns(shown: string[], next: string[]): string[] {
  const all = [...shown]
  next.forEach((name, i) => {
    if (!all.includes(name)) all.splice(all.indexOf(next[i - 1] ?? '') + 1, 0, name)
  })
  return all
}

/** Appends the next page; pages of 50 up to 500 rows. */
export async function loadMore(): Promise<void> {
  const current = read(server)
  const rows = read(issues)
  if (!current || read(loadingMore) || read(listStatus) !== 'ok' || !read(hasMore) || rows.length >= MAX_ISSUES) return
  const mine = seq
  set(loadingMore, true)
  set(moreError, '')
  const answer = await call('yt.issues.search', {
    server: current,
    query: read(appliedQuery),
    offset: rows.length,
    limit: Math.min(PAGE_SIZE, MAX_ISSUES - rows.length)
  })
  set(loadingMore, false)
  if (mine !== seq) return
  if (!answer.ok) {
    set(moreError, answer.message)
    return
  }
  const known = new Set(rows.map((row) => row.id))
  const next = [...rows, ...answer.data.issues.filter((row) => !known.has(row.id))]
  set(issues, next)
  // Issues of another project can keep their status in a field no earlier page had.
  if (answer.data.columns) set(columns, mergeColumns(read(columns), answer.data.columns))
  if (answer.data.status) set(statusColumns, [...new Set([...read(statusColumns), ...answer.data.status])])
  update(fieldLabels, (all) => ({ ...all, ...answer.data.labels }))
  set(lastPageFull, answer.data.issues.length >= PAGE_SIZE)
  set(hasMore, answer.data.hasMore && next.length < MAX_ISSUES && answer.data.issues.length > 0)
}

export async function loadLinks(): Promise<void> {
  const current = read(server)
  if (!current) return
  const answer = await call('yt.links', { server: current })
  if (read(server) !== current) return
  set(linksFailed, !answer.ok)
  if (answer.ok) set(links, answer.data)
}

/** Reads the issue of the focused workspace; a failure only hides it. */
let currentSeq = 0
export async function loadCurrent(): Promise<void> {
  const current = read(server)
  if (!current) return
  const mine = ++currentSeq
  const answer = await call('yt.current', { server: current })
  // Only the newest answer counts: focus may have moved on while an older one was read.
  if (mine !== currentSeq || read(server) !== current) return
  set(currentIssue, answer.ok ? answer.data.issue : null)
}

export async function loadSavedQueries(): Promise<void> {
  const current = read(server)
  if (!current) return
  const [answer, quick] = await Promise.all([call('yt.savedQueries', { server: current }), call('yt.quickViews', { server: current })])
  if (read(server) !== current) return
  set(savedQueriesFailed, !answer.ok)
  if (answer.ok) set(savedQueries, answer.data.filter((item) => item.id && item.name))
  if (quick.ok) set(quickViewIds, quick.data.ids)
}

/**
 * Shows or hides a saved search as a quick view button. Ids of saved searches the server no longer
 * lists are dropped on the way, while the list is known.
 */
export async function setQuickView(id: string, shown: boolean): Promise<void> {
  const current = read(server)
  if (!current) return
  const known = read(savedQueriesFailed) ? null : new Set(read(savedQueries).map((item) => item.id))
  const kept = read(quickViewIds).filter((other) => other !== id && (!known || known.has(other)))
  const answer = await call('yt.quickViews.set', { server: current, ids: shown ? [...kept, id] : kept })
  if (answer.ok && read(server) === current) set(quickViewIds, answer.data.ids)
}

/** First load of the list for the selected server: search with its stored query, saved searches, links. */
export async function startList(): Promise<void> {
  if (read(listStatus) !== 'idle' || !read(server)) return
  seenTick = read(refreshTick)
  set(listStatus, 'loading')
  await Promise.all([runSearch(read(query)), loadSavedQueries(), loadLinks(), loadCurrent()])
}

/** Re-runs the current search and reloads links and saved searches. */
export async function refreshList(): Promise<void> {
  if (read(switchFailed)) return onServerChanged()
  if (!read(server)) return
  await Promise.all([runSearch(read(appliedQuery) || read(query)), loadSavedQueries(), loadLinks(), loadCurrent()])
}

/** Called while rendering the list: starts the first load, and reloads when the header's refresh was pressed. */
export function syncList(): void {
  const tick = read(refreshTick)
  if (read(listStatus) === 'idle') {
    queueMicrotask(() => void startList())
  } else if (tick !== seenTick) {
    seenTick = tick
    queueMicrotask(() => void refreshList())
  }
}

/** After `yt.setServer`: drop the old server's data, take the new server's stored query and load everything for it. */
export async function onServerChanged(): Promise<void> {
  seq++
  resetArticles()
  set(view, { kind: 'list' })
  set(issues, [])
  set(total, 0)
  set(totalKnown, false)
  set(hasMore, false)
  set(lastPageFull, false)
  set(savedQueries, [])
  set(quickViewIds, [])
  set(savedQueriesFailed, false)
  set(links, {})
  set(linksFailed, false)
  set(selectedIssue, null)
  set(currentIssue, null)
  set(listError, '')
  set(listStatus, 'loading')
  const answer = await call('yt.env', { locale: locale() })
  if (!answer.ok || answer.data.error) {
    set(switchFailed, true)
    set(listError, answer.ok ? (answer.data.error ?? '') : answer.message)
    set(listStatus, 'error')
    return
  }
  set(switchFailed, false)
  set(env, answer.data as never)
  set(server, answer.data.server)
  set(query, answer.data.query)
  set(listStatus, 'idle')
  await startList()
}

export const bumpRefresh = () => update(refreshTick, (n) => n + 1)

/** The header's refresh: re-reads the server list and status, then reloads the views for the selected server. */
export async function refreshAll(): Promise<void> {
  const answer = await call('yt.env', { locale: locale() })
  if (answer.ok && !answer.data.error) {
    const data = answer.data as Env
    if (!data.cli.found || data.servers.length === 0) return loadEnv()
    set(env, data)
    const current = read(server)
    if (current && !data.servers.some((s) => s.alias === current)) {
      set(server, data.server)
      return onServerChanged()
    }
  }
  bumpRefresh()
}
