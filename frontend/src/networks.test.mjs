import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const { outputText } = ts.transpileModule(
  readFileSync(new URL('./networks.ts', import.meta.url), 'utf8'),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  },
)
const exports = {}
new Function('exports', outputText)(exports)
const network = (...windows) =>
  exports.networks({
    windows: windows.map((links, i) => ({
      start: i * 21600,
      edges: links
        .split(' ')
        .filter(Boolean)
        .map(([a, b, k]) => ({
          a,
          b,
          kind: k ? 'follow' : 'repost',
          count: 3,
          first: 0,
          last: 10,
        })),
    })),
  })
test('a returning connected trio can have different surrounding accounts', () => {
  const [group] = network('ab bc cd', '', 'ba cb ce', 'bc ab')
  assert.equal(group.members.length, 5)
  assert.deepEqual(group.core.members.sort(), ['a', 'b', 'c'])
  assert.deepEqual(group.core.periods, [0, 43200, 64800])
  assert.equal(group.active.has(21600), false)
})
test('different connections, one repeated pair and duplicate kinds in one window are insufficient', () => {
  assert.equal(network('ab bc', 'ab ac')[0].core.members.length, 0)
  assert.equal(network('ab bc abf bcf')[0].core.members.length, 0)
  assert.equal(network('ab bc', 'cd de')[0].core.members.length, 0)
})
test('larger connected networks are kept separate from disjoint components', () => {
  const groups = network('ab bc cd de ef fg gh hi ij xy yz')
  assert.deepEqual(
    groups.map((g) => g.members.length),
    [10, 3],
  )
})
