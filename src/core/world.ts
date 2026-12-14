import Decimal from 'decimal.js'
import { field, type EntityId, type PointXZ, type ResourceSlotId } from '../data/field'
import { rules as defaultRules, type PermanentUpgradeId, type Rules, type RunUpgradeId } from '../data/rules'

export interface PlayerState extends PointXZ {
  readonly facing: number
  readonly carriedLight: Decimal
  readonly capacity: Decimal
  readonly lastDepositMs: number | null
}

export interface ResourceState {
  readonly spawnGeneration: number
  readonly remaining: number
  readonly readyAtMs: number
}

export type Resources = Readonly<Record<ResourceSlotId, ResourceState>>
export type MovementInput = PointXZ

export interface Interaction {
  readonly runId: number
  readonly entityId: EntityId
  readonly spawnGeneration: number
}

interface WorldState {
  readonly phase: 'running' | 'awaitingRestart' | 'ended'
  readonly runId: number
  readonly elapsedMs: number
  readonly durationMs: number
  readonly player: PlayerState
  readonly resources: Resources
  readonly upgrades: Readonly<Partial<Record<RunUpgradeId, number>>>
  readonly meta: { readonly upgrades: Readonly<Partial<Record<PermanentUpgradeId, number>>> }
}

type Build = Pick<WorldState, 'upgrades' | 'meta'>

export function getBagCapacity(state: Build, rules = defaultRules): Decimal {
  const levels = (state.upgrades.large_bag ?? 0) + (state.meta.upgrades.prepared_bag ?? 0)
  return new Decimal(rules.economy.baseBag).plus(new Decimal(rules.economy.bagPerLevel).mul(levels))
    .mul(state.upgrades.handcart ? rules.economy.cartCapacityMultiplier : 1)
}

export function createPlayer(state: Build, rules = defaultRules): PlayerState {
  return { ...field.start, facing: 0, carriedLight: new Decimal(0), capacity: getBagCapacity(state, rules), lastDepositMs: null }
}

export function createResources(): Resources {
  return Object.fromEntries(field.slots.map(slot => [
    slot.id, { spawnGeneration: 0, remaining: slot.kind === 'driftwood' ? slot.amount : 0, readyAtMs: 0 },
  ])) as Resources
}

export function respawnResources(resources: Resources, nowMs: number): Resources {
  let next = resources
  for (const slot of field.slots) {
    const resource = resources[slot.id]
    if (slot.kind === 'driftwood' && resource.remaining === 0 && nowMs >= resource.readyAtMs) {
      next = { ...next, [slot.id]: { spawnGeneration: resource.spawnGeneration + 1, remaining: slot.amount, readyAtMs: 0 } }
    }
  }
  return next
}

export function getMoveSpeed(state: Build, rules = defaultRules): number {
  const { movement } = rules
  return movement.speed * (1 + movement.bootsBonus * (state.upgrades.sturdy_boots ?? 0))
    * (1 + movement.legsBonus * (state.meta.upgrades.strong_legs ?? 0))
    * (state.upgrades.handcart ? movement.cartMultiplier : 1)
}

export function getInteractionRadius(state: Build, rules = defaultRules): number {
  return rules.movement.radius + rules.movement.magnetBonus * (state.upgrades.hook_magnet ?? 0)
}

export function canStandAt(x: number, z: number): boolean {
  const { bounds, playerRadius: radius, obstacles } = field
  return x >= bounds.minX + radius && x <= bounds.maxX - radius
    && z >= bounds.minZ + radius && z <= bounds.maxZ - radius
    && !obstacles.some(rect => x > rect.minX - radius && x < rect.maxX + radius
      && z > rect.minZ - radius && z < rect.maxZ + radius)
}

export function stepMovement<State extends WorldState>(
  state: State, input: MovementInput, dtMs: number, rules = defaultRules,
): State {
  if (state.phase !== 'running' || !Number.isFinite(dtMs) || dtMs <= 0
    || !Number.isFinite(input.x) || !Number.isFinite(input.z)) return state
  const axisX = Math.max(-1, Math.min(1, input.x))
  const axisZ = Math.max(-1, Math.min(1, input.z))
  const magnitude = Math.hypot(axisX, axisZ)
  if (magnitude === 0) return state

  const elapsed = Math.min(dtMs, rules.movement.maxDeltaMs, state.durationMs - state.elapsedMs)
  if (elapsed <= 0) return state
  const divisor = Math.max(1, magnitude)
  const distance = getMoveSpeed(state, rules) * elapsed / 1000
  const steps = Math.max(1, Math.ceil(elapsed / rules.movement.stepMs), Math.ceil(distance / field.playerRadius))
  const dx = axisX * distance / divisor / steps
  const dz = axisZ * distance / divisor / steps
  const { bounds, playerRadius: radius } = field
  let { x, z } = state.player
  for (let i = 0; i < steps; i += 1) {
    const nextX = Math.max(bounds.minX + radius, Math.min(bounds.maxX - radius, x + dx))
    const nextZ = Math.max(bounds.minZ + radius, Math.min(bounds.maxZ - radius, z + dz))
    if (canStandAt(nextX, z)) x = nextX
    if (canStandAt(x, nextZ)) z = nextZ
  }
  return { ...state, player: { ...state.player, x, z, facing: Math.atan2(axisX, axisZ) } }
}

export function isResourceUnlocked(state: Build, id: ResourceSlotId): boolean {
  const slot = field.slots.find(candidate => candidate.id === id)
  return Boolean(slot && (state.upgrades.steel_pump ?? 0) >= slot.requiredPumpLevel)
}

function isWithinReach(state: WorldState, target: PointXZ, radius: number): boolean {
  return (state.player.x - target.x) ** 2 + (state.player.z - target.z) ** 2 <= radius ** 2
}

export interface WorldInteraction {
  readonly player: PlayerState
  readonly resources: Resources
  readonly amount: Decimal
  readonly kind: 'collected' | 'pumped' | 'deposited'
}

export function interact(state: WorldState, request: Interaction, rules: Rules = defaultRules): WorldInteraction | null {
  if (state.phase !== 'running' || state.elapsedMs >= state.durationMs || state.runId !== request.runId) return null
  const { player, resources, elapsedMs } = state
  const { economy } = rules
  const radius = getInteractionRadius(state, rules)
  const workSpeed = 1 + economy.workSpeedBonus * (state.upgrades.nimble_hands ?? 0)
  if (request.entityId === field.lighthouse.id) {
    const sinceLast = player.lastDepositMs === null ? Infinity : elapsedMs - player.lastDepositMs
    if (request.spawnGeneration !== field.lighthouse.spawnGeneration || !isWithinReach(state, field.lighthouse.position, radius)
      || player.carriedLight.isZero() || sinceLast < economy.depositCooldownMs / workSpeed) return null
    const batch = Decimal.min(player.carriedLight, economy.depositBatch)
    const combo = sinceLast <= economy.comboWindowMs ? economy.comboMultiplier : 1
    const amount = batch.mul(new Decimal(economy.lensBonus).mul(state.upgrades.bright_lens ?? 0).plus(1))
      .mul(new Decimal(economy.memoryMultiplier).pow(state.meta.upgrades.village_memory ?? 0))
      .mul(combo)
    return { kind: 'deposited', amount, resources, player: { ...player, carriedLight: player.carriedLight.minus(batch), lastDepositMs: elapsedMs } }
  }

  const slot = field.slots.find(candidate => candidate.id === request.entityId)
  if (!slot || !isResourceUnlocked(state, slot.id) || !isWithinReach(state, slot.position, radius)) return null
  const resource = resources[slot.id]
  if (resource.spawnGeneration !== request.spawnGeneration || elapsedMs < resource.readyAtMs) return null
  const pumping = slot.kind === 'pump'
  const available = pumping ? slot.amount + (state.upgrades.steel_pump ?? 0) : resource.remaining
  const amount = Decimal.min(available, player.capacity.minus(player.carriedLight))
  if (amount.lte(0)) return null
  const remaining = pumping ? 0 : resource.remaining - amount.toNumber()
  const readyAtMs = pumping ? elapsedMs + economy.pumpCooldownMs / workSpeed
    : remaining === 0 ? elapsedMs + slot.respawnMs : 0
  return {
    kind: pumping ? 'pumped' : 'collected',
    amount,
    player: { ...player, carriedLight: player.carriedLight.plus(amount) },
    resources: { ...resources, [slot.id]: { spawnGeneration: resource.spawnGeneration + 1, remaining, readyAtMs } },
  }
}
