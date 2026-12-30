import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Autocomplete, Button, Center, Group, Text } from '@mantine/core'
import { mutate as refresh } from 'swr'
import { allTags, api, img } from './api'

const W = 150, H = 160, PAD = 40
const DAY = 200, LANE = 190 // px per day (down), px per branch (across)

const day = (d) => (d ? Date.parse(d + 'T00:00:00Z') / 864e5 : NaN)

// The drawings left by the tag filter, each linked to its nearest ancestors that are also left,
// so a line of work stays connected when drawings in the middle of it are hidden.
function bridge(images, shown) {
  const by = new Map(images.map((i) => [i.id, i])), keep = new Set(shown.map((i) => i.id))
  const near = (i, seen) => i.parents.flatMap((p) => {
    if (seen.has(p) || !by.has(p)) return []
    seen.add(p)
    return keep.has(p) ? [p] : near(by.get(p), seen)
  })
  return shown.map((i) => ({ ...i, parents: near(i, new Set([i.id])), direct: i.parents }))
}

// Timeline tree: y = the drawing's date (top → bottom), x = its branch. A drawing's longest child continues in the
// same column, other children start a new column to the right, so the longest run of work is a straight line on the left.
// Lines only run through the gaps between days and down empty columns, never through a drawing.
function treeLayout(all, shown, admin) {
  const linked = new Set(all.flatMap((i) => (i.parents.length || i.links?.length ? [i.id, ...i.parents] : [])))
  const images = bridge(all, shown)
  const by = new Map(images.map((i) => [i.id, i]))
  const kids = new Map(), parent = new Map()
  images.forEach((i) => {
    const p = i.parents.filter((x) => by.has(x)).sort((a, b) => day(by.get(a).date) - day(by.get(b).date))[0]
    if (p == null) return
    parent.set(i.id, p)
    kids.set(p, [...(kids.get(p) || []), i.id])
  })
  const depth = new Map()
  const deep = (id) => depth.get(id) ?? (depth.set(id, 0), depth.set(id, 1 + Math.max(0, ...(kids.get(id) || []).map(deep))), depth.get(id))
  const days = images.map((i) => day(i.date)).filter(Number.isFinite)
  const t0 = days.length ? Math.min(...days) : 0
  const pos = new Map(), laneEnd = []
  let lanes = 0
  const place = (id, lane, minY) => {
    const d = day(by.get(id).date)
    const y = Math.max(Number.isFinite(d) ? (d - t0) * DAY : minY, minY, (laneEnd[lane] ?? -Infinity) + DAY)
    laneEnd[lane] = y
    pos.set(id, { x: PAD + lane * LANE, y: PAD + y })
    const ch = (kids.get(id) || []).sort((a, b) => deep(b) - deep(a) || day(by.get(a).date) - day(by.get(b).date))
    ch.forEach((c, n) => place(c, n === 0 ? lane : lanes++, y + DAY))
  }
  // trees first; drawings with no links at all only show for the admin, in columns on the right
  images.filter((i) => !parent.has(i.id) && (admin || linked.has(i.id)))
    .sort((a, b) => !kids.has(a.id) - !kids.has(b.id) || deep(b.id) - deep(a.id) || day(a.date) - day(b.date))
    .forEach((r) => place(r.id, lanes++, 0))

  const nodes = images.filter((i) => pos.has(i.id)).map((i) => ({ i, ...pos.get(i.id), tip: parent.has(i.id) && !kids.has(i.id) }))
  const edges = images.flatMap((i) => i.parents.filter((p) => pos.has(p) && pos.has(i.id)).map((p) => {
    const a = pos.get(p), b = pos.get(i.id), sx = a.x + W / 2, sy = a.y + H, tx = b.x + W / 2
    return { p, c: i.id, direct: i.direct.includes(p), d: sx === tx ? `M${sx} ${sy}V${b.y}` : `M${sx} ${sy}V${sy + 20}H${tx}V${b.y}` }
  }))
  // associated drawings: a curve from side to side, bowing into the gap on the right when both are in the same column
  const links = images.flatMap((i) => (i.links || []).filter((o) => i.id < o && pos.has(i.id) && pos.has(o)).map((o) => {
    const [a, b] = [pos.get(i.id), pos.get(o)].sort((p, r) => p.x - r.x)
    const x = a.x + W, y = a.y + H / 2, y2 = b.y + H / 2, c = Math.max(30, (b.x - x) / 2)
    return { a: i.id, b: o, d: a.x === b.x ? `M${x} ${y}C${x + 36} ${y} ${x + 36} ${y2} ${x} ${y2}` : `M${x} ${y}C${x + c} ${y} ${b.x - c} ${y2} ${b.x} ${y2}` }
  }))
  const height = Math.max(0, ...nodes.map((n) => n.y)) + H + PAD
  return { nodes, edges, links, width: PAD * 2 + Math.max(0, lanes - 1) * LANE + W, height }
}

// A plain scrolling page: native scroll bar, wheel, touch and keys (↑/↓, PageUp/PageDown, Home/End).
export default function Graph({ me, images, shown }) {
  const admin = !!me.is_admin
  const box = useRef(null)
  const [zoom, setZoom] = useState(null) // null until first fitted to the screen width
  const [mode, setMode] = useState(null) // what clicking a drawing does: null (open it), 'connect', 'link' or 'tag'
  const [from, setFrom] = useState(null)
  const [tag, setTag] = useState('')
  const [busy, setBusy] = useState(false)
  const tagInput = useRef(null)
  const g = useMemo(() => images && treeLayout(images, shown, admin), [images, shown, admin])
  const save = (p) => p.then(() => refresh('/images'))

  const fit = (all) => {
    const el = box.current
    if (el && g) setZoom(Math.min(1, (el.clientWidth - 16) / g.width, all ? el.clientHeight / g.height : 1))
  }
  useLayoutEffect(() => { if (g && zoom == null) fit(false) }, [g, zoom])
  useEffect(() => { // so the keys scroll right away
    if (document.activeElement !== tagInput.current || !tagInput.current) box.current?.focus({ preventScroll: true })
  }, [g])
  const scroll = (top) => box.current?.scrollTo({ top, behavior: 'smooth' })

  const rename = (i) => {
    const name = prompt('Branch label (starts at this drawing; empty removes it)', i.branch || '')
    if (name != null && name.trim() !== (i.branch || '')) save(api(`/images/${i.id}/branch`, 'PUT', { name }))
  }
  const switchMode = (m) => { setMode(mode === m ? null : m); setFrom(null) }
  // connect mode: click the earlier drawing, then the one that comes after it; link mode: click any two
  const pick = (id) => {
    if (from == null) return setFrom(id)
    if (from !== id) save(mode === 'link' ? api('/links', 'POST', { a: from, b: id }) : api('/edges', 'POST', { parent: from, child: id }))
    setFrom(null)
  }
  // tag mode: click drawings to add the chosen tag, or to remove it where it's already there
  const name = tag.trim().replace(/\s+/g, ' ')
  const same = (t) => t.toLowerCase() === name.toLowerCase()
  const toggleTag = async (id) => {
    if (!name) return tagInput.current?.focus()
    if (busy) return
    const { title, description, date, parents, tags = [] } = images.find((i) => i.id === id) // not the node: its parents may be bridged
    setBusy(true)
    try {
      await save(api(`/images/${id}`, 'PATCH', { title, description: description || '', date, parents,
        tags: tags.some(same) ? tags.filter((t) => !same(t)) : [...tags, name] }))
    } catch (e) { alert(`Couldn't save the tag: ${e.message}`) } finally { setBusy(false) }
  }
  const click = mode === 'tag' ? toggleTag : mode ? pick : null
  const unlink = (e) => confirm('Remove this connection?') && save(api(`/edges/${e.p}/${e.c}`, 'DELETE'))
  const unassociate = (l) => confirm('Remove this association?') && save(api(`/links/${l.a}/${l.b}`, 'DELETE'))

  if (!g) return null
  if (!g.nodes.length) return <Center h="60dvh"><Text c="dimmed">Nothing to show here.</Text></Center>
  return (
    <div className="graph">
      <div ref={box} className="gscroll" tabIndex={-1}>
        <div className="gcanvas" style={{ width: g.width, height: g.height, zoom: zoom ?? 1 }}>
          <svg width={g.width} height={g.height}>
            <defs>
              <marker id="garrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0 0L10 5L0 10z" fill="currentColor" />
              </marker>
            </defs>
            {g.edges.map((e) => ({ ...e, edit: admin && !click && e.direct })).map((e) => (
              <g key={`${e.p}-${e.c}`} className={e.edit ? 'gedit' : ''} onClick={e.edit ? () => unlink(e) : undefined}>
                <path d={e.d} className={'gedge' + (e.direct ? '' : ' skip')} markerEnd="url(#garrow)" />
                {e.edit && <path d={e.d} className="ghit"><title>Remove connection</title></path>}
              </g>
            ))}
            {g.links.map((l) => (
              <g key={`${l.a}~${l.b}`} className={admin && !click ? 'gedit' : ''} onClick={admin && !click ? () => unassociate(l) : undefined}>
                <path d={l.d} className="gedge assoc" />
                {admin && !click && <path d={l.d} className="ghit"><title>Remove association</title></path>}
              </g>
            ))}
          </svg>
          {g.nodes.map(({ i, x, y, tip }) => (
            <Link key={i.id} to={`/i/${i.id}`} style={{ left: x, top: y }}
              className={'gnode' + (tip ? ' tip' : '') + (from === i.id ? ' from' : '') + (mode === 'tag' && i.tags?.some(same) ? ' tagged' : '')}
              onClick={click ? (e) => { e.preventDefault(); click(i.id) } : undefined}
              onContextMenu={admin ? (e) => { e.preventDefault(); rename(i) } : undefined}>
              <img src={img(i.thumb)} alt="" loading="lazy" draggable={false} />
              {i.branch && <span className="gbranch">{i.branch}</span>}
              <span className="gtitle">{i.title}</span>
            </Link>
          ))}
        </div>
      </div>
      <Group className="gtools" gap="xs">
        <Button size="xs" variant="default" onClick={() => scroll(0)}>↑ Start</Button>
        <Button size="xs" variant="default" onClick={() => scroll(box.current.scrollHeight)}>↓ End</Button>
        <Button size="xs" variant="default" onClick={() => fit(true)}>Fit all</Button>
        <Button size="xs" variant="default" onClick={() => fit(false)}>Fit width</Button>
        {mode === 'tag' && <Autocomplete ref={tagInput} size="xs" aria-label="Tag to add" placeholder="Pick or type a tag" maxLength={40} autoFocus
          value={tag} onChange={setTag} data={allTags(images)} />}
        {admin && <Button size="xs" variant={mode === 'tag' ? 'filled' : 'default'} onClick={() => switchMode('tag')}
          title="Choose a tag, then click drawings to add or remove it.">
          {mode === 'tag' ? 'Done' : 'Tag'}
        </Button>}
        {admin && <Button size="xs" variant={mode === 'connect' ? 'filled' : 'default'} onClick={() => switchMode('connect')}
          title="Click a drawing, then the one that comes after it. Right-click a drawing to label its branch.">
          {mode === 'connect' ? (from == null ? 'Pick first…' : 'Pick next…') : 'Comes after'}
        </Button>}
        {admin && <Button size="xs" variant={mode === 'link' ? 'filled' : 'default'} onClick={() => switchMode('link')}
          title="Click two related drawings to link them, in any order.">
          {mode === 'link' ? (from == null ? 'Pick one…' : 'Pick other…') : 'Associate'}
        </Button>}
      </Group>
    </div>
  )
}
