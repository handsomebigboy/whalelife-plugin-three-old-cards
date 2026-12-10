/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_KEY, LEVELS, MAX_LEVEL, RECENT_LIMIT, defaultProgress, describeProgress, levelFor,
  listProgress, listRecent, normalizeProgress, personaKey, recordGame, statsFor,
} from '../src/progress.mjs';

test('等级门槛：0/3/6/12 局', () => {
  assert.equal(levelFor(0), 1);
  assert.equal(levelFor(2), 1);
  assert.equal(levelFor(3), 2);
  assert.equal(levelFor(5), 2);
  assert.equal(levelFor(6), 3);
  assert.equal(levelFor(11), 3);
  assert.equal(levelFor(12), 4);
  assert.equal(levelFor(999), MAX_LEVEL);
});

test('等级门槛单调不减', () => {
  let previous = 0;
  for (let games = 0; games <= 40; games++) {
    const level = levelFor(games);
    assert.ok(level >= previous, games + ' 局的等级不应回退');
    assert.ok(level >= 1 && level <= MAX_LEVEL);
    previous = level;
  }
});

test('人格名做键：空名归默认桶，过长截断', () => {
  assert.equal(personaKey('小鲸'), '小鲸');
  assert.equal(personaKey('  小鲸  '), '小鲸');
  assert.equal(personaKey(''), DEFAULT_KEY);
  assert.equal(personaKey(undefined), DEFAULT_KEY);
  assert.equal(personaKey('x'.repeat(100)).length, 64);
});

test('战绩按人格分开记：胜、负、和各自累计', () => {
  let progress = defaultProgress();
  progress = recordGame(progress, '小鲸', { outcome: 'ai' });   // 她赢
  progress = recordGame(progress, '小鲸', { outcome: 'you' });  // 你赢
  progress = recordGame(progress, '小鲸', { outcome: 'draw' }); // 和棋
  progress = recordGame(progress, '小鲸·腹黑', { outcome: 'you' });

  const whale = statsFor(progress, '小鲸');
  assert.deepEqual(whale, { key: '小鲸', played: 3, won: 1, lost: 1, draw: 1 });
  assert.deepEqual(describeProgress(progress, '小鲸').winRate, 33);

  const other = statsFor(progress, '小鲸·腹黑');
  assert.deepEqual(other, { key: '小鲸·腹黑', played: 1, won: 0, lost: 1, draw: 0 });

  // 小鲸满 3 局升 2 级，另一个还不会跟着升
  assert.equal(describeProgress(progress, '小鲸').level, 2);
  assert.equal(describeProgress(progress, '小鲸·腹黑').level, 1);
});

test('recordGame 不改原来那份', () => {
  const before = recordGame(defaultProgress(), '小鲸', { outcome: 'ai' });
  const snapshot = JSON.stringify(before);
  const after = recordGame(before, '小鲸', { outcome: 'ai' });
  assert.equal(JSON.stringify(before), snapshot, '原进度不能被就地修改');
  assert.equal(statsFor(after, '小鲸').played, 2);
  assert.equal(statsFor(before, '小鲸').played, 1);
});

test('最近对局新的在前，并且有上限', () => {
  let progress = defaultProgress();
  for (let i = 0; i < RECENT_LIMIT + 5; i++) {
    progress = recordGame(progress, '小鲸', { outcome: i % 2 ? 'ai' : 'you', at: '2026-12-10T1' + i + ':00:00.000Z' });
  }
  const recent = listRecent(progress);
  assert.equal(recent.length, RECENT_LIMIT, '超过上限只留最近这些');
  assert.equal(recent[0].at, '2026-12-10T116:00:00.000Z', '最新的一条在最前面');
  assert.equal(recent[0].persona, '小鲸');
  assert.ok(['you', 'ai', 'draw'].includes(recent[0].outcome));
});

test('异常输入一律收紧，不抛错', () => {
  for (const bad of [null, undefined, 'x', {}, [], -5, 3.7, NaN, Infinity]) {
    const level = levelFor(bad);
    assert.ok(level >= 1 && level <= MAX_LEVEL, JSON.stringify(bad) + ' 得到了 ' + level);
  }
  assert.deepEqual(normalizeProgress(null), { version: 2, personas: {}, recent: [] });
  assert.equal(statsFor({ personas: { 小鲸: { played: -3 } } }, '小鲸').played, 0);
  assert.equal(statsFor({ personas: { 小鲸: { played: '8' } } }, '小鲸').played, 0, '字符串不算数字');
  // 胜+负+和 必须等于总对局
  const fixed = normalizeProgress({ personas: { 小鲸: { played: 5, won: 9, lost: 9, draw: 9 } } });
  const stats = statsFor(fixed, '小鲸');
  assert.equal(stats.played, 5);
  assert.equal(stats.won + stats.lost + stats.draw, 5);
  // 脏的 recent 会被丢掉
  assert.deepEqual(listRecent({ recent: [{ outcome: 'x' }, null, { outcome: 'ai' }] }).length, 1);
});

test('旧版全局进度会被迁移到默认桶', () => {
  const migrated = normalizeProgress({ version: 1, played: 5, won: 2 });
  assert.equal(migrated.version, 2);
  const stats = statsFor(migrated, DEFAULT_KEY);
  assert.deepEqual(stats, { key: DEFAULT_KEY, played: 5, won: 2, lost: 3, draw: 0 });
  assert.equal(describeProgress(migrated, DEFAULT_KEY).level, 2);
});

test('摘要给出当前等级与还差几局', () => {
  const fresh = describeProgress(defaultProgress(), '小鲸');
  assert.equal(fresh.level, 1);
  assert.equal(fresh.name, LEVELS[0].name);
  assert.equal(fresh.winRate, 0);
  assert.equal(fresh.next.level, 2);
  assert.equal(fresh.next.need, 3);

  const mid = describeProgress({ personas: { 小鲸: { played: 4, won: 2 } } }, '小鲸');
  assert.equal(mid.level, 2);
  assert.equal(mid.next.level, 3);
  assert.equal(mid.next.need, 2);
  assert.equal(mid.winRate, 50);

  // 旧字段只有 played/won 时，差额算输
  assert.equal(mid.lost, 2);
  assert.equal(mid.draw, 0);

  const top = describeProgress({ personas: { 小鲸: { played: 30, won: 10 } } }, '小鲸');
  assert.equal(top.level, MAX_LEVEL);
  assert.equal(top.next, null);
});

test('列表按局数从多到少', () => {
  let progress = defaultProgress();
  for (let i = 0; i < 4; i++) progress = recordGame(progress, '小鲸', { outcome: 'ai' });
  progress = recordGame(progress, '小鲸·腹黑', { outcome: 'you' });
  const list = listProgress(progress);
  assert.equal(list.length, 2);
  assert.equal(list[0].key, '小鲸');
  assert.equal(list[0].played, 4);
  assert.equal(list[0].level, 2);
  assert.equal(list[0].won, 4);
  assert.equal(list[0].winRate, 100);
  assert.equal(list[1].played, 1);
});
