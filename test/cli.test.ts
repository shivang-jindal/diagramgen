import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { run, type CliIO } from '../src/cli.ts'

interface TestIO extends CliIO {
  out: string[]
  err: string[]
  written: Map<string, string>
}

function fixture(name: string): string {
  return fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))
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

function realFilesIO(): TestIO {
  const io = captureIO()
  io.readFile = path => readFileSync(path, 'utf8')
  io.writeFile = (path, contents) => writeFileSync(path, contents, 'utf8')
  return io
}

// ---------------------------------------------------------------------------
// global commands
// ---------------------------------------------------------------------------

test('--help exits 0 and documents every command', () => {
  const io = captureIO()
  assert.equal(run(['--help'], io), 0)
  const help = io.out.join('')
  assert.match(help, /diagramgen render/)
  assert.match(help, /diagramgen check/)
  assert.match(help, /--theme/)
  assert.match(help, /--direction/)
  assert.match(help, /--out/)
})

test('no arguments prints help as a usage error', () => {
  const io = captureIO()
  assert.equal(run([], io), 2)
  assert.match(io.err.join(''), /Usage:/)
})

test('--version prints the package version', () => {
  const io = captureIO()
  assert.equal(run(['--version'], io), 0)
  assert.match(io.out.join(''), /^diagramgen \d+\.\d+\.\d+\n$/)
})

test('an unknown command is a usage error', () => {
  const io = captureIO()
  assert.equal(run(['draw', 'x.dsl'], io), 2)
  assert.match(io.err.join(''), /unknown command "draw"/)
})

// ---------------------------------------------------------------------------
// render
// ---------------------------------------------------------------------------

test('render prints SVG to stdout', () => {
  const io = captureIO({ 'diagram.dsl': 'flow\nA[Start] -> B[End]\n' })
  assert.equal(run(['render', 'diagram.dsl'], io), 0)
  const svg = io.out.join('')
  assert.match(svg, /^<svg /)
  assert.match(svg, /<title id="dg-title">Flow diagram: Start, End<\/title>/)
})

test('render --out writes the file and reports it on stderr', () => {
  const io = captureIO({ 'diagram.dsl': 'flow\nA -> B\n' })
  assert.equal(run(['render', 'diagram.dsl', '--out', 'diagram.svg'], io), 0)
  assert.equal(io.out.length, 0)
  assert.match(io.err.join(''), /wrote diagram\.svg/)
  assert.match(io.written.get('diagram.svg') ?? '', /^<svg /)
})

test('render accepts inline flag values', () => {
  const io = captureIO({ 'diagram.dsl': 'flow\nA -> B\n' })
  assert.equal(run(['render', 'diagram.dsl', '--theme=dark'], io), 0)
  assert.match(io.out.join(''), /--dg-bg:#0d1117/)
})

test('--theme and --direction change the output', () => {
  const files = { 'diagram.dsl': 'flow\nA -> B -> C\n' }
  const plain = captureIO(files)
  const dark = captureIO(files)
  const tb = captureIO(files)
  run(['render', 'diagram.dsl'], plain)
  run(['render', 'diagram.dsl', '--theme', 'dark'], dark)
  run(['render', 'diagram.dsl', '--direction', 'TB'], tb)
  assert.notEqual(plain.out.join(''), dark.out.join(''))
  assert.notEqual(plain.out.join(''), tb.out.join(''))
})

test('render without a file is a usage error', () => {
  const io = captureIO()
  assert.equal(run(['render'], io), 2)
  assert.match(io.err.join(''), /missing input file/)
})

test('render with an unreadable file exits 1 with the reason', () => {
  const io = captureIO()
  assert.equal(run(['render', 'nope.dsl'], io), 1)
  assert.match(io.err.join(''), /cannot read "nope\.dsl"/)
})

test('an unknown option is a usage error', () => {
  const io = captureIO({ 'diagram.dsl': 'flow\nA -> B\n' })
  assert.equal(run(['render', 'diagram.dsl', '--color', 'red'], io), 2)
  assert.match(io.err.join(''), /unknown option "--color"/)
})

test('an option value is not taken from the next option', () => {
  const io = captureIO({ 'diagram.dsl': 'flow\nA -> B\n' })
  assert.equal(run(['render', 'diagram.dsl', '--out', '--theme', 'dark'], io), 2)
  assert.match(io.err.join(''), /missing value for "--out"/)
  assert.equal([...io.written.keys()].some(path => path.startsWith('--')), false)
})

test('an invalid theme value is a usage error', () => {
  const io = captureIO({ 'diagram.dsl': 'flow\nA -> B\n' })
  assert.equal(run(['render', 'diagram.dsl', '--theme', 'neon'], io), 2)
  assert.match(io.err.join(''), /must be "light" or "dark"/)
})

test('two input files are a usage error', () => {
  const io = captureIO({ 'a.dsl': 'flow\nA -> B\n' })
  assert.equal(run(['render', 'a.dsl', 'b.dsl'], io), 2)
  assert.match(io.err.join(''), /only one input file/)
})

test('render of an invalid diagram exits 1 with line and column', () => {
  const io = realFilesIO()
  assert.equal(run(['render', fixture('invalid.dsl')], io), 1)
  assert.match(io.err.join(''), /invalid\.dsl:2:\d+: error: unterminated label/)
  assert.equal(io.out.length, 0)
})

// ---------------------------------------------------------------------------
// check
// ---------------------------------------------------------------------------

test('check accepts a valid diagram and summarizes it', () => {
  const io = realFilesIO()
  assert.equal(run(['check', fixture('flow.dsl')], io), 0)
  assert.match(io.out.join(''), /flow\.dsl: ok - flow, 5 nodes, 5 edges/)
})

test('check reports syntax errors and exits 1', () => {
  const io = realFilesIO()
  assert.equal(run(['check', fixture('invalid.dsl')], io), 1)
  assert.match(io.err.join(''), /invalid\.dsl:2:\d+: error:/)
})

test('check lists unknown node references and exits 1', () => {
  const io = realFilesIO()
  assert.equal(run(['check', fixture('unknown-ref.dsl')], io), 1)
  assert.match(io.err.join(''), /unknown-ref\.dsl:3:\d+: warning: unknown node reference "Renderer"/)
})

test('check rejects render-only options', () => {
  const io = captureIO({ 'diagram.dsl': 'flow\nA -> B\n' })
  assert.equal(run(['check', 'diagram.dsl', '--out', 'x.svg'], io), 2)
  assert.match(io.err.join(''), /"--out" is only valid for "render"/)
})

test('check on an empty file reports the empty diagram error', () => {
  const io = captureIO({ 'empty.dsl': '' })
  assert.equal(run(['check', 'empty.dsl'], io), 1)
  assert.match(io.err.join(''), /empty diagram/)
})

// ---------------------------------------------------------------------------
// real files
// ---------------------------------------------------------------------------

test('render --out writes a real SVG file', () => {
  const directory = mkdtempSync(join(tmpdir(), 'diagramgen-'))
  try {
    const target = join(directory, 'flow.svg')
    const io = realFilesIO()
    assert.equal(run(['render', fixture('flow.dsl'), '--out', target, '--theme', 'dark'], io), 0)
    const svg = readFileSync(target, 'utf8')
    assert.match(svg, /^<svg /)
    assert.match(svg, /--dg-bg:#0d1117/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
