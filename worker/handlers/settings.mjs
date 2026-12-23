/** Requests of the panel's settings view: prompt templates, the defaults of each server, and resetting the settings. */
import { ok } from '../result.mjs'
import { fallback, invalid, readSetting, safeHandle, shortMessage, token } from './common.mjs'
import { MAX_COLUMNS, parseColumns } from '../query.mjs'
import { isFieldName, statusFields, toServerFields } from '../server-fields.mjs'
import { tr } from '../i18n/index.mjs'

const isId = (v) => typeof v === 'string' && v !== ''

/** Every setting the manifest declares, with its default (a test keeps the two the same). */
export const SETTING_DEFAULTS = Object.freeze({
  defaultQuery: 'for: me #Unresolved',
  columns: 'State, Priority, Assignee, Created, Updated',
  branchTemplate: '{{id_lower}}-{{summary_slug}}',
  defaultAgent: 'claude',
  defaultLaunchMode: 'worktree',
  startWithoutPrompt: false,
  includeDescription: false,
  includeArticles: true,
  finishComment: false,
  finishState: '',
  youtrackPath: ''
})

export function registerSettingsHandlers(ctx) {
  const { orca, orcaCli, state, templates, resolveServer, serverFields } = ctx
  const handle = (name, fn) => safeHandle(orca, name, fn)

  handle('yt.templates', () => templates.list())
  handle('yt.templates.save', ({ id, name, body }) => templates.save({ id: id ?? undefined, name, body }))
  handle('yt.templates.delete', ({ id }) => (isId(id) ? templates.remove(id) : invalid('Invalid template')))
  handle('yt.templates.setDefault', ({ id }) => (isId(id) ? templates.setDefault(id) : invalid('Invalid template')))
  handle('yt.templates.restore', () => templates.restore())

  // Puts every plugin setting back to its default; templates and server choices are kept.
  handle('yt.settings.reset', async () => {
    const failed = []
    for (const [key, value] of Object.entries(SETTING_DEFAULTS)) {
      const done = await fallback(async () => (await orca.settings.set(key, value), true), false)
      if (!done) failed.push(key)
    }
    return failed.length ? invalid(tr('Some settings could not be reset: {names}', { names: failed.join(', ') })) : ok({})
  })

  // The fields the list shows (the columns setting), those the server has, and its status field.
  handle('yt.fields', async ({ server }) => {
    const s = await resolveServer(server)
    if (!s.ok) return s
    const alias = s.data.alias
    const [columns, known, statusField] = await Promise.all([readSetting(orca, 'columns'), serverFields.list(alias, true), serverFields.chosen(alias)])
    const raw = known.ok ? known.data : []
    const data = { columns: parseColumns(columns), fields: toServerFields(raw), status: statusFields(raw), statusField }
    return ok(known.ok ? data : { ...data, fieldsError: shortMessage(known.error.message) })
  })

  handle('yt.fields.show', async ({ columns }) => {
    if (!Array.isArray(columns) || columns.length > MAX_COLUMNS || !columns.every(isFieldName)) return invalid('Invalid fields')
    const names = parseColumns(columns.join(','))
    await orca.settings.set('columns', names.join(', '))
    return ok({ columns: names })
  })

  /** `field` null: the plugin finds the status field itself. */
  handle('yt.fields.status', async ({ server, field }) => {
    if (field !== null && !isFieldName(field)) return invalid('Invalid field')
    const s = await resolveServer(server)
    if (!s.ok) return s
    await state.setStatusField(s.data.alias, field)
    return ok({})
  })

  // The projects to choose from and each server's default; the panel lists the servers itself.
  handle('yt.servers.defaults', async () => {
    const r = orcaCli ? await fallback(() => orcaCli.repos(), { ok: false, error: { message: tr('Projects could not be listed.') } }) : null
    const defaults = await fallback(() => state.serverRepos(), {})
    if (r?.ok && Array.isArray(r.data)) return ok({ repos: r.data, defaults })
    return ok({ repos: [], reposError: r ? shortMessage(String(r.error?.message ?? tr('Projects could not be listed.'))) : tr('The Orca CLI was not found.'), defaults })
  })

  /** `repoId` null or '' clears the default. */
  handle('yt.servers.setDefaultRepo', async ({ server, repoId }) => {
    if (repoId != null && repoId !== '') {
      const bad = token(repoId, 'project')
      if (bad) return invalid(bad)
    }
    const s = await resolveServer(server)
    if (!s.ok) return s
    await state.setServerRepo(s.data.alias, repoId || null)
    return ok({})
  })
}
