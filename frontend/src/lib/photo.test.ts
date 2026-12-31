import { expect, it } from 'vitest'
import { fitTrackPhoto } from './photo'

it('keeps a track photo as large as the vision model looks at it', () => {
  expect(fitTrackPhoto(1600, 1200)).toEqual({ width: 1600, height: 1200 })
  for (const [w, h] of [[4032, 3024], [3024, 4032], [8000, 1000]]) {
    const s = fitTrackPhoto(w, h)
    expect(Math.ceil(s.width / 28) * Math.ceil(s.height / 28)).toBeLessThanOrEqual(4784)
    expect(Math.max(s.width, s.height)).toBeLessThanOrEqual(2576)
    expect(Math.max(s.width, s.height)).toBeGreaterThan(2100)
    expect(s.width / s.height).toBeCloseTo(w / h, 1)
  }
})
