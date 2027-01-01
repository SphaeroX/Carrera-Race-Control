import { findTrack, type Pixels } from './photoTrack'
import type { Pt } from './geometry'

self.onmessage = (e: MessageEvent<{ pixels: Pixels; tap: Pt }>) => self.postMessage(findTrack(e.data.pixels, e.data.tap))
