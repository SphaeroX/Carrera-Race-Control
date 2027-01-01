import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ApiError } from '../lib/api'
import { useStore } from '../lib/store'
import type { PhotoTrack } from '../lib/photoTrack'
import { buildTrack, type EditorPiece } from '../lib/trackPieces'
import type { TrackLayout } from '../lib/types'
import { settingsResponse } from '../test/fixtures'
import { TrackEditor } from './TrackEditor'

const mocks = vi.hoisted(() => ({
  layout: vi.fn(),
  layouts: vi.fn(),
  saveLayout: vi.fn(),
  deleteLayout: vi.fn(),
  recognise: vi.fn(),
  prepareImage: vi.fn(),
}))

vi.mock('../lib/api', async (orig) => {
  const real = await orig<typeof import('../lib/api')>()
  return { ...real, api: { ...real.api, ...mocks } }
})
vi.mock('../lib/photo', async (orig) => {
  const real = await orig<typeof import('../lib/photo')>()
  return { ...real, prepareImage: mocks.prepareImage }
})

vi.mock('../lib/recognise', () => ({ recognise: mocks.recognise }))

const circle = (n: number, r = 0.4): [number, number][] =>
  Array.from({ length: n }, (_, i) => [
    0.5 + r * Math.cos((2 * Math.PI * i) / n),
    0.5 + r * Math.sin((2 * Math.PI * i) / n),
  ])

const layoutOf = (over: Partial<TrackLayout> = {}): TrackLayout => ({
  name: 'Home',
  points: circle(80),
  aspect: 1.5,
  sensors: [],
  pit_s: null,
  source: 'drawn',
  updated_at: '2026-01-01T00:00:00Z',
  ...over,
})

function mockRect(svg: Element) {
  svg.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 1000, height: 1000, right: 1000, bottom: 1000, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
}

const ptr = (x: number, y: number) => ({ clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0 })

async function drawLoop(svg: Element) {
  const pts = circle(60, 0.35)
  fireEvent.pointerDown(svg, ptr(pts[0][0] * 1000, pts[0][1] * 1000))
  for (const p of pts.slice(1, 56)) fireEvent.pointerMove(svg, ptr(p[0] * 1000, p[1] * 1000))
  fireEvent.pointerUp(svg, ptr(pts[55][0] * 1000, pts[55][1] * 1000))
}

describe('TrackEditor', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((m) => m.mockReset())
    useStore.setState({ language: 'en', settings: settingsResponse() })
    mocks.layout.mockRejectedValue(new ApiError(404, 'not found', 'layout_not_found'))
    mocks.layouts.mockResolvedValue({ layouts: [] })
  })

  it('turns a freehand stroke into a closed resampled path with handles', async () => {
    render(<TrackEditor layout="Fresh" />)
    const svg = await screen.findByTestId('track-canvas')
    mockRect(svg)
    await drawLoop(svg)
    const path = await screen.findByTestId('track-path')
    expect(path.getAttribute('points')!.trim().split(' ')).toHaveLength(150)
    expect(screen.getByTestId('handle-0')).toBeInTheDocument()
    expect(screen.getByTestId('handle-23')).toBeInTheDocument()
    expect(screen.getAllByTestId('track-arrow').length).toBeGreaterThan(0)
    expect(screen.getByTestId('dirty-badge')).toBeInTheDocument()
  })

  it('dragging a handle moves it, undo restores it', async () => {
    mocks.layout.mockResolvedValue(layoutOf())
    render(<TrackEditor layout="Home" />)
    const svg = await screen.findByTestId('track-canvas')
    mockRect(svg)
    const handle = await screen.findByTestId('handle-5')
    const dot = () => screen.getByTestId('handle-5').querySelectorAll('circle')[1].getAttribute('cx')
    const before = dot()
    fireEvent.pointerDown(handle, ptr(300, 300))
    fireEvent.pointerMove(svg, ptr(400, 450))
    fireEvent.pointerUp(svg, ptr(400, 450))
    expect(dot()).not.toBe(before)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(dot()).toBe(before)
  })

  it('adds Check Lane sensors and saves them with the layout', async () => {
    mocks.layout.mockResolvedValue(layoutOf())
    mocks.saveLayout.mockImplementation(async (l: TrackLayout) => l)
    render(<TrackEditor layout="Home" />)
    await screen.findByTestId('track-canvas')
    fireEvent.click(screen.getByRole('button', { name: /Add Check Lane S2/ }))
    expect(screen.getByTestId('marker-sensor-2')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save layout' }))
    await waitFor(() => expect(mocks.saveLayout).toHaveBeenCalled())
    const saved = mocks.saveLayout.mock.calls[0][0] as TrackLayout
    expect(saved.name).toBe('Home')
    expect(saved.sensors.map((s) => s.sensor)).toEqual([2])
    expect(saved.source).toBe('drawn')
    await waitFor(() => expect(screen.queryByTestId('dirty-badge')).toBeNull())
  })

  it('reverse direction keeps the start/finish line', async () => {
    mocks.layout.mockResolvedValue(layoutOf())
    render(<TrackEditor layout="Home" />)
    await screen.findByTestId('track-canvas')
    const first = () => screen.getByTestId('track-path').getAttribute('points')!.split(' ')[0]
    const start = first()
    fireEvent.click(screen.getByRole('button', { name: /Reverse direction/ }))
    expect(first()).toBe(start)
  })

  const PHOTO = { base64: 'QUJD', dataUrl: 'data:image/jpeg;base64,QUJD', width: 16, height: 9 }
  /** Choose a photo and tap it at 25 % / 50 %. */
  const choosePhoto = async (track: PhotoTrack | null, photo = PHOTO, labels = ['From a photo']) => {
    mocks.prepareImage.mockResolvedValue(photo)
    mocks.recognise.mockResolvedValue(track)
    mocks.saveLayout.mockImplementation(async (l: TrackLayout) => l)
    render(<TrackEditor layout="Photo" />)
    await screen.findByTestId('track-canvas')
    fireEvent.click(screen.getByRole('button', { name: labels[0] }))
    fireEvent.change(screen.getByTestId('photo-input'), { target: { files: [new File(['x'], 't.jpg', { type: 'image/jpeg' })] } })
    await tapPhoto()
  }
  const tapPhoto = async () => {
    const box = await screen.findByTestId('photo-tap')
    await waitFor(() => expect(box).toBeEnabled())
    box.getBoundingClientRect = () => ({ left: 100, top: 100, width: 400, height: 200 }) as DOMRect
    fireEvent.click(box, { detail: 1, clientX: 200, clientY: 200 })
  }

  it('photo flow: stays on the device, starts at the tapped place and lies over the photo', async () => {
    await choosePhoto({ path: circle(80), pieces: [] })
    await waitFor(() => expect(screen.getByTestId('track-canvas').querySelector('image')).not.toBeNull())
    expect(mocks.recognise).toHaveBeenCalledWith(PHOTO, [0.25, 0.5], expect.any(AbortSignal))
    expect(screen.getByTestId('track-path')).toBeInTheDocument()
    // Saving fits the drawing to the frame (bounding box 0..1).
    fireEvent.click(screen.getByRole('button', { name: 'Save layout' }))
    await waitFor(() => expect(mocks.saveLayout).toHaveBeenCalled())
    const saved = mocks.saveLayout.mock.calls[0][0] as TrackLayout
    expect(saved.source).toBe('photo')
    expect(Math.max(...saved.points.map((p) => p[0]))).toBeCloseTo(1, 5)
    expect(Math.min(...saved.points.map((p) => p[1]))).toBeCloseTo(0, 5)
  })

  it('says that the photo stays here', async () => {
    mocks.layout.mockResolvedValue(layoutOf())
    render(<TrackEditor layout="Home" />)
    await screen.findByTestId('track-canvas')
    fireEvent.click(screen.getByRole('button', { name: 'From a photo' }))
    expect(screen.getByTestId('photo-notice')).toHaveTextContent(/stays on this device/)
  })

  const rails = (kinds: [string, 'left' | 'right' | null][]) => {
    const list = kinds.map(([kind, turn]) => ({ kind, turn }) as EditorPiece)
    const { mids } = buildTrack(list)
    const min = (k: 0 | 1) => Math.min(...mids.map((m) => m[k]))
    return list.map((p, i) => ({ ...p, at: [0.1 + (mids[i][0] - min(0)) / 4000, 0.2 + (mids[i][1] - min(1)) / 4000] as [number, number] }))
  }
  const oval = () =>
    rails([
      ['start', null], ['straight', null], ['straight', null], ['curve_1_60', 'right'], ['curve_1_60', 'right'], ['curve_1_60', 'right'],
      ['straight', null], ['straight', null], ['check_lane', null], ['curve_1_60', 'right'], ['curve_1_60', 'right'], ['curve_1_60', 'right'],
    ])
  const importPhoto = async (pieces: EditorPiece[]) => {
    await choosePhoto({ path: circle(80), pieces }, { ...PHOTO, width: 10, height: 10 })
    await screen.findByTestId('piece-view')
  }

  it('rebuilds the real track from the pieces in a photo', async () => {
    await importPhoto(oval())
    expect(screen.getByTestId('piece-status')).toHaveTextContent('The lap closes: 12 pieces, 3.9 m.')
    expect(screen.getByTestId('piece-photo')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save layout' }))
    await waitFor(() => expect(mocks.saveLayout).toHaveBeenCalled())
    const saved = mocks.saveLayout.mock.calls[0][0] as TrackLayout
    expect(saved.pieces).toHaveLength(12)
    expect(saved.pieces![0]).toEqual({ kind: 'start', turn: null })
    // 3 straights and two half circles of 297 mm radius: true proportions.
    expect(saved.aspect).toBeCloseTo((3 * 345 + 594) / 594, 1)
    // The check lane section is sensor 2: 8 sections of the lap after the middle of the start.
    expect(saved.sensors).toEqual([{ sensor: 2, s: expect.closeTo((7 * 345 + 297 * Math.PI) / (6 * 345 + 594 * Math.PI) - 345 / (6 * 345 + 594 * Math.PI) * 2, 3) }])
  })

  it('lets the user correct the pieces by hand', async () => {
    mocks.layout.mockResolvedValue(layoutOf({ pieces: oval().map(({ kind, turn }) => ({ kind, turn })) }))
    render(<TrackEditor layout="Home" />)
    await screen.findByTestId('piece-view')
    fireEvent.click(screen.getByTestId('piece-1'))
    fireEvent.click(screen.getByRole('button', { name: /Remove piece/ }))
    expect(screen.getByTestId('piece-status')).toHaveTextContent('35 cm gap')
    expect(screen.getByTestId('piece-gap')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save layout' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('does not close yet')
    expect(mocks.saveLayout).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    fireEvent.click(screen.getByTestId('piece-3'))
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'curve_2_30' } })
    fireEvent.click(screen.getByRole('button', { name: 'Close the lap automatically' }))
    expect(screen.getByTestId('piece-status')).toHaveTextContent('The lap closes')
  })

  it('keeps the traced line when the pieces make no lap', async () => {
    await importPhoto(rails(Array.from({ length: 12 }, () => ['straight', null])))
    expect(screen.getByTestId('piece-status')).toHaveTextContent('does not close')
    fireEvent.click(screen.getByRole('button', { name: 'Control points' }))
    expect(screen.getByText(/free drawing without pieces/)).toBeInTheDocument()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    fireEvent.click(screen.getByRole('button', { name: 'Save layout' }))
    expect(mocks.saveLayout).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save layout' }))
    await waitFor(() => expect(mocks.saveLayout).toHaveBeenCalled())
    confirm.mockRestore()
    expect((mocks.saveLayout.mock.calls[0][0] as TrackLayout).pieces).toEqual([])
  })

  it('still fits a photo draft to the frame after hiding the photo', async () => {
    await choosePhoto({ path: circle(80, 0.2).map(([x, y]) => [x * 0.5 + 0.1, y]), pieces: [] })
    fireEvent.click(await screen.findByRole('button', { name: 'Hide photo' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save layout' }))
    await waitFor(() => expect(mocks.saveLayout).toHaveBeenCalled())
    const saved = mocks.saveLayout.mock.calls[0][0] as TrackLayout
    expect(Math.max(...saved.points.map((p) => p[0]))).toBeCloseTo(1, 5)
    expect(Math.min(...saved.points.map((p) => p[0]))).toBeCloseTo(0, 5)
  })

  it('says when no track is found, and lets the user tap again', async () => {
    useStore.setState({ language: 'it' })
    await choosePhoto(null, PHOTO, ['Da una foto'])
    expect(await screen.findByRole('alert')).toHaveTextContent('non si riesce a seguire una pista chiusa')
    mocks.recognise.mockResolvedValue({ path: circle(80), pieces: [] })
    await tapPhoto()
    await waitFor(() => expect(screen.getByTestId('track-canvas').querySelector('image')).not.toBeNull())
    expect(mocks.recognise).toHaveBeenCalledTimes(2)
  })

  it('drops the analysis when the user goes on by hand', async () => {
    let finish: (track: PhotoTrack) => void = () => {}
    await choosePhoto(null)
    await screen.findByRole('alert')
    mocks.recognise.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    await tapPhoto()
    await screen.findByRole('status')
    const signal = mocks.recognise.mock.calls[1][2] as AbortSignal
    fireEvent.click(screen.getByRole('button', { name: 'Freehand' }))
    expect(signal.aborted).toBe(true)
    finish({ path: circle(80), pieces: [] })
    await Promise.resolve()
    expect(screen.queryByTestId('track-path')).toBeNull()
  })

  it('can place the marker with the keyboard', async () => {
    await choosePhoto(null)
    await screen.findByRole('alert')
    const box = screen.getByTestId('photo-tap')
    fireEvent.keyDown(box, { key: 'ArrowRight' })
    fireEvent.click(box, { detail: 0 })
    await waitFor(() => expect(mocks.recognise).toHaveBeenCalledTimes(2))
    expect(mocks.recognise.mock.calls[1][1]).toEqual([0.27, 0.5])
    await screen.findByRole('alert')
  })

  it('warns before following a link while dirty', async () => {
    mocks.layout.mockResolvedValue(layoutOf())
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(
      <>
        <a href="#/settings">settings</a>
        <TrackEditor layout="Home" />
      </>,
    )
    await screen.findByTestId('track-canvas')
    fireEvent.click(screen.getByRole('button', { name: /Add Check Lane S2/ }))
    fireEvent.click(screen.getByText('settings'))
    expect(confirm).toHaveBeenCalled()
    confirm.mockRestore()
  })
})

describe('LayoutPicker', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((m) => m.mockReset())
    useStore.setState({ language: 'en', settings: settingsResponse() })
  })

  it('lists layouts, duplicates, deletes with confirm and sets the layout in use', async () => {
    const home = layoutOf({ name: 'Default' })
    mocks.layouts.mockResolvedValueOnce({ layouts: [home, layoutOf({ name: 'Garage' })] })
    mocks.layouts.mockResolvedValue({ layouts: [home, layoutOf({ name: 'Garage' }), layoutOf({ name: 'Garage copy' })] })
    mocks.saveLayout.mockImplementation(async (l: TrackLayout) => l)
    mocks.deleteLayout.mockResolvedValue({ layouts: [home] })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<TrackEditor layout={null} />)
    expect(await screen.findByTestId('layout-Garage')).toBeInTheDocument()
    expect(screen.getByTestId('layout-Default')).toHaveTextContent('In use')

    fireEvent.click(screen.getAllByRole('button', { name: 'Duplicate' })[1])
    await waitFor(() => expect(mocks.saveLayout).toHaveBeenCalled())
    expect((mocks.saveLayout.mock.calls[0][0] as TrackLayout).name).toBe('Garage copy')

    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[1])
    await waitFor(() => expect(mocks.deleteLayout).toHaveBeenCalledWith('Garage'))
    expect(confirm).toHaveBeenCalled()
    confirm.mockRestore()
  })
})
