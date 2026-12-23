// Filters are the `Field: value, value` terms of the query text, which stays the only place they live:
// YouTrack itself tells where the terms are (search/assist), and a filter is changed by rewriting its term.
import { clauseSpans } from './query.mjs'

/** Types of custom fields filtered by picking values; text and numbers are typed into the query. */
const PICKED = /^(enum|state|user|ownedField|version|build|date|date and time)(\[|$)/
const USERS = new Set(['reporter', 'updater', 'voter'])
/** `for:` in the languages whose keywords are known. */
const ASSIGNEE_WORDS = ['for', 'для']
/** YouTrack answers at most this many suggestions; as many mean there may be more. */
const MAX_SUGGESTIONS = 15

const norm = (text) => text.replace(/^\{|\}$/g, '').trim().replace(/\s+/g, ' ').toLowerCase()
const isText = (v) => typeof v === 'string' && v !== ''

/** A field name or a value as the query takes it: in braces unless it is one plain word. */
export const inQuery = (text) => (/^[^\s,:{}"#()*-][^\s,:{}"#()]*$/.test(text) && !/^(and|or|not)$/i.test(text) ? text : `{${text}}`)

/**
 * The fields a server filters by that have values to pick from. `id` is the name written into the query,
 * `label` the one shown, `names` every spelling a query can hold.
 * @param {any} raw the server's filter fields
 */
export function toFilterFields(raw) {
  const out = []
  for (const f of Array.isArray(raw) ? raw : []) {
    const custom = f?.customField
    const id = custom ? custom.name : f?.$type === 'PredefinedFilterField' ? f.id : null
    const type = custom?.fieldType?.id
    if (!isText(id) || /[{}]/.test(id) || (custom && !PICKED.test(type ?? '')) || out.some((o) => norm(o.id) === norm(id))) continue
    const names = [id, f.name, custom?.localizedName, ...(custom && norm(id) === 'assignee' ? ASSIGNEE_WORDS : [])].filter(isText).map(norm)
    const user = custom ? type.startsWith('user') : USERS.has(id)
    out.push({ id, label: custom?.localizedName || f.name || id, names, custom: Boolean(custom), ...(user ? { user: true } : {}) })
  }
  // The fields of the issues first, then YouTrack's own (project, tag, created and others).
  return [...out.filter((o) => o.custom), ...out.filter((o) => !o.custom)].map(({ custom: _custom, ...field }) => field)
}

/**
 * The filters of a query. `start` and `end` are where the term is; `fixed` ones (a range, or a field with
 * some values taken and some excluded) can only be removed. `editable` is false when brackets or operators join the
 * terms, where changing one could change what the others mean.
 * @param {string} query
 * @param {any} ranges `styleRanges` of search/assist for this query
 * @param {ReturnType<typeof toFilterFields>} fields
 */
export function termsOf(query, ranges, fields) {
  const sorts = clauseSpans(query)
  const list = (Array.isArray(ranges) ? ranges : [])
    .filter((r) => Number.isInteger(r?.start) && Number.isInteger(r.length) && !sorts.some(([from, to]) => r.start >= from && r.start < to))
    .sort((a, b) => a.start - b.start)
  const terms = []
  for (let i = 0; i < list.length; i++) {
    if (list[i].style !== 'field-name') continue
    const { start, length } = list[i]
    const name = norm(query.slice(start, start + length))
    const field = fields.find((f) => f.names.includes(name))?.id
    let end = start + length
    const values = []
    const minus = []
    let fixed = false
    for (; ['field-value', 'error'].includes(list[i + 1]?.style); i++) {
      const next = list[i + 1]
      const gap = /^\s*(:|,|\.\.)\s*(-?)(\{?)$/.exec(query.slice(end, next.start))
      if (!gap || (gap[1] === ':') !== (values.length === 0)) break
      if (gap[1] === '..') fixed = true
      minus.push(Boolean(gap[2]))
      end = next.start + next.length
      values.push(query.slice(next.start, end))
      if (gap[3] && query[end] === '}') end++
    }
    if (field && values.length) {
      const mixed = minus.includes(true) && minus.includes(false)
      if (mixed) minus.forEach((yes, n) => yes && (values[n] = `-${values[n]}`))
      terms.push({ field, values, start, end, ...(minus.every(Boolean) ? { exclude: true } : {}), ...(fixed ? { range: true } : {}), ...(fixed || mixed ? { fixed: true } : {}) })
    }
  }
  // `Stage: Open Stage: -Done` is as mixed as `Stage: Open, -Done`.
  for (const term of terms) if (terms.some((other) => other.field === term.field && Boolean(other.exclude) !== Boolean(term.exclude))) term.fixed = true
  const editable = !list.some((r) => r.style === 'operator') && !/[()]/.test(query.replace(/"[^"]*"|\{[^}]*\}/g, ''))
  return { terms, editable }
}

/**
 * The query with one filter set: its terms become one with these values, or go when there are none; a new
 * one comes first. The rest of the text stays.
 * @param {string} query
 * @param {{ field: string, start: number, end: number }[]} terms the filters of this very query
 * @param {string} field
 * @param {string[]} values
 * @param {boolean} [exclude]
 */
export function setFilter(query, terms, field, values, exclude = false) {
  const term = values.length ? `${inQuery(field)}: ${values.map((v) => (exclude ? '-' : '') + inQuery(v)).join(', ')}` : ''
  const mine = terms.filter((t) => t.field === field)
  if (mine.length === 0) return [term, query.trim()].filter(Boolean).join(' ')
  const parts = [query.slice(0, mine[0].start), term]
  mine.forEach((t, i) => parts.push(query.slice(t.end, mine[i + 1]?.start)))
  return parts.map((part) => part.trim()).filter(Boolean).join(' ')
}

/** The query that asks search/assist for a field's values, those matching the typed text when there is any. */
export function valuesQuery(field, typed = '') {
  const text = typed.replace(/[{}",:#]/g, ' ').replace(/^[\s-]+/, '').replace(/\s+/g, ' ')
  return `${inQuery(field)}: ${/\s/.test(text.trim()) ? '{' : ''}${text.trim()}`
}

/**
 * The values search/assist offers, without its syntax hints (`-`, `*`). A person shows by name, with the
 * login below. @param {any} raw @param {boolean} [user]
 */
export function toFilterValues(raw, user = false) {
  const list = Array.isArray(raw) ? raw : []
  const values = []
  for (const s of list) {
    const value = s?.option
    if (!isText(value) || value === '-' || value === '*' || /[{}"]/.test(value) || String(s.suffix ?? '').trimEnd().endsWith(':')) continue
    if (values.some((v) => v.value === value)) continue
    values.push(user && isText(s.description) && !/\s/.test(value) ? { value, label: s.description, hint: value } : { value, label: value })
  }
  return { values, cut: list.length >= MAX_SUGGESTIONS }
}
