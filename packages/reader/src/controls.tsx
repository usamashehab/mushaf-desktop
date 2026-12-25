/** A switch, and a switch with its label: the settings' on and off. */
export function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="switch" disabled={disabled} onClick={() => onChange(!on)}>
      <span />
    </button>
  )
}

/**
 * Brings a row of a panel up to the top of its list, as far as the list goes: come back to,
 * or opening what is folded under it. The list alone moves: `scrollIntoView` would move the
 * whole page under it too.
 */
export const bringUp = (row: HTMLElement | null) => {
  requestAnimationFrame(() => {
    const list = row?.closest('.panel-list')
    if (row && list) {
      list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top
    }
  })
}

export function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="setting-toggle">
      <span>{label}</span>
      <Switch on={on} onChange={onChange} label={label} />
    </div>
  )
}
