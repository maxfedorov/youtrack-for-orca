import { assert, mount, mockHost, test } from 'orca/testing'
import * as panel from '../src/panel'
import { DICTIONARIES, locale, tr } from '../worker/i18n/index.mjs'
import { openIssue } from './list'

const ok = <T,>(data: T) => ({ ok: true as const, data })
const servers = [{ alias: 'main', url: 'https://main.example.com', active: true, status: 'authenticated' }]
const issue = { id: 'DEMO-1', summary: 'Issue 1', created: 1_690_000_000_000, updated: 1_700_000_000_000, resolved: false, url: 'https://main.example.com/issue/DEMO-1', columns: [] }
const project = { shortName: 'DEMO', name: 'Demo' }
const template = { id: 't', name: 'T', body: '{{id}}' }

function setup() {
  return mockHost({
    requests: {
      'yt.env': ok({ cli: { found: true }, orcaCli: { found: true }, servers, server: 'main', query: 'x', defaultQuery: 'x' }),
      'yt.issues.search': ok({ issues: [issue], hasMore: false, total: 21 }),
      'yt.savedQueries': ok([]),
      'yt.links': ok({}),
      'yt.setQuery': ok({}),
      'yt.filters': ok({ fields: [{ id: 'Stage', label: 'Stage' }], terms: [], editable: true }),
      'yt.templates': ok({ templates: [template], defaultId: 't' }),
      'yt.fields': ok({ columns: ['created'], fields: [], status: [], statusField: null }),
      'yt.servers.defaults': ok({ repos: [{ id: 'r1', name: 'alpha' }], defaults: {} }),
      'yt.projects': ok({ projects: [project] }),
      'yt.issue.get': ok({ ...issue, project, fields: [], descriptionMd: '', comments: [] }),
      'yt.start.prepare': ok({
        repos: [{ id: 'r1', name: 'alpha' }], orcaCli: true, defaultRepoId: 'r1', name: 'demo-1', agents: { installed: ['claude'], other: [] }, defaultAgent: 'claude',
        launchMode: 'worktree', includeDescription: true, templates: [template], defaultTemplateId: 't', vars: { id: 'DEMO-1' }, workspaces: [], defaultWorkspaceId: null
      }),
      'yt.refs.search': ok({ refs: ['origin/main'] })
    }
  })
}

/** Every text on the screen, by what the panel gave to Orca. */
function textsOf(node: any, out: string[] = []): string[] {
  if (typeof node === 'string') out.push(node)
  else if (Array.isArray(node)) for (const child of node) textsOf(child, out)
  else if (node && typeof node === 'object') for (const child of Object.values(node)) textsOf(child, out)
  return out
}

/** Goes through the main screens as a person does, naming the controls in the panel's language. */
async function walk(tag: string, look: (texts: string[], screen: string) => void) {
  const host = setup()
  const view: any = await mount(panel, { host, locale: tag })
  const seen = (screen: string) => look(textsOf(view.tree()), screen)
  const button = (text: string) => ({ role: 'button', text: tr(text) })
  const icon = (label: string) => ({ role: 'button', label: tr(label) })
  seen('list')
  await view.press(button('Filter'))
  seen('filter')
  await view.press(icon('Close the filter'))
  await view.press(icon('Settings'))
  seen('settings')
  await view.press(button('← Back'))
  await view.press(button('New issue'))
  seen('create')
  await view.press(button('← Back'))
  await openIssue(view, 'DEMO-1')
  seen('issue')
  await view.press(button('Start →'))
  seen('start')
  assert.deepEqual([view.refusals, view.errors, view.warnings], [[], [], []], tag)
  await view.unmount()
  return host
}

for (const [language, dictionary] of Object.entries<Record<string, any>>(DICTIONARIES)) {
  test(`${language}: every screen works and shows no text left in English`, async () => {
    const english = new Set(Object.keys(dictionary).filter((text) => dictionary[text] !== text))
    const host = await walk(language, (texts, screen) => assert.deepEqual(texts.filter((text) => english.has(text)), [], screen))
    assert.deepEqual(host.callsOf('plugin.request').find((c: any) => c.name === 'yt.env').input, { locale: language })
  })
}

test('counts and dates follow the language; one the plugin does not have reads English', async () => {
  const seen: Record<string, string[]> = {}
  await walk('ru-RU', (texts, screen) => (seen[screen] = texts))
  assert.equal(locale(), 'ru-RU')
  assert.ok(seen.list.includes('21 задача'), seen.list.join('\n'))
  assert.ok(seen.issue.some((text) => /июл/.test(text)), seen.issue.join('\n'))
  await walk('zh-TW', (texts, screen) => (seen[screen] = texts))
  assert.ok(seen.list.includes('21 issues'))
  assert.ok(seen.settings.includes('Prompt templates'))
})
