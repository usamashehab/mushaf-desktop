// A page's proportions, in em of the page font. One number, the font size, then sizes
// the whole page, so it fits any window, line for line as printed.

/** Distance between lines. */
export const LINE_PITCH = 1.8
/** Room a full line gets over its glyphs' width: the word spaces, and the widest lines. */
export const LINE_SLACK = 1.07
export const LINES = 15
const PAD_X = 1.6
const PAD_Y = 1.1
const HEAD = 2
/** Only the page number: less than the head, so the text gets the room. */
const FOOT = 1.2
/** Between facing pages: none, they meet at the spine. */
export const SPREAD_GAP = 0
/** The cover round the pages, each side. */
export const COVER_X = 0.5
export const COVER_Y = 0.24
/** The stacks of page edges either side, in px at most. */
const STACK_PX = 12

export const textWidthEm = (lineEm: number) => lineEm * LINE_SLACK
export const pageWidthEm = (lineEm: number) => textWidthEm(lineEm) + 2 * PAD_X
export const pageHeightEm = () => LINES * LINE_PITCH + HEAD + FOOT + 2 * PAD_Y

/** A page's margins, and the distance between its lines, in em. */
export interface PageBox {
  padX: number
  padY: number
  head: number
  foot: number
  pitch: number
}

export const PAGE_BOX: PageBox = { padX: PAD_X, padY: PAD_Y, head: HEAD, foot: FOOT, pitch: LINE_PITCH }

/** On a phone the screen is the page: no cover or rules round it, only a sliver of margin. */
const PHONE_BOX = { padX: 0.4, padY: 0, head: 1.6, foot: 1.15 }
/** The furthest apart the lines go to fill a tall screen. */
const PHONE_PITCH_MAX = 2.6

/** Wider than this, a page made as wide as the view would be too large to read at a desk. */
const WIDEST_PX = 1000

type FitTo = 'page' | 'width'

/**
 * The font size, in px, of a page on a phone, and its box. The whole page in sight, its
 * lines spread down the height; or as wide as the screen, scrolled down, for a phone on
 * its side.
 */
export function fitPhone(options: { width: number; height: number; lineEm: number; fit?: FitTo }): { fontSize: number; box: PageBox } {
  const { width, height, lineEm, fit = 'page' } = options
  const { padX, head, foot } = PHONE_BOX
  const across = width / (textWidthEm(lineEm) + 2 * padX)
  const size = fit === 'width' ? across : Math.min(across, height / (LINES * LINE_PITCH + head + foot))
  const pitch = Math.min(PHONE_PITCH_MAX, Math.max(LINE_PITCH, (height / size - head - foot) / LINES))

  return { fontSize: Math.max(6, Math.floor(size * 100) / 100), box: { ...PHONE_BOX, pitch: Math.floor(pitch * 1000) / 1000 } }
}

/**
 * The font size, in px, that fits `pages` facing pages into width × height, or into the
 * width alone. Text made larger than this runs on inside the same page.
 */
export function fitFontSize(options: { width: number; height: number; lineEm: number; pages: 1 | 2; fit?: FitTo }): number {
  const { width, height, lineEm, pages, fit = 'page' } = options
  const across = pages * pageWidthEm(lineEm) + (pages - 1) * SPREAD_GAP + 2 * COVER_X
  const byWidth = (Math.min(width, fit === 'width' ? pages * WIDEST_PX : width) - 2 * STACK_PX) / across
  const size = fit === 'width' ? byWidth : Math.min(byWidth, (height - STACK_PX) / (pageHeightEm() + 2 * COVER_Y))

  return Math.max(6, Math.floor(size * 100) / 100)
}

/** Facing pages when the window is wide enough to show two at a useful size. */
export const prefersSpread = (width: number, height: number, lineEm: number) =>
  width / (2 * pageWidthEm(lineEm) + SPREAD_GAP) >= (height / pageHeightEm()) * 0.85
