/**
 * Parser for the diagramgen DSL.
 *
 * A diagram file starts with a header naming the diagram type (`flow`,
 * `sequence` or `class`) and continues with one statement per line. Lines that
 * start with `#` or `//` are comments (inside a class body only `//` is a
 * comment so that `#protectedMember` stays a member). Parsing never throws:
 * every problem becomes a diagnostic with a 1-based line and column, so
 * `diagramgen check` can report all of them at once.
 */

export type DiagramKind = 'flow' | 'sequence' | 'class'

export interface SourceLocation {
  line: number
  column: number
}

export type Severity = 'error' | 'warning'

export interface Diagnostic extends SourceLocation {
  severity: Severity
  message: string
}

export type FlowShape = 'rect' | 'round' | 'diamond' | 'circle'

export interface FlowNode {
  id: string
  label: string
  shape: FlowShape
  /** True once the node was written with an explicit label or shape. */
  defined: boolean
}

export interface FlowEdge {
  from: string
  to: string
  label?: string
  dashed: boolean
  at: SourceLocation
}

export interface FlowDiagram {
  kind: 'flow'
  nodes: FlowNode[]
  edges: FlowEdge[]
}

export interface SequenceMessage {
  from: string
  to: string
  text: string
  /** True for a dashed reply arrow (`-->`). */
  reply: boolean
  at: SourceLocation
}

export interface SequenceNote {
  /** Participant the note sits over, or null when it spans the diagram. */
  over: string | null
  text: string
  /** Messages seen before this note, so it keeps its place in the timeline. */
  after: number
  at: SourceLocation
}

export interface SequenceDiagram {
  kind: 'sequence'
  participants: string[]
  messages: SequenceMessage[]
  notes: SequenceNote[]
}

export interface ClassNode {
  name: string
  members: string[]
  at: SourceLocation
}

export type ClassRelationKind = 'extends' | 'association' | 'dependency' | 'plain'

export interface ClassRelation {
  from: string
  to: string
  kind: ClassRelationKind
  dashed: boolean
  label?: string
  at: SourceLocation
}

export interface ClassDiagram {
  kind: 'class'
  classes: ClassNode[]
  relations: ClassRelation[]
}

export type Diagram = FlowDiagram | SequenceDiagram | ClassDiagram

export interface ParseResult {
  /** Present unless the source had a fatal error. May be partial for recoverable errors. */
  diagram?: Diagram
  diagnostics: Diagnostic[]
}

const HEADERS: readonly DiagramKind[] = ['flow', 'sequence', 'class']
const ID_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*/
const PARTICIPANT_LINE = /^participant\s+([A-Za-z_][A-Za-z0-9_]*)$/
const MESSAGE_LINE = /^([A-Za-z_][A-Za-z0-9_]*)\s*(--?>)\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*(.*))?$/
const NOTE_LINE = /^note(?:\s+over\s+([A-Za-z_][A-Za-z0-9_]*))?\s*:\s*(.*)$/
const CLASS_BLOCK = /^class\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{\s*$/
const CLASS_ONE_LINER = /^class\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{\s*(.*?)\s*\}\s*$/
const CLASS_DECL = /^class\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/
const RELATION_LINE = /^([A-Za-z_][A-Za-z0-9_]*)\s*(<\|--|--\|>|<\|\.\.|\.\.\|>|<--|-->|<\.\.|\.\.>|--|\.\.)\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*(.*))?$/

/** Split source text into lines, dropping a byte-order mark and accepting CRLF, CR or LF endings. */
export function splitLines(source: string): string[] {
  const clean = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source
  return clean.split(/\r\n|\r|\n/)
}

function isSkippable(line: string): boolean {
  const trimmed = line.trim()
  return trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith('//')
}

/** Parse a whole diagram file. */
export function parse(source: string): ParseResult {
  const lines = splitLines(source)
  const diagnostics: Diagnostic[] = []
  let kind: DiagramKind | undefined
  let bodyStart = 0

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (isSkippable(line)) continue
    const trimmed = line.trim()
    if ((HEADERS as readonly string[]).includes(trimmed)) {
      kind = trimmed as DiagramKind
      bodyStart = index + 1
    } else {
      diagnostics.push({
        severity: 'error',
        line: index + 1,
        column: line.indexOf(trimmed) + 1,
        message: `unknown diagram type "${trimmed}" - the first content line must be one of: flow, sequence, class`,
      })
    }
    break
  }

  if (!kind) {
    if (diagnostics.length === 0) {
      diagnostics.push({
        severity: 'error',
        line: 1,
        column: 1,
        message: 'empty diagram - expected a header line (flow, sequence or class)',
      })
    }
    return { diagnostics }
  }

  const body = lines.slice(bodyStart)
  let diagram: Diagram
  if (kind === 'flow') diagram = parseFlow(body, bodyStart, diagnostics)
  else if (kind === 'sequence') diagram = parseSequence(body, bodyStart, diagnostics)
  else diagram = parseClass(body, bodyStart, diagnostics)

  return { diagram, diagnostics }
}

// ---------------------------------------------------------------------------
// flow
// ---------------------------------------------------------------------------

interface FlowElement {
  id: string
  label?: string
  shape?: FlowShape
  column: number
}

interface FlowArrow {
  label?: string
  dashed: boolean
}

function readLabel(line: string, pos: number): { label: string; shape: FlowShape; next: number } | undefined {
  const open = line[pos]
  if (open === '[') {
    const end = line.indexOf(']', pos + 1)
    if (end < 0) return undefined
    return { label: line.slice(pos + 1, end).trim(), shape: 'rect', next: end + 1 }
  }
  if (open === '{') {
    const end = line.indexOf('}', pos + 1)
    if (end < 0) return undefined
    return { label: line.slice(pos + 1, end).trim(), shape: 'diamond', next: end + 1 }
  }
  if (open === '(') {
    if (line[pos + 1] === '(') {
      const end = line.indexOf('))', pos + 2)
      if (end < 0) return undefined
      return { label: line.slice(pos + 2, end).trim(), shape: 'circle', next: end + 2 }
    }
    const end = line.indexOf(')', pos + 1)
    if (end < 0) return undefined
    return { label: line.slice(pos + 1, end).trim(), shape: 'round', next: end + 1 }
  }
  return undefined
}

function readArrow(line: string, pos: number): { label?: string; dashed: boolean; next: number } | undefined {
  const rest = line.slice(pos)
  if (rest.startsWith('-.->')) return { dashed: true, next: pos + 4 }
  if (rest.startsWith('-->')) return { dashed: false, next: pos + 3 }
  if (rest.startsWith('->')) return { dashed: false, next: pos + 2 }
  if (rest.startsWith('--')) {
    const end = rest.indexOf('-->', 2)
    if (end < 0) return undefined
    const label = rest.slice(2, end).trim()
    return { label: label || undefined, dashed: false, next: pos + end + 3 }
  }
  return undefined
}

function parseFlow(lines: string[], offset: number, diagnostics: Diagnostic[]): FlowDiagram {
  const nodes = new Map<string, FlowNode>()
  const edges: FlowEdge[] = []
  const at = (index: number, column: number): SourceLocation => ({ line: offset + index + 1, column })

  const defineNode = (index: number, id: string, label: string | undefined, shape: FlowShape | undefined): void => {
    const existing = nodes.get(id)
    if (!existing) {
      nodes.set(id, { id, label: label ?? id, shape: shape ?? 'rect', defined: label !== undefined || shape !== undefined })
      return
    }
    if (label === undefined && shape === undefined) return
    const nextLabel = label ?? existing.label
    const nextShape = shape ?? existing.shape
    if (existing.defined && (nextLabel !== existing.label || nextShape !== existing.shape)) {
      diagnostics.push({
        severity: 'error',
        ...at(index, 1),
        message: `node "${id}" is already defined as "${existing.label}" (${existing.shape}) - use the same label and shape, or a different id`,
      })
      return
    }
    existing.label = nextLabel
    existing.shape = nextShape
    existing.defined = true
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (isSkippable(line)) continue

    let pos = 0
    let failed = false
    const elements: FlowElement[] = []
    const arrows: FlowArrow[] = []
    const skipSpace = (): void => {
      while (pos < line.length && /\s/.test(line[pos])) pos++
    }

    while (pos < line.length && !failed) {
      skipSpace()
      if (pos >= line.length) break

      const idMatch = ID_PATTERN.exec(line.slice(pos))
      if (!idMatch) {
        diagnostics.push({
          severity: 'error',
          ...at(index, pos + 1),
          message: 'expected a node id (letters, digits or underscore, starting with a letter or underscore)',
        })
        failed = true
        break
      }
      const element: FlowElement = { id: idMatch[0], column: pos + 1 }
      pos += idMatch[0].length

      if (line[pos] === '[' || line[pos] === '{' || line[pos] === '(') {
        const parsed = readLabel(line, pos)
        if (!parsed) {
          const closer = line[pos] === '[' ? ']' : line[pos] === '{' ? '}' : ')'
          diagnostics.push({
            severity: 'error',
            ...at(index, pos + 1),
            message: `unterminated label for node "${element.id}" - missing "${closer}"`,
          })
          failed = true
          break
        }
        element.label = parsed.label || undefined
        element.shape = parsed.shape
        pos = parsed.next
      }
      elements.push(element)
      skipSpace()
      if (pos >= line.length) break

      const arrow = readArrow(line, pos)
      if (!arrow) {
        diagnostics.push({
          severity: 'error',
          ...at(index, pos + 1),
          message: `expected an arrow after node "${element.id}" - use ->, -->, -.-> or --label-->`,
        })
        failed = true
        break
      }
      arrows.push({ label: arrow.label, dashed: arrow.dashed })
      pos = arrow.next
      skipSpace()
      if (pos >= line.length) {
        diagnostics.push({
          severity: 'error',
          ...at(index, line.length),
          message: 'expected a node after the arrow',
        })
        failed = true
      }
    }

    if (failed) continue
    for (const element of elements) defineNode(index, element.id, element.label, element.shape)
    for (let arrow = 0; arrow < arrows.length; arrow++) {
      edges.push({
        from: elements[arrow].id,
        to: elements[arrow + 1].id,
        label: arrows[arrow].label,
        dashed: arrows[arrow].dashed,
        at: at(index, elements[arrow].column),
      })
    }
  }

  return { kind: 'flow', nodes: [...nodes.values()], edges }
}

// ---------------------------------------------------------------------------
// sequence
// ---------------------------------------------------------------------------

function parseSequence(lines: string[], offset: number, diagnostics: Diagnostic[]): SequenceDiagram {
  const participants: string[] = []
  const messages: SequenceMessage[] = []
  const notes: SequenceNote[] = []

  const addParticipant = (name: string): void => {
    if (!participants.includes(name)) participants.push(name)
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (isSkippable(line)) continue
    const trimmed = line.trim()
    const at: SourceLocation = { line: offset + index + 1, column: line.indexOf(trimmed) + 1 }

    const participant = PARTICIPANT_LINE.exec(trimmed)
    if (participant) {
      addParticipant(participant[1])
      continue
    }

    const note = NOTE_LINE.exec(trimmed)
    if (note) {
      const over = note[1] ?? null
      const text = (note[2] ?? '').trim()
      if (text === '') {
        diagnostics.push({ severity: 'error', ...at, message: 'note needs text after ":"' })
        continue
      }
      if (over) addParticipant(over)
      notes.push({ over, text, after: messages.length, at })
      continue
    }

    const message = MESSAGE_LINE.exec(trimmed)
    if (message) {
      const [, from, arrow, to, text] = message
      addParticipant(from)
      addParticipant(to)
      messages.push({ from, to, text: (text ?? '').trim(), reply: arrow === '-->', at })
      continue
    }

    diagnostics.push({
      severity: 'error',
      ...at,
      message: 'expected a message like "User -> API: request", "participant Name" or "note over X: text"',
    })
  }

  return { kind: 'sequence', participants, messages, notes }
}

// ---------------------------------------------------------------------------
// class
// ---------------------------------------------------------------------------

function mapRelation(token: string): { kind: ClassRelationKind; dashed: boolean } {
  switch (token) {
    case '<|--':
    case '--|>':
      return { kind: 'extends', dashed: false }
    case '<|..':
    case '..|>':
      return { kind: 'extends', dashed: true }
    case '<--':
    case '-->':
      return { kind: 'association', dashed: false }
    case '<..':
    case '..>':
      return { kind: 'dependency', dashed: true }
    case '--':
      return { kind: 'plain', dashed: false }
    default:
      return { kind: 'plain', dashed: true }
  }
}

function parseClass(lines: string[], offset: number, diagnostics: Diagnostic[]): ClassDiagram {
  const classes = new Map<string, ClassNode>()
  const relations: ClassRelation[] = []
  let open: { node: ClassNode; line: number } | undefined

  const declare = (name: string, at: SourceLocation): ClassNode => {
    let node = classes.get(name)
    if (!node) {
      node = { name, members: [], at }
      classes.set(name, node)
    }
    return node
  }

  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index]
    const lineNo = offset + index + 1

    if (open) {
      const trimmed = raw.trim()
      if (trimmed === '' || trimmed.startsWith('//')) continue
      if (trimmed === '}') {
        open = undefined
        continue
      }
      open.node.members.push(trimmed)
      continue
    }

    if (isSkippable(raw)) continue
    const line = raw.trim()
    const at: SourceLocation = { line: lineNo, column: raw.indexOf(line) + 1 }

    const oneLiner = CLASS_ONE_LINER.exec(line)
    if (oneLiner) {
      const node = declare(oneLiner[1], at)
      const body = oneLiner[2]
      if (body) {
        for (const part of body.split(';')) {
          const member = part.trim()
          if (member) node.members.push(member)
        }
      }
      continue
    }

    const block = CLASS_BLOCK.exec(line)
    if (block) {
      open = { node: declare(block[1], at), line: lineNo }
      continue
    }

    const declaration = CLASS_DECL.exec(line)
    if (declaration) {
      declare(declaration[1], at)
      continue
    }

    const relation = RELATION_LINE.exec(line)
    if (relation) {
      const [, left, token, right, label] = relation
      const mapped = mapRelation(token)
      // For inheritance the parent is the source, so it is laid out first and the
      // hollow triangle is drawn at the start of the line (see svg.ts). For every
      // other relation the source is the tail of the arrow.
      let from = left
      let to = right
      if (mapped.kind === 'extends') {
        if (token.endsWith('>')) {
          from = right
          to = left
        }
      } else if (token.startsWith('<')) {
        from = right
        to = left
      }
      relations.push({
        from,
        to,
        kind: mapped.kind,
        dashed: mapped.dashed,
        label: label?.trim() || undefined,
        at,
      })
      continue
    }

    diagnostics.push({
      severity: 'error',
      ...at,
      message: 'expected "class Name", "class Name {", a member line inside a block, "A <|-- B" or "A --> B : label"',
    })
  }

  if (open) {
    diagnostics.push({
      severity: 'error',
      line: open.line,
      column: 1,
      message: `unclosed class block "${open.node.name}" - add a closing "}"`,
    })
  }

  return { kind: 'class', classes: [...classes.values()], relations }
}

// ---------------------------------------------------------------------------
// helpers shared with the CLI
// ---------------------------------------------------------------------------

/**
 * Names used in class relations but never declared with `class Name`.
 * These are warnings: render draws a plain box for them, check reports them.
 */
export function unknownReferences(diagram: Diagram): Diagnostic[] {
  if (diagram.kind !== 'class') return []
  const declared = new Set(diagram.classes.map(node => node.name))
  const reported = new Set<string>()
  const result: Diagnostic[] = []
  for (const relation of diagram.relations) {
    for (const name of [relation.from, relation.to]) {
      if (declared.has(name) || reported.has(name)) continue
      reported.add(name)
      result.push({
        severity: 'warning',
        line: relation.at.line,
        column: relation.at.column,
        message: `unknown node reference "${name}" - declare it with "class ${name}"`,
      })
    }
  }
  return result
}

function plural(count: number, word: string): string {
  if (count === 1) return `1 ${word}`
  return `${count} ${word}${word.endsWith('s') ? 'es' : 's'}`
}

/** One-line description of a parsed diagram, e.g. "flow, 5 nodes, 4 edges". */
export function summarize(diagram: Diagram): string {
  switch (diagram.kind) {
    case 'flow':
      return `flow, ${plural(diagram.nodes.length, 'node')}, ${plural(diagram.edges.length, 'edge')}`
    case 'sequence':
      return `sequence, ${plural(diagram.participants.length, 'participant')}, ${plural(diagram.messages.length, 'message')}${
        diagram.notes.length > 0 ? `, ${plural(diagram.notes.length, 'note')}` : ''
      }`
    case 'class':
      return `class, ${plural(diagram.classes.length, 'class')}, ${plural(diagram.relations.length, 'relation')}`
  }
}
