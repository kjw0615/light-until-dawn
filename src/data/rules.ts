export interface UpgradeRule {
  name: string
  baseCost: string
  costGrowth: string
  maxLevel?: number
}

export const runUpgrades = {
  ladle: { name: '큰 국자', baseCost: '10', costGrowth: '1.15' },
  bellows: { name: '손풀무', baseCost: '25', costGrowth: '1.22', maxLevel: 10 },
  assistant_tom: { name: '소년 조수 톰', baseCost: '25', costGrowth: '1.22' },
  light_capacitor: { name: '빛 축전기', baseCost: '75', costGrowth: '1.24' },
  lens_polish: { name: '등대 렌즈 연마', baseCost: '100', costGrowth: '1.25' },
  fisher_contract: { name: '마을 어부 계약', baseCost: '120', costGrowth: '1.28' },
  breakwater: { name: '폭풍 방파벽', baseCost: '85', costGrowth: '1.28', maxLevel: 6 },
} as const satisfies Record<string, UpgradeRule>

export const permanentUpgrades = {
  clockwork: { name: '낡은 시계태엽', baseCost: '3', costGrowth: '1', maxLevel: 8 },
  reserve: { name: '남은 한 통', baseCost: '3', costGrowth: '1.15' },
  skilled_hands: { name: '숙련된 손', baseCost: '2', costGrowth: '1.15' },
  village_memory: { name: '마을의 기억', baseCost: '2', costGrowth: '1.15' },
  first_assistant: { name: '첫 번째 조수', baseCost: '5', costGrowth: '1', maxLevel: 1 },
  foresight: { name: '예감', baseCost: '4', costGrowth: '1', maxLevel: 1 },
  rewind_acceleration: { name: '되감기 가속', baseCost: '4', costGrowth: '1.2' },
} as const satisfies Record<string, UpgradeRule>

export type RunUpgradeId = keyof typeof runUpgrades
export type PermanentUpgradeId = keyof typeof permanentUpgrades

export const rules = {
  version: 1,
  runUpgrades,
  permanentUpgrades,
  timer: { baseMs: 180_000, maxMs: 300_000, clockworkMs: 15_000, breakwaterMs: 5_000, warningMs: 15_000 },
  economy: {
    baseClick: '1',
    baseLightPerSecond: '2',
    baseCapacity: '5000',
    reservePerLevel: '100',
    clickMultiplier: '1.25',
    assistantMultiplier: '1.20',
    assistantRate: '0.5',
    capacitorBonus: '0.10',
    lensBonus: '0.20',
    fisherMilestone: 5,
    fisherRate: '5',
    comboMultiplier: '1.5',
    comboWindowMs: 3000,
    comboExtensionMs: 500,
    foresightBonus: '0.10',
    rewindRewardBonus: '0.15',
  },
  ending: { id: 'ending_lantern_of_dawn' as const, name: '새벽의 등불', cost: '4000' },
}

export type Rules = typeof rules
