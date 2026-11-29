import test from 'node:test'
import assert from 'node:assert/strict'
import { moveSelection, searchRoutes } from '../src/lib/command-search.ts'

const routes = [
  { label: 'Overview', path: '/', detail: 'Your intelligence workspace' },
  { label: 'Churn intelligence', path: '/churn', detail: 'Predict customer inactivity' },
  { label: 'Data imports', path: '/imports', detail: 'Validate transaction files' },
]
test('blank route search preserves navigation order', () =>
  assert.deepEqual(searchRoutes(routes, '  '), routes))
test('route search is case-insensitive and matches all terms', () =>
  assert.deepEqual(searchRoutes(routes, ' CUSTOMER  CHURN '), [routes[1]]))
test('route search matches paths and returns no false results', () => {
  assert.deepEqual(searchRoutes(routes, '/imports'), [routes[2]])
  assert.deepEqual(searchRoutes(routes, 'churn files'), [])
})
test('keyboard selection wraps and handles an empty result set', () => {
  assert.equal(moveSelection(2, 1, 3), 0)
  assert.equal(moveSelection(0, -1, 3), 2)
  assert.equal(moveSelection(-1, 1, 3), 0)
  assert.equal(moveSelection(0, -1, 0), -1)
})
