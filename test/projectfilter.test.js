// The rules of the Projects view (update46, shared/projectfilter.js): each
// column with each way to compare it, All, Any and None, sorting by several
// columns, the search, tags, and the filter files that hold them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLUMNS, OPERATORS, changeTags, cleanTag, condition, conditions, filterText, noFilter, parseFilter, pickProjects, sameFilter, tagCounts } from '../shared/projectfilter.js';

const DAY = 86400000;
const NOW = Date.UTC(2027, 0, 1);
const ago = (d) => NOW - d * DAY;
const P = (name, location, type, tags, changed, opened = null) => ({ path: `/r/${location ? `${location}/` : ''}${name}`, name, location, type, tags, changed, opened, isRepo: true });
const LIST = [
  P('Capacity', 'papers', 'paper', ['potential theory', 'draft'], ago(1), ago(0.5)),
  P('riesz', 'papers/old', 'paper', ['potential theory'], ago(400)),
  P('Exercise 2', 'notes', 'notes', ['exercise'], ago(10), ago(9)),
  P('Exercise 10', 'notes', 'notes', ['exercise', 'draft'], ago(5), ago(40)),
  P('webtool', '', 'code', [], ago(31), ago(2)),
  P('empty', 'scratch', 'code', [], null),
];
const names = (f, q = '') => pickProjects(LIST, { sort: [['name', 'asc']], ...f }, q, NOW).map((p) => p.name);
const one = (...c) => names({ filters: [c] });

test('every way to compare, for each column', () => {
  const expected = {
    'name contains': [['name', 'contains', 'ERCISE'], ['Exercise 2', 'Exercise 10']],
    'name does not contain': [['name', 'does not contain', 'e'], ['Capacity'].filter((n) => !/e/i.test(n))],
    'name is': [['name', 'is', 'capacity'], ['Capacity']],
    'name is not': [['name', 'is not', 'Capacity'], ['empty', 'Exercise 2', 'Exercise 10', 'riesz', 'webtool']],
    'tags contains': [['tags', 'contains', 'draft'], ['Capacity', 'Exercise 10']],
    'tags contains a part of one': [['tags', 'contains', 'potential'], []],
    'tags does not contain': [['tags', 'does not contain', 'draft'], ['empty', 'Exercise 2', 'riesz', 'webtool']],
    'tags is empty': [['tags', 'is empty'], ['empty', 'webtool']],
    'tags is not empty': [['tags', 'is not empty'], ['Capacity', 'Exercise 2', 'Exercise 10', 'riesz']],
    'type is': [['type', 'is', 'paper'], ['Capacity', 'riesz']],
    'type is not': [['type', 'is not', 'paper'], ['empty', 'Exercise 2', 'Exercise 10', 'webtool']],
    'location contains': [['location', 'contains', 'papers'], ['Capacity', 'riesz']],
    'location does not contain': [['location', 'does not contain', 'papers'], ['empty', 'Exercise 2', 'Exercise 10', 'webtool']],
    'location is': [['location', 'is', 'papers'], ['Capacity']],
    'location is not': [['location', 'is not', 'papers'], ['empty', 'Exercise 2', 'Exercise 10', 'riesz', 'webtool']],
    'changed within': [['changed', 'within days', 30], ['Capacity', 'Exercise 2', 'Exercise 10']],
    'changed not within, or nothing in it': [['changed', 'not within days', 30], ['empty', 'riesz', 'webtool']],
    'opened within': [['opened', 'within days', 9], ['Capacity', 'Exercise 2', 'webtool']],
    'opened not within, or never': [['opened', 'not within days', 9], ['empty', 'Exercise 10', 'riesz']],
  };
  for (const [what, [c, list]] of Object.entries(expected)) assert.deepEqual(one(...c), list, what);
  assert.equal(Object.keys(expected).length - 1, COLUMNS.reduce((n, c) => n + OPERATORS[c].length, 0), 'all of them');
});

test('All, Any and None of several; a line that is not filled in does not count; the search needs every word', () => {
  const filters = [['type', 'is', 'notes'], ['tags', 'contains', 'draft'], ['name', 'contains', ''], ['changed', 'within days', ''], ['tags', 'contains', null]];
  assert.deepEqual(names({ match: 'all', filters }), ['Exercise 10']);
  assert.deepEqual(names({ match: 'any', filters }), ['Capacity', 'Exercise 2', 'Exercise 10']);
  assert.deepEqual(names({ match: 'none', filters }), ['empty', 'riesz', 'webtool']);
  for (const match of ['all', 'any', 'none']) assert.equal(names({ match, filters: [['name', 'is', ' ']] }).length, LIST.length, match);
  assert.equal(conditions(filters).length, 2);
  assert.deepEqual(names({}, 'POTENTIAL old'), ['riesz'], 'in tags and location');
  assert.deepEqual(names({}, '  exercise   draft '), ['Exercise 10']);
  assert.deepEqual(names({ filters: [['type', 'is', 'paper']] }, 'exercise'), []);
  for (const bad of [['size', 'is', 1], ['type', 'contains', 'paper'], ['type', 'is', 'book'], ['changed', 'within days', -3], ['changed', 'within days', 'x'], 'name', null, ['constructor', 'is', 'x']]) assert.equal(condition(bad), null, JSON.stringify(bad));
  assert.deepEqual(condition(['changed', 'within days', '30']), ['changed', 'within days', 30]);
});

test('sorting: by one column and by two, either way; without tags, and never opened, come last in both', () => {
  const by = (...sort) => pickProjects(LIST, { sort }, '', NOW).map((p) => p.name);
  assert.deepEqual(pickProjects(LIST, noFilter(), '', NOW).map((p) => p.name), ['Capacity', 'Exercise 10', 'Exercise 2', 'webtool', 'riesz', 'empty'], 'at first the newest on top');
  assert.deepEqual(by(['name', 'asc']), ['Capacity', 'empty', 'Exercise 2', 'Exercise 10', 'riesz', 'webtool'], '2 before 10');
  assert.deepEqual(by(['name', 'desc']), by(['name', 'asc']).reverse());
  assert.deepEqual(by(['opened', 'desc']), ['Capacity', 'webtool', 'Exercise 2', 'Exercise 10', 'empty', 'riesz']);
  assert.deepEqual(by(['opened', 'asc']), ['Exercise 10', 'Exercise 2', 'webtool', 'Capacity', 'empty', 'riesz']);
  assert.deepEqual(by(['tags', 'asc']).slice(-2), ['empty', 'webtool']);
  assert.deepEqual(by(['tags', 'desc']).slice(-2), ['empty', 'webtool']);
  assert.deepEqual(by(['type', 'asc'], ['changed', 'desc']), ['Capacity', 'riesz', 'Exercise 10', 'Exercise 2', 'webtool', 'empty']);
  assert.deepEqual(by(['type', 'desc'], ['changed', 'asc']), ['webtool', 'empty', 'Exercise 2', 'Exercise 10', 'riesz', 'Capacity']);
  assert.deepEqual(by(['location', 'asc'], ['name', 'desc']), ['webtool', 'Exercise 10', 'Exercise 2', 'Capacity', 'riesz', 'empty']);
});

test('tags: one line each, each once whatever its capitals; counted, the most used first', () => {
  assert.equal(cleanTag('  a \n b  '), 'a b');
  assert.equal(cleanTag(7), '');
  assert.deepEqual(changeTags(['a', 'B'], { add: ['b', ' c ', '', 'C'], remove: ['A'] }), ['B', 'c']);
  assert.deepEqual(changeTags(['a', 'b'], { remove: ['x'] }), ['a', 'b']);
  assert.deepEqual(tagCounts(LIST), [{ tag: 'draft', n: 2 }, { tag: 'exercise', n: 2 }, { tag: 'potential theory', n: 2 }]);
});

test('a filter file: read, written and read again; what it does not say; anything else is no filter', () => {
  const text = `{"projects": {
    "match": "all",
    "filters": [
      ["type", "is", "paper"],
      ["tags", "contains", "exercise"],
      ["location", "does not contain", "scratch"],
      ["changed", "within days", 30]
    ],
    "sort": [["type", "asc"], ["changed", "desc"]]
  }}`;
  const f = parseFilter(text);
  assert.deepEqual(f, { match: 'all', filters: [['type', 'is', 'paper'], ['tags', 'contains', 'exercise'], ['location', 'does not contain', 'scratch'], ['changed', 'within days', 30]], sort: [['type', 'asc'], ['changed', 'desc']] });
  assert.deepEqual(parseFilter(filterText(f)), f);
  assert.ok(sameFilter(f, { ...f, filters: [...f.filters, ['name', 'contains', '']] }), 'a line that is not filled in is no change');
  assert.ok(!sameFilter(f, { ...f, match: 'any' }));
  // Nothing said: everything, the newest on top. What it doesn't know is left out.
  for (const t of ['{"projects":{}}', '{"projects":null}', '{"projects":{"match":"some","filters":{"a":1},"sort":"x"}}']) assert.deepEqual(parseFilter(t), noFilter(), t);
  assert.deepEqual(parseFilter('{"projects":{"filters":[["tags","is empty"],["colour","is","red"]],"sort":[["changed"],["changed","desc"],["colour","asc"]]}}'), { match: 'all', filters: [['tags', 'is empty']], sort: [['changed', 'asc']] });
  for (const t of ['', '{"repository":"."}', '[]', 'null', '{', '"projects"']) assert.equal(parseFilter(t), null, t);
});
