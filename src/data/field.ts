export interface PointXZ { readonly x: number; readonly z: number }

export interface FieldRect {
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
}

interface ResourceSlot {
  readonly id: string
  readonly kind: 'pump' | 'driftwood'
  readonly position: PointXZ
  readonly amount: number
  readonly requiredPumpLevel: number
  readonly respawnMs: number
}

export const field = {
  bounds: { minX: -7, maxX: 7, minZ: -5, maxZ: 5 },
  obstacles: [
    { minX: -1, maxX: 1, minZ: -1.6, maxZ: 0.4 },
    { minX: 2.8, maxX: 4.0, minZ: -3, maxZ: -1.8 },
  ],
  playerRadius: 0.25,
  start: { x: 0, z: 2 },
  lighthouse: { id: 'lighthouse' as const, position: { x: 0, z: 0.95 }, spawnGeneration: 0 },
  slots: [
    { id: 'pump_west', kind: 'pump', position: { x: -3.5, z: 0 }, amount: 3, requiredPumpLevel: 0, respawnMs: 0 },
    { id: 'pump_east', kind: 'pump', position: { x: 4.5, z: 1.2 }, amount: 4, requiredPumpLevel: 5, respawnMs: 0 },
    { id: 'pump_north', kind: 'pump', position: { x: -3.5, z: -3 }, amount: 5, requiredPumpLevel: 10, respawnMs: 0 },
    { id: 'driftwood_south', kind: 'driftwood', position: { x: -2, z: 3 }, amount: 8, requiredPumpLevel: 0, respawnMs: 12_000 },
    { id: 'driftwood_east', kind: 'driftwood', position: { x: 5, z: 2.5 }, amount: 12, requiredPumpLevel: 0, respawnMs: 14_000 },
    { id: 'driftwood_north', kind: 'driftwood', position: { x: 0, z: -3.5 }, amount: 16, requiredPumpLevel: 0, respawnMs: 16_000 },
  ] as const satisfies readonly ResourceSlot[],
}

export type ResourceSlotId = (typeof field.slots)[number]['id']
export type EntityId = ResourceSlotId | typeof field.lighthouse.id
