import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { advance, createRun, dispatch, interact, stepMovement, type GameState } from '../../src/core/engine'
import { canStandAt, getInteractionRadius, getMoveSpeed } from '../../src/core/world'
import { field, type EntityId } from '../../src/data/field'
import { commitSave, createSave, decode, encode, loadSave, SAVE_KEY, settleOffline } from '../../src/save/storage'

function at(state: GameState, x: number, z: number): GameState {
  return { ...state, player: { ...state.player, x, z } }
}

function use(state: GameState, entityId: EntityId) {
  const spawnGeneration = entityId === 'lighthouse' ? field.lighthouse.spawnGeneration
    : state.resources[entityId].spawnGeneration
  return interact(state, { runId: state.runId, entityId, spawnGeneration })
}

describe('movement', () => {
  it('normalizes the diagonal and is consistent across frame rates in open space', () => {
    const initial = at(createRun(), 0, 3)
    const axial = stepMovement(initial, { x: 1, z: 0 }, 100)
    const diagonal = stepMovement(initial, { x: 1, z: 1 }, 100)
    expect(Math.hypot(diagonal.player.x, diagonal.player.z - 3)).toBeCloseTo(axial.player.x)
    for (const hz of [30, 60, 120]) {
      let result = initial
      for (let i = 0; i < hz; i += 1) result = stepMovement(result, { x: 1, z: 0 }, 1000 / hz)
      expect(result.player.x).toBeCloseTo(3)
    }
  })

  it('stops at the island edge and cannot cross an obstacle on a long frame', () => {
    const edge = stepMovement(at(createRun(), 6.6, 2), { x: 1, z: 0 }, 200)
    expect(edge.player.x).toBe(field.bounds.maxX - field.playerRadius)
    const outside = at(createRun(), 0, 1)
    const blocked = stepMovement(outside, { x: 0, z: -1 }, 5000)
    expect(blocked.player.z).toBeGreaterThanOrEqual(field.obstacles[0].maxZ + field.playerRadius)
    expect(canStandAt(blocked.player.x, blocked.player.z)).toBe(true)
  })

  it('uses movement upgrades and applies the handcart trade-off', () => {
    const funded = { ...createRun(), light: new Decimal(100) }
    const boots = dispatch(funded, { type: 'buyUpgrade', id: 'sturdy_boots' }).state
    const cart = dispatch(boots, { type: 'buyUpgrade', id: 'handcart' }).state
    expect(getMoveSpeed(boots)).toBeCloseTo(3.3)
    expect(getMoveSpeed(cart)).toBeCloseTo(2.97)
    expect(cart.player.capacity.toNumber()).toBe(30)
  })
})

describe('field interactions', () => {
  it('checks range, round, and spawn generation before granting loot', () => {
    const initial = createRun()
    expect(use(initial, 'driftwood_east').state).toBe(initial)
    const radius = getInteractionRadius(initial)
    const nearby = at(initial, -2, 3 + radius)
    const target = { runId: initial.runId, entityId: 'driftwood_south', spawnGeneration: 0 } as const
    expect(interact(nearby, { ...target, runId: 0 }).state).toBe(nearby)
    const collected = interact(nearby, target).state
    expect(collected.player.carriedLight.toNumber()).toBe(8)
    expect(interact(collected, target).state).toBe(collected)
    expect(collected.light.isZero()).toBe(true)
    expect(collected.totalLight.isZero()).toBe(true)
  })

  it('keeps excess driftwood at the slot and stops adding to a full bag', () => {
    const initial = at(createRun(), 0, -3.5)
    const partial = use(initial, 'driftwood_north').state
    expect(partial.player.carriedLight.toNumber()).toBe(15)
    expect(partial.resources.driftwood_north.remaining).toBe(1)
    expect(use(partial, 'driftwood_north').state).toBe(partial)
  })

  it('respawns from active time and rejects stale clicks after respawn', () => {
    const initial = at(createRun(), -2, 3)
    const collected = use(initial, 'driftwood_south').state
    const depleted = collected.resources.driftwood_south
    const before = advance(collected, depleted.readyAtMs - 1).state
    expect(before.resources.driftwood_south.remaining).toBe(0)
    const ready = advance(before, 1).state
    expect(ready.resources.driftwood_south.remaining).toBe(8)
    expect(interact(ready, { runId: ready.runId, entityId: 'driftwood_south',
      spawnGeneration: depleted.spawnGeneration }).state).toBe(ready)
  })

  it('checks pump cooldown and unlocks the second spring at steel pump level five', () => {
    const initial = at(createRun(), 4.5, 1.2)
    expect(use(initial, 'pump_east').state).toBe(initial)
    const unlocked = { ...initial, upgrades: { steel_pump: 5, nimble_hands: 1 } }
    const pumped = use(unlocked, 'pump_east').state
    expect(pumped.player.carriedLight.toNumber()).toBe(9)
    expect(use(pumped, 'pump_east').state).toBe(pumped)
    const ready = advance(pumped, 450).state
    expect(use(ready, 'pump_east').state.player.carriedLight.toNumber()).toBe(15)
  })

  it('adds only deposited light to the wallet and applies infusion bonuses and cooldown', () => {
    const initial = at(createRun({ fragments: new Decimal(0), upgrades: { village_memory: 1 } }), 0, 1)
    const filled = { ...initial, upgrades: { bright_lens: 1 }, player: { ...initial.player, carriedLight: new Decimal(10) } }
    const first = use(filled, 'lighthouse').state
    expect(first.light.toString()).toBe('6.6125')
    expect(first.player.carriedLight.toNumber()).toBe(5)
    expect(use(first, 'lighthouse').state).toBe(first)
    const second = use(advance(first, 240).state, 'lighthouse').state
    expect(second.light.toString()).toBe('14.216875')
    expect(second.totalLight.eq(second.light)).toBe(true)
    expect(second.player.carriedLight.isZero()).toBe(true)
  })
})

describe('round and persistence', () => {
  it('pauses active time and settles the deadline only once before accepting another interaction', () => {
    const initial = createRun()
    expect(advance(initial, 500_000, undefined, { paused: true }).state).toBe(initial)
    const before = advance(initial, 179_999).state
    expect(before.phase).toBe('running')
    const expired = advance(before, 99_000)
    expect(expired.state.elapsedMs).toBe(180_000)
    expect(expired.state.phase).toBe('awaitingRestart')
    expect(expired.state.light.isZero()).toBe(true)
    expect(expired.events).toEqual([{ type: 'runExpired', runId: 1, fragments: new Decimal(1) }])
    expect(advance(expired.state, 500_000).state).toBe(expired.state)
    expect(use(expired.state, 'lighthouse').state).toBe(expired.state)
    expect(stepMovement(expired.state, { x: 1, z: 0 }, 16)).toBe(expired.state)
    expect(dispatch(expired.state, { type: 'startRun' }).state).toMatchObject({ runId: 2, phase: 'running' })
  })

  it('caps time upgrades at 300 seconds and enforces the ending deadline', () => {
    const initial = createRun({ fragments: new Decimal(0), upgrades: { clockwork: 7 } })
    const rich = { ...initial, light: new Decimal(5000), durationMs: 298_000, elapsedMs: 297_999 }
    const reinforced = dispatch(rich, { type: 'buyUpgrade', id: 'breakwater' }).state
    expect(reinforced.durationMs).toBe(300_000)
    expect(dispatch(reinforced, { type: 'buyUpgrade', id: 'breakwater' }).state).toBe(reinforced)
    expect(dispatch(rich, { type: 'buyEnding' }).state.phase).toBe('ended')
    const expired = advance(rich, 1).state
    expect(dispatch(expired, { type: 'buyEnding' }).state).toBe(expired)
  })

  it('round-trips active state and restores the previous valid snapshot without offline advancement', () => {
    const state = use(at(createRun(), -2, 3), 'driftwood_south').state
    const initial = createSave(state, 1000, 0)
    const next = createSave(advance(state, 123.5).state, 2000, 1)
    expect(decode(encode(next))).toEqual(next)
    expect(settleOffline(next, 900_000)).toEqual({ snapshot: next, state: next.state, events: [] })

    const data = new Map<string, string>()
    const storage = { getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value) } }
    commitSave(initial, storage)
    commitSave(next, storage)
    expect(() => commitSave(initial, storage)).toThrow()
    data.set(SAVE_KEY, 'corrupt')
    expect(loadSave(storage)).toEqual(initial)
  })

  it('migrates v1 progress and initializes the active world', () => {
    const snapshot = decode(JSON.stringify({
      schemaVersion: 1, rulesVersion: 1, revision: 4, simulatedAtEpochMs: 123,
      state: {
        phase: 'running', runId: 2, durationMs: 180_000, elapsedMs: 5000,
        light: '10.5', totalLight: '22', upgrades: { assistant_tom: 2 },
        meta: { fragments: '3', upgrades: { skilled_hands: 2, first_assistant: 1 } },
      },
    }))
    expect(snapshot.state.light.toString()).toBe('10.5')
    expect(snapshot.state.elapsedMs).toBe(5000)
    expect(snapshot.state.meta.upgrades).toEqual({ strong_legs: 2, prepared_bag: 1 })
    expect(snapshot.state.player.capacity.toNumber()).toBe(20)
    expect(snapshot.state.player.x).toBe(field.start.x)
    expect(snapshot.state.resources.driftwood_south.remaining).toBe(8)
  })
})
