// Pure mappers from YouTrack CLI JSON to the plugin's UI models.
// Output is strict JSON: absent values are omitted, never set to undefined.

import { columnKey } from './query.mjs'
import { toFieldMeta, toListedMeta, typed } from './project-fields.mjs'

/** `label`: the name in the account's language. @typedef {{ name: string, label?: string, tone?: 'danger' | 'warning' | 'success' }} Value */
/** @typedef {{ login: string, fullName: string }} User */
/** @typedef {{ id: string, author: User, created: number, textMd: string }} Comment */
/** @typedef {{ id: string, summary: string, state?: Value, priority?: Value, assignee?: User, created: number, updated: number, resolved: boolean, url: string }} IssueRow */
/** @typedef {IssueRow & { project: { shortName: string, name: string }, type?: Value, descriptionMd: string, comments: Comment[] }} IssueDetail */
/** @typedef {{ alias: string, url: string, active: boolean, status: string }} Server */

/** @param {any} raw @param {string} name */
function fieldValue(raw, name) {
  const fields = Array.isArray(raw?.customFields) ? raw.customFields : []
  const f = fields.find((x) => x?.name === name)
  return f?.value ?? null
}

/**
 * Orca draws tones, not colors: red, orange to yellow, and green values get theirs; gray, white, blue and
 * purple ones none. @param {any} color such as `#FED277` or `#fff`
 */
export function toneOf(color) {
  const hex = /^#(?:([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})|([0-9a-f])([0-9a-f])([0-9a-f]))$/i.exec(typeof color === 'string' ? color : '')
  if (!hex) return undefined
  const [r, g, b] = hex[1] ? hex.slice(1, 4).map((x) => parseInt(x, 16)) : hex.slice(4).map((x) => parseInt(x + x, 16))
  const max = Math.max(r, g, b)
  const range = max - Math.min(r, g, b)
  if (range < 24) return undefined
  /** 0 red, 1 yellow, 2 green, 3 cyan, 4 blue, 5 magenta. */
  const hue = max === r ? ((g - b) / range + 6) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4
  if (hue < 0.25 || hue > 5.4) return 'danger'
  return hue < 1.1 ? 'warning' : hue < 2.75 ? 'success' : undefined
}

const STATE_TYPES = new Set(['StateIssueCustomField', 'StateMachineIssueCustomField'])

/** The value of the first filled status field, else of State, else of the first filled field of the state type. @param {any} raw @param {string[]} status */
function stateValue(raw, status) {
  const fields = Array.isArray(raw?.customFields) ? raw.customFields : []
  return [...status, 'State'].map((name) => fieldValue(raw, name)).find((v) => v != null) ?? fields.find((f) => STATE_TYPES.has(f?.$type) && f.value != null)?.value
}

/** @param {any} v @returns {Value | undefined} */
function toValue(v) {
  if (v == null || typeof v.name !== 'string') return undefined
  /** @type {Value} */
  const out = { name: v.name }
  if (typeof v.localizedName === 'string' && v.localizedName && v.localizedName !== v.name) out.label = v.localizedName
  const tone = toneOf(v.color?.background)
  if (tone) out.tone = tone
  return out
}

/** @param {any} v @returns {User | undefined} */
function toUser(v) {
  if (v == null || typeof v.login !== 'string') return undefined
  return { login: v.login, fullName: typeof v.fullName === 'string' ? v.fullName : v.login }
}

const text = (v) => (v == null ? '' : String(v))
const count = (v) => Number(v) || 0

/** @param {string} baseUrl @param {string} id */
function issueUrl(baseUrl, id) {
  return baseUrl.replace(/\/+$/, '') + '/issue/' + id
}

/**
 * @param {any} raw one item of `issue list --json`
 * @param {string} baseUrl
 * @returns {IssueRow}
 */
/** A column cell stays one short line. */
const MAX_CELL = 120

/**
 * @param {any} raw
 * @param {string} baseUrl
 * @param {string[]} [columns] custom fields to show as columns; each becomes `fields[columnKey(name)]`
 * @param {string[]} [status] the fields the server keeps the status in
 */
export function toIssueRow(raw, baseUrl, columns, status = []) {
  const id = text(raw?.idReadable)
  /** @type {IssueRow} */
  const row = {
    id,
    summary: text(raw?.summary),
    created: count(raw?.created),
    updated: count(raw?.updated),
    resolved: raw?.resolved != null,
    url: issueUrl(baseUrl, id)
  }
  const state = toValue(stateValue(raw, status))
  if (state) row.state = state
  const priority = toValue(fieldValue(raw, 'Priority'))
  if (priority) row.priority = priority
  const assignee = toUser(fieldValue(raw, 'Assignee'))
  if (assignee) row.assignee = assignee
  if (columns?.length) {
    const list = Array.isArray(raw?.customFields) ? raw.customFields : []
    const fields = {}
    for (const name of columns) {
      const key = columnKey(name)
      const field = list.find((f) => typeof f?.name === 'string' && columnKey(f.name) === key)
      const value = field ? fieldText(field.value, String(field.$type ?? '')) : ''
      if (value) fields[key] = value.length <= MAX_CELL ? value : `${value.slice(0, MAX_CELL - 1).replace(/[\ud800-\udbff]$/, '')}\u2026`
    }
    row.fields = fields
  }
  return row
}

const EMPTY = '\u2014'
const MAX_FIELDS = 100
const MAX_FIELD_VALUE = 1000

/** @param {string} v */
const clip = (v) => (v.length <= MAX_FIELD_VALUE ? v : v.slice(0, MAX_FIELD_VALUE - 1).replace(/[\ud800-\udbff]$/, '') + '\u2026')

/** Shown for a field value of a shape the plugin cannot read. */
export const NOT_AVAILABLE = 'n/a'

/**
 * Readable text of one value of a custom field: '' when there is nothing to show, null when the value
 * has a shape the plugin cannot read. @param {any} v @param {string} type @returns {string | null}
 */
function fieldText(v, type) {
  if (v == null) return ''
  if (Array.isArray(v)) {
    const parts = v.map((x) => fieldText(x, type))
    const shown = parts.filter(Boolean)
    if (shown.length === 0 && parts.includes(null)) return null
    return shown.join(', ')
  }
  if (typeof v === 'object') {
    for (const key of ['presentation', 'text', 'fullName', 'localizedName', 'name', 'login']) {
      if (typeof v[key] === 'string' && v[key] !== '') return v[key]
    }
    return ['presentation', 'text', 'fullName', 'name', 'login'].some((key) => typeof v[key] === 'string') ? '' : null
  }
  if (/^Date/.test(type) && typeof v !== 'string') {
    if (typeof v !== 'number' || !Number.isFinite(v)) return null
    const d = new Date(v)
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, type.startsWith('DateTime') ? 16 : 10).replace('T', ' ')
  }
  return String(v)
}

/**
 * A field with its value as shown: an empty one shows the project's empty text. A field typed into also
 * says it is empty, so its empty text is not taken for the value.
 */
function shownField(name, shown, emptyText, meta) {
  const field = { name, value: clip(shown || (typeof emptyText === 'string' && emptyText ? emptyText : EMPTY)), ...meta }
  return !shown && typed(meta) ? { ...field, empty: true } : field
}

/** One custom field as display strings; a value that cannot be read is n/a, the field stays. */
function toField(f) {
  let shown
  try {
    shown = fieldText(f.value, text(f.$type).replace(/^(Single|Multi)/, ''))
  } catch {
    shown = null
  }
  const localized = f.projectCustomField?.field?.localizedName
  const meta = { ...(typeof localized === 'string' && localized && localized !== f.name ? { label: localized } : {}), ...toFieldMeta(f) }
  if (shown === null) return { name: f.name, value: NOT_AVAILABLE, ...meta }
  return shownField(f.name, shown, f.projectCustomField?.emptyFieldText, meta)
}

/** All custom fields of an issue as display strings, in YouTrack order. @param {any} raw @returns {{ name: string, value: string }[]} */
export function toFields(raw) {
  const list = Array.isArray(raw?.customFields) ? raw.customFields : []
  return list
    .filter((f) => typeof f?.name === 'string' && f.name !== '')
    .slice(0, MAX_FIELDS)
    .map(toField)
}

/** The `$type` prefix `fieldText` reads dates by, for the value types of `issue field list`. */
const DATE_TYPES = { date: 'Date', 'date and time': 'DateTime' }

/** The fields of `issue field list --json` as display strings with their kind, in YouTrack order. @param {any} list */
export function toListedFields(list) {
  return (Array.isArray(list) ? list : [])
    .filter((f) => typeof f?.name === 'string' && f.name !== '')
    .slice(0, MAX_FIELDS)
    .map((f) => {
      let shown
      try {
        shown = fieldText(f.value, DATE_TYPES[f.valueType] ?? '')
      } catch {
        shown = null
      }
      const meta = toListedMeta(f)
      if (shown === null) return { name: f.name, value: NOT_AVAILABLE, ...meta }
      return shownField(f.name, shown, f.emptyText, meta)
    })
}

/**
 * Comments of `issue comment list --json`, oldest first; deleted ones are left out.
 * @param {any} rawComments
 * @returns {Comment[]}
 */
export function toComments(rawComments) {
  return (Array.isArray(rawComments) ? rawComments : [])
    .filter((c) => c && typeof c === 'object' && c.deleted !== true)
    .map((c) => ({
      id: text(c.id),
      author: toUser(c.author) ?? { login: '', fullName: '' },
      created: count(c.created),
      textMd: text(c.text)
    }))
    .sort((a, b) => a.created - b.created)
}

/**
 * @param {any} rawView `issue view --json`
 * @param {any[] | null} rawComments `issue comment list --json`, or null
 * @param {string} baseUrl
 * @param {string[]} [status] the fields the server keeps the status in
 * @returns {IssueDetail}
 */
export function toIssueDetail(rawView, rawComments, baseUrl, status) {
  const comments = toComments(rawComments)
  /** @type {IssueDetail} */
  const detail = {
    ...toIssueRow(rawView, baseUrl, undefined, status),
    fields: toFields(rawView),
    project: {
      shortName: text(rawView.project?.shortName),
      name: text(rawView.project?.name)
    },
    descriptionMd: text(rawView.description),
    comments
  }
  const type = toValue(fieldValue(rawView, 'Type'))
  if (type) detail.type = type
  const login = text(rawView.reporter?.login)
  if (login) detail.reporter = { login, fullName: text(rawView.reporter?.fullName) }
  detail.tags = (Array.isArray(rawView.tags) ? rawView.tags : []).map((tag) => text(tag?.name)).filter(Boolean)
  detail.articles = mentionedArticles(rawView.mentionedArticles)
  return detail
}

/**
 * Linked issues grouped by how they relate, as YouTrack words it from this issue's side ("depends on",
 * "is required for"); link types without issues are left out.
 * @param {any} rawLinks `issue link list --json`
 * @returns {{ type: string, issues: { id: string, summary: string, resolved: boolean }[] }[]}
 */
export function toLinks(rawLinks) {
  return (Array.isArray(rawLinks) ? rawLinks : [])
    .map((link) => {
      const t = link?.linkType ?? {}
      const type = text(link?.direction === 'INWARD' ? t.targetToSource || t.sourceToTarget : t.sourceToTarget) || text(t.name)
      const issues = (Array.isArray(link?.issues) ? link.issues : [])
        .filter((i) => typeof i?.idReadable === 'string' && i.idReadable)
        .map((i) => ({ id: i.idReadable, summary: text(i.summary), resolved: i.resolved != null && i.resolved !== false }))
      return { type, issues }
    })
    .filter((link) => link.issues.length > 0)
}

/** An article title stays one line; the lists of an article are capped. */
const MAX_ARTICLE_SUMMARY = 300
const MAX_MENTIONS = 100
const MAX_ATTACHMENTS = 100
const MAX_ATTACHMENT_NAME = 200
/** Parents read above an article, as many as `viewArticle` asks for. */
const MAX_PATH = 8

const hasReadableId = (raw) => raw !== null && typeof raw === 'object' && typeof raw.idReadable === 'string' && raw.idReadable !== ''
const summaryOf = (raw) => text(raw?.summary).slice(0, MAX_ARTICLE_SUMMARY).replace(/[\ud800-\udbff]$/, '')
const titled = (raw) => ({ id: raw.idReadable, summary: summaryOf(raw) })

/** Articles an issue or article mentions: id and title, at most MAX_MENTIONS. */
function mentionedArticles(list) {
  return (Array.isArray(list) ? list : []).filter(hasReadableId).slice(0, MAX_MENTIONS).map(titled)
}

/**
 * One article of a tree or a search, without its content; null without a readable id.
 * @param {any} raw
 * @returns {{ id: string, summary: string, hasChildren: boolean, starred: boolean, ordinal: number, parent?: { id: string, summary: string } } | null}
 */
export function toArticleNode(raw) {
  if (!hasReadableId(raw)) return null
  /** @type {{ id: string, summary: string, hasChildren: boolean, starred: boolean, ordinal: number, parent?: { id: string, summary: string } }} */
  const node = { id: raw.idReadable, summary: summaryOf(raw), hasChildren: raw.hasChildren === true, starred: raw.hasStar === true, ordinal: count(raw.ordinal) }
  if (hasReadableId(raw.parentArticle)) node.parent = titled(raw.parentArticle)
  return node
}

/** Articles in YouTrack's order (`ordinal`), the first of each id, without ones that have no id. */
export function toArticleNodes(list) {
  const seen = new Set()
  const nodes = []
  for (const raw of Array.isArray(list) ? list : []) {
    const node = toArticleNode(raw)
    if (!node || seen.has(node.id)) continue
    seen.add(node.id)
    nodes.push(node)
  }
  return nodes.sort((a, b) => a.ordinal - b.ordinal || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/**
 * An article as the card shows it: its parents from the root down, content, sub-articles, what it
 * mentions, attachment names and comments.
 * @param {any} raw `raw /api/articles/<id>`
 * @param {string} baseUrl
 */
export function toArticleDetail(raw, baseUrl) {
  const path = []
  for (let p = raw.parentArticle; hasReadableId(p) && path.length < MAX_PATH; p = p.parentArticle) path.unshift(titled(p))
  const listOf = (v) => (Array.isArray(v) ? v : [])
  const detail = {
    id: raw.idReadable,
    summary: summaryOf(raw),
    url: baseUrl.replace(/\/+$/, '') + '/articles/' + raw.idReadable,
    project: { shortName: text(raw.project?.shortName), name: text(raw.project?.name) },
    contentMd: text(raw.content),
    path,
    children: toArticleNodes(raw.childArticles),
    mentionedArticles: mentionedArticles(raw.mentionedArticles),
    mentionedIssues: listOf(raw.mentionedIssues)
      .filter(hasReadableId)
      .slice(0, MAX_MENTIONS)
      .map((i) => ({ ...titled(i), resolved: i.resolved != null && i.resolved !== false })),
    attachments: listOf(raw.attachments)
      .map((a) => text(a?.name).slice(0, MAX_ATTACHMENT_NAME))
      .filter(Boolean)
      .slice(0, MAX_ATTACHMENTS),
    comments: toComments(raw.comments),
    created: count(raw.created),
    updated: count(raw.updated)
  }
  const reporter = toUser(raw.reporter)
  if (reporter) detail.reporter = reporter
  const updatedBy = toUser(raw.updatedBy)
  if (updatedBy) detail.updatedBy = updatedBy
  return detail
}

/**
 * `favorite`: starred by the user in YouTrack (`pinned`; CLIs that do not report it leave it out).
 * @param {any} raw @returns {{ id: string, name: string, query: string, favorite?: true } | null} null when there is no query
 */
export function toSavedQuery(raw) {
  if (typeof raw?.query !== 'string') return null
  const saved = { id: text(raw.id), name: text(raw.name), query: raw.query }
  return raw.pinned === true ? { ...saved, favorite: true } : saved
}

/** Saved searches that can be offered: a query, an id and a name. @param {any} list `raw /api/savedQueries --json` */
export const toSavedQueries = (list) =>
  (Array.isArray(list) ? list : []).map(toSavedQuery).filter((q) => q !== null && q.id !== '' && q.name !== '')

/** @param {any} raw item of `instance list --json` @returns {Server} */
export function toServer(raw) {
  return {
    alias: text(raw?.alias),
    url: text(raw?.url),
    active: raw?.active === true,
    status: typeof raw?.status === 'string' && raw.status ? raw.status : 'unknown'
  }
}

/** Servers of `instance list --json`; entries without an alias are dropped. @param {any} list @returns {Server[]} */
export const toServers = (list) => (Array.isArray(list) ? list : []).map(toServer).filter((s) => s.alias !== '')
