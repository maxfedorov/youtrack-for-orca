// The fields each server filters its issues by, and which of them hold the status of an issue.
import { attempt, fallback, unexpected } from './handlers/common.mjs'
import { MAX_COLUMNS, columnKey, isStatus, parseColumns } from './query.mjs'

/** Names a status field usually has, tried when the server does not tell its fields. */
const STATUS_NAMES = ['State', 'Stage', 'Status', 'Статус', 'Состояние', 'Стадия', 'Этап']

/** A failed read of the fields is not repeated for this long, so a server that does not answer slows one search, not each. */
const RETRY_MS = 60_000

/** Whether the columns setting and the CLI take a field name as it is: no commas or braces, not too long. */
export const isFieldName = (name) => typeof name === 'string' && name !== '' && parseColumns(name)[0] === name

/**
 * The custom fields of a server: `status` marks those that can hold a status (one value of a list).
 * @param {any} raw the server's filter fields
 */
export function toServerFields(raw) {
  const custom = (Array.isArray(raw) ? raw : []).map((f) => f?.customField).filter((f) => isFieldName(f?.name))
  return custom.map(({ name, localizedName, fieldType }) => ({
    name,
    ...(typeof localizedName === 'string' && localizedName && localizedName !== name ? { label: localizedName } : {}),
    ...(['state[1]', 'enum[1]'].includes(fieldType?.id) ? { status: true } : {})
  }))
}

/**
 * The fields a server keeps the status of issues in: `State` of any type, then those of the state type.
 * Empty when it has none.
 * @param {any} raw the server's filter fields
 * @returns {string[]}
 */
export function statusFields(raw) {
  const custom = (Array.isArray(raw) ? raw : []).map((f) => f?.customField).filter((f) => isFieldName(f?.name))
  const typed = custom.filter((f) => !isStatus(f.name) && String(f.fieldType?.id).startsWith('state['))
  return [...custom.filter((f) => isStatus(f.name)), ...typed].map((f) => f.name).slice(0, MAX_COLUMNS)
}

/**
 * @param {{
 *   getYoutrack: () => ReturnType<typeof import('./youtrack-cli.mjs').createYoutrack> | null,
 *   state: ReturnType<typeof import('./state.mjs').createStateStore>,
 *   now: () => number
 * }} o
 */
export function createServerFields({ getYoutrack, state, now }) {
  /** Server alias -> its filter fields, read once until `clear`; `failedAt` when they could not be read. */
  const known = new Map()
  /** The server's filter fields as YouTrack lists them, or why they could not be read; `retry` repeats a failed read now. */
  function list(alias, retry = false) {
    const kept = known.get(alias)
    const again = kept?.failedAt !== undefined && (retry || Math.abs(now() - kept.failedAt) >= RETRY_MS)
    if (kept && !again) return kept.answer
    const entry = {}
    entry.answer = attempt(async () => {
      const r = await getYoutrack().filterFields(alias)
      return r.ok && !Array.isArray(r.data) ? unexpected() : r
    }).then((r) => {
      if (!r.ok) entry.failedAt = now()
      return r
    })
    known.set(alias, entry)
    return entry.answer
  }
  /** The status field the person chose for a server, or null. */
  const chosen = (alias) => fallback(() => state.statusField(alias), null)
  return {
    clear: () => known.clear(),
    list,
    chosen,
    /** The names of these fields in the account's language, by column key, for those that have one. */
    async labels(alias, names) {
      const r = names.length ? await list(alias) : null
      const keys = new Set(names.map(columnKey))
      const named = toServerFields(r?.ok ? r.data : null).filter((f) => f.label && keys.has(columnKey(f.name)))
      return Object.fromEntries(named.map((f) => [columnKey(f.name), f.label]))
    },
    /** The names the status of an issue is looked for in, the first filled one counts. */
    async status(alias) {
      const name = await chosen(alias)
      if (name) return [name]
      const r = await list(alias)
      const found = r.ok ? statusFields(r.data) : []
      return found.length ? found : STATUS_NAMES
    }
  }
}
