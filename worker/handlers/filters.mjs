/** Requests of the filters above the issue list; both only read. */
import { ok } from '../result.mjs'
import { termsOf, toFilterFields, toFilterValues, valuesQuery } from '../filters.mjs'
import { attempt, invalid, MAX_QUERY, safeHandle, unexpected } from './common.mjs'

const MAX_TYPED = 100

export function registerFilterHandlers(ctx) {
  const { orca, resolveServer, serverFields } = ctx
  const handle = (name, fn) => safeHandle(orca, name, fn)

  // The fields the server filters by, and the filters a query already has.
  handle('yt.filters', async ({ server, query }) => {
    if (typeof query !== 'string' || query.length > MAX_QUERY) return invalid('Invalid query')
    const s = await resolveServer(server)
    if (!s.ok) return s
    const [known, parsed] = await Promise.all([
      serverFields.list(s.data.alias),
      query.trim() ? attempt(() => ctx.youtrack.assist(s.data.alias, query)) : ok({})
    ])
    if (!known.ok) return known
    if (!parsed.ok) return parsed
    if (query.trim() && !Array.isArray(parsed.data?.styleRanges)) return unexpected()
    const fields = toFilterFields(known.data)
    return ok({ fields: fields.map(({ names: _names, ...field }) => field), ...termsOf(query, parsed.data?.styleRanges, fields) })
  })

  handle('yt.filters.values', async ({ server, field, text = '' }) => {
    if (typeof text !== 'string' || text.length > MAX_TYPED) return invalid('Invalid text')
    const s = await resolveServer(server)
    if (!s.ok) return s
    const known = await serverFields.list(s.data.alias)
    if (!known.ok) return known
    const found = toFilterFields(known.data).find((f) => f.id === field)
    if (!found) return invalid('Invalid field')
    const r = await ctx.youtrack.assist(s.data.alias, valuesQuery(found.id, text))
    return r.ok ? ok(toFilterValues(r.data?.suggestions, found.user)) : r
  })
}
