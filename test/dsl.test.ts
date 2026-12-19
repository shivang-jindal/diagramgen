import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parse,
  splitLines,
  summarize,
  unknownReferences,
  type ClassDiagram,
  type FlowDiagram,
  type SequenceDiagram,
} from '../src/dsl.ts'

// ---------------------------------------------------------------------------
// header, comments, line endings
// ---------------------------------------------------------------------------

test('empty source is an error pointing at line 1', () => {
  const result = parse('')
  assert.equal(result.diagram, undefined)
  assert.equal(result.diagnostics.length, 1)
  assert.equal(result.diagnostics[0].line, 1)
  assert.match(result.diagnostics[0].message, /empty diagram/)
})

test('an unknown header names the problem', () => {
  const result = parse('graph\nA -> B\n')
  assert.equal(result.diagram, undefined)
  assert.match(result.diagnostics[0].message, /unknown diagram type "graph"/)
  assert.deepEqual([result.diagnostics[0].line, result.diagnostics[0].column], [1, 1])
})

test('comments and blank lines before the header are skipped', () => {
  const result = parse('# a comment\n// another\n\nflow\nA -> B\n')
  assert.deepEqual(result.diagnostics, [])
  assert.equal(result.diagram?.kind, 'flow')
})

test('CRLF line endings and a byte-order mark are accepted', () => {
  const result = parse('\uFEFFflow\r\nA -> B\r\n')
  assert.deepEqual(result.diagnostics, [])
  const diagram = result.diagram as FlowDiagram
  assert.deepEqual(diagram.nodes.map(node => node.id), ['A', 'B'])
})

test('splitLines accepts LF, CRLF and CR', () => {
  assert.deepEqual(splitLines('a\r\nb\rc\nd'), ['a', 'b', 'c', 'd'])
})

test('sequence notes parse with and without an over target', () => {
  const diagram = parse('sequence\nA -> B: hi\nnote over B: remember\nnote: general\n').diagram as SequenceDiagram
  assert.deepEqual(
    diagram.notes.map(note => [note.over, note.text, note.after]),
    [
      ['B', 'remember', 1],
      [null, 'general', 1],
    ],
  )
})

test('a note without text is an error', () => {
  const result = parse('sequence\nnote over A:\n')
  assert.equal(result.diagnostics.length, 1)
  assert.match(result.diagnostics[0].message, /note needs text/)
})

// ---------------------------------------------------------------------------
// flow
// ---------------------------------------------------------------------------

test('flow chains become nodes and edges', () => {
  const result = parse('flow\nA -> B -> C\n')
  assert.deepEqual(result.diagnostics, [])
  const diagram = result.diagram as FlowDiagram
  assert.deepEqual(diagram.nodes.map(node => node.id), ['A', 'B', 'C'])
  assert.deepEqual(diagram.edges.map(edge => [edge.from, edge.to]), [
    ['A', 'B'],
    ['B', 'C'],
  ])
})

test('flow bracket types choose shapes', () => {
  const diagram = parse('flow\nA[Start]\nB(Round)\nC{Decision}\nD((Done))\n').diagram as FlowDiagram
  assert.deepEqual(
    diagram.nodes.map(node => [node.id, node.label, node.shape]),
    [
      ['A', 'Start', 'rect'],
      ['B', 'Round', 'round'],
      ['C', 'Decision', 'diamond'],
      ['D', 'Done', 'circle'],
    ],
  )
})

test('flow labeled and dashed arrows are parsed', () => {
  const diagram = parse('flow\nA --yes--> B\nB -.-> C\n').diagram as FlowDiagram
  assert.equal(diagram.edges[0].label, 'yes')
  assert.equal(diagram.edges[0].dashed, false)
  assert.equal(diagram.edges[1].dashed, true)
})

test('a later explicit definition refines an implicit node', () => {
  const diagram = parse('flow\nA -> B\nB{Decision}\n').diagram as FlowDiagram
  const b = diagram.nodes.find(node => node.id === 'B')
  assert.equal(b?.label, 'Decision')
  assert.equal(b?.shape, 'diamond')
})

test('conflicting redefinitions are reported with a line', () => {
  const result = parse('flow\nA[Start]\nA[End]\n')
  const errors = result.diagnostics.filter(diagnostic => diagnostic.severity === 'error')
  assert.equal(errors.length, 1)
  assert.equal(errors[0].line, 3)
  assert.match(errors[0].message, /already defined/)
})

test('an unterminated label is an error on its line', () => {
  const result = parse('flow\nA[Start -> B\n')
  const errors = result.diagnostics.filter(diagnostic => diagnostic.severity === 'error')
  assert.equal(errors.length, 1)
  assert.equal(errors[0].line, 2)
  assert.match(errors[0].message, /unterminated label/)
})

test('a missing arrow is an error with the node name', () => {
  const result = parse('flow\nA B\n')
  const errors = result.diagnostics.filter(diagnostic => diagnostic.severity === 'error')
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /expected an arrow after node "A"/)
})

test('a dangling arrow is an error', () => {
  const result = parse('flow\nA ->\n')
  const errors = result.diagnostics.filter(diagnostic => diagnostic.severity === 'error')
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /expected a node after the arrow/)
})

test('unicode labels survive parsing', () => {
  const diagram = parse('flow\nA[Héllo → wörld]\n').diagram as FlowDiagram
  assert.equal(diagram.nodes[0].label, 'Héllo → wörld')
})

// ---------------------------------------------------------------------------
// sequence
// ---------------------------------------------------------------------------

test('sequence participants keep first-appearance order', () => {
  const diagram = parse('sequence\nUser -> API: request\nAPI -> DB: query\nDB --> API: rows\n').diagram as SequenceDiagram
  assert.deepEqual(diagram.participants, ['User', 'API', 'DB'])
  assert.equal(diagram.messages.length, 3)
  assert.equal(diagram.messages[2].reply, true)
  assert.equal(diagram.messages[0].text, 'request')
})

test('participant declarations set order and self messages are allowed', () => {
  const diagram = parse('sequence\nparticipant Zed\nAPI -> API: retry\n').diagram as SequenceDiagram
  assert.deepEqual(diagram.participants, ['Zed', 'API'])
  assert.equal(diagram.messages[0].from, diagram.messages[0].to)
})

test('a bad sequence line is an error', () => {
  const result = parse('sequence\nUser => API: nope\n')
  const errors = result.diagnostics.filter(diagnostic => diagnostic.severity === 'error')
  assert.equal(errors.length, 1)
  assert.equal(errors[0].line, 2)
})

test('an empty sequence is valid', () => {
  const result = parse('sequence\n')
  assert.deepEqual(result.diagnostics, [])
  const diagram = result.diagram as SequenceDiagram
  assert.deepEqual(diagram.participants, [])
  assert.deepEqual(diagram.messages, [])
})

// ---------------------------------------------------------------------------
// class
// ---------------------------------------------------------------------------

test('class blocks collect members until the closing brace', () => {
  const source = ['class', 'class Foo {', '  +bar(): string', '  -baz: number', '  // ignored', '}', 'class Bar'].join('\n')
  const diagram = parse(source).diagram as ClassDiagram
  assert.deepEqual(diagram.classes.map(node => node.name), ['Foo', 'Bar'])
  assert.deepEqual(diagram.classes[0].members, ['+bar(): string', '-baz: number'])
})

test('hash members stay members inside a class block', () => {
  const diagram = parse('class\nclass Foo {\n#secret: string\n}\n').diagram as ClassDiagram
  assert.deepEqual(diagram.classes[0].members, ['#secret: string'])
})

test('a one-line class body is split on semicolons', () => {
  const diagram = parse('class\nclass Foo { +bar(): string; -baz: number }\n').diagram as ClassDiagram
  assert.deepEqual(diagram.classes[0].members, ['+bar(): string', '-baz: number'])
})

test('inheritance points the triangle at the parent', () => {
  const diagram = parse('class\nclass A\nclass B\nA <|-- B : is a\nB --|> A\n').diagram as ClassDiagram
  const [first, second] = diagram.relations
  assert.deepEqual([first.from, first.to, first.kind, first.label], ['A', 'B', 'extends', 'is a'])
  assert.deepEqual([second.from, second.to, second.kind], ['A', 'B', 'extends'])
})

test('association and dependency arrows follow the arrow head', () => {
  const diagram = parse('class\nclass A\nclass B\nA --> B\nB <-- A\nA ..> B\n').diagram as ClassDiagram
  assert.deepEqual(diagram.relations.map(relation => [relation.from, relation.to, relation.kind]), [
    ['A', 'B', 'association'],
    ['A', 'B', 'association'],
    ['A', 'B', 'dependency'],
  ])
  assert.equal(diagram.relations[2].dashed, true)
})

test('an unclosed class block is reported at the opening line', () => {
  const result = parse('class\nclass Foo {\n+bar()\n')
  const errors = result.diagnostics.filter(diagnostic => diagnostic.severity === 'error')
  assert.equal(errors.length, 1)
  assert.equal(errors[0].line, 2)
  assert.match(errors[0].message, /unclosed class block/)
})

test('unknown class references are warnings, not parse errors', () => {
  const result = parse('class\nclass A\nA <|-- B\n')
  assert.deepEqual(result.diagnostics, [])
  const diagram = result.diagram as ClassDiagram
  const warnings = unknownReferences(diagram)
  assert.equal(warnings.length, 1)
  assert.equal(warnings[0].severity, 'warning')
  assert.match(warnings[0].message, /unknown node reference "B"/)
})

// ---------------------------------------------------------------------------
// summary
// ---------------------------------------------------------------------------

test('summarize counts each diagram kind', () => {
  assert.equal(summarize(parse('flow\nA -> B\n').diagram!), 'flow, 2 nodes, 1 edge')
  assert.equal(summarize(parse('sequence\nA -> B: hi\n').diagram!), 'sequence, 2 participants, 1 message')
  assert.equal(summarize(parse('class\nclass A\n').diagram!), 'class, 1 class, 0 relations')
  assert.equal(summarize(parse('class\nclass A\nclass B\n').diagram!), 'class, 2 classes, 0 relations')
})
