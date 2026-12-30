import { Badge, Button, Chip, Group } from '@mantine/core'

// The tags of one drawing.
export const Tags = ({ tags }) => !!tags?.length && (
  <Group gap={4} mt={6}>
    {tags.map((t) => <Badge key={t} size="sm" variant="light" tt="none">{t}</Badge>)}
  </Group>
)

// Bar above the feed and the graph: pick the tags to filter by.
export const TagFilter = ({ tags, value, onChange }) => !!tags.length && (
  <div className="tagbar" role="group" aria-label="Filter by tags">
    <Chip.Group multiple value={value} onChange={onChange}>
      {tags.map((t) => <Chip key={t} value={t} size="xs">{t}</Chip>)}
    </Chip.Group>
    {value.length > 0 && <Button size="compact-xs" variant="subtle" color="gray" onClick={() => onChange([])}>Clear</Button>}
  </div>
)
