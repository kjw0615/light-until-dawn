export interface UpgradeRule {
  name: string
  baseCost: string
  costGrowth: string
  maxLevel?: number
}

export const runUpgrades = {
  sturdy_boots: { name: '튼튼한 장화', baseCost: '12', costGrowth: '1.25' },
  hook_magnet: { name: '갈고리 자석', baseCost: '15', costGrowth: '1.25' },
  large_bag: { name: '큰 가방', baseCost: '18', costGrowth: '1.24' },
  nimble_hands: { name: '능숙한 손', baseCost: '20', costGrowth: '1.25' },
  steel_pump: { name: '강철 펌프', baseCost: '22', costGrowth: '1.23', maxLevel: 10 },
  handcart: { name: '손수레', baseCost: '40', costGrowth: '1', maxLevel: 1 },
  bright_lens: { name: '번쩍이는 렌즈', baseCost: '25', costGrowth: '1.27' },
  breakwater: { name: '방파벽 보강', baseCost: '35', costGrowth: '1.28', maxLevel: 6 },
} as const satisfies Record<string, UpgradeRule>

export const permanentUpgrades = {
  clockwork: { name: '낡은 시계태엽', baseCost: '3', costGrowth: '1', maxLevel: 8 },
  reserve: { name: '남은 한 통', baseCost: '3', costGrowth: '1.15' },
  strong_legs: { name: '단단한 다리', baseCost: '2', costGrowth: '1.15' },
  village_memory: { name: '마을의 기억', baseCost: '2', costGrowth: '1.15' },
  prepared_bag: { name: '먼저 챙겨온 가방', baseCost: '3', costGrowth: '1.15' },
  foresight: { name: '예감', baseCost: '4', costGrowth: '1', maxLevel: 1 },
  rewind_acceleration: { name: '되감기 가속', baseCost: '4', costGrowth: '1.2' },
} as const satisfies Record<string, UpgradeRule>

export type RunUpgradeId = keyof typeof runUpgrades
export type PermanentUpgradeId = keyof typeof permanentUpgrades

export const rules = {
  version: 2,
  runUpgrades,
  permanentUpgrades,
  timer: { baseMs: 180_000, maxMs: 300_000, clockworkMs: 15_000, breakwaterMs: 5_000, warningMs: 15_000 },
  movement: { speed: 3, radius: 1.5, stepMs: 1000 / 60, maxDeltaMs: 250, bootsBonus: 0.1, magnetBonus: 0.4, legsBonus: 0.08, cartMultiplier: 0.9 },
  economy: {
    baseBag: 15,
    bagPerLevel: 5,
    cartCapacityMultiplier: 2,
    reservePerLevel: '100',
    pumpCooldownMs: 500,
    depositCooldownMs: 240,
    depositBatch: 5,
    workSpeedBonus: 0.12,
    comboWindowMs: 900,
    comboMultiplier: '1.15',
    lensBonus: '0.15',
    memoryMultiplier: '1.15',
    rewindRewardBonus: '0.15',
  },
  ending: { id: 'ending_lantern_of_dawn' as const, name: '새벽의 등불', cost: '4000' },
}

export type Rules = typeof rules
