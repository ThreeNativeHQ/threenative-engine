// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { earth } from './earth.js'

import { puddleIce } from './puddle-ice.js'

import { inlays } from './inlay.js'
import { streets } from './street.js'
import { asphalt } from './asphalt.js'
import { bed } from './bed.js'
import { cartTrack } from './cart-track.js'
import { cobbles } from './cobbles.js'
import { country } from './country.js'
import { floorboards } from './floorboards.js'
import { gravel } from './gravel.js'
import { lawn } from './lawn.js'
import { masonry } from './masonry.js'
import { parquet } from './parquet.js'
import { planks } from './planks.js'
import { rammedEarth } from './rammed-earth.js'
import { sand } from './sand.js'
import { slabs } from './slabs.js'
import { snow } from './snow.js'
import { tilth } from './tilth.js'
import { treadPlate } from './tread-plate.js'

const registry = new Map()

/** Adds a surface to the collection. See docs/SURFACES.md for the fields. */
export function registerSurface(surface) {
  const { name, step, glsl, depth } = surface ?? {}
  if (!/^[a-z][A-Za-z0-9]*$/.test(name ?? '')) throw new TypeError('A surface needs a camel case name')
  if (registry.has(name)) throw new RangeError(`Surface "${name}" is already registered`)
  if (!step?.kind || !step.material || typeof step.hard !== 'boolean') throw new TypeError(`Surface "${name}" needs step.kind, step.material and step.hard`)
  if (typeof depth !== 'function' || !glsl?.includes(`void ${surface.shader ?? name}Surface(`)) throw new TypeError(`Surface "${name}" needs depth() and ${surface.shader ?? name}Surface() in its GLSL`)
  registry.set(name, Object.freeze(surface)); return surface
}
export function getSurface(name) { const s = registry.get(name); if (!s) throw new RangeError(`Unknown surface "${name}"`); return s }
export const surfaceNames = () => [...registry.keys()]

for (const s of [gravel, cartTrack, lawn, bed, slabs, cobbles, planks, floorboards, parquet, treadPlate, asphalt, rammedEarth, sand, tilth, snow]) registerSurface(s)
for (const s of masonry) registerSurface(s)
for (const s of country) registerSurface(s)
for (const s of earth) registerSurface(s)

registerSurface(puddleIce)

for (const s of streets) registerSurface(s)
for (const s of inlays) registerSurface(s)
