import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  flowNodeSize,
  layoutClassDiagram,
  layoutSequence,
  layeredLayout,
  textWidth,
  type Box,
  type EdgeSpec,
  type LayeredLayout,
  type NodeSpec,
  type Point,
} from '../src/layout.ts'
import { parse, type ClassDiagram } from '../src/dsl.ts'

function assertNoOverlap(boxes: Box[], label: string): void {
  for (let first = 0; first < boxes.length; first++) {
    for (let second = first + 1; second < boxes.length; second++) {
      const a = boxes[first]
      const b = boxes[second]
      const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
      assert.equal(
        overlap,
        false,
        `${label}: boxes ${first} (${JSON.stringify(a)}) and ${second} (${JSON.stringify(b)}) overlap`,
      )
    }
  }
}

function assertOrthogonal(points: Point[], label: string): void {
  for (let index = 1; index < points.length; index++) {
    const dx = Math.abs(points[index].x - points[index - 1].x)
    const dy = Math.abs(points[index].y - points[index - 1].y)
    assert.ok(dx < 0.01 || dy < 0.01, `${label}: segment ${index} is diagonal: ${JSON.stringify([points[index - 1], points[index]])}`)
  }
}

function node(id: string, width = 100, height = 40): NodeSpec {
  return { id, width, height }
}

function edge(id: string, from: string, to: string): EdgeSpec {
  return { id, from, to }
}

function layoutAll(layout: LayeredLayout, label: string): void {
  assert.ok(layout.width > 0 && layout.height > 0, `${label}: canvas has no size`)
  for (const routed of layout.edges) {
    assert.ok(routed.points.length >= 2, `${label}: edge ${routed.id} has no route`)
    assertOrthogonal(routed.points, `${label}: edge ${routed.id}`)
  }
  assertNoOverlap([...layout.boxes.values()], label)
}

// ---------------------------------------------------------------------------
// layered layout
// ---------------------------------------------------------------------------

test('LR places the target to the right of the source', () => {
  const layout = layeredLayout([node('A'), node('B')], [edge('e', 'A', 'B')], { direction: 'LR' })
  const a = layout.boxes.get('A')!
  const b = layout.boxes.get('B')!
  assert.ok(a.x + a.width <= b.x, 'B should start right of A')
  layoutAll(layout, 'LR chain')
})

test('TB places the target below the source', () => {
  const layout = layeredLayout([node('A'), node('B')], [edge('e', 'A', 'B')], { direction: 'TB' })
  const a = layout.boxes.get('A')!
  const b = layout.boxes.get('B')!
  assert.ok(a.y + a.height <= b.y, 'B should start below A')
  layoutAll(layout, 'TB chain')
})

test('a branching flow never overlaps its boxes', () => {
  const nodes = [node('A', 120, 40), node('B', 96, 58), node('C', 140, 40), node('D', 140, 40), node('E', 90, 40)]
  const edges = [edge('1', 'A', 'B'), edge('2', 'B', 'C'), edge('3', 'B', 'D'), edge('4', 'C', 'E'), edge('5', 'D', 'E'), edge('6', 'A', 'E')]
  layoutAll(layeredLayout(nodes, edges, { direction: 'LR' }), 'branching LR')
  layoutAll(layeredLayout(nodes, edges, { direction: 'TB' }), 'branching TB')
})

test('a cycle is broken into a back edge routed around the diagram', () => {
  const layout = layeredLayout([node('A'), node('B'), node('C')], [edge('1', 'A', 'B'), edge('2', 'B', 'C'), edge('3', 'C', 'A')], {
    direction: 'LR',
  })
  layoutAll(layout, 'cycle')
  assert.equal(layout.edges.filter(routed => routed.back).length, 1)
  assert.ok(layout.height > 40 + 2 * 26, 'the back edge should extend the canvas')
})

test('self loops are routed off the node', () => {
  const layout = layeredLayout([node('A')], [edge('loop', 'A', 'A')], { direction: 'LR' })
  const loop = layout.edges[0]
  assert.equal(loop.selfLoop, true)
  assert.ok(loop.points.length >= 4)
  layoutAll(layout, 'self loop')
})

test('disconnected nodes are all placed without overlap', () => {
  const layout = layeredLayout([node('A'), node('B'), node('C')], [], { direction: 'LR' })
  assert.equal(layout.boxes.size, 3)
  layoutAll(layout, 'disconnected')
})

test('an edge spanning several layers gets a dummy route', () => {
  const layout = layeredLayout([node('A'), node('B'), node('C'), node('D')], [edge('1', 'A', 'B'), edge('2', 'B', 'C'), edge('3', 'C', 'D'), edge('4', 'A', 'D')], {
    direction: 'LR',
  })
  const long = layout.edges.find(routed => routed.id === '4')!
  // source port, gutter detours through two dummies, target port
  assert.ok(long.points.length >= 8, `expected a detour, got ${JSON.stringify(long.points)}`)
  layoutAll(layout, 'long edge')
})

test('edges between the same pair of nodes fan out on the node side', () => {
  const layout = layeredLayout([node('A'), node('B')], [edge('1', 'A', 'B'), edge('2', 'A', 'B'), edge('3', 'A', 'B')], { direction: 'LR' })
  const starts = layout.edges.map(routed => routed.points[0].y)
  assert.equal(new Set(starts).size, 3, 'each edge should leave A at its own port')
})

test('portSpread 0 keeps every edge on the shape vertex', () => {
  const diamond: NodeSpec = { ...node('A', 96, 58), portSpread: 0 }
  const layout = layeredLayout([diamond, node('B'), node('C')], [edge('1', 'A', 'B'), edge('2', 'A', 'C')], { direction: 'LR' })
  const starts = layout.edges.map(routed => routed.points[0].y)
  assert.equal(new Set(starts).size, 1)
})

test('duplicate edges do not disturb layering', () => {
  const layout = layeredLayout([node('A'), node('B')], [edge('1', 'A', 'B'), edge('2', 'A', 'B')], { direction: 'LR' })
  assert.equal(layout.boxes.get('A')!.x < layout.boxes.get('B')!.x, true)
  layoutAll(layout, 'duplicate edges')
})

// ---------------------------------------------------------------------------
// measuring
// ---------------------------------------------------------------------------

test('textWidth grows with text and counts wide glyphs double', () => {
  assert.ok(textWidth('longer label') > textWidth('short'))
  assert.equal(textWidth('ab'), textWidth('ab'))
  assert.ok(textWidth('日本') > textWidth('ab'))
  assert.ok(textWidth('abcd', 13, true) > textWidth('abcd', 13, false))
})

test('flowNodeSize gives diamonds and circles extra room', () => {
  const rect = flowNodeSize({ label: 'Hello', shape: 'rect' })
  const diamond = flowNodeSize({ label: 'Hello', shape: 'diamond' })
  const circle = flowNodeSize({ label: 'Hello', shape: 'circle' })
  assert.ok(diamond.width > rect.width)
  assert.ok(diamond.height > rect.height)
  assert.equal(circle.width, circle.height)
})

// ---------------------------------------------------------------------------
// sequence layout
// ---------------------------------------------------------------------------

test('sequence lays participants left to right and messages top to bottom', () => {
  const layout = layoutSequence(
    ['User', 'API', 'DB'],
    [
      { from: 'User', to: 'API', text: 'request', reply: false },
      { from: 'API', to: 'DB', text: 'query', reply: false },
      { from: 'DB', to: 'API', text: 'rows', reply: true },
    ],
  )
  assert.ok(layout.participants[0].centerX < layout.participants[1].centerX)
  assert.ok(layout.participants[1].centerX < layout.participants[2].centerX)
  assert.ok(layout.messages[1].y > layout.messages[0].y)
  assert.ok(layout.messages[2].y > layout.messages[1].y)
  assertNoOverlap(layout.participants.flatMap(participant => [participant.top, participant.bottom]), 'sequence participants')
  assert.ok(layout.width > 0 && layout.height > 0)
})

test('sequence handles an empty message list', () => {
  const layout = layoutSequence(['Solo'], [])
  assert.equal(layout.messages.length, 0)
  assert.equal(layout.participants.length, 1)
  assert.ok(layout.height > 0)
})

test('a long self-message label widens the sequence canvas', () => {
  const short = layoutSequence(['A'], [{ from: 'A', to: 'A', text: 'x', reply: false }])
  const long = layoutSequence(['A'], [{ from: 'A', to: 'A', text: 'a very long audit message indeed', reply: false }])
  assert.ok(long.width > short.width)
})

test('sequence notes take their own row and keep the message order', () => {
  const layout = layoutSequence(
    ['A', 'B'],
    [
      { from: 'A', to: 'B', text: 'one', reply: false },
      { from: 'B', to: 'A', text: 'two', reply: true },
    ],
    [{ over: 'B', text: 'remember this', after: 1 }],
  )
  assert.equal(layout.notes.length, 1)
  const note = layout.notes[0]
  assert.ok(note.y > layout.messages[0].y, 'the note sits after the first message')
  assert.ok(note.y < layout.messages[1].y, 'the note sits before the second message')
  assert.ok(note.x > layout.participants[0].centerX, 'the note is placed over B')
})

test('a note without an over target spans the participants', () => {
  const layout = layoutSequence(['A', 'Long participant'], [], [{ over: null, text: 'hi', after: 0 }])
  assert.equal(layout.notes[0].x, 24)
  assert.ok(layout.notes[0].width > 0)
})

// ---------------------------------------------------------------------------
// class layout
// ---------------------------------------------------------------------------

test('class hierarchy layers children after parents without overlap', () => {
  const diagram = parse(
    ['class', 'class Animal', 'class Dog', 'class Cat', 'Animal <|-- Dog', 'Animal <|-- Cat'].join('\n'),
  ).diagram as ClassDiagram
  const layout = layoutClassDiagram(diagram.classes, diagram.relations, 'TB')
  const animal = layout.boxes.get('Animal')!
  const dog = layout.boxes.get('Dog')!
  const cat = layout.boxes.get('Cat')!
  assert.ok(animal.y + animal.height <= dog.y, 'Dog should be below Animal')
  assert.ok(animal.y + animal.height <= cat.y, 'Cat should be below Animal')
  layoutAll(layout, 'class hierarchy')
})

test('undeclared classes in relations still get a box', () => {
  const layout = layoutClassDiagram([], [{ from: 'Ghost', to: 'Other', kind: 'association', dashed: false, at: { line: 1, column: 1 } }], 'LR')
  assert.equal(layout.boxes.size, 2)
  layoutAll(layout, 'implicit classes')
})
