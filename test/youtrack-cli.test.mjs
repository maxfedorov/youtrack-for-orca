import { test, assert } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { resolveYoutrack, createYoutrack, classifyCliError, ARTICLE_NODE_FIELDS } from '../worker/youtrack-cli.mjs'
import { findOnPath, runProcess } from '../worker/exec.mjs'
import { fakeRun } from './helpers.mjs'
import { createOrcaCli } from '../worker/orca-cli.mjs'

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
const errors = fixture('yt-errors.json')
const errText = (k) => JSON.stringify(errors[k].stderr)

test('resolveYoutrack prefers existing setting path', () => {
  const p = resolveYoutrack({
    settingPath: '/custom/youtrack', env: { PATH: '/usr/bin' }, platform: 'linux', homedir: '/home/u',
    exists: (f) => f === '/custom/youtrack' || f === '/usr/bin/youtrack'
  })
  assert.equal(p, '/custom/youtrack')
})

test('resolveYoutrack falls back to PATH, then well-known dirs', () => {
  const base = { settingPath: '', env: { PATH: '/usr/bin:/bin' }, platform: 'linux', homedir: '/home/u' }
  assert.equal(resolveYoutrack({ ...base, exists: (f) => f === '/bin/youtrack' }), '/bin/youtrack')
  assert.equal(resolveYoutrack({ ...base, exists: (f) => f === '/home/u/.local/bin/youtrack' }), '/home/u/.local/bin/youtrack')
})

test('finds youtrack.exe via PATHEXT on win32', () => {
  const p = resolveYoutrack({
    settingPath: '', env: { PATH: 'C:\\bin', PATHEXT: '.COM;.EXE' }, platform: 'win32', homedir: 'C:\\Users\\u',
    exists: (f) => f === 'C:\\bin\\youtrack.EXE'
  })
  assert.equal(p, 'C:\\bin\\youtrack.EXE')
})

test('findOnPath reads Path on win32 and defaults PATHEXT', () => {
  const p = findOnPath('orca', { env: { Path: 'C:\\a;C:\\b' }, platform: 'win32', exists: (f) => f === 'C:\\b\\orca.EXE' })
  assert.equal(p, 'C:\\b\\orca.EXE')
})

test('findOnPath prefers .EXE and never returns shell-only shims on win32', () => {
  const env = { Path: 'C:\\a', PATHEXT: '.CMD;.BAT;.EXE;.COM' }
  assert.equal(findOnPath('youtrack', { env, platform: 'win32', exists: (f) => f === 'C:\\a\\youtrack.CMD' || f === 'C:\\a\\youtrack.EXE' }), 'C:\\a\\youtrack.EXE')
  assert.equal(findOnPath('youtrack', { env, platform: 'win32', exists: (f) => f === 'C:\\a\\youtrack.CMD' || f === 'C:\\a\\youtrack.BAT' }), null)
  assert.equal(findOnPath('claude', { env, platform: 'win32', exists: (f) => f === 'C:\\a\\claude.CMD', shims: true }), 'C:\\a\\claude.CMD')
})

test('resolveYoutrack returns null when nothing exists', () => {
  assert.equal(resolveYoutrack({ settingPath: '', env: { PATH: '/usr/bin' }, platform: 'linux', homedir: '/h', exists: () => false }), null)
  assert.equal(resolveYoutrack({ settingPath: '', env: {}, platform: 'win32', homedir: 'C:\\u', exists: () => false }), null)
})

test('resolveYoutrack finds the WinGet link without LOCALAPPDATA, which Orca leaves out of the worker', () => {
  const link = 'C:\\Users\\u\\AppData\\Local\\Microsoft\\WinGet\\Links\\youtrack.exe'
  assert.equal(resolveYoutrack({ settingPath: '', env: { USERPROFILE: 'C:\\Users\\u' }, platform: 'win32', homedir: 'C:\\x', exists: (f) => f === link }), link)
})

test('listIssues builds argv', async () => {
  const run = fakeRun({ '--server work issue list': { stdout: '[]' } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  const r = await yt.listIssues('work', 'for: me', 0, 50)
  assert.deepEqual(r, { ok: true, data: [] })
  assert.deepEqual(run.calls[0].args, ['--server', 'work', 'issue', 'list', '--query', 'for: me', '--limit', '50', '--offset', '0', '--fields', 'idReadable,summary,created,updated,resolved,State,Priority,Assignee,customFields(name,$type,value(name,localizedName,color(background),login,fullName,text,presentation,minutes,$type))', '--json', '--quiet'])
  assert.equal(run.calls[0].opts.timeoutMs, 15000)
})

test('passes hostile query as a single argv element', async () => {
  const q = `a" ; rm -rf ~ $(x) 'b' задача`
  const run = fakeRun({ '': { stdout: '[]' } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  await yt.listIssues('work', q, 0, 50)
  assert.equal(run.calls[0].args.filter((a) => a === q).length, 1)
})

test('other methods build argv', async () => {
  const run = fakeRun({ '': { stdout: '{}' } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  await yt.viewIssue('work', 'DEMO-1')
  await yt.listComments('work', 'DEMO-1')
  await yt.savedSearches('work')
  await yt.issueFields('work', '-3-9')
  await yt.createSavedSearch('work', 'My "s"', 'for: me')
  await yt.version()
  await yt.instances()
  assert.deepEqual(run.calls.map((c) => c.args), [
    ['--server', 'work', 'issue', 'view', 'DEMO-1', '-f', 'tags(name),reporter(login,fullName),customFields(name,value(name,localizedName,color(background),login,fullName,text,presentation,minutes,$type),$type,projectCustomField(emptyFieldText,canBeEmpty,field(localizedName,fieldType(id)))),mentionedArticles(idReadable,summary)', '--json', '--quiet'],
    ['--server', 'work', 'issue', 'comment', 'list', 'DEMO-1', '--json', '--quiet'],
    ['--server', 'work', 'raw', '/api/savedQueries', '--fields', 'id,name,query,pinned', '--paginate', '--json', '--quiet'],
    ['--server', 'work', 'issue', 'field', 'list', '--json', '--quiet', '--', '-3-9'],
    ['--server', 'work', 'search', 'create', '--name', 'My "s"', '--query', 'for: me', '--json', '--quiet'],
    ['--version'],
    ['instance', 'list', '--json', '--quiet']
  ])
  assert.equal(run.calls[4].opts.timeoutMs, 30000)
})

test('instances returns parsed list', async () => {
  const run = fakeRun({ 'instance list': { stdout: JSON.stringify(fixture('yt-instance-list.json')) } })
  const r = await createYoutrack({ bin: 'youtrack', run }).instances()
  assert.equal(r.data[0].alias, 'example')
})

test('classifies parse error', () => {
  const stderr = errText('query-invalid-400')
  const r = classifyCliError({ exitCode: 1, stderr, timedOut: false })
  assert.equal(r.code, 'QUERY_INVALID')
  assert.equal(r.message, errors['query-invalid-400'].stderr.error.message)
})

test('classifies CLI errors by code', () => {
  const c = (k, extra = {}) => classifyCliError({ exitCode: 1, stderr: errText(k), timedOut: false, ...extra }).code
  assert.equal(c('unauthorized-401'), 'AUTH_FAILED')
  assert.equal(c('not-found-404'), 'NOT_FOUND')
  assert.equal(c('network-refused'), 'NETWORK')
  assert.equal(c('network-dns'), 'NETWORK')
  assert.equal(c('unknown-alias'), 'NO_SERVERS')
  assert.equal(c('saved-search-duplicate'), 'UNKNOWN')
  assert.equal(c('token-origin-refused'), 'UNKNOWN')
  assert.equal(classifyCliError({ exitCode: 1, stderr: '{"error":{"code":"forbidden","message":"HTTP 403: nope"}}' }).code, 'FORBIDDEN')
  assert.equal(classifyCliError({ exitCode: 1, stderr: '{"error":{"code":"api_error","message":"HTTP 403: nope"}}' }).code, 'FORBIDDEN')
  assert.equal(classifyCliError({ exitCode: 1, stderr: '{"error":{"code":"api_error","message":"HTTP 401: x"}}' }).code, 'AUTH_FAILED')
})

test('a command an older CLI lacks asks for a newer YouTrack CLI', () => {
  const stderr = JSON.stringify({ error: { code: 'internal_error', message: 'unknown command "list" for "youtrack issue field"' } })
  const r = classifyCliError({ exitCode: 1, stderr })
  assert.equal(r.code, 'UNKNOWN')
  assert.equal(r.message, 'This needs a newer YouTrack CLI (it has no "youtrack issue field list"). Update the YouTrack CLI and try again.')
  const plain = classifyCliError({ exitCode: 1, stderr: 'Error: unknown flag: --paginate' })
  assert.equal(plain.message, 'This needs a newer YouTrack CLI (it has no "--paginate"). Update the YouTrack CLI and try again.')
})

test('duplicate saved search keeps the CLI message', () => {
  const r = classifyCliError({ exitCode: 1, stderr: errText('saved-search-duplicate') })
  assert.equal(r.message, errors['saved-search-duplicate'].stderr.error.message)
})

test('parses stderr line by line past a warning line', () => {
  const stderr = errors['timeout-killed-by-caller'].stderr[0] + '\n' + errText('not-found-404') + '\r\n'
  assert.equal(classifyCliError({ exitCode: 1, stderr }).code, 'NOT_FOUND')
})

test('classifies timeout, ENOENT and the rest', () => {
  assert.equal(classifyCliError({ exitCode: 1, stderr: '', timedOut: true }).code, 'TIMEOUT')
  assert.equal(classifyCliError({ exitCode: null, stderr: '', timedOut: false, spawnError: 'ENOENT' }).code, 'CLI_NOT_FOUND')
  assert.equal(classifyCliError({ exitCode: 2, stderr: 'garbage', timedOut: false }).code, 'UNKNOWN')
})

test('method maps failures through classifyCliError', async () => {
  const run = fakeRun({ '': { exitCode: 1, stderr: errText('unauthorized-401') } })
  const r = await createYoutrack({ bin: 'youtrack', run }).countIssues('work', 'x')
  assert.equal(r.ok, false)
  assert.equal(r.error.code, 'AUTH_FAILED')
})

test('invalid JSON on success yields UNKNOWN, not a throw', async () => {
  const run = fakeRun({ '': { stdout: 'not json' } })
  const r = await createYoutrack({ bin: 'youtrack', run }).listIssues('w', 'q', 0, 1)
  assert.equal(r.error.code, 'UNKNOWN')
})

test('env has YOUTRACK_NO_UPDATE and no token', async () => {
  const run = fakeRun({ '': { stdout: '[]' } })
  await createYoutrack({ bin: 'youtrack', run }).savedSearches('work')
  const env = run.calls[0].opts.env
  assert.equal(env.YOUTRACK_NO_UPDATE, '1')
  assert.equal(env.NO_COLOR, '1')
  assert.equal('YOUTRACK_TOKEN' in env, false)
  assert.equal('YOUTRACK_BASE_URL' in env, false)
})

test('countIssues parses plain number', async () => {
  const run = fakeRun({ '--server work issue count': { stdout: '20\n' } })
  const r = await createYoutrack({ bin: 'youtrack', run }).countIssues('work', 'for: me')
  assert.deepEqual(r, { ok: true, data: 20 })
  assert.deepEqual(run.calls[0].args, ['--server', 'work', 'issue', 'count', '--query', 'for: me', '--json', '--quiet'])
})

test('loginWeb reports authorizationUrl from stderr', async () => {
  const url = 'https://youtrack.example.com/hub/auth?x'
  const seen = []
  const run = async (args, opts) => {
    run.args = args
    run.opts = opts
    opts.onStderrLine('warning: something')
    opts.onStderrLine(JSON.stringify({ authorizationUrl: url }))
    return { exitCode: 0, stdout: '{"alias":"example"}', stderr: '', timedOut: false }
  }
  const r = await createYoutrack({ bin: 'youtrack', run }).loginWeb('https://youtrack.example.com', (u) => seen.push(u))
  assert.deepEqual(seen, [url])
  assert.deepEqual(r, { ok: true, data: { alias: 'example' } })
  assert.deepEqual(run.args, ['auth', 'login', 'https://youtrack.example.com', '--web', '--json'])
  assert.equal(run.opts.timeoutMs, 600000)
})

test('loginWeb without stdout JSON gives empty object; failure is classified', async () => {
  const yt = (res) => createYoutrack({ bin: 'youtrack', run: async () => ({ timedOut: false, stderr: '', stdout: '', exitCode: 0, ...res }) })
  assert.deepEqual(await yt({}).loginWeb('u', () => {}), { ok: true, data: {} })
  const r = await yt({ exitCode: 1, stderr: errText('auth-login-web-invalid-url') }).loginWeb('u', () => {})
  assert.equal(r.ok, false)
})

test('runProcess limits concurrency to 4 and reports exit/timeouts', async () => {
  let active = 0
  let max = 0
  const impl = (file, args, opts, cb) => {
    active++
    max = Math.max(max, active)
    setTimeout(() => { active--; cb(null, 'out', '') }, 10)
    return { stderr: null, stdin: { end() {} } }
  }
  const rs = await Promise.all(Array.from({ length: 10 }, () => runProcess('x', [], { timeoutMs: 1000 }, impl)))
  assert.equal(max, 4)
  assert.deepEqual(rs[0], { exitCode: 0, stdout: 'out', stderr: '', timedOut: false })

  const killed = await runProcess('x', [], { timeoutMs: 1 }, (f, a, o, cb) => {
    cb(Object.assign(new Error('x'), { killed: true, code: null, signal: 'SIGTERM' }), '', 'e')
    return {}
  })
  assert.equal(killed.timedOut, true)
  const enoent = await runProcess('x', [], { timeoutMs: 1 }, (f, a, o, cb) => {
    cb(Object.assign(new Error('x'), { code: 'ENOENT' }), '', '')
    return {}
  })
  assert.equal(enoent.spawnError, 'ENOENT')
})

test('runProcess passes args array, input and a token-free env', async () => {
  process.env.YOUTRACK_TOKEN = 'secret'
  let seen
  await runProcess('bin', ['a b', '$(x)'], { timeoutMs: 5, input: 'in', env: { NO_COLOR: '1' } }, (file, args, opts, cb) => {
    seen = { file, args, opts }
    cb(null, '', '')
    return { stdin: { end(d) { seen.input = d } } }
  })
  delete process.env.YOUTRACK_TOKEN
  assert.deepEqual(seen.args, ['a b', '$(x)'])
  assert.equal(seen.opts.timeout, 5)
  assert.equal(seen.opts.shell, undefined)
  assert.equal(seen.opts.env.NO_COLOR, '1')
  assert.equal('YOUTRACK_TOKEN' in seen.opts.env, false)
  assert.equal(seen.input, 'in')
})

test('an indented JSON error on stderr is classified', () => {
  const stderr = JSON.stringify(
    { error: { code: 'api_error', message: "HTTP 400: Can't parse search query, please check and update query syntax" } },
    null,
    2
  )
  const r = classifyCliError({ exitCode: 1, stderr: `warning: something\n${stderr}\n` })
  assert.equal(r.code, 'QUERY_INVALID')
  assert.match(r.message, /Can't parse search query/)
})

test('applyCommand passes the id and the command after -- as two arguments', async () => {
  const run = fakeRun({ '--server work issue command': { stdout: '' } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  assert.deepEqual(await yt.applyCommand('work', 'DEMO-1', '-tag "x" State Done'), { ok: true, data: {} })
  assert.deepEqual(run.calls[0].args, ['--server', 'work', 'issue', 'command', '--no-new-tags', '--json', '--quiet', '--', 'DEMO-1', '-tag "x" State Done'])
  assert.equal(run.calls[0].opts.timeoutMs, 30_000)
})

test('applyCommand reports the CLI message when the command fails', async () => {
  const stderr = JSON.stringify({ error: { code: 'api_error', message: 'HTTP 400: Unknown command: Stat' } })
  const yt = createYoutrack({ bin: 'youtrack', run: fakeRun({ '--server work issue command': { exitCode: 1, stderr } }) })
  assert.deepEqual(await yt.applyCommand('work', 'DEMO-1', 'Stat Done'), { ok: false, error: { code: 'UNKNOWN', message: 'HTTP 400: Unknown command: Stat' } })
})

test('deleteInstance removes the alias after -- with --force, as a write', async () => {
  const run = fakeRun({ 'instance delete': { stdout: '{"status":"ok","message":"instance \\"-odd\\" deleted"}', stderr: '  Tip: run youtrack instance use\n' } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  assert.deepEqual(await yt.deleteInstance('-odd'), { ok: true, data: {} })
  // Without --quiet, so the CLI's warnings reach stderr.
  assert.deepEqual(run.calls[0].args, ['instance', 'delete', '--force', '--json', '--', '-odd'])
  assert.equal(run.calls[0].opts.timeoutMs, 30_000)
})

test('deleteInstance reports the CLI message when it fails', async () => {
  const stderr = JSON.stringify({ error: { code: 'internal_error', message: 'instance "x" not found' } })
  const yt = createYoutrack({ bin: 'youtrack', run: fakeRun({ 'instance delete': { exitCode: 1, stderr } }) })
  assert.deepEqual(await yt.deleteInstance('x'), { ok: false, error: { code: 'UNKNOWN', message: 'instance "x" not found' } })
})

test('deleteInstance reports the CLI warning that the stored token could not be removed', async () => {
  const stderr = '! remove keyring token: access denied\n  Tip: something\n! second\n'
  const yt = createYoutrack({ bin: 'youtrack', run: fakeRun({ 'instance delete': { stdout: '{"status":"ok"}', stderr } }) })
  assert.deepEqual(await yt.deleteInstance('a'), { ok: true, data: { warning: 'remove keyring token: access denied\nsecond' } })
})

test('empty lists the CLI answers as null read as no items', async () => {
  const run = fakeRun({ '--server work issue comment list': { stdout: 'null\n' }, '--server work raw /api/savedQueries': { stdout: 'null' }, 'instance list': { stdout: 'null' }, '--server work issue list': { stdout: 'null' } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  assert.deepEqual(await yt.listComments('work', 'DEMO-1'), { ok: true, data: [] })
  assert.deepEqual(await yt.savedSearches('work'), { ok: true, data: [] })
  assert.deepEqual(await yt.instances(), { ok: true, data: [] })
  assert.deepEqual(await yt.listIssues('work', 'q', 0, 10), { ok: true, data: [] })
})

test('addComment sends the text on standard input and the id after --, as a write', async () => {
  const run = fakeRun({ '--server work issue comment create': { stdout: '{"id":"4-1"}' } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  assert.deepEqual(await yt.addComment('work', 'DEMO-1', '--not a flag\nsecond line'), { ok: true, data: {} })
  assert.deepEqual(run.calls[0].args, ['--server', 'work', 'issue', 'comment', 'create', '--text-file', '-', '--json', '--quiet', '--', 'DEMO-1'])
  assert.equal(run.calls[0].opts.input, '--not a flag\nsecond line')
  assert.equal(run.calls[0].opts.timeoutMs, 30_000)
})

test('output past the buffer limit is too large, not a timeout; an unrunnable CLI says to check its path', async () => {
  const big = await runProcess('x', [], { timeoutMs: 1000 }, (f, a, o, cb) => {
    cb(Object.assign(new Error('stdout maxBuffer length exceeded'), { killed: true, code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }), 'partial', '')
    return {}
  })
  assert.equal(big.timedOut, false)
  assert.equal(big.tooLarge, true)
  assert.equal('spawnError' in big, false)
  assert.deepEqual(classifyCliError(big), { code: 'UNKNOWN', message: 'The YouTrack CLI answered with more data than the plugin can read.' })
  assert.deepEqual(classifyCliError({ spawnError: 'EACCES' }), {
    code: 'CLI_NOT_FOUND',
    message: 'The YouTrack CLI could not be started (EACCES). Check the YouTrack CLI path in the plugin settings.'
  })
  const cli = createOrcaCli({ run: async () => ({ exitCode: null, stdout: '', stderr: '', timedOut: false, tooLarge: true }) })
  assert.deepEqual(await cli.repos(), { ok: false, error: { code: 'ORCA_CLI_FAILED', message: 'The Orca CLI answered with more data than the plugin can read.' } })
})

test('listIssues reads the column fields after the fixed ones', async () => {
  const run = fakeRun({ '--server work issue list': { stdout: '[]' } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  await yt.listIssues('work', 'q', 0, 5, ['Fix versions', 'State'])
  assert.equal(run.calls[0].args[run.calls[0].args.indexOf('--fields') + 1], 'idReadable,summary,created,updated,resolved,State,Priority,Assignee,Fix versions,customFields(name,$type,value(name,localizedName,color(background),login,fullName,text,presentation,minutes,$type))')
})

test('updateIssue sends the summary as one argument and the description on standard input', async () => {
  const run = fakeRun({ '--server work issue update': { stdout: '{}' } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  assert.deepEqual(await yt.updateIssue('work', 'DEMO-1', { summary: '-not a flag', description: '--x\nline' }), { ok: true, data: {} })
  assert.deepEqual(run.calls[0].args, ['--server', 'work', 'issue', 'update', '--summary=-not a flag', '--description-file', '-', '--json', '--quiet', '--', 'DEMO-1'])
  assert.equal(run.calls[0].opts.input, '--x\nline')
  assert.equal(run.calls[0].opts.timeoutMs, 30_000)
  await yt.updateIssue('work', 'DEMO-1', { summary: 'Only this' })
  assert.deepEqual(run.calls[1].args, ['--server', 'work', 'issue', 'update', '--summary=Only this', '--json', '--quiet', '--', 'DEMO-1'])
  await yt.updateIssue('work', 'DEMO-1', { description: '' })
  assert.deepEqual(run.calls[2].args, ['--server', 'work', 'issue', 'update', '--description-file', '-', '--json', '--quiet', '--', 'DEMO-1'])
  assert.equal(run.calls[2].opts.input, '')
})

test('setField puts the field and value after --, with the user type for users and --clear to empty it', async () => {
  const run = fakeRun({ '--server work issue field set': { stdout: '{}' } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  await yt.setField('work', 'DEMO-1', 'Priority', { value: '-Major' })
  assert.deepEqual(run.calls[0].args, ['--server', 'work', 'issue', 'field', 'set', '--json', '--quiet', '--', 'DEMO-1', 'Priority', '-Major'])
  await yt.setField('work', 'DEMO-1', 'Assignee', { value: 'jane', user: true })
  assert.deepEqual(run.calls[1].args, ['--server', 'work', 'issue', 'field', 'set', '--type', 'user', '--json', '--quiet', '--', 'DEMO-1', 'Assignee', 'jane'])
  await yt.setField('work', 'DEMO-1', 'Assignee', { clear: true })
  assert.deepEqual(run.calls[2].args, ['--server', 'work', 'issue', 'field', 'set', '--clear', '--json', '--quiet', '--', 'DEMO-1', 'Assignee'])
  assert.equal(run.calls[0].opts.timeoutMs, 30_000)
  await yt.setField('work', 'DEMO-1', 'Points', { value: '-5', type: 'int' })
  assert.deepEqual(run.calls[3].args, ['--server', 'work', 'issue', 'field', 'set', '--type', 'int', '--json', '--quiet', '--', 'DEMO-1', 'Points', '-5'])
})

test('listProjects answers short names and names', async () => {
  const run = fakeRun({ '--server work project list': { stdout: '[{"shortName":"DEMO","name":"Demo","id":"0-0","leader":{}},{"name":"no key"}]' } })
  const r = await createYoutrack({ bin: 'youtrack', run }).listProjects('work')
  assert.deepEqual(r.data, [{ shortName: 'DEMO', name: 'Demo' }])
})

test('updateStatus asks the CLI for the latest release; upgrade runs it without a terminal, with a long wait', async () => {
  const answer = '{"currentVersion":"0.8.2","latestVersion":"0.9.0","updateAvailable":true,"releaseUrl":"https://github.com/JetBrains/youtrack-cli/releases/tag/v0.9.0"}'
  const run = fakeRun({ update: { stdout: answer } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  assert.equal((await yt.updateStatus()).data.latestVersion, '0.9.0')
  assert.deepEqual(run.calls[0].args, ['update', '--json', '--quiet'])
  assert.equal(run.calls[0].opts.timeoutMs, 30_000)
  await yt.upgrade()
  assert.deepEqual(run.calls[1].args, ['update', '--yes', '--json', '--quiet'])
  assert.equal(run.calls[1].opts.timeoutMs, 11 * 60_000)
})

test('updateSkill installs or updates the skill for the agents the CLI finds, and reports each line', async () => {
  const out = '{\n  "status": "ok",\n  "message": "installed youtrack-cli for codex (2.1.0)"\n}\n{\n  "status": "ok",\n  "message": "skill youtrack-cli already up to date (2.1.0)"\n}\n'
  const run = fakeRun({ 'skill update': { stdout: out } })
  const r = await createYoutrack({ bin: 'youtrack', run }).updateSkill()
  assert.deepEqual(r, { ok: true, data: { messages: ['installed youtrack-cli for codex (2.1.0)', 'skill youtrack-cli already up to date (2.1.0)'] } })
  assert.deepEqual(run.calls[0].args, ['skill', 'update', '--json', '--quiet'])
  assert.equal(run.calls[0].opts.timeoutMs, 60_000)
})


test('fieldValues lists the values of one field from the issue context, after --', async () => {
  const run = fakeRun({ '--server work issue field list-values': { stdout: '[{"name":"Major"}]' } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  assert.deepEqual(await yt.fieldValues('work', 'DEMO-1', '-Priority'), { ok: true, data: [{ name: 'Major' }] })
  assert.deepEqual(run.calls[0].args, ['--server', 'work', 'issue', 'field', 'list-values', '--limit', '500', '--json', '--quiet', '--', 'DEMO-1', '-Priority'])
})

test('drafts are created, filled, submitted and deleted with their values off the flags', async () => {
  const run = fakeRun({
    '--server work issue draft create': { stdout: '{"id":"3-9"}' },
    '--server work issue draft update': { stdout: '{}' },
    '--server work issue draft submit': { stdout: '{"idReadable":"DEMO-12"}' },
    '--server work issue draft delete': { stdout: '' }
  })
  const yt = createYoutrack({ bin: 'youtrack', run })
  assert.deepEqual(await yt.draftCreate('work', 'DEMO'), { ok: true, data: { id: '3-9' } })
  assert.deepEqual(run.calls[0].args, ['--server', 'work', 'issue', 'draft', 'create', '--project', 'DEMO', '--json', '--quiet'])
  await yt.draftUpdate('work', '3-9', { summary: '-x', description: '--body', fields: { Severity: 'Low' } })
  assert.deepEqual(run.calls[1].args, ['--server', 'work', 'issue', 'draft', 'update', '--summary=-x', '--description-file', '-', '--custom-fields={"Severity":"Low"}', '--json', '--quiet', '--', '3-9'])
  assert.equal(run.calls[1].opts.input, '--body')
  await yt.draftUpdate('work', '3-9', { summary: 'S', description: '', fields: {} })
  assert.deepEqual(run.calls[2].args, ['--server', 'work', 'issue', 'draft', 'update', '--summary=S', '--description-file', '-', '--json', '--quiet', '--', '3-9'])
  assert.deepEqual(await yt.draftSubmit('work', '3-9'), { ok: true, data: { id: 'DEMO-12' } })
  assert.deepEqual(run.calls[3].args, ['--server', 'work', 'issue', 'draft', 'submit', '--json', '--quiet', '--', '3-9'])
  await yt.draftDelete('work', '3-9')
  assert.deepEqual(run.calls[4].args, ['--server', 'work', 'issue', 'draft', 'delete', '--force', '--json', '--quiet', '--', '3-9'])
})

test('the issue view asks for the type of each field and whether it may be empty', async () => {
  const run = fakeRun({ '--server work issue view': { stdout: '{"idReadable":"DEMO-1"}' } })
  await createYoutrack({ bin: 'youtrack', run }).viewIssue('work', 'DEMO-1')
  const f = run.calls[0].args[run.calls[0].args.indexOf('-f') + 1]
  assert.match(f, /projectCustomField\(emptyFieldText,canBeEmpty,field\(localizedName,fieldType\(id\)\)\)/)
})

test('removeTag puts the issue and the tag after --, as a write', async () => {
  const run = fakeRun({ '--server work issue tag remove': { stdout: '{}' } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  assert.deepEqual(await yt.removeTag('work', 'DEMO-1', '-ui'), { ok: true, data: {} })
  assert.deepEqual(run.calls[0].args, ['--server', 'work', 'issue', 'tag', 'remove', '--json', '--quiet', '--', 'DEMO-1', '-ui'])
  assert.equal(run.calls[0].opts.timeoutMs, 30_000)
})

test('scanArticles reads pages of 500 with $skip and $top, and never more than one past the cap', async () => {
  const calls = []
  const run = async (args, opts) => {
    calls.push({ args, opts })
    const top = Number(/\$top=(\d+)/.exec(args[3])[1])
    return { exitCode: 0, stdout: JSON.stringify(Array.from({ length: top }, (_, i) => ({ idReadable: `DEMO-A-${i}` }))), stderr: '' }
  }
  const yt = createYoutrack({ bin: 'youtrack', run })
  const r = await yt.scanArticles('work', 'project: {DEMO} a&b#', 1000)
  assert.equal(r.data.length, 1001)
  assert.deepEqual(calls.map((c) => c.args[3]), [
    '/api/articles?query=project%3A%20%7BDEMO%7D%20a%26b%23&$skip=0&$top=500',
    '/api/articles?query=project%3A%20%7BDEMO%7D%20a%26b%23&$skip=500&$top=500',
    '/api/articles?query=project%3A%20%7BDEMO%7D%20a%26b%23&$skip=1000&$top=1',
  ])
  assert.deepEqual(calls[0].args.slice(0, 3), ['--server', 'work', 'raw'])
  assert.deepEqual(calls[0].args.slice(4, 6), ['--fields', ARTICLE_NODE_FIELDS])
  assert.equal(calls[0].args.includes('--paginate'), false)
})

test('scanArticles stops at the first short page and passes a failure on', async () => {
  const pages = [Array.from({ length: 500 }, (_, i) => ({ idReadable: `DEMO-A-${i}` })), [{ idReadable: 'DEMO-A-9999' }]]
  let n = 0
  const yt = createYoutrack({ bin: 'youtrack', run: async () => ({ exitCode: 0, stdout: JSON.stringify(pages[n++]), stderr: '' }) })
  assert.equal((await yt.scanArticles('work', 'q', 5000)).data.length, 501)
  assert.equal(n, 2)
  const failing = createYoutrack({ bin: 'youtrack', run: fakeRun({ '--server work raw': { exitCode: 1, stderr: errText('query-invalid-400') } }) })
  assert.equal((await failing.scanArticles('work', '{', 5000)).ok, false)
})

test('childArticles reads the children of one article, every page', async () => {
  const run = fakeRun({ '--server work raw': { stdout: 'null' } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  assert.deepEqual(await yt.childArticles('work', 'DEMO-A-1'), { ok: true, data: [] })
  assert.deepEqual(run.calls[0].args.slice(0, 9), ['--server', 'work', 'raw', '/api/articles/DEMO-A-1/childArticles', '--fields', ARTICLE_NODE_FIELDS, '--paginate', '--page-size', '500'])
})

test('viewArticle asks for the content, mentions, comments and eight levels of parents', async () => {
  const run = fakeRun({ '--server work raw': { stdout: '{"idReadable":"DEMO-A-1"}' } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  assert.deepEqual(await yt.viewArticle('work', 'DEMO-A-1'), { ok: true, data: { idReadable: 'DEMO-A-1' } })
  const args = run.calls[0].args
  assert.deepEqual(args.slice(0, 5), ['--server', 'work', 'raw', '/api/articles/DEMO-A-1', '--fields'])
  const fields = args[5]
  for (const part of ['content', 'mentionedArticles(idReadable,summary)', 'mentionedIssues(idReadable,summary,resolved)', 'comments(id,text,created,deleted,author(login,fullName))', 'attachments(name)']) {
    assert.ok(fields.includes(part), part)
  }
  assert.ok(fields.includes(`${'parentArticle(idReadable,summary,'.repeat(7)}parentArticle(idReadable,summary${')'.repeat(8)}`))
})

test('addArticleComment passes the text as one --text= argument, then -- and the id, as a write', async () => {
  const run = fakeRun({ '--server work article comment create': { stdout: '{"id":"8-1"}' } })
  const yt = createYoutrack({ bin: 'youtrack', run })
  assert.deepEqual(await yt.addArticleComment('work', 'DEMO-A-1', '-x\ny'), { ok: true, data: {} })
  assert.deepEqual(run.calls[0].args, ['--server', 'work', 'article', 'comment', 'create', '--text=-x\ny', '--json', '--quiet', '--', 'DEMO-A-1'])
  assert.equal(run.calls[0].opts.timeoutMs, 30_000)
})

test('filterFields reads every field a server filters by, with its type', async () => {
  const run = fakeRun({ '--server work raw': { stdout: '[{"id":"project"}]' } })
  const r = await createYoutrack({ bin: 'youtrack', run }).filterFields('work')
  assert.deepEqual(r, { ok: true, data: [{ id: 'project' }] })
  assert.deepEqual(run.calls[0].args, [
    '--server', 'work', 'raw', '/api/filterFields', '--fields', 'id,name,$type,customField(name,localizedName,fieldType(id))', '--paginate', '--json', '--quiet'
  ])
})

test('assist asks how YouTrack reads a query, with the query only in the body', async () => {
  const run = fakeRun({ '--server work raw': { stdout: '{"styleRanges":[]}' } })
  assert.deepEqual(await createYoutrack({ bin: 'youtrack', run }).assist('work', 'Stage: "x" --y'), { ok: true, data: { styleRanges: [] } })
  assert.deepEqual(run.calls[0].args, [
    '--server', 'work', 'raw', '/api/search/assist', '--method', 'POST', '--body', '{"query":"Stage: \\"x\\" --y","caret":14}',
    '--fields', 'styleRanges(start,length,style),suggestions(option,description,suffix)', '--json', '--quiet'
  ])
})
