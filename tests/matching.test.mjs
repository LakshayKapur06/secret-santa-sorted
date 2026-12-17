import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draw, repair, validMatching } from '../server/matching.mjs';

const participants = n => Array.from({ length: n }, (_, index) => 'person-' + index);

function* assignments(people, available = people, result = {}) {
  if (Object.keys(result).length === people.length) { yield result; return; }
  const giver = people[Object.keys(result).length];
  for (const receiver of available) {
    yield* assignments(people, available.filter(id => id !== receiver), { ...result, [giver]: receiver });
  }
}

test('two people can form a reciprocal pair', () => {
  assert.deepEqual(draw(['A', 'B'], []), { A: 'B', B: 'A' });
});

test('four people and 100 people draw intact assignments on repeated randomized trials', () => {
  for (const count of [4, 100]) {
    const people = participants(count);
    for (let trial = 0; trial < 20; trial++) assert.ok(validMatching(people, [], draw(people, [])));
  }
});

test('directional exclusions only ban the specified direction', () => {
  const pairs = [['A', 'B']];
  for (let trial = 0; trial < 12; trial++) {
    assert.deepEqual(draw(['A', 'B', 'C'], pairs), { A: 'C', B: 'A', C: 'B' });
  }
});

test('dense exclusions keep the only valid cycle; an impossible graph returns no result', () => {
  const people = participants(100);
  const dense = people.flatMap((giver, index) => people.filter(receiver =>
    receiver !== giver && receiver !== people[(index + 1) % people.length]).map(receiver => [giver, receiver]));
  assert.ok(validMatching(people, dense, draw(people, dense)));
  assert.equal(draw(people, [...dense, [people[0], people[1]]]), null);
  assert.equal(draw(['A'], []), null);
});

test('validator rejects duplicates, self matches, foreign participants and incomplete assignments', () => {
  for (const invalid of [{ A: 'B' }, { A: 'B', B: 'B' }, { A: 'A', B: 'B' }, { A: 'B', X: 'A' }]) {
    assert.equal(validMatching(['A', 'B'], [], invalid), false);
  }
});

test('direct repair preserves the rest of the original cycle', () => {
  assert.deepEqual(repair(['A', 'B', 'C', 'D'], [], { A: 'B', B: 'C', C: 'D', D: 'A' }, 'B'),
    { assignment: { A: 'C', C: 'D', D: 'A' }, changed: ['A'] });
});

test('BFS finds the minimum valid repair over longer paths and reciprocal pairs', () => {
  const people = ['A', 'B', 'C', 'D', 'E'];
  const before = { A: 'B', B: 'A', C: 'D', D: 'E', E: 'C' };
  const restrictions = [['A', 'C'], ['A', 'E'], ['C', 'A']];
  const changed = reply => Object.keys(reply).filter(id => reply[id] !== before[id]).length;
  const remaining = people.filter(id => id !== 'B');
  const optimal = Math.min(...[...assignments(remaining)].filter(current => validMatching(remaining, restrictions, current)).map(changed));
  const result = repair(people, restrictions, before, 'B');
  assert.ok(validMatching(remaining, restrictions, result.assignment));
  assert.equal(result.changed.length, 3);
  assert.equal(result.changed.length, optimal);
  assert.deepEqual(before, { A: 'B', B: 'A', C: 'D', D: 'E', E: 'C' });
});

test('repair returns no change for a one-person remainder or hard constraints blocking the graph', () => {
  assert.equal(repair(['A', 'B'], [], { A: 'B', B: 'A' }, 'B'), null);
  const before = { A: 'B', B: 'C', C: 'A' };
  assert.equal(repair(['A', 'B', 'C'], [['A', 'C']], before, 'B'), null);
});
