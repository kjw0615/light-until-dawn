import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { advance, createRun, dispatch, getProductionRate } from '../../src/core/engine'
import { commitSave, createSave, decode, encode, loadSave, SAVE_KEY, settleOffline } from '../../src/save/storage'

describe('game engine', () => {
  it('starts at 180 seconds and separates spending from gross production', () => {
    const initial = createRun()
    expect(initial.durationMs).toBe(180_000)
    const clicked = dispatch(initial, { type: 'collect' }).state
    const earned = advance(clicked, 12_000).state
    const bought = dispatch(earned, { type: 'buyUpgrade', id: 'assistant_tom' }).state
    expect(bought.light.toString()).toBe('0')
    expect(bought.totalLight.toString()).toBe('25')
    expect(getProductionRate(bought).toString()).toBe('2.5')
    expect(initial.light.toString()).toBe('0')
  })

  it('applies a purchased combo only within its time window', () => {
    const owned = { ...createRun(), upgrades: { bellows: 1 } }
    const first = dispatch(owned, { type: 'collect' }).state
    const second = dispatch(advance(first, 3000).state, { type: 'collect' })
    expect(second.events).toEqual([{ type: 'collected', amount: new Decimal('1.5') }])
    expect(dispatch(advance(first, 3001).state, { type: 'collect' }).events)
      .toEqual([{ type: 'collected', amount: new Decimal(1) }])
  })

  it('settles once at the exact deadline and discards excess elapsed time', () => {
    const initial = createRun()
    const before = advance(initial, 179_999).state
    expect(before.phase).toBe('running')
    const result = advance(before, 99_000)
    expect(result.state.elapsedMs).toBe(180_000)
    expect(result.state.light.toString()).toBe('360')
    expect(result.state.phase).toBe('awaitingRestart')
    expect(result.events).toEqual([{ type: 'runExpired', runId: 1, fragments: new Decimal(1) }])
    expect(advance(result.state, 500_000)).toEqual({ state: result.state, events: [] })
    expect(dispatch(result.state, { type: 'collect' }).state).toBe(result.state)
  })

  it('honors the 300-second shared cap and applies clockwork on restart', () => {
    const initial = createRun({ fragments: new Decimal(12), upgrades: { clockwork: 7 } })
    const reinforced = dispatch({ ...initial, light: new Decimal(5000), durationMs: 298_000 },
      { type: 'buyUpgrade', id: 'breakwater' }).state
    expect(reinforced.durationMs).toBe(300_000)
    expect(dispatch(reinforced, { type: 'buyUpgrade', id: 'breakwater' }).state).toBe(reinforced)
    const expired = advance(reinforced, 300_000).state
    const upgraded = dispatch(expired, { type: 'buyPermanent', id: 'clockwork' }).state
    expect(upgraded.meta.upgrades.clockwork).toBe(8)
    const restart = dispatch(upgraded, { type: 'startRun' }).state
    expect(restart).toMatchObject({ runId: 2, phase: 'running', durationMs: 300_000, upgrades: {} })
    expect(restart.meta.fragments.toString()).toBe('7')
  })

  it('keeps opening bonuses out of earned light and caps credited production', () => {
    const initial = createRun({ fragments: new Decimal(0), upgrades: { reserve: 49, first_assistant: 1 } })
    expect(initial.totalLight.isZero()).toBe(true)
    expect(initial.upgrades.assistant_tom).toBe(1)
    const next = advance(initial, 100_000).state
    expect(next.light.toString()).toBe('5000')
    expect(next.totalLight.toString()).toBe('100')
  })

  it('requires an explicit purchase prior to expiry and freezes an achieved ending', () => {
    const eligible = { ...createRun(), light: new Decimal(4000), elapsedMs: 179_999 }
    const ended = dispatch(eligible, { type: 'buyEnding', id: 'ending_lantern_of_dawn' }).state
    expect(ended.phase).toBe('ended')
    expect(ended.light.isZero()).toBe(true)
    expect(advance(ended, 1)).toEqual({ state: ended, events: [] })
    const expired = advance(eligible, 1).state
    expect(dispatch(expired, { type: 'buyEnding' }).state).toBe(expired)
  })
})

describe('save storage', () => {
  it('round-trips decimal state, including fractional timestamps within a run', () => {
    const initial = { ...createRun(), light: new Decimal('12.34567890123456789') }
    const snapshot = createSave(advance(initial, 123.5).state, 5500, 2)
    expect(decode(encode(snapshot))).toEqual(snapshot)
    expect(() => decode(encode(snapshot).replace('"schemaVersion":1', '"schemaVersion":99'))).toThrow()
  })

  it('recovers the previous valid save without overwriting it with corrupt data', () => {
    const data = new Map<string, string>()
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value) },
    }
    const initial = createSave(createRun(), 1000, 0)
    commitSave(initial, storage)
    commitSave(createSave(advance(initial.state, 1000).state, 2000, 1), storage)
    expect(() => commitSave(initial, storage)).toThrow()
    storage.setItem(SAVE_KEY, 'corrupt')
    expect(loadSave(storage)).toEqual(initial)
    const recovered = settleOffline(initial, 900_000).snapshot
    commitSave(recovered, storage)
    expect(loadSave(storage)).toEqual(recovered)
  })

  it('ignores clock rollback and does not pay another reward after offline settlement', () => {
    const initial = createSave(createRun(), 1000)
    expect(settleOffline(initial, 999).snapshot).toBe(initial)
    const settled = settleOffline(initial, 800_000)
    expect(settled.snapshot.state.phase).toBe('awaitingRestart')
    expect(settled.snapshot.state.meta.fragments.toString()).toBe('1')
    const again = settleOffline(decode(encode(settled.snapshot)), 900_000)
    expect(again.events).toEqual([])
    expect(again.state.meta.fragments.toString()).toBe('1')
  })
})
