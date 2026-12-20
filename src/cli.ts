#!/usr/bin/env node
/**
 * diagramgen command line interface.
 *
 * `run()` takes argv plus an injectable IO so tests can drive the whole CLI
 * without touching the filesystem or the process streams.
 */

import { readFileSync, unwatchFile, watchFile, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parse, summarize, unknownReferences, type Diagnostic } from './dsl.ts'
import { renderDiagram } from './svg.ts'
import type { Direction } from './layout.ts'
import type { ThemeName } from './theme.ts'

export interface CliIO {
  stdout(text: string): void
  stderr(text: string): void
  readFile(path: string): string
  writeFile(path: string, contents: string): void
  /** Watch a file for changes. Returns a function that stops watching. */
  watchFile?(path: string, onChange: () => void): () => void
}

export const defaultIO: CliIO = {
  stdout: text => process.stdout.write(text),
  stderr: text => process.stderr.write(text),
  readFile: path => readFileSync(path, 'utf8'),
  writeFile: (path, contents) => writeFileSync(path, contents, 'utf8'),
  watchFile: (path, onChange) => {
    const listener = (): void => onChange()
    watchFile(path, { interval: 250 }, listener)
    return () => unwatchFile(path, listener)
  },
}

const VERSION: string = (() => {
  try {
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: string }
    return manifest.version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

const HELP = `diagramgen - turn text diagrams into standalone SVG

Usage:
  diagramgen render <file.dsl> [options]
  diagramgen check <file.dsl>
  diagramgen --help
  diagramgen --version

Commands:
  render   Parse a diagram and print its SVG (or write it with --out)
  check    Validate a diagram: syntax errors with line/column, unknown node references

Render options:
  -o, --out <path>       Write the SVG to <path> instead of stdout
      --theme <name>     Color theme: light (default) or dark
      --direction <dir>  Layout direction for flow and class diagrams: LR (default) or TB
                         Sequence diagrams are always vertical.
  -w, --watch            With --out: re-render whenever the .dsl file changes

Exit codes:
  0  success
  1  invalid diagram, check findings, or unreadable input file
  2  usage error (unknown command, option or missing argument)

Examples:
  diagramgen render deploy.dsl --out deploy.svg --theme dark
  diagramgen render flow.dsl --direction TB
  diagramgen check deploy.dsl
`

function formatDiagnostic(file: string, diagnostic: Diagnostic): string {
  return `${file}:${diagnostic.line}:${diagnostic.column}: ${diagnostic.severity}: ${diagnostic.message}\n`
}

function usageError(io: CliIO, message: string): number {
  io.stderr(`diagramgen: ${message}\nRun "diagramgen --help" for usage.\n`)
  return 2
}

export function run(argv: string[], io: CliIO = defaultIO): number {
  if (argv.length === 0) {
    io.stderr(HELP)
    return 2
  }

  const [command, ...rest] = argv
  if (command === '--help' || command === '-h' || command === 'help') {
    io.stdout(HELP)
    return 0
  }
  if (command === '--version' || command === '-v') {
    io.stdout(`diagramgen ${VERSION}\n`)
    return 0
  }
  if (command !== 'render' && command !== 'check') {
    return usageError(io, `unknown command "${command}"`)
  }

  let file: string | undefined
  let out: string | undefined
  let theme: ThemeName = 'light'
  let direction: Direction = 'LR'
  let watch = false

  for (let index = 0; index < rest.length; index++) {
    const argument = rest[index]
    if (argument === '--help' || argument === '-h') {
      io.stdout(HELP)
      return 0
    }
    if (argument.startsWith('-') && argument !== '-') {
      const equals = argument.indexOf('=')
      const flag = equals >= 0 ? argument.slice(0, equals) : argument
      const inline = equals >= 0 ? argument.slice(equals + 1) : undefined
      const takeValue = (): string | undefined => {
        if (inline !== undefined) return inline
        const next = rest[index + 1]
        // A following option is a forgotten value, not a value.
        if (next === undefined || next.startsWith('--')) return undefined
        index++
        return next
      }

      if (flag === '--watch' || flag === '-w') {
        if (inline !== undefined) return usageError(io, `"${flag}" does not take a value`)
        if (command !== 'render') return usageError(io, '"--watch" is only valid for "render"')
        watch = true
      } else if (flag === '--out' || flag === '-o') {
        if (command !== 'render') return usageError(io, '"--out" is only valid for "render"')
        const value = takeValue()
        if (!value) return usageError(io, 'missing value for "--out"')
        out = value
      } else if (flag === '--theme') {
        if (command !== 'render') return usageError(io, '"--theme" is only valid for "render"')
        const value = takeValue()
        if (value !== 'light' && value !== 'dark') {
          return usageError(io, `"--theme" must be "light" or "dark" (got ${value === undefined ? 'nothing' : `"${value}"`})`)
        }
        theme = value
      } else if (flag === '--direction') {
        if (command !== 'render') return usageError(io, '"--direction" is only valid for "render"')
        const value = takeValue()
        if (value !== 'LR' && value !== 'TB') {
          return usageError(io, `"--direction" must be "LR" or "TB" (got ${value === undefined ? 'nothing' : `"${value}"`})`)
        }
        direction = value
      } else {
        return usageError(io, `unknown option "${flag}"`)
      }
      continue
    }
    if (file !== undefined) return usageError(io, `unexpected argument "${argument}" - only one input file is supported`)
    file = argument
  }

  if (file === undefined) {
    io.stderr(`diagramgen: missing input file\nUsage: diagramgen ${command} <file.dsl>\n`)
    return 2
  }
  if (watch && out === undefined) {
    return usageError(io, '"--watch" needs "--out <path>" (the SVG is rewritten on every change)')
  }
  if (watch && io.watchFile === undefined) {
    return usageError(io, 'watch mode is not available in this environment')
  }

  const input = file
  const renderOnce = (): number => {
    let source: string
    try {
      source = io.readFile(input)
    } catch (error) {
      io.stderr(`diagramgen: cannot read "${input}": ${error instanceof Error ? error.message : String(error)}\n`)
      return 1
    }

    const { diagram, diagnostics } = parse(source)
    const errors = diagnostics.filter(diagnostic => diagnostic.severity === 'error')
    for (const error of errors) io.stderr(formatDiagnostic(input, error))
    if (!diagram || errors.length > 0) return 1

    const warnings = [...diagnostics.filter(diagnostic => diagnostic.severity === 'warning'), ...unknownReferences(diagram)]
    for (const warning of warnings) io.stderr(formatDiagnostic(input, warning))

    if (command === 'check') {
      if (warnings.length > 0) return 1
      io.stdout(`${input}: ok - ${summarize(diagram)}\n`)
      return 0
    }

    const svg = renderDiagram(diagram, { theme, direction })
    if (out !== undefined) {
      try {
        io.writeFile(out, svg)
      } catch (error) {
        io.stderr(`diagramgen: cannot write "${out}": ${error instanceof Error ? error.message : String(error)}\n`)
        return 1
      }
      io.stderr(`diagramgen: wrote ${out}\n`)
      return 0
    }
    io.stdout(svg)
    return 0
  }

  const first = renderOnce()
  if (!watch || first !== 0) return first

  io.watchFile!(input, () => {
    const code = renderOnce()
    if (code !== 0) io.stderr(`diagramgen: rebuild failed, keeping the previous SVG\n`)
  })
  io.stderr(`diagramgen: watching ${input} - press Ctrl-C to stop\n`)
  return 0
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) {
  process.exitCode = run(process.argv.slice(2))
}
