import { useEffect, useRef, useState } from 'react'

/** One loop of the travel animation: 0 → 100% → 0. */
export const PLAYBACK_PERIOD_MS = 3000

/** The travel fraction (0–1) at `elapsed` ms into the loop. */
export function playbackFraction(elapsed: number): number {
  const phase = (elapsed % PLAYBACK_PERIOD_MS) / PLAYBACK_PERIOD_MS
  return phase < 0.5 ? phase * 2 : 2 - phase * 2
}

/**
 * Drives `onFrame` with the travel fraction once per animation frame while
 * playing. Each Play starts the loop again from top-out.
 */
export function usePlayback(onFrame: (fraction: number) => void) {
  const [playing, setPlaying] = useState(false)
  const latest = useRef(onFrame)
  useEffect(() => {
    latest.current = onFrame
  }, [onFrame])

  useEffect(() => {
    if (!playing) return
    const start = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      latest.current(playbackFraction(now - start))
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing])

  return [playing, setPlaying] as const
}
