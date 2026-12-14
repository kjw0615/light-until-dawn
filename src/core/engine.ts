import Decimal from 'decimal.js'
import { rules as defaultRules, type PermanentUpgradeId, type Rules, type RunUpgradeId, type UpgradeRule } from '../data/rules'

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
  readonly lastCollectMs: number | null
  readonly upgrades: Levels<RunUpgradeId>
  readonly meta: MetaState
}

export type Command =
  | { type: 'collect' }
  | { type: 'buyUpgrade'; id: RunUpgradeId }
  | { type: 'buyPermanent'; id: PermanentUpgradeId }
  | { type: 'buyEnding'; id?: 'ending_lantern_of_dawn' }
  | { type: 'startRun' }

export type GameEvent =
  | { type: 'collected'; amount: Decimal }
  | { type: 'upgradePurchased'; id: RunUpgradeId | PermanentUpgradeId }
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
  const upgrades = level(meta.upgrades, 'first_assistant') ? { assistant_tom: 1 } : {}
  return {
    phase: 'running', runId, elapsedMs: 0,
    durationMs: Math.min(rules.timer.maxMs,
      rules.timer.baseMs + level(meta.upgrades, 'clockwork') * rules.timer.clockworkMs),
    light: Decimal.min(rules.economy.baseCapacity,
      new Decimal(rules.economy.reservePerLevel).mul(level(meta.upgrades, 'reserve'))),
    totalLight: new Decimal(0),
    lastCollectMs: null,
    upgrades,
    meta,
  }
}

export function getRemainingMs(state: GameState): number {
  return Math.max(0, state.durationMs - state.elapsedMs)
}

export function getCapacity(state: GameState, rules = defaultRules): Decimal {
  return new Decimal(rules.economy.baseCapacity)
    .mul(new Decimal(rules.economy.capacitorBonus).mul(level(state.upgrades, 'light_capacitor')).plus(1))
}

function lensMultiplier(state: GameState, rules: Rules): Decimal {
  const lens = level(state.upgrades, 'lens_polish')
  return new Decimal(rules.economy.lensBonus).mul(lens).plus(1)
    .mul(new Decimal('1.5').pow(Math.floor(lens / 10)))
}

export function getProductionRate(state: GameState, rules = defaultRules): Decimal {
  const { economy } = rules
  const helpers = new Decimal(economy.assistantRate).mul(level(state.upgrades, 'assistant_tom'))
    .plus(new Decimal(economy.fisherRate).mul(Math.floor(level(state.upgrades, 'fisher_contract') / economy.fisherMilestone)))
    .mul(new Decimal(economy.capacitorBonus).mul(level(state.upgrades, 'light_capacitor')).plus(1))
  return new Decimal(economy.baseLightPerSecond).plus(helpers)
    .mul(new Decimal(economy.assistantMultiplier).pow(level(state.meta.upgrades, 'village_memory')))
    .mul(lensMultiplier(state, rules))
}

export function getUpgradeCost(id: RunUpgradeId | PermanentUpgradeId, currentLevel: number, rules = defaultRules): Decimal {
  if (id === 'clockwork') return new Decimal(rules.permanentUpgrades.clockwork.baseCost).plus(Math.floor(currentLevel / 2))
  const rule: UpgradeRule = Object.hasOwn(rules.runUpgrades, id)
    ? rules.runUpgrades[id as RunUpgradeId]
    : rules.permanentUpgrades[id as PermanentUpgradeId]
  return new Decimal(rule.baseCost).mul(new Decimal(rule.costGrowth).pow(currentLevel)).ceil()
}

function addLight(state: GameState, amount: Decimal, rules: Rules): GameState {
  const light = Decimal.min(getCapacity(state, rules), state.light.plus(amount))
  return { ...state, light, totalLight: state.totalLight.plus(light.minus(state.light)) }
}

function getReward(state: GameState, rules: Rules): Decimal {
  const threshold = ['10000', '100000', '1000000'].filter(value => state.totalLight.gte(value)).length
  return new Decimal(1 + threshold)
    .mul(new Decimal(rules.economy.rewindRewardBonus).mul(level(state.meta.upgrades, 'rewind_acceleration')).plus(1))
}

export function advance(state: GameState, elapsedMs: number, rules = defaultRules): Transition {
  if (state.phase !== 'running' || !Number.isFinite(elapsedMs) || elapsedMs < 0) return unchanged(state)
  const remaining = getRemainingMs(state)
  const consumed = Math.min(remaining, elapsedMs)
  if (consumed === 0 && remaining > 0) return unchanged(state)

  const next = addLight({ ...state, elapsedMs: consumed === remaining ? state.durationMs : state.elapsedMs + consumed },
    getProductionRate(state, rules).mul(consumed).div(1000), rules)
  if (consumed === remaining) {
    const fragments = getReward(next, rules)
    return {
      state: { ...next, phase: 'awaitingRestart', meta: { ...next.meta, fragments: next.meta.fragments.plus(fragments) } },
      events: [{ type: 'runExpired', runId: next.runId, fragments }],
    }
  }
  const warningMs = rules.timer.warningMs * (level(state.meta.upgrades, 'foresight') ? 2 : 1)
  const warning = remaining > warningMs && getRemainingMs(next) <= warningMs
  return { state: next, events: warning ? [{ type: 'stormWarning' }] : [] }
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
    case 'collect': {
      const { economy } = rules
      const bellows = level(state.upgrades, 'bellows')
      const combo = bellows > 0 && state.lastCollectMs !== null
        && state.elapsedMs - state.lastCollectMs <= economy.comboWindowMs + (bellows - 1) * economy.comboExtensionMs
      const next = addLight({ ...state, lastCollectMs: state.elapsedMs },
        new Decimal(economy.baseClick).plus(level(state.upgrades, 'ladle'))
          .mul(new Decimal(economy.clickMultiplier).pow(level(state.meta.upgrades, 'skilled_hands')))
          .mul(lensMultiplier(state, rules)).mul(combo ? economy.comboMultiplier : 1), rules)
      return { state: next, events: [{ type: 'collected', amount: next.light.minus(state.light) }] }
    }
    case 'buyUpgrade': {
      if (!Object.hasOwn(rules.runUpgrades, command.id)) return unchanged(state)
      const current = level(state.upgrades, command.id)
      const rule: UpgradeRule = rules.runUpgrades[command.id]
      if (current >= (rule.maxLevel ?? Infinity)) return unchanged(state)
      const price = getUpgradeCost(command.id, current, rules)
      if (state.light.lt(price)) return unchanged(state)
      const fortification = level(state.meta.upgrades, 'foresight') ? 1 + Number(rules.economy.foresightBonus) : 1
      const durationMs = command.id === 'breakwater'
        ? Math.min(rules.timer.maxMs, state.durationMs + Math.round(rules.timer.breakwaterMs * fortification))
        : state.durationMs
      if (command.id === 'breakwater' && durationMs === state.durationMs) return unchanged(state)
      return {
        state: { ...state, durationMs, light: state.light.minus(price), upgrades: { ...state.upgrades, [command.id]: current + 1 } },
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
