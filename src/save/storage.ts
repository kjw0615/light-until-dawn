import Decimal from 'decimal.js'
import { advance, type GameState, type Levels, type Phase, type Transition } from '../core/engine'
import { permanentUpgrades, rules, runUpgrades, type UpgradeRule } from '../data/rules'

export const SAVE_KEY = 'light-until-dawn.save'
export const SAVE_BACKUP_KEY = SAVE_KEY + '.backup'
export const SCHEMA_VERSION = 1

export interface SaveSnapshot {
  readonly schemaVersion: typeof SCHEMA_VERSION
  readonly rulesVersion: number
  readonly revision: number
  readonly simulatedAtEpochMs: number
  readonly state: GameState
}

type SaveStorage = Pick<Storage, 'getItem' | 'setItem'>

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a save object')
  return value as Record<string, unknown>
}

function integer(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Invalid ' + label)
  return value
}

function milliseconds(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('Invalid ' + label)
  return value
}

function decimal(value: unknown): Decimal {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)) {
    throw new Error('Invalid decimal representation')
  }
  const result = new Decimal(value)
  if (!result.isFinite()) throw new Error('Invalid decimal amount')
  return result
}

function levels<Id extends string>(value: unknown, definitions: Readonly<Record<Id, UpgradeRule>>): Levels<Id> {
  const result: Partial<Record<Id, number>> = {}
  for (const [id, raw] of Object.entries(object(value))) {
    if (!Object.hasOwn(definitions, id)) throw new Error('Unknown upgrade ' + id)
    const key = id as Id
    const amount = integer(raw, id)
    if (amount > (definitions[key].maxLevel ?? Infinity)) throw new Error('Invalid upgrade level ' + id)
    result[key] = amount
  }
  return result
}

export function migrate(input: unknown): Record<string, unknown> {
  const save = object(input)
  switch (save.schemaVersion) {
    case SCHEMA_VERSION:
      return save
    default:
      throw new Error('Unsupported save schema version')
  }
}

export function encode(snapshot: SaveSnapshot): string {
  return JSON.stringify(snapshot)
}

export function decode(serialized: string): SaveSnapshot {
  const save = migrate(JSON.parse(serialized))
  const rulesVersion = integer(save.rulesVersion, 'rules version')
  if (rulesVersion !== rules.version) throw new Error('Unsupported rules version')
  const raw = object(save.state)
  const phase = raw.phase as Phase
  if (phase !== 'running' && phase !== 'awaitingRestart' && phase !== 'ended') throw new Error('Invalid phase')
  const durationMs = integer(raw.durationMs, 'duration')
  const elapsedMs = milliseconds(raw.elapsedMs, 'elapsed time')
  if (durationMs < rules.timer.baseMs || durationMs > rules.timer.maxMs || elapsedMs > durationMs
    || (phase === 'awaitingRestart') !== (elapsedMs === durationMs)) throw new Error('Invalid timer state')
  const lastCollectMs = raw.lastCollectMs === null ? null : milliseconds(raw.lastCollectMs, 'last collect time')
  if (lastCollectMs !== null && lastCollectMs > elapsedMs) throw new Error('Invalid collect time')
  const runId = integer(raw.runId, 'run ID')
  if (runId === 0) throw new Error('Invalid run ID')
  const meta = object(raw.meta)
  return {
    schemaVersion: SCHEMA_VERSION,
    rulesVersion,
    revision: integer(save.revision, 'revision'),
    simulatedAtEpochMs: integer(save.simulatedAtEpochMs, 'checkpoint time'),
    state: {
      phase, runId, elapsedMs, durationMs, lastCollectMs,
      light: decimal(raw.light),
      totalLight: decimal(raw.totalLight),
      upgrades: levels(raw.upgrades, runUpgrades),
      meta: { fragments: decimal(meta.fragments), upgrades: levels(meta.upgrades, permanentUpgrades) },
    },
  }
}

export function createSave(state: GameState, simulatedAtEpochMs: number, revision = 0): SaveSnapshot {
  return { schemaVersion: SCHEMA_VERSION, rulesVersion: rules.version, revision, simulatedAtEpochMs, state }
}

export function settleOffline(snapshot: SaveSnapshot, nowEpochMs: number): Transition & { snapshot: SaveSnapshot } {
  const now = Math.max(integer(nowEpochMs, 'current time'), snapshot.simulatedAtEpochMs)
  const result = advance(snapshot.state, now - snapshot.simulatedAtEpochMs)
  if (now === snapshot.simulatedAtEpochMs && result.state === snapshot.state) return { ...result, snapshot }
  return { ...result, snapshot: createSave(result.state, now, snapshot.revision + 1) }
}

function readSave(data: string | null): SaveSnapshot | null {
  if (data === null) return null
  try {
    return decode(data)
  } catch {
    return null
  }
}

export function loadSave(storage: SaveStorage = localStorage): SaveSnapshot | null {
  return readSave(storage.getItem(SAVE_KEY)) ?? readSave(storage.getItem(SAVE_BACKUP_KEY))
}

export function commitSave(snapshot: SaveSnapshot, storage: SaveStorage = localStorage): void {
  const serialized = encode(snapshot)
  decode(serialized)
  const previous = storage.getItem(SAVE_KEY)
  const current = readSave(previous) ?? readSave(storage.getItem(SAVE_BACKUP_KEY))
  if (current && (snapshot.revision < current.revision || snapshot.simulatedAtEpochMs < current.simulatedAtEpochMs)) {
    throw new Error('Cannot overwrite a newer checkpoint')
  }
  if (previous !== null && readSave(previous)) storage.setItem(SAVE_BACKUP_KEY, previous)
  storage.setItem(SAVE_KEY, serialized)
}
