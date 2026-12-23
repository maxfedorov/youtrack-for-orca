// Drives the issue list of the panel under test the way a person does.

const KEY = 'issue:'
const item = (id: string) => ({ type: 'ListItem', testId: `${KEY}${id}` })

/** The list itself; null while another screen, an error or an empty result is shown. */
export const listOf = (view: any) => view.find({ type: 'List', label: 'Issues' })

/** The ids of the issues listed, in order. */
export const rowsOf = (view: any): string[] =>
  view.findAll({ type: 'ListItem' }).map((node: any) => String(node.key)).filter((key: string) => key.startsWith(KEY)).map((key: string) => key.slice(KEY.length))

export const rowOf = (view: any, id: string) => view.find(item(id))
export const isSelected = (view: any, id: string) => Boolean(rowOf(view, id)?.props.current)

/** Selects an issue: its actions appear under it. */
export async function selectIssue(view: any, id: string): Promise<void> {
  if (!isSelected(view, id)) await view.press(item(id))
}

/** Opens an issue's details: the press that selects it, and another one. */
export async function openIssue(view: any, id: string): Promise<void> {
  await selectIssue(view, id)
  await view.press(item(id))
}

export const canLoadMore = (view: any) => Boolean(view.find({ role: 'button', text: 'Load more' }))
export const loadMore = (view: any) => view.press({ role: 'button', text: 'Load more' })
