// Where the text scrolls, and what of it is in sight. Text made larger scrolls inside its
// page's frame; a page as wide as the screen scrolls in the view.

/** What scrolls a word: its page's text, if it is larger than its frame, or the view. */
const scrollerOf = (word: Element, view: HTMLElement) => word.closest<HTMLElement>('.mushaf-lines.is-scrolling') ?? view

/** What scrolls, in the order it is read: the right page's text, the left's, then the view. */
export const scrollersIn = (view: HTMLElement): HTMLElement[] => [...view.querySelectorAll<HTMLElement>('.book-slot .mushaf-lines.is-scrolling'), view]

/** How far there is to scroll on, or back, in px. */
export const roomLeft = (scroller: HTMLElement, by: 1 | -1) =>
  by === 1 ? scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop : scroller.scrollTop

/** What can be seen of the text: where it scrolls, less the bars and the player that lie over it on a phone. */
function sightOf(scroller: HTMLElement): { top: number; height: number } {
  let { top, bottom } = scroller.getBoundingClientRect()
  const middle = (top + bottom) / 2
  for (const bar of scroller.closest('.reader')?.querySelectorAll('.top-bar, .bottom-bar, .dock') ?? []) {
    const box = bar.getBoundingClientRect()
    if (box.height > 0 && getComputedStyle(bar).visibility !== 'hidden') {
      if (box.top < middle) {
        top = Math.max(top, box.bottom)
      } else {
        bottom = Math.min(bottom, box.top)
      }
    }
  }

  return { top, height: Math.max(0, bottom - top) }
}

/** Where in sight the line being recited is kept, and the band it may move in. */
const LINE_AT = 0.4
const LINE_TOP = 0.12
const LINE_BOTTOM = 0.7

/** Brings a word's line into sight, if its text scrolls; whether the word is drawn yet. */
export function bringIntoSight(view: HTMLElement, ayah: string, position: number): boolean {
  const word = view.querySelector(`.book-slot [data-ayah="${ayah}"][data-word="${position}"]`)
  if (!word) {
    return false
  }
  const scroller = scrollerOf(word, view)
  const { top, height } = sightOf(scroller)
  const line = word.getBoundingClientRect()
  const canScroll = scroller.scrollHeight > scroller.clientHeight + 1
  if (canScroll && (line.top < top + height * LINE_TOP || line.bottom > top + height * LINE_BOTTOM)) {
    scroller.scrollBy?.({ top: line.top - top - height * LINE_AT, behavior: 'smooth' })
  }

  return true
}

/** A word, and how far down what is in sight it stands, from 0 to 1. */
export interface Place {
  ayah: string
  word: string
  at: number
}

/** The word nearest a point on the screen, in the page there, or, given none, the one in the middle of text scrolled down. */
export function placeAt(view: HTMLElement, point?: { x: number; y: number }): Place | undefined {
  const isUnder = (one: HTMLElement) => {
    const { left, right } = one.getBoundingClientRect()

    return point !== undefined && point.x >= left && point.x <= right
  }
  // Of two pages facing, the one the point is over.
  const page = [...view.querySelectorAll<HTMLElement>('.book-slot .mushaf-page')].find(isUnder)
  const scroller = point ? (page?.querySelector<HTMLElement>('.mushaf-lines.is-scrolling') ?? view) : scrollersIn(view).find(one => one.scrollTop > 2)
  if (!scroller) {
    return undefined
  }
  const { top, height } = sightOf(scroller)
  const target = point?.y ?? top + height / 2
  let nearest: Place | undefined
  let least = Infinity
  for (const word of view.querySelectorAll<HTMLElement>('.book-slot .mushaf-word[data-word]')) {
    if (page ? !page.contains(word) : scrollerOf(word, view) !== scroller) {
      continue
    }
    const box = word.getBoundingClientRect()
    const away = Math.abs((box.top + box.bottom) / 2 - target)
    if (away < least && height > 0) {
      least = away
      nearest = { ayah: word.dataset['ayah'] ?? '', word: word.dataset['word'] ?? '', at: (target - top) / height }
    }
  }

  return nearest
}

/** Scrolls so that a word stands again where it stood. */
export function putBack(view: HTMLElement, { ayah, word, at }: Place) {
  const element = view.querySelector(`.book-slot [data-ayah="${ayah}"][data-word="${word}"]`)
  if (element) {
    const scroller = scrollerOf(element, view)
    const { top, height } = sightOf(scroller)
    const box = element.getBoundingClientRect()
    scroller.scrollTop += (box.top + box.bottom) / 2 - (top + height * at)
  }
}
