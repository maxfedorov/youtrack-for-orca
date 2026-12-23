import {
  Badge, Button, Callout, Heading, IconButton, List, ListItem, Markdown, Row, Separator, Skeleton, Stack, Text, atom, read, set
} from 'orca'
import { links, loadLinks } from '../listState'
import { call, goBack, refreshTick, server, view } from '../state'
import { openInBrowser, openLinked, openWorkspace, start } from './IssueRowActions'
import { CommandBar, onCommandApplied } from './CommandBar'
import { CommentBox } from './CommentBox'
import { IssueRelations } from './IssueRelations'
import { IssueTags } from './IssueTags'
import { FieldList, resetFieldEditor } from './FieldEditor'
import { IssueEditForm, editing, startEdit, stopEdit } from './IssueEdit'
import { openArticle } from '../articleState'
import { locale, tr } from '../../worker/i18n/index.mjs'
import type { IssueComments, IssueDetail as Detail } from '../protocol'

type Status = 'idle' | 'loading' | 'ok' | 'error'

const detail = atom<Detail | null>(null)
const status = atom<Status>('idle')
const failure = atom('')
/** The loaded issue is too large to draw; its link is offered instead. */
const tooLarge = atom<string | null>(null)

/** Orca refuses a render above about 512 KiB and draws Markdown above 64 KiB as a placeholder. */
const MAX_DRAWN = 450_000
const MAX_MARKDOWN = 60 * 1024
const drawable = (issue: Detail) =>
  JSON.stringify(issue).length <= MAX_DRAWN &&
  issue.descriptionMd.length <= MAX_MARKDOWN &&
  issue.comments.every((comment) => comment.textMd.length <= MAX_MARKDOWN)
/** The server and issue (`alias|id`) the atoms above belong to; null when nothing is loaded. */
const loadedFor = atom<string | null>(null)

let seq = 0
let seenTick = 0
/** Comments are being loaded again after they failed. */
const commentsBusy = atom(false)

/** The comments merged into the loaded issue; the oldest are left out until it can be drawn. */
function withComments(issue: Detail, loaded: IssueComments): Detail {
  const { commentsError: _dropped, ...rest } = issue
  let comments = loaded.comments
  let omitted = loaded.commentsOmitted ?? 0
  let next: Detail = { ...rest, comments }
  while (!drawable(next) && comments.length > 0) {
    comments = comments.slice(1)
    omitted++
    next = { ...rest, comments }
  }
  if (omitted > 0) next.commentsOmitted = omitted
  else delete next.commentsOmitted
  if (loaded.truncated || omitted > 0) next.truncated = true
  return next
}

/** Loads only the comments of the shown issue again; the rest of the card stays as it is. */
async function reloadComments(id: string): Promise<void> {
  const current = read(server)
  if (!current || read(commentsBusy)) return
  const mine = seq
  set(commentsBusy, true)
  const answer = await call('yt.issue.comments', { server: current, id })
  set(commentsBusy, false)
  const issue = read(detail)
  if (mine !== seq || !issue || issue.id !== id) return
  set(detail, answer.ok ? withComments(issue, answer.data) : { ...issue, commentsError: answer.message })
}

async function load(id: string): Promise<void> {
  const current = read(server)
  if (!current) return
  const mine = ++seq
  seenTick = read(refreshTick)
  set(loadedFor, `${current}|${id}`)
  set(status, 'loading')
  const answer = await call('yt.issue.get', { server: current, id })
  if (mine !== seq) return
  if (answer.ok && !drawable(answer.data)) {
    set(tooLarge, answer.data.url)
    set(failure, tr('This issue is too large to show here. Open it in the browser.'))
    set(status, 'error')
  } else if (answer.ok) {
    set(detail, answer.data)
    set(failure, '')
    set(tooLarge, null)
    set(status, 'ok')
  } else {
    set(tooLarge, null)
    set(failure, answer.message)
    set(status, 'error')
  }
}

let queued: string | null = null

// After a command on the open issue, show it as it is now.
onCommandApplied((id) => load(id))

/** Called while rendering (state cannot change there, so loading is queued): loads when the issue changed, and reloads when the header's refresh was pressed. */
function sync(id: string): void {
  const tick = read(refreshTick)
  const stale = read(loadedFor) !== `${read(server)}|${id}`
  if (!stale && tick === seenTick) return
  if (queued === id) return
  queued = id
  const refreshed = !stale
  queueMicrotask(() => {
    queued = null
    void load(id)
    if (refreshed) void loadLinks()
  })
}

/** Back to the screen the issue was opened from (another issue, or the list, whose rows, query and selection stay). */
function back(toList = false): void {
  seq++
  stopEdit()
  resetFieldEditor()
  set(loadedFor, null)
  set(detail, null)
  if (toList) set(view, { kind: 'list' })
  else goBack()
}

/** Back one screen; when that is not the list (an issue opened from links), also straight to the list. */
const BackButton = () => (
  <Row gap="xs" align="center">
    <Button variant="ghost" size="sm" onPress={() => back()}>
      {tr('← Back')}
    </Button>
    {read(view).back ? (
      <Button variant="ghost" size="sm" onPress={() => back(true)}>
        {tr('Issue list')}
      </Button>
    ) : null}
  </Row>
)

function OpenInBrowser({ url }: { url: string }) {
  return <IconButton icon="open-external" label={tr('Open in browser')} variant="ghost" onPress={() => void openInBrowser(url)} />
}

/**
 * A fixed date and time, such as "Nov 10, 2026, 14:05": shown once when the issue loads, rather than
 * a relative time that keeps changing on screen.
 */
export function when(at: number): string {
  try {
    return new Date(at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })
  } catch {
    return new Date(at).toISOString().slice(0, 16).replace('T', ' ')
  }
}

/** A date without the time, for a line of a list. */
export function day(at: number): string {
  try {
    return new Date(at).toLocaleDateString(locale(), { dateStyle: 'medium' })
  } catch {
    return new Date(at).toISOString().slice(0, 10)
  }
}

/** Comment keys, unique even when the CLI repeats or leaves out an id. */
function commentKeys(issue: Detail): string[] {
  const seen = new Set<string>()
  return issue.comments.map((comment, index) => {
    const key = comment.id && !seen.has(comment.id) ? comment.id : `${comment.id}#${index}`
    seen.add(key)
    return key
  })
}

/** Linked issues by how they relate; pressing one opens it, and Back returns here. */
function LinkedIssues({ issue }: { issue: Detail }) {
  if (issue.linksError) {
    return (
      <Text muted size="sm">
        {issue.linksError}
      </Text>
    )
  }
  const links = issue.links ?? []
  if (links.length === 0) return null
  return (
    <Stack gap="xs">
      <Separator />
      <Heading level={3}>{tr('Linked issues')}</Heading>
      {links.map((link, index) => (
        <Stack key={`${link.type}#${index}`} gap="none">
          <Text muted size="xs" weight="medium">
            {link.type}
          </Text>
          <List label={tr('Issues that {id} {type}', { id: issue.id, type: link.type })}>
            {link.issues.map((linked) => (
              <ListItem
                key={linked.id}
                title={`${linked.id} ${linked.summary}`}
                description={linked.resolved ? tr('Resolved') : undefined}
                icon={linked.resolved ? 'check' : undefined}
                onPress={() => openLinked(linked.id)}
              />
            ))}
          </List>
        </Stack>
      ))}
    </Stack>
  )
}

/** Knowledge base articles the issue mentions; pressing one opens it, and Back returns here. */
function MentionedArticles({ issue }: { issue: Detail }) {
  const articles = issue.articles ?? []
  if (articles.length === 0) return null
  return (
    <Stack gap="xs">
      <Separator />
      <Heading level={3}>{tr('Articles')}</Heading>
      <List label={tr('Articles {id} mentions', { id: issue.id })}>
        {articles.map((article) => (
          <ListItem key={`article:${article.id}`} title={article.summary || article.id} description={article.id} onPress={() => openArticle(article.id)} />
        ))}
      </List>
    </Stack>
  )
}

function Body({ issue }: { issue: Detail }) {
  const workspaceId = read(links)[issue.id]
  const keys = commentKeys(issue)
  return (
    <Stack gap="sm">
      <Row gap="xs" align="center" justify="between">
        <Row gap="xs" align="center">
          <Text weight="semibold">{issue.id}</Text>
          {issue.resolved ? <Badge tone="success">{tr('Resolved')}</Badge> : null}
        </Row>
        <Row gap="xs">
          <IconButton icon="edit" label={tr('Edit summary and description')} variant="ghost" disabled={editing(issue)} onPress={() => startEdit(issue)} />
          <OpenInBrowser url={issue.url} />
          {workspaceId ? (
            <Button variant="solid" tone="accent" size="sm" onPress={() => void openWorkspace(workspaceId)}>
              {tr('Open →')}
            </Button>
          ) : (
            <Button variant="outline" size="sm" onPress={() => start(issue.id)}>
              {tr('Start →')}
            </Button>
          )}
        </Row>
      </Row>
      {editing(issue) ? <IssueEditForm issue={issue} /> : <Heading level={1}>{issue.summary}</Heading>}
      {issue.reporter || issue.created > 0 ? (
        <Text muted size="sm">
          {[issue.reporter ? tr('Created by {name}', { name: issue.reporter.fullName || issue.reporter.login }) : tr('Created'), issue.created > 0 ? when(issue.created) : ''].filter(Boolean).join(' · ')}
        </Text>
      ) : null}
      <IssueTags issue={issue} />
      <IssueRelations issue={issue} />
      <CommandBar id={issue.id} />
      {issue.truncated || issue.commentsOmitted ? (
        <Callout tone="neutral">
          <Stack gap="xs">
            <Text>{tr('This issue is too long to show in full. Open it in the browser to see everything.')}</Text>
            <Button variant="outline" size="sm" onPress={() => void openInBrowser(issue.url)}>
              {tr('Open in browser')}
            </Button>
          </Stack>
        </Callout>
      ) : null}
      {issue.fields.length > 0 ? <FieldList issue={issue} /> : null}
      {editing(issue) ? null : issue.descriptionMd ? <Markdown content={issue.descriptionMd} /> : <Text muted>{tr('No description')}</Text>}
      <LinkedIssues issue={issue} />
      <MentionedArticles issue={issue} />
      <Separator />
      <Heading level={3}>{tr('Comments')}</Heading>
      {issue.commentsError ? (
        <Stack gap="xs">
          <Text muted>{issue.commentsError}</Text>
          <Row gap="xs">
            <Button variant="ghost" size="sm" disabled={read(commentsBusy)} onPress={() => void reloadComments(issue.id)}>
              {tr('Retry')}
            </Button>
          </Row>
        </Stack>
      ) : issue.comments.length === 0 ? (
        <Text muted>{tr('No comments')}</Text>
      ) : (
        issue.comments.map((comment, index) => (
          <Stack key={keys[index]} gap="xs">
            <Row gap="xs" align="center">
              <Text weight="medium">{comment.author.fullName || comment.author.login || tr('Unknown author')}</Text>
              {comment.created > 0 ? (
                <Text muted size="sm">
                  {when(comment.created)}
                </Text>
              ) : null}
            </Row>
            <Markdown content={comment.textMd} />
            {comment.truncated ? (
              <Text muted size="sm">
                {tr('This comment is cut short.')}
              </Text>
            ) : null}
          </Stack>
        ))
      )}
      <CommentBox id={issue.id} onPosted={reloadComments} />
    </Stack>
  )
}

export function IssueDetail({ id }: { id: string }) {
  sync(id)
  const state = read(loadedFor) === `${read(server)}|${id}` ? read(status) : 'loading'
  const issue = read(detail)
  return (
    <Stack gap="sm">
      <Row gap="xs" align="center">
        <BackButton />
      </Row>
      {state === 'error' ? (
        <Callout tone="danger">
          <Stack gap="xs">
            <Text>{read(failure)}</Text>
            {read(tooLarge) ? (
              <Button variant="outline" size="sm" onPress={() => void openInBrowser(read(tooLarge) ?? '')}>
                {tr('Open in browser')}
              </Button>
            ) : (
              <Button variant="ghost" onPress={() => void load(id)}>
                {tr('Retry')}
              </Button>
            )}
          </Stack>
        </Callout>
      ) : state === 'ok' && issue && issue.id === id ? (
        <Body issue={issue} />
      ) : (
        <Skeleton shape="text" lines={6} label={tr('Loading issue')} />
      )}
    </Stack>
  )
}
