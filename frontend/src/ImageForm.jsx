import { useMemo, useState } from 'react'
import { Button, FileInput, MultiSelect, Stack, TagsInput, Text, TextInput, Textarea } from '@mantine/core'
import { DateInput } from '@mantine/dates'
import { mutate as refresh } from 'swr'
import { allTags, api } from './api'

// Upload a new drawing (no `image`) or edit an existing one.
export default function ImageForm({ image, images, onDone }) {
  const [v, setV] = useState({
    title: image?.title ?? '',
    date: image?.date ?? new Date().toLocaleDateString('sv'), // local YYYY-MM-DD
    description: image?.description ?? '',
    parents: (image?.parents ?? []).map(String),
    links: (image?.links ?? []).map(String),
    tags: image?.tags ?? [],
    branch: image?.branch ?? '',
  })
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const preview = useMemo(() => file && URL.createObjectURL(file), [file])
  const set = (k) => (e) => setV({ ...v, [k]: e?.currentTarget ? e.currentTarget.value : e })

  const others = (images || []).filter((i) => i.id !== image?.id).map((i) => ({ value: String(i.id), label: `${i.date} · ${i.title}` }))

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setErr('')
    try {
      const data = { ...v, parents: v.parents.map(Number), links: v.links.map(Number) }
      let res
      if (image) res = await api(`/images/${image.id}`, 'PATCH', data)
      else {
        const f = new FormData()
        f.append('file', file)
        for (const k in data) f.append(k, Array.isArray(data[k]) ? JSON.stringify(data[k]) : data[k])
        res = await api('/images', 'POST', f)
      }
      await refresh('/images')
      onDone(res.id)
    } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }

  return (
    <form onSubmit={submit}>
      <Stack>
        {!image && <FileInput label="Drawing" placeholder="Take a photo or pick a file" accept="image/*" value={file} onChange={setFile} required clearable />}
        {preview && <img src={preview} alt="" className="preview" />}
        <TextInput label="Title" placeholder={v.date} value={v.title} onChange={set('title')} />
        <DateInput label="Date" placeholder="YYYY-MM-DD" valueFormat="YYYY-MM-DD" value={v.date || null} onChange={(d) => set('date')(d ?? '')} required />
        <Textarea label="Description" description="Markdown works: **bold**, [link text](https://…)" autosize minRows={3}
          value={v.description} onChange={set('description')} />
        <TagsInput label="Tags" description="Pick one or type a new one and press Enter" clearable maxLength={40}
          value={v.tags} onChange={set('tags')} data={allTags(images)} />
        <MultiSelect label="Comes after (for the graph)" searchable clearable value={v.parents} onChange={set('parents')} data={others} />
        <MultiSelect label="Associated with" description="Related drawings, in no particular order" searchable clearable
          value={v.links} onChange={set('links')} data={others} />
        <TextInput label="Branch label" description="Names the branch of the graph that starts at this drawing" maxLength={60}
          value={v.branch} onChange={set('branch')} />
        {err && <Text c="red" size="sm">{err}</Text>}
        <Button type="submit" loading={busy}>{image ? 'Save' : 'Upload'}</Button>
      </Stack>
    </form>
  )
}
