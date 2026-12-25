// What fingers, the mouse and the wheel do over the pages: turn them, hold an ayah, and
// pinch them larger or smaller.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'

import { clampZoom } from '@mushaf/core'

/** True once the mouse and keys have rested `ms`, while `enabled`. */
export function useIdle(ms: number, enabled: boolean) {
  const [idle, setIdle] = useState(false)
  useEffect(() => {
    if (!enabled) {
      return
    }
    let timer = setTimeout(() => setIdle(true), ms)
    const wake = () => {
      setIdle(false)
      clearTimeout(timer)
      timer = setTimeout(() => setIdle(true), ms)
    }
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const
    for (const event of events) {
      window.addEventListener(event, wake, { passive: true })
    }

    return () => {
      clearTimeout(timer)
      setIdle(false)
      for (const event of events) {
        window.removeEventListener(event, wake)
      }
    }
  }, [ms, enabled])

  return idle
}

/** Watches an element's size, inside its padding. */
export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) {
      return
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
      }
    })
    observer.observe(element)

    return () => observer.disconnect()
  }, [])

  return [ref, size] as const
}

/** px a press travels before it is a drag, and a sideways drag before it turns the page. */
const DRAG_PX = 8
const SWIPE_PX = 48
/** How much further sideways than up or down a drag goes to be a sideways one. */
const SIDEWAYS = 1.5


/**
 * A press dragged sideways turns the page, by how far it went (`onSwipe(dx)`), unless a
 * finger is moving a page wider than the view about (`useEdgeSwipe` turns that one);
 * dragged up or down it selects text as before. `dragged` tells the click that ends
 * a drag from a click.
 */
export function useSwipe(onSwipe: (dx: number) => void) {
  const dragged = useRef(false)
  const latest = useRef(onSwipe)
  latest.current = onSwipe
  const stop = useRef<() => void>(undefined)
  useEffect(() => () => stop.current?.(), [])

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    stop.current?.()
    dragged.current = false
    // A second finger is a pinch, not a swipe.
    if (event.button !== 0 || event.isPrimary === false || (event.target as Element).closest('button, input, select, a')) {
      return
    }
    const view = event.currentTarget
    const startX = event.clientX
    const startY = event.clientY
    let sideways: boolean | undefined
    const move = (e: PointerEvent) => {
      const dx = e.clientX - startX
      const dy = e.clientY - startY
      if (sideways === undefined) {
        if (Math.hypot(dx, dy) < DRAG_PX) {
          return
        }
        dragged.current = true
        sideways = Math.abs(dx) > Math.abs(dy) * SIDEWAYS
        view.classList.toggle('is-swiping', sideways)
      }
      if (sideways) {
        window.getSelection()?.removeAllRanges()
      }
    }
    // Swiping, the browser should not go on growing a selection.
    const hold = (e: MouseEvent) => sideways && e.preventDefault()
    const up = (e: PointerEvent) => {
      end()
      const dx = e.clientX - startX
      if (sideways && Math.abs(dx) >= SWIPE_PX) {
        window.getSelection()?.removeAllRanges()
        latest.current(dx)
      }
    }
    const end = () => {
      view.classList.remove('is-swiping')
      window.removeEventListener('pointermove', move)
      window.removeEventListener('mousemove', hold)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('pointerdown', second)
      stop.current = undefined
    }
    const second = (e: PointerEvent) => {
      if (e.isPrimary === false) {
        dragged.current = true
        end()
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('mousemove', hold)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', end)
    window.addEventListener('pointerdown', second)
    stop.current = end
  }, [])

  return { onPointerDown, dragged }
}

/** How long a finger rests on an ayah before its menu opens, in ms. */
const HOLD_MS = 450

/** A finger held still calls `onHold` where it rests; `held` tells the click that may end it from a tap. */
export function useHold(onHold: (target: Element, x: number, y: number) => void) {
  const held = useRef(false)
  const latest = useRef(onHold)
  latest.current = onHold
  const stop = useRef<() => void>(undefined)
  useEffect(() => () => stop.current?.(), [])

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    stop.current?.()
    held.current = false
    if (event.isPrimary === false) {
      return
    }
    const { clientX: x, clientY: y } = event
    const target = event.target as Element
    const timer = setTimeout(() => {
      end()
      held.current = true
      latest.current(target, x, y)
    }, HOLD_MS)
    const move = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - x, e.clientY - y) >= DRAG_PX) {
        end()
      }
    }
    const end = () => {
      clearTimeout(timer)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      stop.current = undefined
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    stop.current = end
  }, [])

  return { onPointerDown, held }
}

/** Sideways wheel travel, in px, that turns the page; and the pause that ends a gesture. */
const WHEEL_PX = 60
const WHEEL_REST_MS = 250

/**
 * A sideways swipe of two fingers on a touchpad turns the page, once a gesture:
 * the scrolling that coasts on after it does not turn another. The wheel scrolls
 * as before when the page is zoomed wider than the view.
 */
export function useWheelSwipe(target: RefObject<HTMLElement | null>, onSwipe: (dx: number) => void) {
  const latest = useRef(onSwipe)
  latest.current = onSwipe
  useEffect(() => {
    const element = target.current
    if (!element) {
      return
    }
    let travel = 0
    let turned = false
    let rest: ReturnType<typeof setTimeout> | undefined
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) {
        return
      }
      event.preventDefault()
      clearTimeout(rest)
      rest = setTimeout(() => {
        travel = 0
        turned = false
      }, WHEEL_REST_MS)
      if (turned) {
        return
      }
      travel += event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaX * 16 : event.deltaX
      if (Math.abs(travel) >= WHEEL_PX) {
        turned = true
        // Fingers moving right scroll leftward (deltaX < 0), as dragging the page right does.
        latest.current(-travel)
      }
    }
    element.addEventListener('wheel', onWheel, { passive: false })

    return () => {
      clearTimeout(rest)
      element.removeEventListener('wheel', onWheel)
    }
  }, [target])
}

/** How finely the size follows the fingers. */
const PINCH_STEP = 0.05

/**
 * Two fingers pinching the page, or Ctrl and the wheel as a touchpad's pinch sends, change
 * the text's size as they go, the words between them kept there: `onStart` and `onZoom` are
 * told how far down the screen that is.
 */
export function usePinch(target: RefObject<HTMLElement | null>, zoom: number, { onStart, onZoom, onEnd }: { onStart: (point: { x: number; y: number }) => void; onZoom: (zoom: number) => void; onEnd: () => void }) {
  const latest = useRef({ zoom, onStart, onZoom, onEnd })
  latest.current = { zoom, onStart, onZoom, onEnd }
  useEffect(() => {
    const element = target.current
    if (!element) {
      return
    }
    let pinch: { apart: number; from: number; to: number; touched: EventTarget[] } | undefined
    let resting: ReturnType<typeof setTimeout> | undefined
    const spread = ([a, b]: TouchList) => (a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0)
    const zoomTo = (to: number) => latest.current.onZoom(clampZoom(Math.round(to / PINCH_STEP) * PINCH_STEP))
    const move = (event: Event) => {
      const { touches } = event as TouchEvent
      if (!pinch || touches.length !== 2 || pinch.apart === 0) {
        return
      }
      event.preventDefault()
      const to = Math.round((pinch.from * spread(touches)) / pinch.apart / PINCH_STEP) * PINCH_STEP
      if (to !== pinch.to) {
        pinch.to = to
        zoomTo(to)
      }
    }
    const end = () => {
      if (!pinch) {
        return
      }
      for (const one of pinch.touched) {
        one.removeEventListener('touchmove', move)
        one.removeEventListener('touchend', end)
        one.removeEventListener('touchcancel', end)
      }
      pinch = undefined
      latest.current.onEnd()
    }
    const start = (event: TouchEvent) => {
      const [a, b] = event.touches
      if (event.touches.length !== 2 || !a || !b) {
        return
      }
      event.preventDefault()
      end()
      // Listened to where the fingers are: the words under them are drawn anew as they grow,
      // and a finger's events go on to the word it touched, though it is gone from the page.
      const touched = [...new Set([a.target, b.target])]
      for (const one of touched) {
        one.addEventListener('touchmove', move, { passive: false })
        one.addEventListener('touchend', end)
        one.addEventListener('touchcancel', end)
      }
      pinch = { apart: spread(event.touches), from: latest.current.zoom, to: latest.current.zoom, touched }
      latest.current.onStart({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 })
    }
    // The wheel sends many small steps: they are added up between two sizes.
    let wheeled = 0
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) {
        return
      }
      event.preventDefault()
      if (resting === undefined) {
        wheeled = latest.current.zoom
        latest.current.onStart({ x: event.clientX, y: event.clientY })
      }
      clearTimeout(resting)
      resting = setTimeout(() => {
        resting = undefined
        latest.current.onEnd()
      }, 200)
      wheeled = clampZoom(wheeled * Math.exp(-event.deltaY / 200))
      zoomTo(wheeled)
    }
    element.addEventListener('touchstart', start, { passive: false })
    element.addEventListener('wheel', wheel, { passive: false })

    return () => {
      end()
      clearTimeout(resting)
      element.removeEventListener('touchstart', start)
      element.removeEventListener('wheel', wheel)
    }
  }, [target])
}
