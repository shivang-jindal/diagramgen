import { test } from 'node:test'
import assert from 'node:assert/strict'
import { run, type CliIO } from '../src/cli.ts'

interface TestIO extends CliIO {
  out: string[]
  err: string[]
  written: Map<string, string>
}

interface WatchHandle {
  path: string
  onChange: () => void
  stopped: boolean
}

function captureIO(files: Record<string, string> = {}): TestIO {
  const out: string[] = []
  const err: string[] = []
  const written = new Map<string, string>()
  return {
    out,
    err,
    written,
    stdout: text => out.push(text),
    stderr: text => err.push(text),
    readFile: path => {
      const contents = files[path]
      if (contents === undefined) throw new Error(`ENOENT: no such file or directory, open '${path}'`)
      return contents
    },
    writeFile: (path, contents) => {
      written.set(path, contents)
    },
  }
}

function watchIO(files: Record<string, string>): { io: TestIO; handles: WatchHandle[] } {
  const io = captureIO(files)
  const handles: WatchHandle[] = []
  io.watchFile = (path, onChange) => {
    const handle: WatchHandle = { path, onChange, stopped: false }
    handles.push(handle)
    return () => {
      handle.stopped = true
    }
  }
  return { io, handles }
}

const FLOW = `flow
A[Start] -> B[Next]
`

test('--watch needs --out', () => {
  const { io } = watchIO({ 'flow.dsl': FLOW })
  assert.equal(run(['render', 'flow.dsl', '--watch'], io), 2)
  assert.match(io.err.join(''), /"--watch" needs "--out <path>"/)
})

test('--watch is only valid for render', () => {
  const { io } = watchIO({ 'flow.dsl': FLOW })
  assert.equal(run(['check', 'flow.dsl', '--watch'], io), 2)
  assert.match(io.err.join(''), /"--watch" is only valid for "render"/)
})

test('--watch without a file watcher in the environment is a usage error', () => {
  const io = captureIO({ 'flow.dsl': FLOW })
  assert.equal(run(['render', 'flow.dsl', '--out', 'flow.svg', '--watch'], io), 2)
  assert.match(io.err.join(''), /watch mode is not available/)
})

test('--watch renders once, then re-renders on every change', () => {
  const files: Record<string, string> = { 'flow.dsl': FLOW }
  const { io, handles } = watchIO(files)
  assert.equal(run(['render', 'flow.dsl', '--out', 'flow.svg', '-w'], io), 0)
  assert.equal(handles.length, 1)
  assert.equal(handles[0]!.path, 'flow.dsl')
  assert.equal(io.written.get('flow.svg')?.startsWith('<svg'), true)
  assert.match(io.err.join(''), /watching flow\.dsl/)

  files['flow.dsl'] = `flow
A[Start] -> C[Changed]
`
  handles[0]!.onChange()
  assert.match(io.written.get('flow.svg') ?? '', /Changed/)
  assert.doesNotMatch(io.written.get('flow.svg') ?? '', /Next/)
})

test('--watch keeps the previous SVG when a rebuild fails', () => {
  const files: Record<string, string> = { 'flow.dsl': FLOW }
  const { io, handles } = watchIO(files)
  assert.equal(run(['render', 'flow.dsl', '--out', 'flow.svg', '--watch'], io), 0)
  const before = io.written.get('flow.svg')

  files['flow.dsl'] = 'flow\nA[Start] ->\n'
  handles[0]!.onChange()
  assert.equal(io.written.get('flow.svg'), before)
  assert.match(io.err.join(''), /rebuild failed/)
})

test('--watch does not start when the first render fails', () => {
  const { io, handles } = watchIO({ 'flow.dsl': 'flow\nA[Start] ->\n' })
  assert.equal(run(['render', 'flow.dsl', '--out', 'flow.svg', '--watch'], io), 1)
  assert.equal(handles.length, 0)
})

test('--help documents --watch', () => {
  const io = captureIO()
  assert.equal(run(['--help'], io), 0)
  assert.match(io.out.join(''), /--watch/)
})
