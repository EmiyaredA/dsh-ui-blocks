import React, { useId } from 'react'
import type { Field, Block } from './types.ts'
import { isField, isMedia } from './types.ts'
import { bind, visible } from './model.ts'
import type { CardView } from './view-model.ts'
import { HtmlBlock } from './HtmlBlock.tsx'
import { MediaBlock } from './MediaBlock.tsx'

function Control({ field: f, view }: { field: Field; view: CardView }) {
  const { locked, ctl, card, values } = view
  const id = useId(),
    v = values[f.id]
  const update = (value: typeof v) => ctl.set(card, { [f.id]: value })
  const common = {
    id,
    disabled: locked,
    required: f.required,
    placeholder: f.placeholder,
    autoComplete: 'off',
  }
  const label = (
    <>
      {f.label}
      {f.required && <em> *</em>}
    </>
  )
  let control: React.ReactNode
  switch (f.type) {
    case 'checkbox':
      return (
        <label className="uib-check">
          <input type="checkbox" {...common} checked={!!v} onChange={(e) => update(e.target.checked)} />
          <span>{label}</span>
        </label>
      )
    case 'textarea':
      control = (
        <textarea
          {...common}
          maxLength={16000}
          rows={3}
          value={String(v)}
          onChange={(e) => update(e.target.value)}
        />
      )
      break
    case 'select':
      control = (
        <select {...common} value={String(v)} onChange={(e) => update(e.target.value)}>
          <option value="">{f.placeholder ?? '请选择'}</option>
          {f.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )
      break
    case 'radio':
    case 'multiselect':
      return (
        <fieldset className="uib-field" disabled={locked}>
          <legend className="uib-label">{label}</legend>
          <div className="uib-options">
            {f.options?.map((o) => {
              const many = Array.isArray(v)
              const picked = many ? v.includes(o.value) : v === o.value
              return (
                <label key={o.value} data-picked={picked}>
                  <input
                    type={many ? 'checkbox' : 'radio'}
                    name={id}
                    checked={picked}
                    value={o.value}
                    onChange={() =>
                      update(many ? (picked ? v.filter((x) => x !== o.value) : [...v, o.value]) : o.value)
                    }
                  />
                  {o.label}
                </label>
              )
            })}
          </div>
        </fieldset>
      )
    case 'slider':
    case 'number':
      control = (
        <input
          {...common}
          type={f.type === 'slider' ? 'range' : 'number'}
          value={String(v)}
          min={f.min}
          max={f.max}
          step={f.step ?? (f.type === 'number' ? 'any' : 1)}
          onChange={(e) => update(e.target.value === '' ? '' : e.target.valueAsNumber)}
        />
      )
      break
    default:
      control = (
        <input
          {...common}
          type={f.type === 'input' ? 'text' : f.type}
          maxLength={16000}
          value={String(v)}
          onChange={(e) => update(e.target.value)}
        />
      )
  }
  return (
    <div className="uib-field">
      <label className="uib-line uib-label" htmlFor={id}>
        {label}
        {f.type === 'slider' && <output>{String(v)}</output>}
      </label>
      {control}
      {(f.sensitive || f.type === 'password') && (
        <span className="uib-fine">仅本次本地使用，不保存或发送</span>
      )}
    </div>
  )
}
function Element({ b, view }: { b: Block; view: CardView }) {
  if (!visible(b, view.values)) return null
  if (isField(b)) return <Control view={view} field={b} />
  if (isMedia(b)) return <MediaBlock block={b} view={view} />
  if ('children' in b)
    return (
      <section className={'uib-section uib-' + b.type}>
        {b.label && <strong>{b.label}</strong>}
        <div className="uib-children" style={{ '--uib-columns': b.columns ?? 2 } as React.CSSProperties}>
          <Blocks blocks={b.children} view={view} />
        </div>
      </section>
    )
  if ('text' in b) {
    const text = bind(b.text, view.card.data, view.values)
    if (b.type === 'code')
      return (
        <pre>
          <code>{text}</code>
        </pre>
      )
    if (b.type === 'heading') return <strong className="uib-heading">{text}</strong>
    return <p className="uib-text">{text}</p>
  }
  if (b.type === 'divider') return <hr />
  if (b.type === 'table')
    return (
      <div className="uib-table">
        <table>
          <thead>
            <tr>
              {b.columns.map((s, i) => (
                <th scope="col" key={i}>
                  {s}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {b.rows.map((row, i) => (
              <tr key={i}>
                {row.map((v, j) => (
                  <td key={j}>{String(v)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  if (b.type === 'html') return <HtmlBlock view={view} block={b} />
  return null
}
export function Blocks({ blocks, view }: { blocks: Block[]; view: CardView }) {
  return (
    <>
      {blocks.map((b, i) => (
        <Element key={b.type + ':' + ('id' in b ? b.id : i)} b={b} view={view} />
      ))}
    </>
  )
}
