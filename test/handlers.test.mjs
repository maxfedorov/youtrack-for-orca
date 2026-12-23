import { test, assert } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { registerHandlers } from '../worker/handlers.mjs'
import { createLinkStore, createLaunchTracker } from '../worker/links.mjs'
import { createStateStore } from '../worker/state.mjs'
import { ok, fail } from '../worker/result.mjs'
import { locale, setLocale } from '../worker/i18n/index.mjs'
import { fakeOrca } from './helpers.mjs'

const SERVERS = [
  { alias: 'one', url: 'https://one.example.com/', status: 'authenticated', active: false },
  { alias: 'two', url: 'https://two.example.com', status: 'authenticated', active: true },
]
const rawIssue = (id) => ({
  idReadable: id, summary: `Fix ${id}`, updated: 5, resolved: null,
  project: { shortName: 'DEMO', name: 'Demo' }, description: 'Body', customFields: [],
})
const customField = (name, type) => ({ $type: 'CustomFilterField', name, customField: { name, fieldType: { id: type } } })
const withFields = (id, fields) => ({ ...rawIssue(id), customFields: Object.entries(fields).map(([name, [kind, value]]) => ({ name, $type: `${kind}IssueCustomField`, value: value && { name: value } })) })
const WS = [
  { id: 'identity:main', kind: 'worktree', name: 'main', project: 'demo-repo', path: '/p/demo-repo', branch: 'main', hostId: 'local' },
  { id: 'identity:feat', kind: 'worktree', name: 'feat', project: 'demo-repo', path: '/w/demo-repo/feat', branch: 'refs/heads/feat', hostId: 'local' },
  { id: 'identity:dir', kind: 'folder', name: 'notes', project: null, path: '/n', branch: null, hostId: null },
]

function fakeYt(over = {}) {
  const calls = []
  const rec = (name, fn) => async (...a) => (calls.push({ name, a }), fn(...a))
  return {
    calls,
    version: rec('version', () => ok('1.2.3')),
    instances: rec('instances', () => ok(SERVERS)),
    filterFields: rec('filterFields', () => ok([customField('State', 'state[1]')])),
    listIssues: rec('listIssues', (s, q, off, lim) => ok(Array.from({ length: lim }, (_, i) => rawIssue(`DEMO-${off + i + 1}`)))),
    countIssues: rec('countIssues', () => ok(42)),
    viewIssue: rec('viewIssue', (s, id) => ok(rawIssue(id))),
    listComments: rec('listComments', () => ok([])),
    savedSearches: rec('savedSearches', () => ok([{ id: '0-1', name: 'Mine', query: 'for: me', extra: 1 }])),
    createSavedSearch: rec('createSavedSearch', (s, name, query) => ok({ id: '0-9', name, query })),
    applyCommand: rec('applyCommand', () => ok({})),
    addComment: rec('addComment', () => ok({})),
    listLinks: rec('listLinks', () => ok([])),
    deleteInstance: rec('deleteInstance', () => ok({})),
    loginWeb: rec('loginWeb', async (url, onAuth) => (onAuth('https://auth.example/x'), ok({}))),
    ...over,
  }
}

function fakeCli(over = {}) {
  const calls = []
  return {
    calls,
    repos: async () => ok([{ id: 'r1', name: 'demo-repo', path: '/p/demo-repo' }]),
    searchRefs: async (repoId, q) => (calls.push({ name: 'searchRefs', repoId, q }), ok(['main'])),
    createWorktree: async (a) => (calls.push({ name: 'createWorktree', a }), ok({ workspaceId: 'identity:new', name: a.name, branch: 'b' })),
    launchAgent: async (a) => (calls.push({ name: 'launchAgent', a }), ok({ terminalId: 't9', paneKey: 'tab:pane' })),
    ...over,
  }
}

function setup({ yt = fakeYt(), cli = fakeCli(), host = {}, settings = {}, platform = 'darwin', agents, now = () => 1000, onLocale } = {}) {
  const orca = fakeOrca({
    host: { 'workspace.list': { workspaces: WS, truncated: false }, 'workspace.readContext': { branch: 'feat', displayName: 'feat', terminals: [] }, ...host },
    settings: { defaultQuery: 'for: me', branchTemplate: '{{id_lower}}-{{summary_slug}}', defaultAgent: 'claude', ...settings },
  })
  const links = createLinkStore(orca.storage)
  const launches = createLaunchTracker(orca.storage)
  const state = createStateStore(orca.storage)
  registerHandlers(orca, {
    youtrack: yt, orcaCli: cli, links, launches, state, platform,
    detectAgents: () => agents ?? { installed: ['claude'], other: ['codex'] },
    now, onLocale,
  })
  const call = (name, input) => orca.handlers.get(name)(input)
  return { orca, yt, cli, call, links, launches, state }
}

async function posted(orca, name) {
  for (let i = 0; i < 200 && !orca.posts.some((p) => p.name === name); i++) await new Promise((r) => setImmediate(r))
  assert.ok(orca.posts.some((p) => p.name === name), `no ${name} event`)
}
const strict = (v) => assert.deepEqual(JSON.parse(JSON.stringify(v)), v)

test('env reports CLI_NOT_FOUND when youtrack is null', async () => {
  const { call } = setup({ yt: null })
  const r = await call('yt.env')
  assert.equal(r.ok, true)
  assert.equal(r.data.cli.found, false)
  assert.equal(r.data.orcaCli.found, true)
  assert.deepEqual(r.data.servers, [])
  assert.deepEqual(r.data.cli, { found: false })
  const s = await call('yt.issues.search', { server: 'one', query: '', offset: 0, limit: 10 })
  assert.equal(s.error.code, 'CLI_NOT_FOUND')
})

test('env lists servers, version and the stored query', async () => {
  const { call, state } = setup()
  await state.setQuery('two', 'project: DEMO')
  const r = await call('yt.env')
  assert.equal(r.data.cli.version, '1.2.3')
  assert.equal(r.data.server, 'two')
  assert.equal(r.data.query, 'project: DEMO')
  assert.equal(r.data.servers.length, 2)
  strict(r)
})

test('env also reports the default query setting', async () => {
  const withSetting = await setup({ settings: { defaultQuery: 'project: DEMO #Unresolved' } }).call('yt.env')
  assert.equal(withSetting.data.defaultQuery, 'project: DEMO #Unresolved')
  const { call, state } = setup({ settings: { defaultQuery: 'for: me' } })
  await state.setQuery('two', 'project: X')
  const r = await call('yt.env')
  assert.equal(r.data.query, 'project: X')
  assert.equal(r.data.defaultQuery, 'for: me')
})

test('falls back to active server when stored alias is gone', async () => {
  const { call, state } = setup()
  await state.setServer('removed')
  assert.equal((await call('yt.env')).data.server, 'two')
  await state.setServer('one')
  assert.equal((await call('yt.env')).data.server, 'one')
})

test('setServer and setQuery validate before saving', async () => {
  const { call, state } = setup()
  assert.equal((await call('yt.setServer', { server: 'nope' })).ok, false)
  assert.equal(await state.getServer(), null)
  assert.equal((await call('yt.setServer', { server: 'one' })).ok, true)
  assert.equal(await state.getServer(), 'one')
  assert.equal((await call('yt.setQuery', { server: 'one', query: 'x'.repeat(2001) })).ok, false)
  assert.equal((await call('yt.setQuery', { server: 'one', query: 'a b' })).ok, true)
  assert.equal(await state.getQuery('one', ''), 'a b')
})

test('search returns rows, hasMore and total only on the first page', async () => {
  const { call, yt } = setup({ yt: fakeYt({ listIssues: async (s, q, off, lim) => ok(Array.from({ length: Math.min(lim, 11) }, (_, i) => rawIssue(`DEMO-${i}`))) }) })
  const r = await call('yt.issues.search', { server: 'one', query: 'q', offset: 0, limit: 10 })
  assert.equal(r.data.issues.length, 10)
  assert.equal(r.data.hasMore, true)
  assert.equal(r.data.total, 42)
  assert.equal(r.data.issues[0].url, 'https://one.example.com/issue/DEMO-0')
  const r2 = await call('yt.issues.search', { server: 'one', query: 'q', offset: 10, limit: 10 })
  assert.ok(!('total' in r2.data))
  assert.equal(yt.calls.filter((c) => c.name === 'countIssues').length, 1)
  strict(r)
})

test('search caps offset+limit at 500', async () => {
  const { call, yt } = setup()
  const r = await call('yt.issues.search', { server: 'one', query: '', offset: 480, limit: 50 })
  const list = yt.calls.find((c) => c.name === 'listIssues')
  assert.equal(list.a[3], 20)
  assert.equal(r.data.issues.length, 20)
  assert.equal(r.data.hasMore, false)
  const past = await call('yt.issues.search', { server: 'one', query: '', offset: 500, limit: 50 })
  assert.deepEqual(past.data.issues, [])
  assert.equal(past.data.hasMore, false)
  assert.equal(yt.calls.filter((c) => c.name === 'listIssues').length, 1)
})

test('search clamps limit to 50 and rejects bad input', async () => {
  const { call, yt } = setup()
  const r = await call('yt.issues.search', { server: 'one', query: '', offset: 0, limit: 999 })
  assert.equal(r.data.issues.length, 50)
  assert.equal(r.data.hasMore, true)
  assert.equal(yt.calls.find((c) => c.name === 'listIssues').a[3], 51)
  assert.equal((await call('yt.issues.search', { server: 'one', query: 'x'.repeat(2001), offset: 0, limit: 10 })).ok, false)
  assert.equal((await call('yt.issues.search', { server: 'nope', query: '', offset: 0, limit: 10 })).ok, false)
  assert.equal((await call('yt.issues.search', { server: 'one', query: '', offset: -1, limit: 10 })).ok, false)
})

test('search passes a CLI failure through', async () => {
  const { call } = setup({ yt: fakeYt({ listIssues: async () => fail('QUERY_INVALID', 'bad') }) })
  const r = await call('yt.issues.search', { server: 'one', query: 'x', offset: 0, limit: 10 })
  assert.equal(r.error.code, 'QUERY_INVALID')
})

test('issue.get combines view and comments and validates the id', async () => {
  const { call } = setup({ yt: fakeYt({ listComments: async () => ok([{ id: 'c1', author: { login: 'a', fullName: 'A' }, created: 3, text: 'hi' }]) }) })
  const r = await call('yt.issue.get', { server: 'two', id: 'DEMO-7' })
  assert.equal(r.data.id, 'DEMO-7')
  assert.equal(r.data.comments[0].textMd, 'hi')
  assert.equal(r.data.descriptionMd, 'Body')
  for (const id of ['-h', '--server', 'DEMO', 'DEMO-1; ls', '']) {
    const bad = await call('yt.issue.get', { server: 'two', id })
    assert.deepEqual(bad, fail('UNKNOWN', 'Invalid issue id'))
  }
})

test('saved queries are listed and created', async () => {
  const { call } = setup()
  const l = await call('yt.savedQueries', { server: 'one' })
  assert.deepEqual(l.data, [{ id: '0-1', name: 'Mine', query: 'for: me' }])
  const c = await call('yt.savedQueries.create', { server: 'one', name: 'N', query: 'q' })
  assert.deepEqual(c.data, { id: '0-9', name: 'N', query: 'q' })
  assert.equal((await call('yt.savedQueries.create', { server: 'one', name: 'n'.repeat(61), query: 'q' })).ok, false)
  assert.equal((await call('yt.savedQueries.create', { server: 'one', name: '  ', query: 'q' })).ok, false)
})

test('issue.command applies the trimmed command to the issue on the chosen server', async () => {
  const { call, yt } = setup()
  assert.deepEqual(await call('yt.issue.command', { server: 'one', id: 'DEMO-1', command: '  State Done ' }), ok({}))
  assert.deepEqual(yt.calls.at(-1), { name: 'applyCommand', a: ['one', 'DEMO-1', 'State Done'] })
})

test('issue.command checks the id, the command and the server before running anything', async () => {
  const { call, yt } = setup()
  assert.deepEqual(await call('yt.issue.command', { server: 'one', id: '-DEMO-1', command: 'State Done' }), fail('UNKNOWN', 'Invalid issue id'))
  assert.deepEqual(await call('yt.issue.command', { server: 'one', id: 'DEMO-1', command: '   ' }), fail('UNKNOWN', 'Enter a command'))
  assert.deepEqual(await call('yt.issue.command', { server: 'one', id: 'DEMO-1', command: 7 }), fail('UNKNOWN', 'Enter a command'))
  assert.deepEqual(
    await call('yt.issue.command', { server: 'one', id: 'DEMO-1', command: 'x'.repeat(501) }),
    fail('UNKNOWN', 'A command is at most 500 characters')
  )
  assert.equal((await call('yt.issue.command', { server: 'nope', id: 'DEMO-1', command: 'State Done' })).ok, false)
  assert.equal(yt.calls.filter((c) => c.name === 'applyCommand').length, 0)
  assert.deepEqual(await call('yt.issue.command', { server: 'one', id: 'DEMO-1', command: 'x'.repeat(500) }), ok({}))
})

test('issue.command answers the CLI failure', async () => {
  const { call } = setup({ yt: fakeYt({ applyCommand: async () => fail('UNKNOWN', 'HTTP 400: Unknown command') }) })
  assert.deepEqual(await call('yt.issue.command', { server: 'one', id: 'DEMO-1', command: 'Stat' }), fail('UNKNOWN', 'HTTP 400: Unknown command'))
})

test('start.prepare gathers repos, workspaces, agents, name and vars', async () => {
  const { call } = setup({ settings: { launchMode: undefined, defaultLaunchMode: 'current', includeDescription: true } })
  const r = await call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.equal(r.ok, true)
  const d = r.data
  assert.deepEqual(d.repos, [{ id: 'r1', name: 'demo-repo', path: '/p/demo-repo' }])
  assert.equal(d.orcaCli, true)
  assert.equal(d.defaultWorkspaceId, 'identity:feat')
  assert.equal(d.defaultRepoId, 'r1')
  assert.equal(d.name, 'demo-3-fix-demo-3')
  assert.deepEqual(d.agents, { installed: ['claude'], other: ['codex'] })
  assert.equal(d.defaultAgent, 'claude')
  assert.equal(d.launchMode, 'current')
  assert.equal(d.includeDescription, true)
  assert.equal(d.vars.id, 'DEMO-3')
  assert.equal(d.vars.branch, '')
  assert.deepEqual(d.workspaces[2], { id: 'identity:dir', name: 'notes', project: 'n', path: '/n' })
  assert.deepEqual(d.workspaces[0], { id: 'identity:main', name: 'main', project: 'demo-repo', branch: 'main', path: '/p/demo-repo' })
  strict(r)
})

test('start.prepare names a workspace without a listed project by the repository holding it', async () => {
  const ws = [{ id: 'identity:main', kind: 'worktree', name: 'main', path: '/p/demo-repo', branch: 'main', hostId: 'local' }]
  const { call } = setup({ host: { 'workspace.list': { workspaces: ws, truncated: false } } })
  const r = await call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.deepEqual(r.data.workspaces, [{ id: 'identity:main', name: 'main', project: 'demo-repo', branch: 'main', path: '/p/demo-repo' }])
})

test('start.prepare without orcaCli or a matching workspace', async () => {
  const { call } = setup({ cli: null, host: { 'workspace.readContext': null }, settings: { defaultAgent: '' } })
  const r = await call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.deepEqual(r.data.repos, [])
  assert.equal(r.data.orcaCli, false)
  assert.equal(r.data.defaultWorkspaceId, null)
  assert.equal(r.data.defaultRepoId, null)
  assert.equal(r.data.defaultAgent, '')
  assert.equal(r.data.launchMode, 'worktree')
})

test('refs.search forwards to the Orca CLI', async () => {
  const { call, cli } = setup()
  const r = await call('yt.refs.search', { repoId: 'r1', query: 'ma' })
  assert.deepEqual(r.data, { refs: ['main'] })
  assert.deepEqual(cli.calls[0], { name: 'searchRefs', repoId: 'r1', q: 'ma' })
  assert.equal((await setup({ cli: null }).call('yt.refs.search', { repoId: 'r1', query: '' })).error.code, 'ORCA_CLI_NOT_FOUND')
})

const RUN = { server: 'one', id: 'DEMO-1', repoId: 'r1', name: 'demo-1-x', agent: 'claude', prompt: 'Go' }

test('start.run stores link and launch', async () => {
  const { call, cli, links, launches, orca } = setup()
  const r = await call('yt.start.run', { ...RUN, baseBranch: 'origin/dev' })
  assert.deepEqual(r, ok({ workspaceId: 'identity:new' }))
  assert.deepEqual(cli.calls[0].a, {
    repoId: 'r1', name: 'demo-1-x', baseBranch: 'origin/dev', agent: 'claude', prompt: 'Go',
    issueId: 'DEMO-1', issueUrl: 'https://one.example.com/issue/DEMO-1',
  })
  assert.deepEqual(await links.forServer('one', new Set(['identity:new'])), { 'DEMO-1': 'identity:new' })
  assert.deepEqual(orca.storage.data().launches, [{ terminalId: 'identity:new', server: 'one', issueId: 'DEMO-1', workspaceId: 'identity:new', at: 1000 }])
})

test('start.run without agent links but does not track a launch', async () => {
  const { call, cli, orca } = setup()
  const r = await call('yt.start.run', { ...RUN, agent: '', prompt: 'ignored' })
  assert.equal(r.ok, true)
  assert.equal(cli.calls[0].a.agent, undefined)
  assert.equal(cli.calls[0].a.prompt, undefined)
  assert.equal(orca.storage.data().launches, undefined)
  assert.equal(orca.storage.data().links['one|DEMO-1'].length, 1)
})

test('start.run failure stores nothing', async () => {
  const { call, orca } = setup({ cli: fakeCli({ createWorktree: async () => fail('ORCA_CLI_FAILED', 'boom') }) })
  const r = await call('yt.start.run', RUN)
  assert.equal(r.error.message, 'boom')
  assert.deepEqual(orca.storage.data(), {})
})

test('start.run with null orcaCli → ORCA_CLI_NOT_FOUND', async () => {
  const r = await setup({ cli: null }).call('yt.start.run', RUN)
  assert.equal(r.error.code, 'ORCA_CLI_NOT_FOUND')
})

test('start.run validates input before touching the CLI', async () => {
  const { call, cli } = setup()
  const bad = [
    { id: '--x-1' }, { server: 'nope' }, { repoId: '' }, { repoId: '-r' }, { name: '' }, { name: '-n' },
    { baseBranch: '--x' }, { agent: 'rm -rf' }, { agent: '-x' }, { name: '  -n ' }, { prompt: 5 },
  ]
  for (const b of bad) assert.equal((await call('yt.start.run', { ...RUN, ...b })).ok, false, JSON.stringify(b))
  assert.equal(cli.calls.length, 0)
})

test('prompt over 4096 → invalid', async () => {
  const { call, cli } = setup()
  const long = 'x'.repeat(4097)
  assert.deepEqual(await call('yt.start.run', { ...RUN, prompt: long }), fail('PROMPT_TOO_LONG', 'Prompt is longer than 4096 characters'))
  const r = await call('yt.runInExisting', { server: 'one', id: 'DEMO-1', workspaceId: 'identity:main', agent: 'claude', prompt: long })
  assert.equal(r.error.code, 'PROMPT_TOO_LONG')
  assert.equal(cli.calls.length, 0)
  assert.equal((await call('yt.start.run', { ...RUN, prompt: 'x'.repeat(4096) })).ok, true)
})

test('runInExisting launches through the Orca CLI with the prompt and tracks the launch but not a link', async () => {
  const { call, orca, cli } = setup()
  const r = await call('yt.runInExisting', { server: 'one', id: 'DEMO-1', workspaceId: 'identity:main', agent: 'claude', prompt: 'Go' })
  assert.deepEqual(r, ok({ terminalId: 't9' }))
  assert.deepEqual(cli.calls, [{ name: 'launchAgent', a: { workspaceId: 'identity:main', agent: 'claude', prompt: 'Go' } }])
  // The host launch hands the prompt over separately and loses it while the agent starts.
  assert.equal(orca.hostCalls.some((c) => c.method === 'agent.launch'), false)
  const data = orca.storage.data()
  // Other agents may run in this workspace, so the launch is known by its terminal and pane only.
  assert.deepEqual(data.launches, [{ terminalId: 't9', paneKey: 'tab:pane', server: 'one', issueId: 'DEMO-1', workspaceId: 'identity:main', at: 1000, shared: true }])
  assert.equal(data.links, undefined)
})

test('runInExisting needs a known agent and omits a blank prompt', async () => {
  const { call, cli } = setup()
  const base = { server: 'one', id: 'DEMO-1', workspaceId: 'identity:main' }
  assert.equal((await call('yt.runInExisting', { ...base, agent: '', prompt: 'x' })).ok, false)
  assert.equal((await call('yt.runInExisting', { ...base, agent: 'a b', prompt: 'x' })).ok, false)
  await call('yt.runInExisting', { ...base, agent: 'codex', prompt: '  ' })
  assert.deepEqual(cli.calls, [{ name: 'launchAgent', a: { workspaceId: 'identity:main', agent: 'codex' } }])
})

test('runInExisting returns a failed CLI launch and tracks nothing', async () => {
  const { call, orca } = setup({ cli: fakeCli({ launchAgent: async () => fail('ORCA_CLI_FAILED', 'no such worktree') }) })
  const r = await call('yt.runInExisting', { server: 'one', id: 'DEMO-1', workspaceId: 'identity:x', agent: 'claude', prompt: 'x' })
  assert.deepEqual(r, fail('ORCA_CLI_FAILED', 'no such worktree'))
  assert.equal(orca.storage.data().launches, undefined)
})

test('runInExisting falls back to the host launch without the Orca CLI', async () => {
  const { call, orca } = setup({ cli: null, host: { 'agent.launch': { terminalId: 't7' } } })
  const r = await call('yt.runInExisting', { server: 'one', id: 'DEMO-1', workspaceId: 'identity:main', agent: 'claude', prompt: 'Go' })
  assert.deepEqual(r, ok({ terminalId: 't7' }))
  assert.deepEqual(orca.hostCalls.find((c) => c.method === 'agent.launch').params, { workspaceId: 'identity:main', agent: 'claude', prompt: 'Go' })
  assert.equal(orca.storage.data().launches[0].terminalId, 't7')
})

test('host errors become UNKNOWN results', async () => {
  const { call } = setup({ cli: null, host: { 'agent.launch': () => { throw new Error('workspace gone') } } })
  const r = await call('yt.runInExisting', { server: 'one', id: 'DEMO-1', workspaceId: 'identity:x', agent: 'claude', prompt: 'x' })
  assert.deepEqual(r, fail('UNKNOWN', 'workspace gone'))
})

test('links prunes dead workspaces and maps issues to live ones', async () => {
  const { call, links, orca } = setup()
  await links.add('one', 'DEMO-1', 'identity:feat', 1)
  await links.add('one', 'DEMO-2', 'identity:gone', 2)
  await links.add('two', 'DEMO-3', 'identity:main', 3)
  const r = await call('yt.links', { server: 'one' })
  assert.deepEqual(r, ok({ 'DEMO-1': 'identity:feat' }))
  assert.equal(orca.storage.data().links['one|DEMO-2'], undefined)
  assert.ok(orca.storage.data().links['two|DEMO-3'])
})

test('links does not prune when the workspace list is truncated', async () => {
  const { call, links, orca } = setup({ host: { 'workspace.list': { workspaces: [WS[1]], truncated: true } } })
  await links.add('one', 'DEMO-2', 'identity:gone', 2)
  await call('yt.links', { server: 'one' })
  assert.ok(orca.storage.data().links['one|DEMO-2'])
})

test('workspace.open calls the host', async () => {
  const { call, orca } = setup({ host: { 'workspace.open': { opened: true } } })
  assert.deepEqual(await call('yt.workspace.open', { workspaceId: 'identity:feat' }), ok({}))
  assert.deepEqual(orca.hostCalls.at(-1), { method: 'workspace.open', params: { workspaceId: 'identity:feat' } })
})

test('opening a workspace that no longer exists drops its links', async () => {
  const { call, links, orca } = setup({ host: { 'workspace.open': () => { throw new Error('no workspace has this id') } } })
  await links.add('one', 'DEMO-2', 'identity:gone', 2)
  await links.add('one', 'DEMO-1', 'identity:feat', 1)
  const r = await call('yt.workspace.open', { workspaceId: 'identity:gone' })
  assert.deepEqual(r, fail('NOT_FOUND', 'That workspace no longer exists.'))
  assert.deepEqual(Object.keys(orca.storage.data().links), ['one|DEMO-1'])
})

test('a failed open of a listed workspace keeps its links and reports the error', async () => {
  const { call, links, orca } = setup({ host: { 'workspace.open': () => { throw new Error('busy') } } })
  await links.add('one', 'DEMO-1', 'identity:feat', 1)
  assert.deepEqual(await call('yt.workspace.open', { workspaceId: 'identity:feat' }), fail('UNKNOWN', 'busy'))
  assert.ok(orca.storage.data().links['one|DEMO-1'])
})

test('a failed open keeps links when the workspace list is truncated', async () => {
  const { call, links, orca } = setup({
    host: { 'workspace.open': () => { throw new Error('busy') }, 'workspace.list': { workspaces: [], truncated: true } }
  })
  await links.add('one', 'DEMO-2', 'identity:gone', 2)
  assert.deepEqual(await call('yt.workspace.open', { workspaceId: 'identity:gone' }), fail('UNKNOWN', 'busy'))
  assert.ok(orca.storage.data().links['one|DEMO-2'])
})

test('no handler opens terminals: sign-in and install are run by the person', async () => {
  const { orca } = setup()
  assert.equal(orca.handlers.has('yt.terminal.run'), false)
})

test('servers.add streams the auth url and posts the alias when done', async () => {
  const { call, orca } = setup({ yt: fakeYt({ instances: async () => ok([{ alias: 'new', url: 'https://new.example.com/', status: 'authenticated', active: false }]) }) })
  const r = await call('yt.servers.add', { url: 'https://new.example.com' })
  assert.deepEqual(r, ok({ started: true }))
  await posted(orca, 'yt.servers.added')
  assert.deepEqual(orca.posts[0], { name: 'yt.servers.authUrl', payload: { url: 'https://auth.example/x' } })
  assert.deepEqual(orca.posts[1], { name: 'yt.servers.added', payload: ok({ alias: 'new' }) })
  assert.equal((await call('yt.servers.add', { url: 'ftp://x' })).ok, false)
})

test('servers.add posts a failure result', async () => {
  const { call, orca } = setup({ yt: fakeYt({ loginWeb: async () => fail('AUTH_FAILED', 'denied') }) })
  await call('yt.servers.add', { url: 'https://new.example.com' })
  await posted(orca, 'yt.servers.added')
  assert.deepEqual(orca.posts.at(-1), { name: 'yt.servers.added', payload: fail('AUTH_FAILED', 'denied') })
})

test('unexpected exceptions become UNKNOWN', async () => {
  const { call } = setup({ yt: fakeYt({ instances: async () => { throw new Error('kaboom') } }) })
  assert.deepEqual(await call('yt.issues.search', { server: 'one', query: 'x', offset: 0, limit: 1 }), fail('UNKNOWN', 'kaboom'))
})

test('any well-formed agent id is accepted, even if not detected', async () => {
  const { call, cli } = setup({ host: { 'agent.launch': { terminalId: 't' } } })
  assert.equal((await call('yt.start.run', { ...RUN, agent: 'my-agent2' })).ok, true)
  assert.equal(cli.calls[0].a.agent, 'my-agent2')
  assert.equal((await call('yt.runInExisting', { server: 'one', id: 'DEMO-1', workspaceId: 'identity:main', agent: 'my-agent2', prompt: '' })).ok, true)
})

test('start.prepare keeps the default agent setting even when not detected', async () => {
  const a = await setup({ settings: { defaultAgent: 'zzz-agent' } }).call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.equal(a.data.defaultAgent, 'zzz-agent')
  const b = await setup({ settings: { defaultAgent: '' } }).call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.equal(b.data.defaultAgent, '')
})

test('runInExisting without a terminal id still succeeds and tracks the workspace', async () => {
  const { call, orca } = setup({ cli: fakeCli({ launchAgent: async () => ok({}) }) })
  const r = await call('yt.runInExisting', { server: 'one', id: 'DEMO-1', workspaceId: 'identity:main', agent: 'claude', prompt: 'x' })
  assert.deepEqual(r, ok({}))
  assert.equal(orca.storage.data().launches[0].terminalId, 'identity:main')
})

const bigYt = () => fakeYt({
  viewIssue: async (s, id) => ok({ ...rawIssue(id), description: 'd'.repeat(100_001) }),
  listComments: async () => ok(Array.from({ length: 205 }, (_, i) => ({
    id: `c${i}`, author: { login: 'a', fullName: 'A' }, created: i, text: i === 204 ? 'y'.repeat(20_001) : 'ok',
  }))),
})

test('issue.get caps description, comment text and comment count', async () => {
  const r = await setup({ yt: bigYt() }).call('yt.issue.get', { server: 'one', id: 'DEMO-1' })
  assert.equal(r.data.descriptionMd.length, 60_000)
  assert.equal(r.data.comments.length, 200)
  assert.equal(r.data.comments[0].id, 'c5')
  assert.equal(r.data.comments[199].textMd.length, 20_000)
  assert.equal(r.data.comments[199].truncated, true)
  assert.ok(!('truncated' in r.data.comments[0]))
  assert.equal(r.data.truncated, true)
  assert.ok(JSON.stringify(r).length < 1024 * 1024)
  strict(r)
})

test('small issues carry no truncated flag; prepare caps the description in vars', async () => {
  const small = await setup().call('yt.issue.get', { server: 'one', id: 'DEMO-1' })
  assert.ok(!('truncated' in small.data))
  const p = await setup({ yt: bigYt() }).call('yt.start.prepare', { server: 'one', id: 'DEMO-1' })
  assert.equal(p.data.vars.description.length, 60_000)
})

test('servers.add survives an error thrown while finishing sign-in', async () => {
  const { call, orca } = setup({ yt: fakeYt({ instances: async () => { throw new Error('late') } }) })
  await call('yt.servers.add', { url: 'https://new.example.com' })
  await posted(orca, 'yt.servers.added')
  assert.equal(orca.posts.at(-1).payload.ok, false)
})

test('issue answers stay within the byte budget for multibyte text', async () => {
  const yt = fakeYt({
    viewIssue: async (s, id) => ok({ ...rawIssue(id), description: 'ж'.repeat(100_000) }),
    listComments: async () => ok(Array.from({ length: 200 }, (_, i) => ({
      id: `c${i}`, author: { login: 'a', fullName: 'A' }, created: i, text: 'ж'.repeat(20_000),
    }))),
  })
  const r = await setup({ yt }).call('yt.issue.get', { server: 'one', id: 'DEMO-1' })
  assert.ok(Buffer.byteLength(JSON.stringify(r), 'utf8') <= 400_000)
  assert.ok(Buffer.byteLength(r.data.descriptionMd, 'utf8') <= 60_000)
  assert.ok(r.data.comments.every((c) => Buffer.byteLength(c.textMd, 'utf8') <= 60_000))
  assert.ok(r.data.commentsOmitted > 0)
  assert.equal(r.data.truncated, true)
  assert.equal(r.data.comments.at(-1).id, 'c199')
  assert.equal(r.data.comments.length + r.data.commentsOmitted, 200)
})

test('cuts do not split surrogate pairs', async () => {
  const yt = fakeYt({ viewIssue: async (s, id) => ok({ ...rawIssue(id), description: '😀'.repeat(60_000) }) })
  const r = await setup({ yt }).call('yt.issue.get', { server: 'one', id: 'DEMO-1' })
  const d = r.data.descriptionMd
  assert.ok(Buffer.byteLength(d, 'utf8') <= 60_000 && Buffer.byteLength(d, 'utf8') > 59_990)
  assert.ok(!/[\ud800-\udbff]$/.test(d))
  assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(d))
})

test('env keeps cli and orcaCli when the YouTrack CLI vanished', async () => {
  const yt = fakeYt({ instances: async () => fail('CLI_NOT_FOUND', 'The YouTrack CLI was not found.') })
  const { call } = setup({ yt })
  const r = await call('yt.env')
  assert.equal(r.ok, true)
  assert.equal(r.data.cli.found, false)
  assert.equal(r.data.orcaCli.found, true)
  assert.deepEqual(r.data.servers, [])
  strict(r)
})

test('env keeps cli and orcaCli with the error when the instance list fails', async () => {
  const yt = fakeYt({ instances: async () => fail('UNKNOWN', 'broken config') })
  const { call } = setup({ yt })
  const r = await call('yt.env')
  assert.equal(r.ok, true)
  assert.equal(r.data.cli.found, true)
  assert.equal(r.data.orcaCli.found, true)
  assert.equal(r.data.error, 'broken config')
  assert.deepEqual(r.data.servers, [])
  strict(r)
})

test('env re-resolves the YouTrack CLI on every call', async () => {
  const yt = fakeYt()
  let current = null
  const orca = fakeOrca({ host: {}, settings: {} })
  registerHandlers(orca, {
    getYoutrack: () => current, refreshYoutrack: async () => { current = yt },
    orcaCli: null, links: createLinkStore(orca.storage), launches: createLaunchTracker(orca.storage),
    state: createStateStore(orca.storage), detectAgents: () => ({ installed: [], other: [] }), now: () => 1, platform: 'darwin',
  })
  const r = await orca.handlers.get('yt.env')({})
  assert.equal(r.data.cli.found, true)
  assert.equal(r.data.servers.length, 2)
})

test('a request that finds the CLI gone refreshes the resolved CLI', async () => {
  let refreshed = 0
  let current = fakeYt({ instances: async () => fail('CLI_NOT_FOUND', 'The YouTrack CLI was not found.') })
  const orca = fakeOrca({ host: {}, settings: {} })
  registerHandlers(orca, {
    getYoutrack: () => current, refreshYoutrack: async () => { refreshed++; current = null },
    orcaCli: null, links: createLinkStore(orca.storage), launches: createLaunchTracker(orca.storage),
    state: createStateStore(orca.storage), detectAgents: () => ({ installed: [], other: [] }), now: () => 1, platform: 'darwin',
  })
  const r = await orca.handlers.get('yt.issues.search')({ server: 'one', query: '', offset: 0, limit: 5 })
  assert.equal(r.error.code, 'CLI_NOT_FOUND')
  assert.equal(refreshed, 1)
  const again = await orca.handlers.get('yt.issues.search')({ server: 'one', query: '', offset: 0, limit: 5 })
  assert.equal(again.error.code, 'CLI_NOT_FOUND')
})

test('links keeps a link created after the workspace list was read', async () => {
  const { call, links, orca } = setup({ host: { 'workspace.list': async () => {
    await links_add_during_list()
    return { workspaces: WS, truncated: false }
  } } })
  async function links_add_during_list() { await links.add('one', 'DEMO-9', 'identity:fresh', 1000) }
  await call('yt.links', { server: 'one' })
  assert.deepEqual(Object.keys(orca.storage.data().links), ['one|DEMO-9'])
})

test('start.run tracks the launch by terminal handle and keeps the workspace id', async () => {
  const cli = fakeCli({ createWorktree: async (a) => ok({ workspaceId: 'identity:new', name: a.name, branch: 'b', terminalId: 'term_1', paneKey: 'tab:pane' }) })
  const { call, orca } = setup({ cli })
  await call('yt.start.run', RUN)
  assert.deepEqual(orca.storage.data().launches, [
    { terminalId: 'term_1', paneKey: 'tab:pane', server: 'one', issueId: 'DEMO-1', workspaceId: 'identity:new', at: 1000 },
  ])
})

test('odd records from the CLI do not break env or saved searches', async () => {
  const yt = fakeYt({
    instances: async () => ok([{ alias: 'solo' }, { url: 'x' }]),
    savedSearches: async () => ok([{ id: '1', name: 'no query' }, { id: '2', name: 'ok', query: 'q' }]),
  })
  const { call } = setup({ yt })
  const env = await call('yt.env')
  assert.deepEqual(env.data.servers, [{ alias: 'solo', url: '', active: false, status: 'unknown' }])
  strict(env)
  const saved = await call('yt.savedQueries', { server: 'solo' })
  assert.deepEqual(saved.data, [{ id: '2', name: 'ok', query: 'q' }])
  strict(saved)
})

test('many large custom fields still fit the answer budget', async () => {
  const customFields = Array.from({ length: 300 }, (_, i) => ({
    name: `Field ${i}`, $type: 'TextIssueCustomField', value: { text: 'ж'.repeat(50_000) },
  }))
  const yt = fakeYt({ viewIssue: async (s, id) => ok({ ...rawIssue(id), description: 'ж'.repeat(100_000), customFields }) })
  const r = await setup({ yt }).call('yt.issue.get', { server: 'one', id: 'DEMO-1' })
  assert.ok(Buffer.byteLength(JSON.stringify(r), 'utf8') <= 400_000)
  assert.ok(r.data.fields.length > 0)
  assert.ok(r.data.fields.every((f) => f.value.length <= 1000))
})

test('servers.remove deletes the server in the CLI and forgets what the plugin kept for it', async () => {
  const { call, yt, orca, state, links, launches } = setup()
  await state.setServer('one')
  await state.setQuery('one', 'q1')
  await state.setQuery('two', 'q2')
  await state.rememberProjectRepo('one', 'DEMO', 'r1')
  await state.setServerRepo('one', 'r1')
  await links.add('one', 'DEMO-1', 'identity:main', 1)
  await links.add('two', 'DEMO-2', 'identity:main', 1)
  await launches.track({ terminalId: 't1', server: 'one', issueId: 'DEMO-1', workspaceId: 'identity:main', at: 1 })
  const r = await call('yt.servers.remove', { server: 'one' })
  assert.deepEqual(r, { ok: true, data: {} })
  assert.deepEqual(yt.calls.find((c) => c.name === 'deleteInstance').a, ['one'])
  const data = orca.storage.data()
  assert.equal(data.server, null)
  assert.deepEqual(data.queries, { two: 'q2' })
  assert.deepEqual(Object.keys(data.links), ['two|DEMO-2'])
  assert.deepEqual(data.launches, [])
  assert.equal(await state.projectRepo('one', 'DEMO'), null)
  assert.deepEqual(await state.serverRepos(), {})
})

test('servers.remove refuses a bad server name and runs nothing', async () => {
  const { call, yt } = setup()
  for (const server of ['', 5, undefined]) {
    const r = await call('yt.servers.remove', { server })
    assert.equal(r.ok, false, String(server))
  }
  assert.equal(yt.calls.some((c) => c.name === 'deleteInstance'), false)
})

test('servers.remove of a server the CLI no longer lists only forgets its saved data', async () => {
  // A retry after a removal that timed out once the CLI had already deleted it.
  const { call, yt, state, links } = setup()
  await state.setQuery('gone', 'q')
  await links.add('gone', 'DEMO-1', 'identity:main', 1)
  assert.deepEqual(await call('yt.servers.remove', { server: 'gone' }), { ok: true, data: {} })
  assert.equal(yt.calls.some((c) => c.name === 'deleteInstance'), false)
  assert.equal(await state.getQuery('gone', 'd'), 'd')
  assert.deepEqual(await links.forServer('gone', new Set(['identity:main'])), {})
})

test('servers.remove passes on the CLI warning about the stored token', async () => {
  const yt = fakeYt({ deleteInstance: async () => ok({ warning: 'remove keyring token: access denied' }) })
  const r = await setup({ yt }).call('yt.servers.remove', { server: 'one' })
  assert.equal(r.ok, true)
  assert.match(r.data.warning, /sign-in token may still be stored.*access denied/s)
})

test('servers.remove passes a CLI failure through and keeps the stored data', async () => {
  const yt = fakeYt({ deleteInstance: async () => fail('UNKNOWN', 'config is locked') })
  const { call, state } = setup({ yt })
  await state.setQuery('one', 'q1')
  const r = await call('yt.servers.remove', { server: 'one' })
  assert.deepEqual(r, { ok: false, error: { code: 'UNKNOWN', message: 'config is locked' } })
  assert.equal(await state.getQuery('one', 'd'), 'q1')
})

test('servers.remove still succeeds with a warning when the stored data cannot be cleared', async () => {
  const { call, orca } = setup()
  orca.storage.set = async () => {
    throw new Error('storage full')
  }
  const r = await call('yt.servers.remove', { server: 'one' })
  assert.equal(r.ok, true)
  assert.match(r.data.warning, /removed/i)
})

const REPOS = [
  { id: 'r1', name: 'demo-repo', path: '/p/demo-repo' },
  { id: 'r2', name: 'other-repo', path: '/p/other-repo' },
  { id: 'r3', name: 'third-repo', path: '/p/third-repo' },
]
const threeRepos = () => fakeCli({ repos: async () => ok(REPOS) })

test('start.prepare offers the templates with the default one as the prompt', async () => {
  const { call } = setup()
  const r = await call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.deepEqual(r.data.templates.map((t) => t.id), ['implement', 'bugfix', 'tests', 'plan', 'refactor'])
  assert.equal(r.data.defaultTemplateId, 'implement')
  strict(r)
})

test('start.prepare still answers with the built-ins when the templates cannot be read', async () => {
  const { call, orca } = setup()
  const get = orca.storage.get
  orca.storage.get = async (key) => {
    if (key === 'templates') throw new Error('broken')
    return get(key)
  }
  const r = await call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.equal(r.ok, true)
  assert.equal(r.data.defaultTemplateId, 'implement')
  assert.equal(r.data.templates.length, 5)
})

test('template requests create, edit, delete, mark the default and restore', async () => {
  const { call } = setup()
  const created = await call('yt.templates.save', { name: 'Docs', body: 'Write docs for {{id}}' })
  assert.equal(created.ok, true)
  const id = created.data.id
  assert.equal((await call('yt.templates.setDefault', { id })).data.defaultId, id)
  assert.equal((await call('yt.templates.save', { id, name: 'Docs!', body: 'B' })).data.templates.at(-1).name, 'Docs!')
  assert.equal((await call('yt.templates.delete', { id: 'plan' })).ok, true)
  const restored = await call('yt.templates.restore', {})
  assert.ok(restored.data.templates.some((t) => t.id === 'plan'))
  const list = await call('yt.templates', {})
  assert.equal(list.data.defaultId, id)
  assert.equal(list.data.templates.length, 6)
  for (const bad of [{ id: 5 }, {}, { id: '--x' }]) {
    assert.equal((await call('yt.templates.delete', bad)).ok, false)
    assert.equal((await call('yt.templates.setDefault', bad)).ok, false)
  }
  strict(list)
})
test('the project chosen at Start is offered next time for issues of that YouTrack project', async () => {
  const { call, state } = setup({ cli: threeRepos() })
  assert.equal((await call('yt.start.run', { ...RUN, repoId: 'r2' })).ok, true)
  assert.equal(await state.projectRepo('one', 'DEMO'), 'r2')
  assert.equal((await call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })).data.defaultRepoId, 'r2')
  // Another server or another project does not use it.
  assert.equal((await call('yt.start.prepare', { server: 'two', id: 'DEMO-3' })).data.defaultRepoId, 'r1')
})

test('Start defaults to the remembered project, then the server default, then the current workspace', async () => {
  const { call, state } = setup({ cli: threeRepos() })
  const repo = async () => (await call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })).data.defaultRepoId
  assert.equal(await repo(), 'r1')
  await state.setServerRepo('one', 'r3')
  assert.equal(await repo(), 'r3')
  await state.rememberProjectRepo('one', 'DEMO', 'r2')
  assert.equal(await repo(), 'r2')
  // A remembered or default project that is no longer in Orca is skipped.
  await state.rememberProjectRepo('one', 'DEMO', 'gone')
  assert.equal(await repo(), 'r3')
  await state.setServerRepo('one', 'gone')
  assert.equal(await repo(), 'r1')
})

test('Start still prepares when the remembered projects cannot be read', async () => {
  const { call, orca } = setup({ cli: threeRepos() })
  const get = orca.storage.get
  orca.storage.get = async (key) => {
    if (key === 'projectRepos' || key === 'serverRepos') throw new Error('broken')
    return get(key)
  }
  const r = await call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.equal(r.data.defaultRepoId, 'r1')
})

test('a start that cannot remember its project still succeeds without a warning', async () => {
  const { call, orca } = setup({ cli: threeRepos() })
  const set = orca.storage.set
  orca.storage.set = async (key, value) => {
    if (key === 'projectRepos') throw new Error('full')
    return set(key, value)
  }
  assert.deepEqual(await call('yt.start.run', RUN), ok({ workspaceId: 'identity:new' }))
})

test('server defaults list the projects and each server default; setting one checks its input', async () => {
  const { call, state } = setup({ cli: threeRepos() })
  await state.setServerRepo('two', 'r2')
  assert.deepEqual((await call('yt.servers.defaults', {})).data, { repos: REPOS, defaults: { two: 'r2' } })
  assert.deepEqual(await call('yt.servers.setDefaultRepo', { server: 'one', repoId: 'r3' }), ok({}))
  assert.equal(await state.serverRepo('one'), 'r3')
  assert.deepEqual(await call('yt.servers.setDefaultRepo', { server: 'one', repoId: null }), ok({}))
  assert.equal(await state.serverRepo('one'), null)
  for (const bad of [{ server: 'zzz', repoId: 'r1' }, { server: 'one', repoId: '-x' }, { server: 'one', repoId: 5 }]) {
    assert.equal((await call('yt.servers.setDefaultRepo', bad)).ok, false, JSON.stringify(bad))
  }
})

test('server defaults answer without projects when they cannot be listed', async () => {
  const noCli = await setup({ cli: null }).call('yt.servers.defaults', {})
  assert.deepEqual(noCli.data, { repos: [], reposError: 'The Orca CLI was not found.', defaults: {} })
  const failing = await setup({ cli: fakeCli({ repos: async () => fail('ORCA_CLI_FAILED', 'orca is down') }) }).call('yt.servers.defaults', {})
  assert.deepEqual(failing.data, { repos: [], reposError: 'orca is down', defaults: {} })
})

test('issue.comment adds the trimmed text to the issue on the chosen server', async () => {
  const { call, yt } = setup()
  assert.deepEqual(await call('yt.issue.comment', { server: 'one', id: 'DEMO-1', text: '  Looks good\n' }), ok({}))
  assert.deepEqual(yt.calls.at(-1), { name: 'addComment', a: ['one', 'DEMO-1', 'Looks good'] })
})

test('issue.comment checks the id, the text and the server before running anything', async () => {
  const { call, yt } = setup()
  assert.deepEqual(await call('yt.issue.comment', { server: 'one', id: '-DEMO-1', text: 'x' }), fail('UNKNOWN', 'Invalid issue id'))
  assert.deepEqual(await call('yt.issue.comment', { server: 'one', id: 'DEMO-1', text: '  ' }), fail('UNKNOWN', 'Enter a comment'))
  assert.deepEqual(await call('yt.issue.comment', { server: 'one', id: 'DEMO-1', text: 7 }), fail('UNKNOWN', 'Enter a comment'))
  assert.deepEqual(
    await call('yt.issue.comment', { server: 'one', id: 'DEMO-1', text: 'x'.repeat(10_001) }),
    fail('UNKNOWN', 'A comment is at most 10000 characters')
  )
  assert.equal((await call('yt.issue.comment', { server: 'nope', id: 'DEMO-1', text: 'x' })).ok, false)
  assert.equal(yt.calls.filter((c) => c.name === 'addComment').length, 0)
})

test('issue.comment answers the CLI failure', async () => {
  const { call } = setup({ yt: fakeYt({ addComment: async () => fail('FORBIDDEN', 'HTTP 403: Forbidden') }) })
  assert.deepEqual(await call('yt.issue.comment', { server: 'one', id: 'DEMO-1', text: 'x' }), fail('FORBIDDEN', 'HTTP 403: Forbidden'))
})

test('start.prepare offers the workspace started for the issue before the focused one', async () => {
  const { call, links } = setup()
  await links.add('one', 'DEMO-3', 'identity:main', 1)
  assert.equal((await call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })).data.defaultWorkspaceId, 'identity:main')
  // a workspace that is gone is skipped
  await links.add('one', 'DEMO-4', 'identity:gone', 2)
  assert.equal((await call('yt.start.prepare', { server: 'one', id: 'DEMO-4' })).data.defaultWorkspaceId, 'identity:feat')
})

test('start.prepare does not guess between focused workspaces of the same name and branch', async () => {
  const twins = [
    { id: 'identity:a', kind: 'worktree', name: 'main', project: 'alpha', path: '/p/alpha', branch: 'main' },
    { id: 'identity:b', kind: 'worktree', name: 'main', project: 'beta', path: '/p/beta', branch: 'main' },
  ]
  const host = { 'workspace.list': { workspaces: twins, truncated: false }, 'workspace.readContext': { branch: 'main', displayName: 'main', terminals: [] } }
  const repos = async () => ok([{ id: 'ra', name: 'alpha', path: '/p/alpha' }, { id: 'rb', name: 'beta', path: '/p/beta' }])
  const { call, state } = setup({ host, cli: fakeCli({ repos }) })
  assert.equal((await call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })).data.defaultWorkspaceId, null)
  // the project remembered for DEMO settles it
  await state.rememberProjectRepo('one', 'DEMO', 'rb')
  assert.equal((await call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })).data.defaultWorkspaceId, 'identity:b')
})

test('start.prepare passes the start-without-prompt setting', async () => {
  assert.equal((await setup().call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })).data.withoutPrompt, false)
  const on = setup({ settings: { startWithoutPrompt: true } })
  assert.equal((await on.call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })).data.withoutPrompt, true)
})

test('issue.get adds the linked issues, capped, and still answers when only they fail', async () => {
  const many = [{ direction: 'OUTWARD', linkType: { sourceToTarget: 'relates to' }, issues: Array.from({ length: 150 }, (_, i) => ({ idReadable: `DEMO-${i}`, summary: 's'.repeat(300) })) }]
  const { call } = setup({ yt: fakeYt({ listLinks: async () => ok(many) }) })
  const r = await call('yt.issue.get', { server: 'one', id: 'DEMO-1' })
  assert.equal(r.data.links[0].issues.length, 100)
  assert.equal(r.data.links[0].issues[0].summary.length, 200)
  const broken = setup({ yt: fakeYt({ listLinks: async () => fail('NETWORK', 'down') }) })
  const b = await broken.call('yt.issue.get', { server: 'one', id: 'DEMO-1' })
  assert.equal(b.ok, true)
  assert.equal(b.data.linksError, 'Linked issues could not be loaded.')
})

test('issues.search reads the fields the columns setting names and answers them per row', async () => {
  const raw = { ...rawIssue('DEMO-1'), customFields: [{ name: 'Fix versions', $type: 'MultiVersionIssueCustomField', value: [{ name: '1.0' }, { name: '2.0' }] }] }
  const { call, yt } = setup({ settings: { columns: 'Fix versions, Nope' }, yt: fakeYt({ listIssues: async () => ok([raw]) }) })
  const listIssues = yt.listIssues
  const seen = []
  yt.listIssues = async (...a) => (seen.push(a), listIssues(...a))
  const r = await call('yt.issues.search', { server: 'one', query: 'q', offset: 0, limit: 10 })
  assert.deepEqual(r.data.columns, ['Fix versions', 'Nope'])
  assert.deepEqual(r.data.issues[0].fields, { 'field:fix versions': '1.0, 2.0' })
  assert.deepEqual(seen[0][4], ['Fix versions', 'Nope'])
})

test('issues.search reads only the custom fields of the columns setting, not the dates', async () => {
  const seen = []
  const yt = fakeYt()
  const listIssues = yt.listIssues
  yt.listIssues = async (...a) => (seen.push(a), listIssues(...a))
  const { call } = setup({ settings: { columns: 'Created, State, Updated' }, yt })
  const r = await call('yt.issues.search', { server: 'one', query: 'q', offset: 0, limit: 5 })
  assert.deepEqual(r.data.columns, ['Created', 'State', 'Updated'])
  assert.deepEqual(seen[0][4], ['State'])
})

test('the shipped default query works in every account language, stored or not', async () => {
  const { call, state, yt } = setup({ settings: { defaultQuery: 'for: me #Unresolved' } })
  const fresh = await call('yt.env')
  assert.equal(fresh.data.query, 'Assignee: me #Unresolved')
  assert.equal(fresh.data.defaultQuery, 'Assignee: me #Unresolved')
  await state.setQuery('two', 'for: me #Unresolved')
  assert.equal((await call('yt.env')).data.query, 'Assignee: me #Unresolved')
  // Typed or saved, it runs the same way as when it is counted.
  await call('yt.issues.search', { server: 'two', query: 'for: me #Unresolved', offset: 0, limit: 5 })
  assert.deepEqual(yt.calls.filter((c) => ['listIssues', 'countIssues'].includes(c.name)).map((c) => c.a[1]), ['Assignee: me #Unresolved', 'Assignee: me #Unresolved'])
  await state.setQuery('two', 'for: me #Unresolved Type: Bug')
  assert.equal((await call('yt.env')).data.query, 'for: me #Unresolved Type: Bug')
})

test('issues.search shows the field a server keeps the status in', async () => {
  const seen = []
  const yt = fakeYt({
    filterFields: async () => ok([customField('Priority', 'enum[1]'), customField('Kanban State', 'enum[1]'), customField('Stage', 'state[1]')]),
    listIssues: async (...a) => (seen.push(a), ok([withFields('DEMO-1', { Stage: ['State', 'Develop'] })]))
  })
  const { call } = setup({ settings: { columns: 'State, Updated' }, yt })
  const r = await call('yt.issues.search', { server: 'one', query: 'q', offset: 0, limit: 5 })
  assert.deepEqual(seen[0][4], ['Stage'])
  assert.deepEqual(r.data.columns, ['Stage', 'Updated'])
  assert.deepEqual(r.data.issues[0].fields, { 'field:stage': 'Develop' })
  assert.deepEqual(r.data.issues[0].state, { name: 'Develop' })
  strict(r)
})

test('with several status fields only the ones that hold a status here are columns, State first', async () => {
  const fields = ok([customField('Ready for Doc', 'state[1]'), customField('Stage', 'state[1]'), customField('State', 'state[1]')])
  const search = async (issues, query = 'q', columns = 'State') => {
    const { call } = setup({ settings: { columns }, yt: fakeYt({ filterFields: async () => fields, listIssues: async () => ok(issues) }) })
    return (await call('yt.issues.search', { server: 'one', query, offset: 0, limit: 5 })).data
  }
  const both = withFields('A-1', { State: ['State', 'Open'], 'Ready for Doc': ['State', 'Yes'] })
  const stage = withFields('B-1', { State: ['State', null], Stage: ['StateMachine', 'Review'] })
  assert.deepEqual((await search([both])).columns, ['State'])
  const mixed = await search([stage, both])
  assert.deepEqual(mixed.columns, ['State', 'Stage'])
  assert.deepEqual(mixed.issues.map((i) => i.state.name), ['Review', 'Open'])
  assert.deepEqual((await search([])).columns, ['State'])
  // The column the list is sorted by stays, so its direction can be turned.
  assert.deepEqual((await search([both], 'q sort by: Stage desc')).columns, ['State', 'Stage'])
  // A second status field an issue has is told only when it was asked for: named in the setting or sorted by.
  const review = withFields('C-1', { State: ['State', 'Open'], Stage: ['State', 'Review'] })
  const told = async (query, columns) => (await search([stage, review], query, columns)).issues.map((i) => i.fields)
  assert.deepEqual(await told('q'), [{ 'field:stage': 'Review' }, { 'field:state': 'Open' }])
  assert.deepEqual((await told('q sort by: Stage'))[1], { 'field:state': 'Open', 'field:stage': 'Review' })
  assert.deepEqual((await told('q', 'State, Stage'))[1], { 'field:state': 'Open', 'field:stage': 'Review' })
})

test('a server that does not tell its fields is asked once a minute, not in every search', async () => {
  let time = 0
  const yt = fakeYt({ filterFields: async () => fail('TIMEOUT', 'timeout') })
  const reads = []
  const { call } = setup({ settings: { columns: 'State' }, now: () => time, yt: { ...yt, filterFields: async (alias) => (reads.push(alias), yt.filterFields(alias)) } })
  const search = () => call('yt.issues.search', { server: 'one', query: 'q', offset: 0, limit: 5 })
  await search()
  await search()
  assert.equal(reads.length, 1)
  time = 60_000
  await search()
  assert.equal(reads.length, 2)
  // Settings ask again at once.
  await call('yt.fields', { server: 'one' })
  assert.equal(reads.length, 3)
})

test('a State field of another type stays the status column', async () => {
  const yt = fakeYt({
    filterFields: async () => ok([customField('Phase', 'state[1]'), customField('State', 'enum[1]')]),
    listIssues: async () => ok([withFields('A-1', { State: ['SingleEnum', 'Open'], Phase: ['State', 'Two'] })])
  })
  const r = await setup({ settings: { columns: 'State' }, yt }).call('yt.issues.search', { server: 'one', query: 'q', offset: 0, limit: 5 })
  assert.deepEqual(r.data.columns, ['State'])
})

test('the usual status names are tried when the server does not list its fields', async () => {
  for (const filterFields of [async () => fail('NOT_FOUND', 'HTTP 404'), async () => { throw new Error('x') }, async () => ok(null), async () => ok([])]) {
    const seen = []
    const yt = fakeYt({ filterFields, listIssues: async (...a) => (seen.push(a), ok([withFields('A-1', { 'Статус': ['SingleEnum', 'Новая'] })])) })
    const r = await setup({ settings: { columns: 'State, Priority' }, yt }).call('yt.issues.search', { server: 'one', query: 'q', offset: 0, limit: 5 })
    assert.deepEqual(seen[0][4], ['State', 'Stage', 'Status', 'Статус', 'Состояние', 'Стадия', 'Этап', 'Priority'])
    assert.deepEqual(r.data.columns, ['Статус', 'Priority'])
  }
})

test('the fields of a server are read once until the panel is refreshed, and only for a custom field', async () => {
  const { call, yt } = setup({ settings: { columns: 'State' } })
  const search = (server) => call('yt.issues.search', { server, query: 'q', offset: 0, limit: 5 })
  const reads = () => yt.calls.filter((c) => c.name === 'filterFields').map((c) => c.a[0])
  await Promise.all([search('one'), search('one')])
  await search('two')
  await search('one')
  assert.deepEqual(reads(), ['one', 'two'])
  await call('yt.env')
  await search('one')
  assert.deepEqual(reads(), ['one', 'two', 'one'])
  const without = setup({ settings: { columns: 'Created, Updated' } })
  await without.call('yt.issues.search', { server: 'one', query: 'q', offset: 0, limit: 5 })
  assert.equal(without.yt.calls.some((c) => c.name === 'filterFields'), false)
})

test('issues.search names the status columns and the fields in the language of the account', async () => {
  const fix = customField('Fix versions', 'version[*]')
  fix.customField.localizedName = 'Версии'
  const other = customField('Type', 'enum[1]')
  other.customField.localizedName = 'Тип'
  const yt = fakeYt({ filterFields: async () => ok([fix, other, customField('Stage', 'state[1]')]), listIssues: async () => ok([withFields('A-1', { Stage: ['State', 'Develop'] })]) })
  const search = async (columns) => (await setup({ settings: { columns }, yt }).call('yt.issues.search', { server: 'one', query: 'q', offset: 0, limit: 5 })).data
  const both = await search('fix versions, State, Updated')
  assert.deepEqual([both.status, both.labels], [['Stage'], { 'field:fix versions': 'Версии' }])
  const none = await search('Updated')
  assert.deepEqual([none.status, none.labels], [[], {}])
})

test('status field names the CLI could misread are left out', async () => {
  const seen = []
  const yt = fakeYt({
    filterFields: async () => ok([customField('A, B', 'state[1]'), customField('x'.repeat(61), 'state[1]'), customField('{x}', 'state[1]'), { customField: null }, null, customField('Stage', 'state[1]')]),
    listIssues: async (...a) => (seen.push(a), ok([]))
  })
  await setup({ settings: { columns: 'State' }, yt }).call('yt.issues.search', { server: 'one', query: 'q', offset: 0, limit: 5 })
  assert.deepEqual(seen[0][4], ['Stage'])
})

test('fields tells what the list shows, what the server has and which field is the status', async () => {
  const localized = customField('Priority', 'enum[1]')
  localized.customField.localizedName = 'Приоритет'
  const { call, yt } = setup({
    settings: { columns: 'State, Updated, Gone' },
    yt: fakeYt({ filterFields: async () => ok([{ id: 'project', name: 'project' }, localized, customField('Stage', 'state[1]'), customField('Fix versions', 'version[*]'), customField('A, B', 'enum[1]')]) })
  })
  const r = await call('yt.fields', { server: 'one' })
  assert.deepEqual(r, ok({
    columns: ['State', 'Updated', 'Gone'],
    fields: [{ name: 'Priority', label: 'Приоритет', status: true }, { name: 'Stage', status: true }, { name: 'Fix versions' }],
    status: ['Stage'],
    statusField: null
  }))
  strict(r)
  assert.equal((await call('yt.fields', { server: 'nope' })).ok, false)
  assert.equal(yt.calls.some((c) => c.name === 'listIssues'), false)
})

test('fields still answers the shown columns when the server does not list its fields', async () => {
  const { call } = setup({ settings: { columns: 'State' }, yt: fakeYt({ filterFields: async () => fail('NETWORK', 'no route') }) })
  assert.deepEqual(await call('yt.fields', { server: 'one' }), ok({ columns: ['State'], fields: [], status: [], statusField: null, fieldsError: 'no route' }))
})

test('fields.show writes the columns setting; names the setting cannot hold are refused', async () => {
  const { call, orca } = setup({ settings: { columns: 'State' } })
  assert.deepEqual(await call('yt.fields.show', { columns: ['Priority', 'State', 'Fix versions', 'state'] }), ok({ columns: ['Priority', 'State', 'Fix versions'] }))
  assert.equal(await orca.settings.get('columns'), 'Priority, State, Fix versions')
  assert.deepEqual(await call('yt.fields.show', { columns: [] }), ok({ columns: [] }))
  assert.equal(await orca.settings.get('columns'), '')
  for (const columns of [undefined, 'State', [1], ['A, B'], ['{x}'], [''], ['Summary'], ['x'.repeat(61)], Array.from({ length: 11 }, (_, i) => `F${i}`)]) {
    assert.equal((await call('yt.fields.show', { columns })).ok, false, JSON.stringify(columns))
  }
  assert.equal(await orca.settings.get('columns'), '')
})

test('a status field chosen for a server is its status everywhere, until it is automatic again', async () => {
  const listed = [customField('Stage', 'state[1]'), customField('Kanban State', 'enum[1]')]
  const issue = withFields('DEMO-1', { Stage: ['State', 'Develop'], 'Kanban State': ['SingleEnum', 'Blocked'] })
  const { call, state } = setup({ settings: { columns: 'State' }, yt: fakeYt({ filterFields: async () => ok(listed), listIssues: async () => ok([issue]), viewIssue: async () => ok(issue) }) })
  const search = async (server) => (await call('yt.issues.search', { server, query: 'q', offset: 0, limit: 5 })).data
  assert.deepEqual(await call('yt.fields.status', { server: 'one', field: 'Kanban State' }), ok({}))
  assert.equal((await call('yt.fields', { server: 'one' })).data.statusField, 'Kanban State')
  const list = await search('one')
  assert.deepEqual(list.columns, ['Kanban State'])
  assert.deepEqual(list.issues[0].state, { name: 'Blocked' })
  assert.deepEqual((await call('yt.issue.get', { server: 'one', id: 'DEMO-1' })).data.state, { name: 'Blocked' })
  assert.deepEqual((await call('yt.start.prepare', { server: 'one', id: 'DEMO-1' })).data.vars.state, 'Blocked')
  assert.deepEqual((await search('two')).columns, ['Stage'])
  assert.deepEqual(await call('yt.fields.status', { server: 'one', field: null }), ok({}))
  assert.deepEqual((await search('one')).columns, ['Stage'])
  for (const bad of [{ server: 'one', field: 'A, B' }, { server: 'one', field: 1 }, { server: 'one' }, { server: 'nope', field: 'Stage' }]) {
    assert.equal((await call('yt.fields.status', bad)).ok, false, JSON.stringify(bad))
  }
  await state.forgetServer('one')
  assert.equal(await state.statusField('one'), null)
})

test('settings.reset writes every declared setting back to its manifest default', async () => {
  const { SETTING_DEFAULTS } = await import('../worker/handlers/settings.mjs')
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
  assert.deepEqual(SETTING_DEFAULTS, Object.fromEntries(manifest.contributes.settings.map((s) => [s.key, s.default])))
  const { call, orca } = setup({ settings: { columns: 'State', defaultAgent: 'codex' } })
  assert.deepEqual(await call('yt.settings.reset', {}), ok({}))
  assert.equal(await orca.settings.get('columns'), SETTING_DEFAULTS.columns)
  assert.equal(await orca.settings.get('defaultAgent'), 'claude')
  orca.settings.set = async (key) => {
    if (key === 'columns') throw new Error('denied')
  }
  assert.deepEqual(await call('yt.settings.reset', {}), fail('UNKNOWN', 'Some settings could not be reset: columns'))
})

test('current names the issue of the focused workspace from its branch', async () => {
  const ws = [...WS, { id: 'identity:d4', kind: 'worktree', name: 'demo-4-fix', project: 'demo-repo', path: '/w/d4', branch: 'refs/heads/demo-4-fix', hostId: 'local' }]
  const { call, yt } = setup({ host: { 'workspace.list': { workspaces: ws, truncated: false }, 'workspace.readContext': { branch: 'demo-4-fix', displayName: 'demo-4-fix', terminals: [] } } })
  const r = await call('yt.current', { server: 'one' })
  assert.deepEqual(r.data, { issue: { id: 'DEMO-4', summary: 'Fix DEMO-4', url: 'https://one.example.com/issue/DEMO-4' }, workspaceId: 'identity:d4' })
  assert.deepEqual(yt.calls.find((c) => c.name === 'viewIssue').a.slice(0, 2), ['one', 'DEMO-4'])
  strict(r)
})

test('current prefers the issue the plugin started in the focused workspace', async () => {
  const { call, links } = setup()
  await links.add('one', 'DEMO-9', 'identity:feat', 1)
  const r = await call('yt.current', { server: 'one' })
  assert.equal(r.data.issue.id, 'DEMO-9')
  assert.equal(r.data.workspaceId, 'identity:feat')
})

test('current is empty when the branch names no issue on this server', async () => {
  const none = await setup().call('yt.current', { server: 'one' })
  assert.deepEqual(none.data, { issue: null })
  const missing = setup({
    host: { 'workspace.readContext': { branch: 'zz-1', displayName: 'zz', terminals: [] } },
    yt: fakeYt({ viewIssue: async () => fail('NOT_FOUND', 'HTTP 404') })
  })
  assert.deepEqual((await missing.call('yt.current', { server: 'one' })).data, { issue: null })
  const noContext = setup({ host: { 'workspace.readContext': () => { throw new Error('no window') } } })
  assert.deepEqual((await noContext.call('yt.current', { server: 'one' })).data, { issue: null })
})

test('links also match live workspaces by the issue id in their branch', async () => {
  const ws = [...WS, { id: 'identity:d7', kind: 'worktree', name: 'x', project: 'demo-repo', path: '/w/x', branch: 'refs/heads/demo-7-x', hostId: 'local' }]
  const yt = () => fakeYt({ listProjects: async () => ok([{ shortName: 'DEMO', name: 'Demo' }]) })
  const { call, links } = setup({ host: { 'workspace.list': { workspaces: ws, truncated: false } }, yt: yt() })
  await links.add('one', 'DEMO-7', 'identity:feat', 1)
  const r = await call('yt.links', { server: 'one' })
  assert.equal(r.data['DEMO-7'], 'identity:feat')
  const fresh = await setup({ host: { 'workspace.list': { workspaces: ws, truncated: false } }, yt: yt() }).call('yt.links', { server: 'one' })
  assert.equal(fresh.data['DEMO-7'], 'identity:d7')
})

test('issue.update checks the summary and description before it writes', async () => {
  const updates = []
  const { call } = setup({ yt: fakeYt({ updateIssue: async (...a) => (updates.push(a), ok({})) }) })
  for (const bad of [{}, { summary: '' }, { summary: '  ' }, { summary: 'a\nb' }, { summary: 'x'.repeat(256) }, { summary: 7 }, { description: 'x'.repeat(60_001) }, { description: null }]) {
    assert.equal((await call('yt.issue.update', { server: 'one', id: 'DEMO-1', ...bad })).ok, false, JSON.stringify(bad).slice(0, 40))
  }
  assert.equal((await call('yt.issue.update', { server: 'one', id: 'bad id', summary: 'x' })).ok, false)
  assert.equal(updates.length, 0)
  assert.deepEqual(await call('yt.issue.update', { server: 'one', id: 'DEMO-1', summary: '  New  ', description: '' }), { ok: true, data: {} })
  assert.deepEqual(updates[0], ['one', 'DEMO-1', { summary: 'New', description: '' }])
})


test('projects lists the projects of a server', async () => {
  const { call } = setup({ yt: fakeYt({ listProjects: async () => ok([{ shortName: 'DEMO', name: 'Demo' }]) }) })
  assert.deepEqual((await call('yt.projects', { server: 'one' })).data, { projects: [{ shortName: 'DEMO', name: 'Demo' }] })
})

test('skill.install runs the CLI skill update', async () => {
  const { call } = setup({ yt: fakeYt({ updateSkill: async () => ok({ messages: ['installed youtrack-cli for codex (2.1.0)'] }) }) })
  assert.deepEqual((await call('yt.skill.install', {})).data, { messages: ['installed youtrack-cli for codex (2.1.0)'] })
  assert.equal((await setup({ yt: null }).call('yt.skill.install', {})).error.code, 'CLI_NOT_FOUND')
})

test('cli.update offers a newer YouTrack CLI, skip hides it, and upgrade reports through an event', async () => {
  const yt = fakeYt({
    version: async () => ok('youtrack 0.8.2 (abc, 2026-11-12)'),
    updateStatus: async () => ok({ latestVersion: '0.9.0', releaseUrl: 'https://github.com/JetBrains/youtrack-cli/releases/tag/v0.9.0' }),
    upgrade: async () => ok({ upgraded: true })
  })
  const { call, orca } = setup({ yt })
  assert.deepEqual((await call('yt.cli.update', {})).data, {
    available: true, current: '0.8.2', latest: '0.9.0', url: 'https://github.com/JetBrains/youtrack-cli/releases/tag/v0.9.0'
  })
  assert.deepEqual(await call('yt.cli.upgrade', {}), ok({ started: true }))
  await posted(orca, 'yt.cli.upgraded')
  assert.deepEqual(orca.posts.find((p) => p.name === 'yt.cli.upgraded').payload, ok({ version: '0.8.2' }))
  assert.deepEqual(await call('yt.cli.update.skip', { version: '0.9.0' }), ok({}))
  assert.deepEqual((await call('yt.cli.update', {})).data, { available: false })
  assert.equal((await call('yt.cli.update.skip', { version: '--yes' })).ok, false)
  assert.equal((await setup({ yt: null }).call('yt.cli.upgrade', {})).error.code, 'CLI_NOT_FOUND')
})

test('branch matches count only for projects of this server and workspaces no other server claimed', async () => {
  const ws = [...WS,
    { id: 'identity:d7', kind: 'worktree', name: 'x', project: 'demo-repo', path: '/w/x', branch: 'refs/heads/demo-7-x', hostId: 'local' },
    { id: 'identity:dep', kind: 'worktree', name: 'd', project: 'demo-repo', path: '/w/d', branch: 'dependabot/npm/lodash-4.17.21', hostId: 'local' },
    { id: 'identity:d8', kind: 'worktree', name: 'y', project: 'demo-repo', path: '/w/y', branch: 'demo-8-y', hostId: 'local' }]
  const { call, links } = setup({
    host: { 'workspace.list': { workspaces: ws, truncated: false } },
    yt: fakeYt({ listProjects: async () => ok([{ shortName: 'DEMO', name: 'Demo' }]) })
  })
  await links.add('two', 'DEMO-8', 'identity:d8', 1)
  const r = await call('yt.links', { server: 'one' })
  assert.equal(r.data['DEMO-7'], 'identity:d7')
  assert.equal('LODASH-4' in r.data, false)
  assert.equal('DEMO-8' in r.data, false)
  const none = await setup({ host: { 'workspace.list': { workspaces: ws, truncated: false } }, yt: fakeYt({ listProjects: async () => fail('NETWORK', 'x') }) }).call('yt.links', { server: 'one' })
  assert.equal(none.ok, true)
  assert.equal('DEMO-7' in none.data, false)
})

test('current names no issue for a workspace another server started', async () => {
  const ws = [...WS, { id: 'identity:d4', kind: 'worktree', name: 'demo-4-fix', project: 'demo-repo', path: '/w/d4', branch: 'refs/heads/demo-4-fix', hostId: 'local' }]
  const { call, links } = setup({ host: { 'workspace.list': { workspaces: ws, truncated: false }, 'workspace.readContext': { branch: 'demo-4-fix', displayName: 'demo-4-fix', terminals: [] } } })
  await links.add('two', 'DEMO-4', 'identity:d4', 1)
  assert.deepEqual((await call('yt.current', { server: 'one' })).data, { issue: null })
})

const meta = (name, type, canBeEmpty, value = null) => ({ name, value, $type: 'X', projectCustomField: { canBeEmpty, field: { fieldType: { id: type } } } })
const FIELDED = (id) => ({
  ...rawIssue(id),
  customFields: [meta('Priority', 'enum[1]', false, { name: 'Major' }), meta('Assignee', 'user[1]', true), meta('Sprints', 'version[*]', true), meta('Estimation', 'period', true), meta('Stage', 'state[1]', false, { name: 'Open' })]
})
/** One entry of `issue field list`. */
const listed = (name, valueType, required, value = null, multiValue = false) => ({ id: name, name, valueType, multiValue, required, hasChoices: true, value })
const LISTED = [listed('Priority', 'enum', true, { name: 'Major' }), listed('Assignee', 'user', false), listed('Sprints', 'version', false, [], true), listed('Estimation', 'period', false), listed('Stage', 'state', true, { name: 'Open' }),
  listed('Points', 'integer', false), listed('Label', 'string', true, 'x'), listed('Notes', 'text', false)]
const VALUES = { Priority: [{ name: 'Major' }, { name: 'Minor' }], Assignee: [{ login: 'jane', fullName: 'Jane Doe' }], Stage: [{ name: 'Open' }, { name: 'In Review' }, { name: 'Bad"one' }] }
const fielded = (over = {}) => fakeYt({
  viewIssue: async (s, id) => ok(FIELDED(id)),
  issueFields: async () => ok(LISTED),
  fieldValues: async (s, id, field) => (VALUES[field] ? ok(VALUES[field]) : fail('UNKNOWN', 'field does not expose selectable values')),
  ...over
})

test('issue.fieldValues answers the values a field offers on an issue or a draft', async () => {
  const { call } = setup({ yt: fielded() })
  assert.deepEqual((await call('yt.issue.fieldValues', { server: 'one', id: 'DEMO-1', field: 'Assignee' })).data, { values: [{ name: 'jane', label: 'Jane Doe' }], cut: false })
  assert.equal((await call('yt.issue.fieldValues', { server: 'one', id: '3-9', field: 'Priority' })).ok, true)
  for (const bad of [{ id: '-x', field: 'P' }, { id: 'DEMO-1', field: '' }, { id: 'DEMO-1', field: 'x'.repeat(101) }, { id: 'a b', field: 'P' }]) {
    assert.equal((await call('yt.issue.fieldValues', { server: 'one', ...bad })).ok, false, JSON.stringify(bad))
  }
})

test('issue.setField writes only values the field offers for a single-value field', async () => {
  const sets = []
  const { call } = setup({ yt: fielded({ setField: async (...a) => (sets.push(a), ok({})) }) })
  const set = (field, value, id = 'DEMO-1') => call('yt.issue.setField', { server: 'one', id, field, value })
  assert.equal((await set('Priority', 'Minor')).ok, true)
  assert.deepEqual(sets.at(-1), ['one', 'DEMO-1', 'Priority', { value: 'Minor' }])
  assert.equal((await set('Assignee', 'jane')).ok, true)
  assert.deepEqual(sets.at(-1), ['one', 'DEMO-1', 'Assignee', { value: 'jane', user: true }])
  assert.equal((await set('Assignee', null)).ok, true)
  assert.deepEqual(sets.at(-1), ['one', 'DEMO-1', 'Assignee', { clear: true }])
  const count = sets.length
  for (const [field, value] of [['Priority', 'Blocker'], ['Priority', null], ['Sprints', '1'], ['Notes', 'x'], ['Nope', 'x'], ['', 'x'], ['Priority', 7]]) {
    assert.equal((await set(field, value)).ok, false, `${field}=${value}`)
  }
  assert.equal((await set('Priority', 'Major', 'not an id')).ok, false)
  assert.equal(sets.length, count)
})

test('issue.setField types a string, a whole number or a period into a field that takes one', async () => {
  const sets = []
  const { call } = setup({ yt: fielded({ setField: async (...a) => (sets.push(a), ok({})) }) })
  const set = (field, value) => call('yt.issue.setField', { server: 'one', id: 'DEMO-1', field, value })
  for (const [field, value, how] of [
    ['Points', '-12', { value: '-12', type: 'int' }], ['Points', null, { clear: true }], ['Label', 'a b', { value: 'a b', type: 'string' }],
    ['Estimation', '1w 2d 3h 30m', { value: '1w 2d 3h 30m', type: 'period' }], ['Estimation', '2h', { value: '2h', type: 'period' }]
  ]) {
    assert.equal((await set(field, value)).ok, true, `${field}=${value}`)
    assert.deepEqual(sets.at(-1), ['one', 'DEMO-1', field, how])
  }
  const count = sets.length
  for (const [field, value] of [['Points', '1.5'], ['Points', 'x'], ['Points', '1'.repeat(19)], ['Label', null], ['Label', 'a\nb'], ['Label', 'x'.repeat(1001)], ['Estimation', 'soon'], ['Points', '']]) {
    const r = await set(field, value)
    assert.equal(r.ok, false, `${field}=${value}`)
  }
  assert.equal((await set('Points', 'x')).error.message, 'Points takes a whole number')
  assert.equal((await set('Estimation', 'soon')).error.message, 'Estimation takes a period such as 1w 2d 3h 30m')
  assert.equal(sets.length, count)
})

test('issue.draft starts a draft in a project and answers its fields, and reuses it next time', async () => {
  let made = 0
  // The fields come from `issue field list`, which needs only permission to read the draft.
  const { call } = setup({ yt: fielded({ draftCreate: async () => (made++, ok({ id: '3-9' })), viewIssue: async () => fail('UNKNOWN', 'not used') }) })
  const r = await call('yt.issue.draft', { server: 'one', project: 'DEMO' })
  assert.deepEqual(r.data, {
    draftId: '3-9',
    fields: [
      { name: 'Priority', value: 'Major', kind: 'enum', multi: false, required: true },
      { name: 'Assignee', value: '\u2014', kind: 'user', multi: false, required: false },
      { name: 'Sprints', value: '\u2014', kind: 'version', multi: true, required: false },
      { name: 'Estimation', value: '\u2014', kind: 'period', multi: false, required: false, empty: true },
      { name: 'Stage', value: 'Open', kind: 'state', multi: false, required: true },
      { name: 'Points', value: '\u2014', kind: 'integer', multi: false, required: false, empty: true },
      { name: 'Label', value: 'x', kind: 'string', multi: false, required: true },
      { name: 'Notes', value: '\u2014', kind: 'other', multi: false, required: false }
    ]
  })
  assert.equal((await call('yt.issue.draft', { server: 'one', project: 'DEMO' })).data.draftId, '3-9')
  assert.equal(made, 1)
  for (const project of ['', '-x', 'a/b', 7]) assert.equal((await call('yt.issue.draft', { server: 'one', project })).ok, false)
})

test('issue.draft makes a new draft when the stored one is gone, and says when issues cannot be created', async () => {
  let n = 0
  const { call } = setup({ yt: fielded({ draftCreate: async () => ok({ id: `3-${++n}` }), issueFields: async (s, id) => (id === '3-1' && n > 1 ? fail('NOT_FOUND', 'HTTP 404') : ok(LISTED)) }) })
  assert.equal((await call('yt.issue.draft', { server: 'one', project: 'DEMO' })).data.draftId, '3-1')
  n = 1
  const again = await setup({ yt: fielded({ draftCreate: async () => fail('FORBIDDEN', 'HTTP 403: HTTP 403 Forbidden') }) }).call('yt.issue.draft', { server: 'one', project: 'DEMO' })
  assert.equal(again.error.code, 'FORBIDDEN')
  assert.equal(again.error.message, 'You cannot create issues in DEMO.')
})

test('issue.create fills the draft, submits it and forgets it; fields must be ones the draft offers', async () => {
  const calls = []
  const { call } = setup({
    yt: fielded({
      draftCreate: async () => ok({ id: '3-9' }),
      draftUpdate: async (...a) => (calls.push(['update', ...a]), ok({})),
      draftSubmit: async (...a) => (calls.push(['submit', ...a]), ok({ id: 'DEMO-77' }))
    })
  })
  await call('yt.issue.draft', { server: 'one', project: 'DEMO' })
  const create = (over) => call('yt.issue.create', { server: 'one', draftId: '3-9', summary: 'New', description: 'Body', fields: {}, ...over })
  for (const bad of [{ draftId: '3-8' }, { summary: '' }, { summary: 'a\nb' }, { description: 'x'.repeat(60_001) }, { fields: { Priority: 'Blocker' } },
    { fields: { Sprints: '1' } }, { fields: { Nope: 'x' } }, { fields: 'x' }]) {
    assert.equal((await create(bad)).ok, false, JSON.stringify(bad).slice(0, 50))
  }
  assert.equal(calls.length, 0)
  const r = await create({ summary: '  New one ', fields: { Priority: 'Minor', Assignee: 'jane' } })
  assert.deepEqual(r, { ok: true, data: { id: 'DEMO-77' } })
  assert.deepEqual(calls, [
    ['update', 'one', '3-9', { summary: 'New one', description: 'Body', fields: { Priority: 'Minor', Assignee: 'jane' } }],
    ['submit', 'one', '3-9']
  ])
  assert.equal((await create({})).ok, false)
})

test('issue.draft.discard deletes only a draft the plugin started', async () => {
  const deleted = []
  const { call } = setup({ yt: fielded({ draftCreate: async () => ok({ id: '3-9' }), draftDelete: async (...a) => (deleted.push(a), ok({})) }) })
  assert.equal((await call('yt.issue.draft.discard', { server: 'one', draftId: '3-9' })).ok, true)
  assert.equal(deleted.length, 0)
  await call('yt.issue.draft', { server: 'one', project: 'DEMO' })
  assert.equal((await call('yt.issue.draft.discard', { server: 'one', draftId: '3-9' })).ok, true)
  assert.deepEqual(deleted, [['one', '3-9']])
})

test('start.prepare offers the single-value state and enum fields to set when done, state fields first', async () => {
  const { call } = setup({ yt: fielded(), settings: { finishComment: true, finishState: 'Review, In Review' } })
  const r = await call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.deepEqual(r.data.finish, {
    comment: true,
    field: 'Stage',
    fields: [{ name: 'Stage', values: ['Open', 'In Review'], state: 'In Review' }, { name: 'Priority', values: ['Major', 'Minor'], state: '' }]
  })
  const plain = await setup({ settings: { finishState: 'Done' } }).call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.deepEqual(plain.data.finish, { comment: false, field: null, fields: [] })
})

test('start.prepare names the finish fields and values in the language of the account, beside the names it sets', async () => {
  const stage = customField('Stage', 'state[1]')
  stage.customField.localizedName = 'Стадия'
  const yt = fielded({ filterFields: async () => ok([stage]), fieldValues: async (s, id, field) => ok(field === 'Stage' ? [{ name: 'Open', localizedName: 'Открыта' }, { name: 'Done' }] : [{ name: 'Major' }]) })
  const r = await setup({ yt, settings: { finishState: 'Open' } }).call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.deepEqual(r.data.finish.fields, [
    { name: 'Stage', label: 'Стадия', values: ['Open', 'Done'], labels: { Open: 'Открыта' }, state: 'Open' },
    { name: 'Priority', values: ['Major'], state: '' }
  ])
})

test('start.prepare picks the field that has a value from the setting, else the first state field', async () => {
  const enums = fielded({
    issueFields: async () => ok([listed('Priority', 'enum', true), listed('Status', 'enum', true), listed('Tags', 'enum', false, [], true)]),
    fieldValues: async (s, id, field) => ok(field === 'Status' ? [{ name: 'Open' }, { name: 'Done' }] : [{ name: 'Major' }])
  })
  const r = await setup({ yt: enums, settings: { finishState: 'Done' } }).call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.equal(r.data.finish.field, 'Status')
  assert.deepEqual(r.data.finish.fields.map((f) => [f.name, f.state]), [['Priority', ''], ['Status', 'Done']])
  const none = await setup({ yt: fielded(), settings: { finishState: '' } }).call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.equal(none.data.finish.field, 'Stage')
  assert.deepEqual(none.data.finish.fields.map((f) => f.state), ['', ''])
})

test('start.prepare leaves out fields whose values cannot be read, and offers none when the fields cannot be read', async () => {
  const some = fielded({ fieldValues: async (s, id, field) => (field === 'Stage' ? fail('FORBIDDEN', 'HTTP 403') : ok(VALUES[field] ?? [])) })
  const r = await setup({ yt: some }).call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.deepEqual(r.data.finish.fields.map((f) => f.name), ['Priority'])
  const broken = await setup({ yt: fielded({ issueFields: async () => fail('UNKNOWN', 'unknown command "list"') }) }).call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.equal(broken.ok, true)
  assert.deepEqual(broken.data.finish.fields, [])
})

test('the finish field and value chosen at start are offered first next time for that YouTrack project', async () => {
  const { call } = setup({ yt: fielded(), settings: { finishState: 'In Review' } })
  const run = (id, finish) => call('yt.start.run', { server: 'one', id, repoId: 'r1', name: 'n', agent: 'claude', prompt: 'p', finish })
  assert.equal((await run('DEMO-3', { field: 'Priority', state: 'Minor' })).ok, true)
  let f = (await call('yt.start.prepare', { server: 'one', id: 'DEMO-9' })).data.finish
  assert.equal(f.field, 'Priority')
  assert.deepEqual(f.fields.map((x) => [x.name, x.state]), [['Stage', 'In Review'], ['Priority', 'Minor']])
  // "Don't change" is remembered too.
  await call('yt.runInExisting', { server: 'one', id: 'DEMO-3', workspaceId: 'identity:feat', agent: 'claude', prompt: 'p', finish: { field: 'Stage', state: '' } })
  f = (await call('yt.start.prepare', { server: 'one', id: 'DEMO-9' })).data.finish
  assert.equal(f.field, 'Stage')
  assert.deepEqual(f.fields.map((x) => x.state), ['', ''])
  // Another project, and choices that are not names, change nothing.
  assert.equal((await call('yt.start.prepare', { server: 'one', id: 'OTHER-1' })).data.finish.fields[0].state, 'In Review')
  for (const bad of [{ field: "x' y", state: 'Minor' }, { field: 'Priority', state: '-x' }, 'Priority', { field: 7 }]) {
    assert.equal((await run('DEMO-3', bad)).ok, true, JSON.stringify(bad))
  }
  assert.equal((await call('yt.start.prepare', { server: 'one', id: 'DEMO-9' })).data.finish.field, 'Stage')
})

test('a remembered finish value the field no longer has falls back to the setting', async () => {
  const { call } = setup({ yt: fielded(), settings: { finishState: 'In Review' } })
  await call('yt.start.run', { server: 'one', id: 'DEMO-3', repoId: 'r1', name: 'n', finish: { field: 'Stage', state: 'Gone' } })
  const f = (await call('yt.start.prepare', { server: 'one', id: 'DEMO-9' })).data.finish
  assert.deepEqual(f.fields.map((x) => x.state), ['In Review', ''])
})

test('branch matches tell DEMO-1 and DEMO-10 apart', async () => {
  const ws = [...WS,
    { id: 'identity:d1', kind: 'worktree', name: 'a', project: 'demo-repo', path: '/w/a', branch: 'demo-1-login', hostId: 'local' },
    { id: 'identity:d10', kind: 'worktree', name: 'b', project: 'demo-repo', path: '/w/b', branch: 'demo-10-logout', hostId: 'local' }]
  const { call } = setup({
    host: { 'workspace.list': { workspaces: ws, truncated: false } },
    yt: fakeYt({ listProjects: async () => ok([{ shortName: 'DEMO', name: 'Demo' }]) })
  })
  const r = await call('yt.links', { server: 'one' })
  assert.equal(r.data['DEMO-1'], 'identity:d1')
  assert.equal(r.data['DEMO-10'], 'identity:d10')
})

test('quick views are read and set per server, only as saved search ids', async () => {
  const { call } = setup()
  assert.deepEqual((await call('yt.quickViews', { server: 'one' })).data, { ids: [] })
  assert.deepEqual((await call('yt.quickViews.set', { server: 'one', ids: ['0-1', '0-2'] })).data, { ids: ['0-1', '0-2'] })
  assert.deepEqual((await call('yt.quickViews', { server: 'one' })).data, { ids: ['0-1', '0-2'] })
  assert.deepEqual((await call('yt.quickViews', { server: 'two' })).data, { ids: [] })
  for (const ids of ['0-1', [7], ['--x'], ['a b'], ['x'.repeat(65)], Array.from({ length: 13 }, (_, i) => `0-${i}`)]) {
    assert.equal((await call('yt.quickViews.set', { server: 'one', ids })).ok, false, JSON.stringify(ids).slice(0, 40))
  }
  assert.deepEqual((await call('yt.quickViews', { server: 'one' })).data, { ids: ['0-1', '0-2'] })
  assert.equal((await call('yt.quickViews.set', { server: 'one', ids: ['--x'] })).error.message, 'Invalid saved search')
})

test('servers.remove forgets the quick views of that server', async () => {
  const { call, orca } = setup()
  await call('yt.quickViews.set', { server: 'one', ids: ['0-1'] })
  await call('yt.quickViews.set', { server: 'two', ids: ['0-2'] })
  await call('yt.servers.remove', { server: 'one' })
  assert.deepEqual(orca.storage.data().quickViews, { two: ['0-2'] })
})

test('issue.removeTag removes one tag by name, after --, and checks its input', async () => {
  const removed = []
  const { call } = setup({ yt: fakeYt({ removeTag: async (...a) => (removed.push(a), ok({})) }) })
  assert.deepEqual(await call('yt.issue.removeTag', { server: 'one', id: 'DEMO-1', tag: '-needs review' }), ok({}))
  assert.deepEqual(removed, [['one', 'DEMO-1', '-needs review']])
  for (const bad of [{ id: '-x', tag: 'a' }, { id: 'DEMO-1', tag: '' }, { id: 'DEMO-1', tag: 'a\nb' }, { id: 'DEMO-1', tag: 'x'.repeat(201) }, { id: 'DEMO-1', tag: 7 }]) {
    assert.equal((await call('yt.issue.removeTag', { server: 'one', ...bad })).ok, false, JSON.stringify(bad).slice(0, 40))
  }
  assert.equal(removed.length, 1)
})

test('start.prepare lists the articles the issue mentions and the includeArticles setting', async () => {
  const yt = fakeYt({ viewIssue: async (s, id) => ok({ ...rawIssue(id), mentionedArticles: [{ idReadable: 'DEMO-A-1', summary: 'Guide' }, { idReadable: 'bad' }] }) })
  const on = await setup({ yt }).call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.deepEqual(on.data.articles, ['DEMO-A-1'])
  assert.equal(on.data.includeArticles, true)
  const off = await setup({ yt, settings: { includeArticles: false } }).call('yt.start.prepare', { server: 'one', id: 'DEMO-3' })
  assert.equal(off.data.includeArticles, false)
})

test('filters answers what the server filters by and the filters of the query', async () => {
  const field = customField('Stage', 'state[1]')
  const yt = fakeYt({
    filterFields: async () => ok([field, customField('Notes', 'text')]),
    assist: async (s, query) => ok({ styleRanges: [{ start: 0, length: 5, style: 'field-name' }, { start: 7, length: 4, style: 'field-value' }], suggestions: [{ option: `${s} ${query}` }] })
  })
  const { call } = setup({ yt })
  const r = await call('yt.filters', { server: 'one', query: 'Stage: Done' })
  assert.deepEqual(r, ok({ fields: [{ id: 'Stage', label: 'Stage' }], terms: [{ field: 'Stage', values: ['Done'], start: 0, end: 11 }], editable: true }))
  strict(r)
  assert.deepEqual((await call('yt.filters', { server: 'one', query: ' ' })).data.terms, [])
  assert.deepEqual((await call('yt.filters.values', { server: 'one', field: 'Stage', text: 'Do' })).data, { values: [{ value: 'one Stage: Do', label: 'one Stage: Do' }], cut: false })
  for (const bad of [{ query: 1 }, { query: 'x'.repeat(2001) }]) assert.equal((await call('yt.filters', { server: 'one', ...bad })).ok, false)
  for (const bad of [{ field: 'Notes' }, { field: 'x' }, {}, { field: 'Stage', text: 1 }, { field: 'Stage', text: 'x'.repeat(101) }]) assert.equal((await call('yt.filters.values', { server: 'one', ...bad })).ok, false, JSON.stringify(bad))
  const failing = setup({ yt: fakeYt({ assist: async () => fail('NETWORK', 'no route') }) })
  assert.deepEqual(await failing.call('yt.filters', { server: 'one', query: 'x' }), fail('NETWORK', 'no route'))
  // Without the marks of the query it is not known whether operators join its terms.
  const damaged = setup({ yt: fakeYt({ assist: async () => ok({}) }) })
  assert.equal((await damaged.call('yt.filters', { server: 'one', query: 'a or b' })).ok, false)
  const unlisted = setup({ yt: fakeYt({ filterFields: async () => fail('NOT_FOUND', 'HTTP 404') }) })
  assert.deepEqual(await unlisted.call('yt.filters', { server: 'one', query: '' }), fail('NOT_FOUND', 'HTTP 404'))
})

test("yt.env takes Orca's language from the panel: messages follow it, and a change is stored and told once", async (t) => {
  t.after(() => setLocale('en'))
  let told = 0
  const { call, state } = setup({ onLocale: () => told++ })
  assert.equal(await state.locale(), 'en')
  for (const input of [{ locale: 'ru-RU' }, { locale: 'ru-RU' }, undefined, { locale: 5 }, { locale: 'r'.repeat(101) }]) assert.equal((await call('yt.env', input)).ok, true)
  assert.deepEqual([locale(), await state.locale(), told], ['ru-RU', 'ru-RU', 1])
  assert.equal((await call('yt.issue.comment', { server: 'one', id: 'DEMO-1', text: ' ' })).error.message, 'Введите комментарий')
  await call('yt.env', { locale: 'not a tag' })
  assert.deepEqual([locale(), await state.locale(), told], ['en', 'en', 2])
})

test('a language that cannot be stored is still used', async (t) => {
  t.after(() => setLocale('en'))
  const { call, orca } = setup()
  orca.storage.set = async () => {
    throw new Error('full')
  }
  assert.equal((await call('yt.env', { locale: 'de' })).ok, true)
  assert.equal(locale(), 'de')
})
