// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
import { gravel } from './gravel.js'
import { createGrounds } from '../height.js'

/** Gravel or earth worked by wheels. The profile is real height: ruts, crown and shoulders move the mesh. */
export const cartTrack = {
  ...gravel, name: 'cartTrack', title: 'Wheel tracks', shader: 'gravel', step: { kind: 'mud', material: 'mud', hard: false },
  profile: (points, options = {}) => createGrounds({ paths: [{ points, width: 3.7, strength: 1.2, ...options }] })
}
