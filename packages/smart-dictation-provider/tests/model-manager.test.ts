import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ModelManager, type ModelAsset, type ModelSnapshot } from '../src/model-manager'

const modelBytes = Buffer.from('tiny-model')
const vocabBytes = Buffer.from('a 0\n<blk> 1\n')
const modelSha = createHash('sha256').update(modelBytes).digest('hex')
const vocabSha = createHash('sha256').update(vocabBytes).digest('hex')

let server: Server | undefined
let root: string | undefined
let requests = 0

async function startServer(delayMs = 0): Promise<string> {
  server = createServer((request, response) => {
    requests += 1
    const body = request.url === '/model.onnx' ? modelBytes : request.url === '/vocab.txt' ? vocabBytes : undefined
    if (!body) {
      response.writeHead(404).end()
      return
    }
    const send = () => {
      response.writeHead(200, { 'content-length': String(body.length) })
      response.end(body)
    }
    if (delayMs > 0) setTimeout(send, delayMs)
    else send()
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('no server address')
  return `http://127.0.0.1:${address.port}`
}

function assets(base: string, overrideModelSha = modelSha): ModelAsset[] {
  return [
    {
      filename: 'model.onnx', bytes: modelBytes.length, sha256: overrideModelSha,
      urls: { test: `${base}/model.onnx`, mirror: `${base}/model.onnx` }
    },
    {
      filename: 'vocab.txt', bytes: vocabBytes.length, sha256: vocabSha,
      urls: { test: `${base}/vocab.txt`, mirror: `${base}/vocab.txt` }
    }
  ]
}

async function manager(base: string, overrideModelSha?: string): Promise<ModelManager> {
  root = await mkdtemp(join(tmpdir(), 'smart-dictation-model-'))
  return new ModelManager({
    root,
    assets: assets(base, overrideModelSha),
    defaultSource: 'test'
  })
}

afterEach(async () => {
  await new Promise<void>((resolve) => server ? (server.closeAllConnections?.(), server.close(() => resolve())) : resolve())
  server = undefined
  requests = 0
  if (root) await rm(root, { recursive: true, force: true })
  root = undefined
})

describe('ModelManager', () => {
  it('downloads, verifies and atomically renames assets', async () => {
    const base = await startServer()
    const subject = await manager(base)
    const states: ModelSnapshot[] = []
    subject.subscribe((snapshot) => states.push(snapshot))

    await subject.prepare({ downloadSource: 'test' })

    expect(subject.snapshot().state).toBe('ready')
    expect(await readFile(join(root!, 'model.onnx'))).toEqual(modelBytes)
    expect(existsSync(join(root!, 'model.onnx.part'))).toBe(false)
    const names = await readdir(root!)
    expect(names.some((name) => name.startsWith('model.onnx.part'))).toBe(false)
    expect(names).not.toContain('.prepare.lock')
    expect(states.some((item) => item.state === 'checking' && item.step === 'verify')).toBe(true)
    expect(states.some((item) => item.state === 'downloading')).toBe(true)
    expect(states.at(-1)?.state).toBe('ready')
  })

  it('is idempotent and does not download a second time', async () => {
    const base = await startServer()
    const subject = await manager(base)
    await subject.prepare({ downloadSource: 'test' })
    const count = requests
    await subject.prepare({ downloadSource: 'test' })
    expect(requests).toBe(count)
  })

  it('classifies an integrity error, removes .part and leaves no final file', async () => {
    const base = await startServer()
    const subject = await manager(base, '0'.repeat(64))

    await expect(subject.prepare({ downloadSource: 'test' })).rejects.toThrow(/integrity/i)
    expect(subject.snapshot().state).toBe('failed')
    expect(subject.snapshot().error?.kind).toBe('integrity')
    expect(existsSync(join(root!, 'model.onnx.part'))).toBe(false)
    expect(existsSync(join(root!, 'model.onnx'))).toBe(false)
  })

  it('cancels an in-flight download and removes .part', async () => {
    const base = await startServer(300)
    const subject = await manager(base)
    const preparing = subject.prepare({ downloadSource: 'test' })
    while (subject.snapshot().state !== 'downloading') await new Promise((resolve) => setTimeout(resolve, 10))

    await subject.cancel()
    await expect(preparing).rejects.toThrow(/cancel/i)
    expect(subject.snapshot().state).toBe('cancelled')
    expect(existsSync(join(root!, 'model.onnx.part'))).toBe(false)
  })

  it('rejects changing the source while a download is active', async () => {
    const base = await startServer(300)
    const subject = await manager(base)
    const preparing = subject.prepare({ downloadSource: 'test' })
    while (subject.snapshot().state !== 'downloading') await new Promise((resolve) => setTimeout(resolve, 10))

    await expect(subject.prepare({ downloadSource: 'mirror' })).rejects.toThrow(/source/i)
    await subject.cancel()
    await preparing.catch(() => undefined)
    expect(subject.snapshot().state).toBe('cancelled')
  })

  it('rejects an unknown source without downloading', async () => {
    const base = await startServer()
    const subject = await manager(base)
    await expect(subject.prepare({ downloadSource: 'missing' })).rejects.toThrow(/source/i)
    expect(requests).toBe(0)
    expect(subject.snapshot().state).toBe('failed')
  })
})

describe('ModelManager recovery', () => {
  it('replaces a corrupt existing file after an integrity mismatch', async () => {
    const base = await startServer()
    const subject = await manager(base)
    const { writeFile } = await import('node:fs/promises')
    await writeFile(join(root!, 'model.onnx'), 'corrupt-existing-file')

    await subject.prepare({ downloadSource: 'test' })

    expect(subject.snapshot().state).toBe('ready')
    expect(await readFile(join(root!, 'model.onnx'))).toEqual(modelBytes)
    expect(requests).toBeGreaterThan(0)
  })
})

describe('ModelManager disk hygiene', () => {
  it('uses unique exclusive .part files and cleans them on integrity failure', async () => {
    const base = await startServer(40)
    const first = await manager(base)
    const second = new ModelManager({ root: root!, assets: assets(base), defaultSource: 'test' })
    const jobs = [first.prepare({ downloadSource: 'test' }), second.prepare({ downloadSource: 'test' })]
    await Promise.all(jobs)
    expect(requests).toBe(2)
    expect((await readdir(root!)).some((name) => name.includes('.part-'))).toBe(false)
  })

  it('retains only a bounded number of corrupt artifacts', async () => {
    const base = await startServer()
    const subject = await manager(base)
    for (let index = 0; index < 5; index += 1) {
      await writeFile(join(root!, 'model.onnx'), `corrupt-${index}`)
      await subject.prepare({ downloadSource: 'test' })
    }
    const bad = (await readdir(root!)).filter((name) => name.startsWith('model.onnx.bad-'))
    expect(bad.length).toBeGreaterThan(0)
    expect(bad.length).toBeLessThanOrEqual(3)
    expect(await readFile(join(root!, 'model.onnx'))).toEqual(modelBytes)
  })

  it('times out a stalled download and removes its temporary file', async () => {
    const base = await startServer(400)
    root = await mkdtemp(join(tmpdir(), 'smart-dictation-model-timeout-'))
    const subject = new ModelManager({
      root,
      assets: assets(base),
      defaultSource: 'test',
      downloadTimeoutMs: 50
    })
    await expect(subject.prepare({ downloadSource: 'test' })).rejects.toThrow(/timed out|network/i)
    expect(subject.snapshot().state).toBe('failed')
    expect(subject.snapshot().error?.kind).toBe('network')
    const names = await readdir(root)
    expect(names.some((name) => name.startsWith('model.onnx.part'))).toBe(false)
    expect(names).not.toContain('.prepare.lock')
  })
})

describe('ModelManager.verify', () => {
  it('accepts intact ready files and rejects a file changed on disk', async () => {
    const base = await startServer()
    const subject = await manager(base)
    await subject.prepare({ downloadSource: 'test' })
    await expect(subject.verify()).resolves.toBeUndefined()

    await writeFile(join(root!, 'model.onnx'), 'tampered-after-download')
    await expect(subject.verify()).rejects.toThrow(/integrity check failed/u)
  })
})
