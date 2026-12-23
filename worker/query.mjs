// Sorting the issue list by rewriting the `sort by:` clause of the query.

/** Column id → YouTrack field name used in `sort by:`, for the columns every list has. */
export const SORT_FIELDS = {
  id: '{issue id}',
  summary: 'summary',
  created: 'created',
  updated: 'updated',
}

/** The columns shown after ID and Summary when the setting names none. */
export const DEFAULT_COLUMNS = 'State, Priority, Assignee, Created, Updated'
/** Columns the setting may name that are issue dates, not custom fields. */
const TIME_COLUMNS = new Set(['created', 'updated'])
/** Columns of custom fields at most, and the longest field name. */
export const MAX_COLUMNS = 10
const MAX_COLUMN_NAME = 60

/** The column key of a custom field: `field:` and its name in lower case. */
export const columnKey = (name) => `field:${norm(name)}`

/** The column a name of the setting stands for: `created`, `updated`, or a custom field's key. */
export const columnOf = (name) => (TIME_COLUMNS.has(norm(name)) ? norm(name) : columnKey(name))

/** The names of the setting that are custom fields, to read with the issues. */
export const customFields = (names) => names.filter((name) => !TIME_COLUMNS.has(norm(name)))

/**
 * The columns the setting names after ID and Summary, in its order: custom fields and Created or
 * Updated; trimmed, each once, at most MAX_COLUMNS. Names a project lacks stay; their columns are left
 * out when empty.
 * @param {unknown} setting comma-separated field names
 * @returns {string[]}
 */
export function parseColumns(setting) {
  const raw = typeof setting === 'string' ? setting : DEFAULT_COLUMNS
  const fixed = new Set(['id', 'issue id', 'summary'])
  const seen = new Set()
  const out = []
  for (const part of raw.split(',')) {
    const name = part.trim().replace(/\s+/g, ' ')
    const key = norm(name)
    if (!name || name.length > MAX_COLUMN_NAME || /[{}]/.test(name) || fixed.has(key) || seen.has(key)) continue
    seen.add(key)
    out.push(name)
    if (out.length === MAX_COLUMNS) break
  }
  return out
}

/** `State` in the columns setting stands for the status, whatever a server calls that field. */
export const isStatus = (name) => norm(name) === 'state'
export const showsStatus = (names) => names.some(isStatus)

/** The columns with `State` replaced by these status fields, each once. */
export function withStatus(names, status) {
  const all = names.flatMap((name) => (isStatus(name) ? status : [name]))
  return all.filter((name, i) => all.findIndex((other) => norm(other) === norm(name)) === i)
}

/**
 * The shipped default query with `Assignee:` in place of `for:`, which YouTrack reads as plain text
 * when the account's language is not English; sorted by a column or not. Any other query stays as it is.
 */
export const effectiveQuery = (query) => (withoutSort(query) === 'for: me #Unresolved' ? query.replace('for:', 'Assignee:') : query)

// The sort clause as YouTrack reads it: fields separated by commas, each with an optional direction.
// A name of several words needs braces, except `issue id` and words right before a direction.
// shortcut: of the localized keywords only the Russian ones are known, add others when they are checked on a server.
const END = String.raw`(?![^\s,])`
const DIRECTION = String.raw`(?:asc|desc|по возр\.|по убыв\.)${END}`
const WORD = String.raw`(?!${DIRECTION})[^\s,:{}"#]+${END}`
const FIELD = String.raw`(?:\{[^}]*\}|issue\s+id${END}|${WORD}(?:\s+${WORD})*?(?=\s+${DIRECTION})|${WORD}(?!\s*:))`
/** A quoted or braced text, which is never a clause, or a clause with its first field and direction. */
const CLAUSE = new RegExp(
  String.raw`"[^"]*"|\{[^}]*\}|\s*(?<![^\s,)])(?:sort\s+by|order\s+by|сортировать)\s*:(?:\s*(${FIELD})(?:\s+(${DIRECTION}))?(?:\s*,\s*${FIELD}(?:\s+${DIRECTION})?)*,?)?\s*`,
  'giu'
)
const isText = (match) => /^["{]/.test(match)
/** A name a clause can hold without braces. */
const BARE = new RegExp(`^${WORD}$`, 'iu')

const norm = (s) => s.replace(/^\{|\}$/g, '').trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * @param {string} query
 * @returns {{ column: string, direction: 'asc' | 'desc' } | null}
 */
export function parseSort(query) {
  // YouTrack sorts by the first field of the first clause.
  const clause = [...String(query ?? '').matchAll(CLAUSE)].find((m) => !isText(m[0]))
  const field = norm(clause?.[1] ?? '')
  if (!field) return null
  // A field that is not one of the fixed columns is a custom field's column.
  const column = Object.keys(SORT_FIELDS).find((k) => norm(SORT_FIELDS[k]) === field) ?? columnKey(field)
  return { column, direction: /^(desc|по убыв)/i.test(clause?.[2] ?? '') ? 'desc' : 'asc' }
}

/** Where the sort clauses are, as [start, end) pairs. @param {string} query */
export const clauseSpans = (query) => [...query.matchAll(CLAUSE)].filter((m) => !isText(m[0])).map((m) => [m.index, m.index + m[0].length])

/** The query without its sort clauses. @param {string} query */
export const withoutSort = (query) => String(query ?? '').replace(CLAUSE, (m) => (isText(m) ? m : ' ')).trim()

/**
 * @param {string} query
 * @param {string} column key of SORT_FIELDS, or a custom field's column key
 * @param {string} [name] the custom field's name as written in the setting
 * @param {'asc' | 'desc'} [direction] without one, a column already sorted by is turned, another starts ascending
 * @returns {string}
 */
export function applySort(query, column, name, direction) {
  const custom = column.startsWith('field:') ? (name ?? column.slice('field:'.length)) : null
  const field = custom ? (BARE.test(custom) ? custom : `{${custom}}`) : SORT_FIELDS[/** @type {keyof typeof SORT_FIELDS} */ (column)]
  if (!field) throw new Error(`Unknown sort column: ${column}`)
  const current = parseSort(query)
  const turned = current && current.column === column && current.direction === 'asc' ? 'desc' : 'asc'
  const base = withoutSort(query)
  return `${base ? base + ' ' : ''}sort by: ${field} ${direction ?? turned}`
}
