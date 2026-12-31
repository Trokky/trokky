/** The storages a site can use, each on its own empty store. Postgres is left out when no server answers. */
import { randomBytes } from 'crypto'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import { Miniflare } from 'miniflare'
import { Pool } from 'pg'
import type { D1Database } from '@cloudflare/workers-types'
import { CloudflareD1Adapter } from '../../adapters/cloudflare-d1/cloudflare-d1-adapter.js'
import { FilesystemDataAdapter } from '../../adapters/filesystem-data/filesystem-data-adapter.js'
import { PostgresDataAdapter } from '../../adapters/postgres-data/postgres-data-adapter.js'
import type { DataStorageAdapter } from '../../core/index.js'

const PG_URL = process.env.TROKKY_TEST_POSTGRES_URL ?? 'postgres://trokky:trokky@localhost:5434/postgres'

export interface TestStorage { adapter: DataStorageAdapter; dispose: () => Promise<void> }

async function filesystem(): Promise<TestStorage> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'trokky-restore-'))
  const dir = (name: string): string => path.join(root, name)
  return {
    adapter: new FilesystemDataAdapter({
      contentDir: dir('content'), usersDir: dir('users'), tokensDir: dir('tokens'), webhooksDir: dir('webhooks'),
      settingsDir: dir('settings'), auditLogsDir: dir('audit-logs'), authFlowStateDir: dir('auth-flow-state'), silent: true,
    }),
    dispose: () => fs.remove(root),
  }
}

async function postgres(): Promise<TestStorage> {
  const tablePrefix = `res_${randomBytes(4).toString('hex')}_`
  const adapter = new PostgresDataAdapter({ connection: PG_URL, tablePrefix, autoMigrate: true })
  await adapter.listUsers()
  return {
    adapter,
    dispose: async () => {
      await adapter.close?.()
      const pool = new Pool({ connectionString: PG_URL })
      const { rows } = await pool.query('SELECT tablename FROM pg_tables WHERE tablename LIKE $1', [`${tablePrefix}%`])
      for (const { tablename } of rows) await pool.query(`DROP TABLE "${tablename}" CASCADE`)
      await pool.end()
    },
  }
}

const postgresAnswers = async (): Promise<boolean> => {
  const pool = new Pool({ connectionString: PG_URL, connectionTimeoutMillis: 2000 })
  return pool.query('SELECT 1').then(() => true, () => false).finally(() => pool.end().catch(() => undefined))
}

export const storagesWithHistory: Array<[string, () => Promise<TestStorage>]> = [
  ['filesystem', filesystem],
  ...((await postgresAnswers()) ? [['Postgres', postgres] as [string, () => Promise<TestStorage>]] : []),
]

async function d1(): Promise<TestStorage> {
  const mf = new Miniflare({
    modules: true,
    script: 'export default { fetch: () => new Response(null, { status: 204 }) }',
    d1Databases: { DB: `test-${randomBytes(6).toString('hex')}` },
  })
  const database = (await mf.getD1Database('DB')) as unknown as D1Database
  return { adapter: new CloudflareD1Adapter({ database, autoMigrate: true }), dispose: () => mf.dispose() }
}

export const allStorages: Array<[string, () => Promise<TestStorage>]> = [...storagesWithHistory, ['Cloudflare D1', d1]]
