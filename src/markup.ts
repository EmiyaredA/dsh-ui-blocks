import { parseFragment, serialize } from 'parse5'
import type { DefaultTreeAdapterMap } from 'parse5'
import type { Field } from './types.ts'

const tags = new Set(
  'div section article main aside header footer h1 h2 h3 h4 p strong b i em small span code pre sub sup ul ol li br hr figure figcaption fieldset legend label input select option textarea table tbody thead tr td th output meter progress details summary img video audio'.split(
    ' ',
  ),
)
const attrs = new Set(
  'data-field data-text data-media data-visible title aria-label class role type placeholder rows cols value min max step maxlength disabled readonly required multiple selected checked alt controls open colspan rowspan'.split(
    ' ',
  ),
)
const props =
  /^(?:color|background-color|opacity|display|text-align|font-(?:weight|style|size|family)|line-height|letter-spacing|white-space|padding(?:-(?:top|right|bottom|left))?|margin(?:-(?:top|right|bottom|left))?|border(?:-(?:radius|color|width|style))?|gap|grid-template-columns|flex(?:-direction|-wrap)?|justify-content|align-items|width|height|max-width|min-height|aspect-ratio|object-fit)$/
function style(value: string) {
  return value
    .split(';')
    .map((pair) => {
      const [name, ...rest] = pair.split(':')
      const v = rest.join(':').trim()
      if (!name.trim() && !v) return ''
      if (
        !props.test(name.trim()) ||
        v.length > 180 ||
        !/^[\w\s%.,#()\-+/]+$/.test(v) ||
        /url|image-set|expression|import|javascript|var\(/i.test(v)
      )
        throw new Error('Unsupported style in HTML. Use simple inline layout and color properties.')
      return name.trim() + ':' + v
    })
    .filter(Boolean)
    .join(';')
}
/** Compile a restricted, declarative HTML dialect. The frame only runs our fixed bridge. */
export function sanitize(html: string, fields: Field[] = []) {
  const tree = parseFragment(html)
  const names = new Map(fields.map((f) => [f.id, f]))
  const found = new Set<string>()
  let count = 0
  function visit(node: DefaultTreeAdapterMap['node'], depth: number) {
    if (depth > 24 || ++count > 600) throw new Error('HTML exceeds its node or depth limit')
    if (node.nodeName === '#text') return
    if (
      !('tagName' in node) ||
      !tags.has(node.tagName) ||
      node.namespaceURI !== 'http://www.w3.org/1999/xhtml'
    )
      throw new Error('Unsupported HTML element: ' + node.nodeName)
    for (const a of node.attrs) {
      if (a.name === 'style') a.value = style(a.value)
      else if (!attrs.has(a.name) || a.namespace) throw new Error('Unsupported HTML attribute: ' + a.name)
    }
    const attr = (k: string) => node.attrs.find((a) => a.name === k)?.value
    const key = attr('data-field')
    const tag = node.tagName
    if (['input', 'select', 'textarea'].includes(tag)) {
      const input = attr('type') || 'text'
      if (tag === 'input' && !['text', 'number', 'range', 'checkbox', 'date', 'password'].includes(input))
        throw new Error('Use the outer files block for media')
      if (!key || !names.has(key) || found.has(key))
        throw new Error('Each HTML control requires one matching data-field')
      const f = names.get(key)!
      const type =
        tag === 'select'
          ? attr('multiple') !== undefined
            ? 'multiselect'
            : 'select'
          : tag === 'textarea'
            ? 'textarea'
            : input === 'text'
              ? 'input'
              : input === 'range'
                ? 'slider'
                : input
      if (f.type !== type) throw new Error('HTML field type mismatch: ' + key)
      if (f.type === 'password' && attr('value') !== undefined)
        throw new Error('Private fields cannot have initial data')
      found.add(key)
    } else if (key) throw new Error('data-field must be on a control')
    for (const name of ['data-visible', 'data-text']) {
      const ref = attr(name)
      if (ref === undefined) continue
      const target = names.get(ref)
      if (!target && !/^data\.[A-Za-z][\w-]{0,63}$/.test(ref)) throw new Error('Unknown HTML binding: ' + ref)
      if (target?.type === 'password' || target?.sensitive) throw new Error('Private fields cannot be copied')
      if (name === 'data-text' && ['input', 'select', 'textarea', 'audio', 'video', 'img'].includes(tag))
        throw new Error('Use a text element for data-text')
    }
    if (['video', 'audio', 'img'].includes(tag) && !attr('data-media'))
      throw new Error('Use data-media="blockId/assetId"')
    if (attr('data-media') && !['img', 'audio', 'video'].includes(tag))
      throw new Error('Only media tags can bind an asset')
    for (const child of node.childNodes) visit(child, depth + 1)
  }
  for (const node of tree.childNodes) visit(node, 0)
  if (found.size !== fields.length) throw new Error('Missing HTML field binding')
  return serialize(tree)
}
