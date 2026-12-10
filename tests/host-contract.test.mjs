/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// 用游戏平台自己的调度跑几手：开桌 -> 玩家落子 -> 对手席（内置机器人）-> 存档。
// 父插件源码在 ../../..（本插件装在 plugins/games/sub/three-old-cards/），缺失时整组跳过。
import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DECK, seededRandom } from '../src/cards.mjs';
import { createAdapter } from '../src/rules.mjs';

const gamesRoot = await findGamesRoot();
const available = await access(join(gamesRoot, 'src', 'table.mjs')).then(() => true, () => false);
const reason = available ? false : '找不到游戏平台源码：' + gamesRoot;

// 父插件源码可能有两个位置：装进宿主时在 ../../..，
// 而仓库副本里往上三层是仓库根，需要回退到宿主安装目录。
async function findGamesRoot() {
  const candidates = [
    process.env.WHALELIFE_GAMES_ROOT,
    fileURLToPath(new URL('../../../', import.meta.url)),
    'D:\\g-AIchat\\WhaleLife\\plugins\\games\\',
  ].filter(Boolean);
  for (const candidate of candidates) {
    const ok = await access(join(candidate, 'src', 'table.mjs')).then(() => true, () => false);
    if (ok) return candidate;
  }
  return candidates[0];
}

const info = {
  id: 'three-old-cards', title: '三张旧牌', category: '牌类', description: '8 座堡垒',
  tags: ['推理'], renderer: '/plugins/games/three-old-cards/board.js',
  seating: { inviteWhale: { default: true } },
};

async function loadParent() {
  const base = pathToFileURL(join(gamesRoot, 'src') + '/');
  const { Tables } = await import(new URL('table.mjs', base).href);
  const { Archive } = await import(new URL('archive.mjs', base).href);
  return { Tables, Archive };
}

async function drained(tables, id, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (tables.jobs.has(id)) {
    if (Date.now() > deadline) throw Error('对局调度超时');
    await delay(10);
  }
  const error = tables.errors.get(id);
  if (error) throw Error('平台记录了错误：' + error);
}

async function openHost(t, seed = 1) {
  const root = await mkdtemp(join(tmpdir(), 'three-old-cards-host-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { Archive, Tables } = await loadParent();
  const archive = new Archive(root);
  await archive.open();
  const tables = new Tables(archive, {}, undefined, AbortSignal.timeout(60_000));
  assert.equal(tables.registerGame(info, createAdapter({ random: seededRandom(seed) }), new AbortController().signal), true);
  return { root, archive, tables };
}

function cardSpots(view) {
  return [
    ...(view.hands?.[0] ?? []), ...(view.hands?.[1] ?? []),
    ...view.forts.flatMap(fort => [...fort.cards[0], ...fort.cards[1]]),
  ];
}

test('平台能开局、轮流出牌并写存档', { skip: reason }, async t => {
  const { root, archive, tables } = await openHost(t);
  const session = 'session-codename';
  const id = await tables.start(session, 'three-old-cards', undefined, { inviteWhale: false });
  const opened = await archive.read(session, id);

  assert.deepEqual(opened.roles, ['human', 'bot'], '没邀请时对手席是内置机器人');
  assert.equal(opened.view.current, 0);
  assert.equal(opened.view.forts.length, 8);
  assert.equal(opened.view.actions.length > 0, true);
  assert.equal(opened.contextMode, 'off', '没邀请时不该写回主干会话');
  assert.equal(Number.isSafeInteger(opened.view.round), true, 'round 必须是安全整数');
  assert.equal(opened.view.rounds, 40);

  // 走几手：玩家出牌 -> 平台自动让内置机器人应一手。
  for (let step = 0; step < 4; step++) {
    let match = await archive.read(session, id);
    if (match.finished) break;
    if (match.view.pendingSwap) {
      assert.equal(match.view.pendingSwap.seat, 0, '这时应当等玩家换牌');
      await tables.human(session, { op: 'action', id, version: match.version, action: 'w:-' });
      await drained(tables, id);
      continue;
    }
    assert.equal(match.view.current, 0, '应当轮到玩家');
    const action = match.view.actions[0].id;
    await tables.human(session, { op: 'action', id, version: match.version, action });
    await drained(tables, id);
  }

  const after = await archive.read(session, id);
  const placed = after.view.forts.reduce((sum, fort) => sum + fort.cards[0].length + fort.cards[1].length, 0);
  assert.ok(placed >= 4, '至少走了两手，实际放了 ' + placed + ' 张');
  // 48 张牌不重不漏
  const spots = cardSpots(after.view);
  assert.equal(new Set(spots).size, spots.length, '不能有重复的牌');
  assert.equal(spots.length + (after.state?.draw?.length ?? 0) + (after.state?.prizes?.length ?? 0), 48);
  for (const card of spots) assert.ok(DECK.includes(card), '未知牌 ' + card);

  const saved = JSON.parse(await readFile(join(root, 'matches', id + '.json'), 'utf8'));
  assert.equal(saved.gameId, 'three-old-cards');
  assert.equal(archive.history(session)[0].id, id);
});

test('平台先挡掉非法动作和过期棋盘', { skip: reason }, async t => {
  const { archive, tables } = await openHost(t, 2);
  const session = 'session-guard';
  const id = await tables.start(session, 'three-old-cards', undefined, { inviteWhale: false });
  const opened = await archive.read(session, id);

  await assert.rejects(() => tables.human(session, { op: 'action', id, version: opened.version, action: 'p:SA:0' }),
    /这一步已失效/);
  await assert.rejects(() => tables.human(session, { op: 'action', id, version: opened.version, action: 'w:-' }),
    /这一步已失效/, '没有换牌阶段时不能提交换牌');
  await assert.rejects(() => tables.human(session, { op: 'action', id, version: opened.version + 5, action: opened.view.actions[0].id }),
    /棋盘已更新/);

  const unchanged = await archive.read(session, id);
  assert.equal(unchanged.version, opened.version);
});

test('玩家可以直接投降，平台照常结算存档', { skip: reason }, async t => {
  const { archive, tables } = await openHost(t, 5);
  const session = 'session-surrender';
  const id = await tables.start(session, 'three-old-cards', undefined, { inviteWhale: false });
  const opened = await archive.read(session, id);
  assert.ok(opened.view.actions.some(item => item.id === 'surrender'), '动作列表里要有投降');

  await tables.human(session, { op: 'action', id, version: opened.version, action: 'surrender' });
  await drained(tables, id);

  const done = await archive.read(session, id);
  assert.equal(done.finished, true);
  assert.equal(done.view.surrenderedBy, 0);
  assert.equal(done.view.result.outcome, 'ai');
  assert.match(done.view.result.text, /认输/);
  assert.deepEqual(done.view.actions, []);
});

test('邀请她时对手席变成 whale', { skip: reason }, async t => {
  const { archive, tables } = await openHost(t, 3);
  const id = await tables.start('session-invite', 'three-old-cards', undefined, { inviteWhale: true });
  const opened = await archive.read('session-invite', id);
  assert.deepEqual(opened.roles, ['human', 'whale']);
  assert.equal(opened.view.players[1].role, 'whale');
});

test('视图字段满足平台硬性要求', { skip: reason }, async t => {
  const { archive, tables } = await openHost(t, 4);
  const id = await tables.start('session-fields', 'three-old-cards', undefined, { inviteWhale: false });
  const view = (await archive.read('session-fields', id)).view;
  assert.equal(Array.isArray(view.forts), true);
  assert.equal(view.forts.length, 8);
  assert.equal(Array.isArray(view.actions), true);
  for (const action of view.actions) {
    assert.equal(typeof action.id, 'string');
    assert.equal(typeof action.label, 'string');
  }
  assert.equal(Array.isArray(view.hands), true);
  assert.equal(view.hands.length, 2);
  assert.equal(typeof view.deckCount, 'number');
  // 私有字段不能进公开盘面
  assert.equal(view.draw, undefined);
  assert.equal(view.prizes, undefined);
  assert.equal(view.schema, undefined);
});
