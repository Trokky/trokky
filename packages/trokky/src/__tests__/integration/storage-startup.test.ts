/**
 * TrokkyExpress.create waits for the data storage before it builds anything on it, and closes it
 * when the setup fails. The retries themselves are in adapters/postgres-data.test.ts.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

import '../../adapters/filesystem-media/index.js'
import { FilesystemDataAdapter } from '../../adapters/filesystem-data/index.js'
import { getAdapterRegistry } from '../../core/adapters/registry.js'
import { TrokkyExpress } from '../../integrations/express/index.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trokky-storage-startup-'))
fs.mkdirSync(`${dir}/media`)
const waitUntilReady = vi.fn(async (): Promise<void> => undefined)
const close = vi.fn(async (): Promise<void> => undefined)
const listWebhooks = vi.fn(async (): Promise<never[]> => [])

class SlowDataAdapter extends FilesystemDataAdapter {
  waitUntilReady = waitUntilReady
  close = close
  listWebhooks = listWebhooks
}

getAdapterRegistry().register({
  name: 'slow-data',
  type: 'data',
  factory: async () => new SlowDataAdapter({
    contentDir: `${dir}/content`, usersDir: `${dir}/users`, tokensDir: `${dir}/tokens`, settingsDir: `${dir}/settings`,
    webhooksDir: `${dir}/webhooks`, authFlowStateDir: `${dir}/flow`, auditLogsDir: `${dir}/audit`
  })
})

const create = (mediaAdapter = 'filesystem-media'): Promise<unknown> =>
  TrokkyExpress.create({
    schemas: [{ name: 'post', type: 'document', fields: { title: { type: 'string' } } }],
    security: { jwtSecret: 'k3Jx9pQ2vL7mN4rT8wY1zA6bC5dE0fGhIjKlMnOp' },
    storage: { data: { adapter: 'slow-data', options: {} }, media: { adapter: mediaAdapter, options: { mediaDir: `${dir}/media`, createDirs: false } } }
  } as never)

/** Lets everything that does not wait run */
const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 50))

describe('data storage at startup', () => {
  beforeEach(() => vi.clearAllMocks())
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('should not use the storage before it is ready', async () => {
    let answer = (): void => undefined
    waitUntilReady.mockReturnValueOnce(new Promise<void>(resolve => { answer = resolve }))
    const creating = create()
    await vi.waitFor(() => expect(waitUntilReady).toHaveBeenCalled())
    await settle()
    expect(listWebhooks).not.toHaveBeenCalled()
    answer()
    await expect(creating).resolves.toBeDefined()
    expect(listWebhooks).toHaveBeenCalledTimes(1)
    expect(close).not.toHaveBeenCalled()
  })

  it('should fail, and close the storage, when the storage refuses for good', async () => {
    waitUntilReady.mockRejectedValueOnce(new Error('password authentication failed'))
    await expect(create()).rejects.toThrow('password authentication failed')
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('should start only once the stored webhooks are read', async () => {
    let answer = (): void => undefined
    listWebhooks.mockReturnValueOnce(new Promise<never[]>(resolve => { answer = () => resolve([]) }))
    let started = false
    const creating = create().then(() => { started = true })
    await vi.waitFor(() => expect(listWebhooks).toHaveBeenCalled())
    await settle()
    expect(started).toBe(false)
    answer()
    await creating
  })

  it('should start all the same when the stored webhooks can not be read', async () => {
    listWebhooks.mockRejectedValueOnce(new Error('no'))
    await expect(create()).resolves.toBeDefined()
  })

  it('should close the data storage when the media storage fails', async () => {
    await expect(create('missing-media')).rejects.toThrow('missing-media')
    expect(close).toHaveBeenCalledTimes(1)
  })
})
