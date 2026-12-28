import { expect, it } from 'vitest'
import { seatChange } from './drivers'

it('puts a driver on a car, moving or swapping when he sits elsewhere', () => {
  expect(seatChange({}, 0, 'a')).toEqual({ '0': 'a' })
  expect(seatChange({ '1': 'a' }, 0, 'a')).toEqual({ '1': null, '0': 'a' })
  expect(seatChange({ '0': 'b', '1': 'a' }, 0, 'a')).toEqual({ '1': 'b', '0': 'a' })
  expect(seatChange({ '0': 'a' }, 0, 'a')).toEqual({ '0': 'a' })
  expect(seatChange({ '0': 'a' }, 0, null)).toEqual({ '0': null })
})
