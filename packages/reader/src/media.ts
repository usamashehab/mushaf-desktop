import { useEffect, useState } from 'react'

/** Whether a media query matches, as it changes. */
export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window.matchMedia === 'function' && window.matchMedia(query).matches)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return
    }
    const media = window.matchMedia(query)
    const change = () => setMatches(media.matches)
    change()
    media.addEventListener('change', change)

    return () => media.removeEventListener('change', change)
  }, [query])

  return matches
}

/** A phone, upright or on its side: small, and touched rather than pointed at. A small window on a computer is not one. */
export const usePhone = () => useMedia('(hover: none) and ((max-width: 560px) or (max-height: 500px))')

/** On its side. */
export const useSideways = () => useMedia('(orientation: landscape)')
