export interface Env {
  DB?: D1Database
  ASSETS?: Fetcher
  TOOLBOX_TOKEN?: string
}

export type { Mode, Field, PlayerProfile, Settings, Pin, Progress } from '../../web/src/types.ts'
export type { Personal, Backup } from '../../web/src/personal.ts'
