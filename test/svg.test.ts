import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { escapeXml, orthogonalPath, renderDiagram } from '../src/svg.ts'
import { parse, type Diagram } from '../src/dsl.ts'

function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8')
}

function parsed(source: string): Diagram {
  const result = parse(source)
  assert.deepEqual(result.diagnostics, [])
  assert.ok(result.diagram)
  return result.diagram
}

function flowSvg(source = fixture('flow.dsl'), theme: 'light' | 'dark' = 'light', direction: 'LR' | 'TB' = 'LR'): string {
  return renderDiagram(parsed(source), { theme, direction })
}

// ---------------------------------------------------------------------------
// escaping
// ---------------------------------------------------------------------------

test('escapeXml neutralizes markup and quotes', () => {
  const escaped = escapeXml('<script>alert("x") & \'y\'</script>')
  assert.equal(escaped, '&lt;script&gt;alert(&quot;x&quot;) &amp; &#39;y&#39;&lt;/script&gt;')
  assert.equal(escaped.includes('<'), false)
})

test('escapeXml drops control characters', () => {
  assert.equal(escapeXml('a\u0000b\u0007c'), 'a b c')
})

// ---------------------------------------------------------------------------
// document shape
// ---------------------------------------------------------------------------

test('the SVG document is standalone and accessible', () => {
  const svg = flowSvg()
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" /)
  assert.match(svg, /role="img"/)
  assert.match(svg, /aria-labelledby="dg-title dg-desc"/)
  assert.match(svg, /<title id="dg-title">Flow diagram: Build, Tests pass\?, Deploy, Fix bugs, \.\.\.<\/title>/)
  assert.match(svg, /<desc id="dg-desc">Diagram rendered by diagramgen - flow, 5 nodes, 5 edges\.<\/desc>/)
  assert.ok(svg.endsWith('</svg>\n'))
})

test('the theme is written as inline CSS variables', () => {
  const light = flowSvg(fixture('flow.dsl'), 'light')
  const dark = flowSvg(fixture('flow.dsl'), 'dark')
  assert.match(light, /style="[^"]*--dg-bg:#ffffff;/)
  assert.match(dark, /style="[^"]*--dg-bg:#0d1117;/)
  assert.notEqual(light, dark)
})

test('there are no external resources or web fonts', () => {
  const svg = flowSvg()
  assert.equal(svg.includes('@font-face'), false)
  assert.equal(svg.includes('<image'), false)
  assert.equal(svg.includes('href='), false)
  assert.equal(svg.includes('url('), false)
})

// ---------------------------------------------------------------------------
// flow
// ---------------------------------------------------------------------------

test('flow shapes map to rect, polygon and circle elements', () => {
  const svg = flowSvg()
  assert.match(svg, /<rect class="dg-node"/)
  assert.match(svg, /<polygon class="dg-node"/)
  assert.match(svg, /<circle class="dg-node"/)
})

test('flow edges have arrow heads and labels', () => {
  const svg = flowSvg()
  assert.match(svg, /class="dg-edge[^"]*" d="M /)
  assert.match(svg, /<polygon class="dg-arrow"/)
  assert.match(svg, />yes<\/text>/)
})

test('the direction option changes the layout', () => {
  assert.notEqual(flowSvg(fixture('flow.dsl'), 'light', 'LR'), flowSvg(fixture('flow.dsl'), 'light', 'TB'))
})

// ---------------------------------------------------------------------------
// sequence
// ---------------------------------------------------------------------------

test('sequence renders lifelines, participants and messages', () => {
  const svg = renderDiagram(parsed(fixture('sequence.dsl')))
  assert.equal(svg.match(/class="dg-lifeline"/g)?.length, 3)
  assert.match(svg, />User<\/text>/)
  assert.match(svg, />POST \/orders<\/text>/)
  assert.match(svg, /class="dg-edge dg-dashed"/)
  assert.match(svg, /class="dg-arrow"/)
})

test('sequence renders notes as a boxed row', () => {
  const svg = renderDiagram(parsed('sequence\nA -> B: hi\nnote over B: remember\n'))
  assert.match(svg, /class="dg-note"/)
  assert.match(svg, />remember<\/text>/)
})

// ---------------------------------------------------------------------------
// class
// ---------------------------------------------------------------------------

test('class renders compartments, members and relation markers', () => {
  const svg = renderDiagram(parsed(fixture('class.dsl')))
  assert.match(svg, />Shape<\/text>/)
  assert.match(svg, /class="dg-separator"/)
  assert.match(svg, />\+area\(\): number<\/text>/)
  assert.match(svg, /<polygon class="dg-triangle"/)
  assert.match(svg, />uses<\/text>/)
})

// ---------------------------------------------------------------------------
// safety
// ---------------------------------------------------------------------------

test('user text cannot escape into markup', () => {
  const svg = flowSvg('flow\nA[<script>alert("xss")</script>] -> B[x & y]\n')
  assert.equal(svg.includes('<script'), false)
  assert.match(svg, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/)
  assert.match(svg, /x &amp; y/)
})

test('class members are escaped too', () => {
  const svg = renderDiagram(parsed('class\nclass Foo {\n+bar(<T>): \"a\" & b\n}\n'))
  assert.equal(svg.includes('<T>'), false)
  assert.match(svg, /\+bar\(&lt;T&gt;\): &quot;a&quot; &amp; b/)
})

// ---------------------------------------------------------------------------
// path building
// ---------------------------------------------------------------------------

test('orthogonalPath rounds corners but keeps the end points', () => {
  const path = orthogonalPath([
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
  ])
  assert.match(path, /^M 0 0 L 92 0 Q 100 0 100 8 L 100 100$/)
})

test('orthogonalPath handles degenerate input', () => {
  assert.equal(orthogonalPath([]), '')
  assert.equal(orthogonalPath([{ x: 3, y: 4 }]), 'M 3 4')
})
