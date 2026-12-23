import { Box, Button, EmptyState, Field, IconButton, Input, Row, Select, Skeleton, Stack, Text, Tree, read, set } from 'orca'
import {
  appliedSearch, childErrors, children, chooseProject, expanded, favorites, loadArticles, loadRoots, openArticle, project, projects, projectsError,
  results, resultsCut, resultsError, resultsStatus, roots, rootsCut, rootsError, rootsStatus, runSearch, searchText, searching, syncArticles,
  toggleArticle, toggleFavorites
} from '../articleState'
import { server } from '../state'
import { tr } from '../../worker/i18n/index.mjs'
import type { ArticleNode } from '../protocol'

/** Orca draws at most 2000 tree items; deeper branches stop there. */
const MAX_TREE_ITEMS = 2000
const CUT = 'Not all articles are shown. Search to narrow them down.'

type Item = { key: string; label: string; description: string; hasChildren?: boolean; children?: Item[] }

/** Tree items: an open article with loaded children holds them, others only say they have some. */
function treeItems(nodes: readonly ArticleNode[]): Item[] {
  const open = new Set(read(expanded))
  const loaded = read(children)
  let room = MAX_TREE_ITEMS
  const build = (list: readonly ArticleNode[], depth: number): Item[] => {
    const out: Item[] = []
    for (const node of list) {
      if (room-- <= 0) break
      const item: Item = { key: node.id, label: node.summary || node.id, description: node.id }
      const kids = loaded[node.id]
      // Orca nests at most 16 levels.
      if (open.has(node.id) && kids && depth < 16) {
        if (kids.length > 0) item.children = build(kids, depth + 1)
      } else if (node.hasChildren && depth < 16) {
        item.hasChildren = true
      }
      out.push(item)
    }
    return out
  }
  return build(nodes, 1)
}

function Retry({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Stack gap="xs">
      <Text tone="danger">{message}</Text>
      <Row gap="xs">
        <Button variant="ghost" size="sm" onPress={onRetry}>
          {tr('Retry')}
        </Button>
      </Row>
    </Stack>
  )
}

function ArticleTree() {
  const status = read(rootsStatus)
  if (status === 'error') return <Retry message={read(rootsError)} onRetry={() => void loadRoots()} />
  if (status !== 'ok') return <Skeleton shape="text" lines={5} label={tr('Loading articles')} />
  if (read(roots).length === 0) return <EmptyState title={tr('No articles in this project')} />
  const failed = Object.entries(read(childErrors))
  return (
    <Stack gap="xs">
      {/* A new server or project is a new tree: Orca keeps what was open by item key otherwise. */}
      <Tree
        key={`${read(server)}|${read(project)}`}
        label={tr('Articles')}
        items={treeItems(read(roots))}
        expanded={read(expanded)}
        selected=""
        onToggle={({ key, expanded: open }: { key: string; expanded: boolean }) => toggleArticle(key, open)}
        onSelect={({ key }: { key: string }) => openArticle(key)}
      />
      {failed.length > 0 ? (
        <Text tone="danger" size="sm">
          {tr('Sub-articles of {id} could not be loaded: {error}', { id: failed[0][0], error: failed[0][1] })}
        </Text>
      ) : null}
      {read(rootsCut) ? (
        <Text muted size="sm">
          {tr(CUT)}
        </Text>
      ) : null}
    </Stack>
  )
}

function Results() {
  const status = read(resultsStatus)
  if (status === 'error') return <Retry message={read(resultsError)} onRetry={() => void runSearch(read(appliedSearch))} />
  if (status !== 'ok') return <Skeleton shape="text" lines={5} label={tr('Searching articles')} />
  const list = read(results)
  if (list.length === 0) return <EmptyState title={read(favorites) && !read(appliedSearch) ? tr('No favorite articles') : tr('No articles found')} />
  // Drawn like the tree, flat: the id under each title, and the parent after it when there is one.
  const items = list.map((node) => ({
    key: node.id,
    label: node.summary || node.id,
    description: node.parent ? `${node.id} · ${node.parent.summary || node.parent.id}` : node.id
  }))
  return (
    <Stack gap="xs">
      <Tree label={tr('Articles found')} items={items} selected="" onSelect={({ key }: { key: string }) => openArticle(key)} />
      {read(resultsCut) ? (
        <Text muted size="sm">
          {tr(CUT)}
        </Text>
      ) : null}
    </Stack>
  )
}

export function ArticleList() {
  syncArticles()
  const list = read(projects)
  return (
    <Stack gap="sm">
      {read(projectsError) ? (
        <Retry message={read(projectsError)} onRetry={() => void loadArticles()} />
      ) : (
        <Select
          label={tr('Project')}
          value={read(project) ?? undefined}
          options={list.map((p) => ({ value: p.shortName, label: p.name && p.name !== p.shortName ? `${p.name} (${p.shortName})` : p.shortName }))}
          onChange={(value) => void chooseProject(value)}
        />
      )}
      {/*
        One label (the Field's) above one line: the search field takes the whole width, and the star next
        to it is an IconButton of size md, drawn 36 px high like the Input.
      */}
      <Field label={tr('Search articles')}>
        <Box direction="row" gap="xs" align="center">
          <Box grow>
            <Input
              type="search"
              label={tr('Search articles')}
              labelHidden
              placeholder={tr('Search articles')}
              value={read(searchText)}
              onChange={(value) => {
                set(searchText, value)
                // The native clear sends '' without Enter: back to the tree.
                if (value === '' && read(appliedSearch)) void runSearch('')
              }}
              onSubmit={(value) => void runSearch(value)}
            />
          </Box>
          <IconButton
            icon="star"
            label={tr('Favorite articles')}
            size="md"
            variant={read(favorites) ? 'solid' : 'outline'}
            tone={read(favorites) ? 'accent' : undefined}
            onPress={toggleFavorites}
          />
        </Box>
      </Field>
      {read(project) ? searching() ? <Results /> : <ArticleTree /> : read(projectsError) ? null : list.length === 0 && read(rootsStatus) === 'ok' ? <EmptyState title={tr('No projects')} /> : <Skeleton shape="text" lines={5} label={tr('Loading articles')} />}
    </Stack>
  )
}
