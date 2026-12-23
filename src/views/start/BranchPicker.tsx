import { Stack, Text, read } from 'orca'
import { baseBranch, chooseRef, PROJECT_DEFAULT, filter, refs, refsError, refsFor, repoOf, prep, repoId, setFilter } from '../../startState'
import { Combobox } from '../Combobox'
import { tr } from '../../../worker/i18n/index.mjs'

const MAX_OPTIONS = 200

export function BranchPicker({ enabled }: { enabled: boolean }) {
  const p = read(prep)
  const chosen = read(baseBranch)
  const ref = repoOf(p?.repos ?? [], read(repoId))?.worktreeBaseRef
  const first = { value: PROJECT_DEFAULT, label: ref ? tr('Project default ({ref})', { ref }) : tr('Project default'), pinned: true }
  // The current choice stays in the list even when a newer filter no longer finds it.
  const names = [...(chosen ? [chosen] : []), ...read(refs).filter((item) => item !== chosen)]
  const options = [first, ...names.map((item) => ({ value: item, label: item }))]
  return (
    <Stack gap="xs">
      <Combobox
        label={tr('Create from')}
        value={chosen || PROJECT_DEFAULT}
        options={options}
        limit={MAX_OPTIONS}
        disabled={!enabled}
        query={read(filter)}
        pending={read(refsFor) !== read(filter)}
        onQuery={setFilter}
        onChange={(value) => chooseRef(value === PROJECT_DEFAULT ? '' : value)}
      />
      {read(refsError) ? (
        <Text muted size="sm">
          {tr('Branches could not be loaded, so only the project default is offered. {error}', { error: read(refsError) })}
        </Text>
      ) : null}
    </Stack>
  )
}
