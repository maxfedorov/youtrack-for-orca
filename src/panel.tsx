import { Button, Callout, env as orca, plugin, read, set, Stack, Tab, Tabs, Text, type PanelContext } from 'orca'
import { env, loadEnv, notice, panelError, section, view } from './state'
import { loadCurrent, loadLinks } from './listState'
import { postedUrl } from './shapes'
import { Header } from './views/Header'
import { IssueDetail } from './views/IssueDetail'
import { IssueList } from './views/IssueList'
import { StartView } from './views/StartView'
import { Settings } from './views/Settings'
import { CreateIssue } from './views/CreateIssue'
import { ArticleList } from './views/ArticleList'
import { ArticleDetail, loadAgents } from './views/ArticleDetail'
import { onAdded, authUrl, AddServer, Setup } from './views/Setup'
import { loadCliUpdate, onUpgraded } from './views/CliUpdate'
import { setLocale, tr } from '../worker/i18n/index.mjs'

/** Runs once before the first render. */
export function setup(ctx: PanelContext): void {
  setLocale(orca.locale)
  ctx.subscriptions.push(
    plugin.on('yt.servers.authUrl', (payload) => {
      const url = postedUrl(payload)
      if (url) set(authUrl, url)
    }),
    plugin.on('yt.servers.added', (result) => onAdded(result)),
    plugin.on('yt.cli.upgraded', (result) => onUpgraded(result)),
    plugin.on('yt.agentFinished', () => void loadLinks()),
    plugin.on('yt.linksChanged', () => void loadLinks()),
    plugin.on('yt.currentChanged', () => void Promise.all([loadCurrent(), loadLinks(), read(view).kind === 'article' ? loadAgents() : null]))
  )
  visible = ctx.visible
  void loadEnv().then(loadCliUpdate)
}

/** Whether the person can see the panel; a workspace may have been removed while it was hidden. */
let visible: PanelContext['visible'] | null = null
let wasVisible = true

/** Called while rendering: loads the links again when the panel is shown again. */
function syncVisible(): void {
  const now = visible ? read(visible) : true
  if (now && !wasVisible && read(view).kind !== 'setup') queueMicrotask(() => void loadLinks())
  wasVisible = now
}

/** The screen for the current view. */
function Screen() {
  const current = read(view)
  switch (current.kind) {
    case 'setup':
      return <Setup />
    case 'add':
      return <AddServer />
    case 'list':
      return read(section) === 'articles' ? <ArticleList /> : <IssueList />
    case 'detail':
      return <IssueDetail id={current.issueId ?? ''} />
    case 'start':
      return <StartView id={current.issueId ?? ''} />
    case 'settings':
      return <Settings />
    case 'create':
      return <CreateIssue />
    case 'article':
      return <ArticleDetail id={current.articleId ?? ''} />
  }
}

export default function Panel() {
  syncVisible()
  const error = read(panelError)
  return (
    <Stack gap="sm">
      {read(view).kind === 'setup' ? null : <Header />}
      {error ? (
        <Callout tone="danger">
          <Stack gap="xs">
            <Text>{error}</Text>
            {read(env) ? null : (
              <Button variant="ghost" onPress={() => void loadEnv()}>
                {tr('Retry')}
              </Button>
            )}
          </Stack>
        </Callout>
      ) : null}
      {read(notice) ? (
        <Callout tone="warning">
          <Stack gap="xs">
            <Text>{read(notice) ?? ''}</Text>
            <Button variant="ghost" onPress={() => set(notice, null)}>
              {tr('Dismiss')}
            </Button>
          </Stack>
        </Callout>
      ) : null}
      {read(view).kind === 'list' ? (
        <Tabs label={tr('Section')} value={read(section)} onChange={(value) => set(section, value === 'articles' ? 'articles' : 'issues')}>
          <Tab value="issues" label={tr('Issues')} />
          <Tab value="articles" label={tr('Articles')} />
        </Tabs>
      ) : null}
      <Screen />
    </Stack>
  )
}
