import Decimal from 'decimal.js'
import { rules as defaultRules, type PermanentUpgradeId, type RunUpgradeId, type UpgradeRule } from '../data/rules'
import { createPlayer, createResources, getBagCapacity, interact as interactWorld, respawnResources,
  type Interaction, type PlayerState, type Resources } from './world'

export { stepMovement } from './world'

export type Phase = 'running' | 'awaitingRestart' | 'ended'
export type Levels<Id extends string> = Readonly<Partial<Record<Id, number>>>

export interface MetaState {
  readonly fragments: Decimal
  readonly upgrades: Levels<PermanentUpgradeId>
}

export interface GameState {
  readonly phase: Phase
  readonly runId: number
  readonly elapsedMs: number
  readonly durationMs: number
  readonly light: Decimal
  readonly totalLight: Decimal
  readonly player: PlayerState
  readonly resources: Resources
  // Read compatibility for the M1 ending screen while the UI is being replaced.
  readonly upgrades: Levels<RunUpgradeId | 'fisher_contract'>
  readonly meta: MetaState
}

export type Command =
  | ({ type: 'interact' } & Interaction)
  | { type: 'collect' } // M1 input is accepted as a no-op while the renderer is being replaced.
  | { type: 'buyUpgrade'; id: RunUpgradeId }
  | { type: 'buyPermanent'; id: PermanentUpgradeId }
  | { type: 'buyEnding'; id?: 'ending_lantern_of_dawn' }
  | { type: 'startRun' }

export type GameEvent =
  | { type: 'collected' | 'pumped' | 'deposited'; entityId: Interaction['entityId']; amount: Decimal }
  | { type: 'upgradePurchased'; id: RunUpgradeId | PermanentUpgradeId | 'fisher_contract' }
  | { type: 'stormWarning' }
  | { type: 'runExpired'; runId: number; fragments: Decimal }
  | { type: 'runStarted'; runId: number }
  | { type: 'endingPurchased'; id: 'ending_lantern_of_dawn' }

export interface Transition {
  readonly state: GameState
  readonly events: readonly GameEvent[]
}

const level = <Id extends string>(levels: Levels<Id>, id: Id) => levels[id] ?? 0
const unchanged = (state: GameState): Transition => ({ state, events: [] })

export function createRun(
  meta: MetaState = { fragments: new Decimal(0), upgrades: {} },
  rules = defaultRules,
  runId = 1,
): GameState {
  const upgrades = {}
  return {
    phase: 'running', runId, elapsedMs: 0,
    durationMs: Math.min(rules.timer.maxMs,
      rules.timer.baseMs + level(meta.upgrades, 'clockwork') * rules.timer.clockworkMs),
    light: new Decimal(rules.economy.reservePerLevel).mul(level(meta.upgrades, 'reserve')),
    totalLight: new Decimal(0),
    player: createPlayer({ upgrades, meta }, rules),
    resources: createResources(),
    upgrades,
    meta,
  }
}

export function getRemainingMs(state: GameState): number {
  return Math.max(0, state.durationMs - state.elapsedMs)
}

/** Compatibility for the M1 HUD. The storage limit is the bag capacity. */
export const getCapacity = getBagCapacity

/** Compatibility for the M1 HUD. Light is earned by explicit interactions. */
export function getProductionRate(_state: GameState): Decimal {
  return new Decimal(0)
}

export function getUpgradeCost(id: RunUpgradeId | PermanentUpgradeId, currentLevel: number, rules = defaultRules): Decimal {
  if (id === 'clockwork') return new Decimal(rules.permanentUpgrades.clockwork.baseCost).plus(Math.floor(currentLevel / 2))
  const rule: UpgradeRule = Object.hasOwn(rules.runUpgrades, id)
    ? rules.runUpgrades[id as RunUpgradeId]
    : rules.permanentUpgrades[id as PermanentUpgradeId]
  return new Decimal(rule.baseCost).mul(new Decimal(rule.costGrowth).pow(currentLevel)).ceil()
}

function getReward(state: GameState, rules: typeof defaultRules): Decimal {
  const thresholds = ['10000', '100000', '1000000'].filter(value => state.totalLight.gte(value)).length
  return new Decimal(1 + thresholds)
    .mul(new Decimal(rules.economy.rewindRewardBonus).mul(level(state.meta.upgrades, 'rewind_acceleration')).plus(1))
}

export function advance(
  state: GameState, elapsedMs: number, rules = defaultRules, options: { paused?: boolean } = {},
): Transition {
  if (options.paused || state.phase !== 'running' || !Number.isFinite(elapsedMs) || elapsedMs < 0) return unchanged(state)
  const remaining = getRemainingMs(state)
  const consumed = Math.min(remaining, elapsedMs)
  if (consumed === 0 && remaining > 0) return unchanged(state)
  if (consumed === remaining) {
    const fragments = getReward(state, rules)
    return {
      state: {
        ...state, elapsedMs: state.durationMs, phase: 'awaitingRestart',
        meta: { ...state.meta, fragments: state.meta.fragments.plus(fragments) },
      },
      events: [{ type: 'runExpired', runId: state.runId, fragments }],
    }
  }
  const nextElapsed = state.elapsedMs + consumed
  const next = { ...state, elapsedMs: nextElapsed, resources: respawnResources(state.resources, nextElapsed) }
  const warningMs = rules.timer.warningMs * (level(state.meta.upgrades, 'foresight') ? 2 : 1)
  const warning = remaining > warningMs && getRemainingMs(next) <= warningMs
  return { state: next, events: warning ? [{ type: 'stormWarning' }] : [] }
}

export function interact(state: GameState, request: Interaction, rules = defaultRules): Transition {
  const result = interactWorld(state, request, rules)
  if (!result) return unchanged(state)
  const credited = result.kind === 'deposited' ? result.amount : 0
  return {
    state: {
      ...state, player: result.player, resources: result.resources,
      light: state.light.plus(credited), totalLight: state.totalLight.plus(credited),
    },
    events: [{ type: result.kind, entityId: request.entityId, amount: result.amount }],
  }
}

export function dispatch(state: GameState, command: Command, rules = defaultRules): Transition {
  if (state.phase === 'awaitingRestart') {
    if (command.type === 'startRun') {
      const next = createRun(state.meta, rules, state.runId + 1)
      return { state: next, events: [{ type: 'runStarted', runId: next.runId }] }
    }
    if (command.type === 'buyPermanent' && Object.hasOwn(rules.permanentUpgrades, command.id)) {
      const current = level(state.meta.upgrades, command.id)
      const rule: UpgradeRule = rules.permanentUpgrades[command.id]
      if (current >= (rule.maxLevel ?? Infinity)) return unchanged(state)
      const price = getUpgradeCost(command.id, current, rules)
      if (state.meta.fragments.lt(price)) return unchanged(state)
      const meta = { fragments: state.meta.fragments.minus(price), upgrades: { ...state.meta.upgrades, [command.id]: current + 1 } }
      return { state: { ...state, meta }, events: [{ type: 'upgradePurchased', id: command.id }] }
    }
    return unchanged(state)
  }
  if (state.phase !== 'running' || getRemainingMs(state) === 0) return unchanged(state)

  switch (command.type) {
    case 'interact':
      return interact(state, command, rules)
    case 'buyUpgrade': {
      if (!Object.hasOwn(rules.runUpgrades, command.id)) return unchanged(state)
      const current = level(state.upgrades, command.id)
      const rule: UpgradeRule = rules.runUpgrades[command.id]
      if (current >= (rule.maxLevel ?? Infinity)) return unchanged(state)
      const price = getUpgradeCost(command.id, current, rules)
      if (state.light.lt(price)) return unchanged(state)
      const durationMs = command.id === 'breakwater'
        ? Math.min(rules.timer.maxMs, state.durationMs + rules.timer.breakwaterMs)
        : state.durationMs
      if (command.id === 'breakwater' && durationMs === state.durationMs) return unchanged(state)
      const upgrades = { ...state.upgrades, [command.id]: current + 1 }
      return {
        state: {
          ...state, durationMs, light: state.light.minus(price), upgrades,
          player: { ...state.player, capacity: getBagCapacity({ upgrades, meta: state.meta }, rules) },
        },
        events: [{ type: 'upgradePurchased', id: command.id }],
      }
    }
    case 'buyEnding':
      if ((command.id !== undefined && command.id !== rules.ending.id) || state.light.lt(rules.ending.cost)) return unchanged(state)
      return {
        state: { ...state, phase: 'ended', light: state.light.minus(rules.ending.cost) },
        events: [{ type: 'endingPurchased', id: rules.ending.id }],
      }
    default:
      return unchanged(state)
  }
}
