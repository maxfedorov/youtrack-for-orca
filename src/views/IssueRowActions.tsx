import { Button, IconButton, Row, Stack, Text, read, set, shell } from 'orca'
import { call, here, notice, panelError, view } from '../state'
import { loadLinks } from '../listState'
import { CommandBar } from './CommandBar'
import { tr } from '../../worker/i18n/index.mjs'
import type { IssueRow } from '../protocol'

export const openDetail = (id: string) => set(view, { kind: 'detail', issueId: id })

/** An issue linked from the open one: Back returns to the issue it was opened from. */
export const openLinked = (id: string) => set(view, { kind: 'detail', issueId: id, back: here() })

/** Start for an issue; from an issue's detail, Back returns to that detail. */
export const start = (id: string) =>
  set(view, read(view).kind === 'detail' ? { kind: 'start', issueId: id, back: here() } : { kind: 'start', issueId: id })

/** Opens a link in the browser; a failure is shown in the panel's error callout. */
export async function openInBrowser(url: string): Promise<void> {
  try {
    await shell.openExternal(url)
  } catch {
    set(panelError, tr('Could not open the browser. Try again.'))
  }
}

/** Opens a linked workspace; one that is gone is forgotten by the worker, and the issue offers Start again. */
export async function openWorkspace(workspaceId: string): Promise<void> {
  const answer = await call('yt.workspace.open', { workspaceId })
  if (answer.ok) return
  if (answer.code === 'NOT_FOUND') {
    set(notice, answer.message)
    await loadLinks()
  } else {
    set(panelError, answer.message)
  }
}

/** Actions of the selected row (table cells cannot hold buttons). */
export function IssueRowActions({ issue, workspaceId }: { issue: IssueRow; workspaceId?: string }) {
  return (
    <Stack gap="xs">
      <Text weight="medium">{issue.id}</Text>
      <Row gap="xs" align="center" wrap>
        {workspaceId ? (
          <Button variant="solid" tone="accent" size="sm" onPress={() => void openWorkspace(workspaceId)}>
            {tr('Open →')}
          </Button>
        ) : (
          <Button variant="outline" size="sm" onPress={() => start(issue.id)}>
            {tr('Start →')}
          </Button>
        )}
        {workspaceId ? (
          <Button variant="outline" size="sm" onPress={() => start(issue.id)}>
            {tr('Start new workspace')}
          </Button>
        ) : null}
        <IconButton icon="file-text" label={tr('Open issue details')} variant="outline" onPress={() => openDetail(issue.id)} />
        <IconButton icon="open-external" label={tr('Open in browser')} variant="outline" onPress={() => void openInBrowser(issue.url)} />
      </Row>
      <CommandBar id={issue.id} />
    </Stack>
  )
}
