/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DECK, cardLabel, seededRandom } from '../src/cards.mjs';
import {
  assess, buildModelView, canOpponentBeat, combinations, publicCards, unknownPool,
} from '../src/analyze.mjs';
import { act, actionsFor, chooseBotAction, newGame, view } from '../src/rules.mjs';

function base(seed = 3) {
  return newGame({ inviteWhale: true }, { random: seededRandom(seed) });
}

function fort(mine, theirs) {
  return { cards: [mine, theirs], winner: null, revealed: null, exchanged: null };
}

test('未知牌池：排除自己的手牌与所有公开牌，包含对方手牌', () => {
  const state = base();
  state.hands = [['SK', 'H2'], ['D3', 'C4']];
  state.forts[0] = fort(['S9'], ['H9']);
  state.forts[1] = fort([], []);
  state.forts[1].revealed = 'D5';
  const pool = unknownPool(state, 0);
  assert.equal(pool.includes('SK'), false, '自己的手牌不该在未知池');
  assert.equal(pool.includes('S9'), false, '已放在桌上的牌不该在未知池');
  assert.equal(pool.includes('H9'), false);
  assert.equal(pool.includes('D5'), false, '已翻开的暗牌不该在未知池');
  assert.equal(pool.includes('D3'), true, '对方手牌必须算作未知');
  const expected = DECK.length - 5;
  assert.equal(pool.length, expected);
});

test('公开牌包含双方放置的牌与已翻开的暗牌', () => {
  const state = base();
  state.hands = [['SK', 'H2'], ['D3', 'C4']];
  state.forts[0] = fort(['S9'], ['H9']);
  state.forts[1] = fort([], []);
  state.forts[1].revealed = 'D5';
  state.forts[1].exchanged = 'C7';
  const open = publicCards(state);
  for (const card of ['S9', 'H9', 'D5', 'C7']) assert.ok(open.includes(card), card);
  assert.equal(open.includes('SK'), false, '手牌不是公开牌');
});

test('组合生成器：数量正确、不重复', () => {
  const items = ['a', 'b', 'c', 'd', 'e'];
  assert.equal([...combinations(items, 0)].length, 1);
  assert.equal([...combinations(items, 2)].length, 10);
  assert.equal([...combinations(items, 3)].length, 10);
  assert.equal([...combinations(items, 5)].length, 1);
  const seen = new Set([...combinations(items, 2)].map(pair => pair.join('')));
  assert.equal(seen.size, 10);
});

test('锁定判定：K 高同花顺锁死，4 高顺子锁不死', () => {
  const locked = base();
  locked.hands = [['H2'], ['D3']];
  locked.forts[0] = fort(['SK', 'SQ', 'SJ'], ['S10']);
  assert.equal(canOpponentBeat(locked, 0, 0), false, '对方无论如何补不出更大的同花顺');

  const open = base();
  open.hands = [['H2'], ['D3']];
  open.forts[0] = fort(['S4', 'H3', 'D2'], ['H5']);
  assert.equal(canOpponentBeat(open, 0, 0), true, '对方还能补成更大的顺子');
});

test('assess 给出正确的四态', () => {
  const state = base();
  state.hands = [['H2'], ['D3']];
  state.forts[0] = fort(['SK', 'SQ', 'SJ'], ['S10']);
  assert.equal(assess(state, 0, 0), 'win');
  assert.equal(assess(state, 1, 0), 'lose');

  const pending = base();
  pending.hands = [['H2'], ['D3']];
  pending.forts[0] = fort(['S4', 'H3', 'D2'], ['H5']);
  assert.equal(assess(pending, 0, 0), 'open');

  const empty = base();
  empty.forts[0] = fort(['S2'], []);
  assert.equal(assess(empty, 0, 0), 'open', '双方都不足三张时是未定');
});

test('三张对零张：assess 直接判胜', () => {
  const state = base();
  state.hands = [['H2'], ['D3']];
  state.forts[0] = fort(['D2', 'C7', 'H9'], []);
  assert.equal(assess(state, 0, 0), 'win');
});

test('给她的盘面只看得到自己的手牌', () => {
  const state = base();
  state.hands = [['SK', 'H2', 'C5', 'D8', 'H9', 'S3'], ['DQ', 'HQ', 'SQ', 'CQ', 'DJ', 'HJ']];
  state.forts[0] = fort(['S9'], ['H7']);
  const shown = view(state);
  const compact = buildModelView(shown, { seat: 1 });
  const text = JSON.stringify(compact);

  // 她自己的牌要出现
  for (const card of state.hands[1]) assert.ok(text.includes(cardLabel(card)), card);
  // 对手（你）的手牌一张都不能出现
  for (const card of state.hands[0]) {
    assert.equal(text.includes(cardLabel(card)), false, '泄露了对手手牌：' + card);
  }
  // 公开牌可以出现
  assert.ok(text.includes(cardLabel('S9')));
  assert.ok(text.includes(cardLabel('H7')));
});

test('给她的盘面结构完整、体积可控', () => {
  const state = base();
  state.level = 2;
  const shown = view(state);
  const compact = buildModelView(shown, { seat: 1 });
  assert.equal(typeof compact.我的手牌, 'string');
  assert.equal(Array.isArray(compact.逐堡形势), true);
  assert.equal(compact.逐堡形势.length, 8);
  assert.ok(compact.未知牌分布.includes('黑桃'));
  assert.ok(Buffer.byteLength(JSON.stringify(compact), 'utf8') < 4096);
  assert.equal(compact.hands, undefined, '不能把原始 hands 直接转发');
  assert.equal(compact.forts, undefined);
});

test('等级越高，给她的分析越详细', () => {
  const craft = level => {
    const state = base();
    state.level = level;
    return buildModelView(view(state), { seat: 1 });
  };
  const l1 = craft(1);
  const l2 = craft(2);
  const l3 = craft(3);
  const l4 = craft(4);

  // 1 级：只有最基础的判定
  assert.equal(typeof l1.我的手牌, 'string');
  assert.equal(Array.isArray(l1.逐堡形势), true);
  assert.equal(l1.未知牌分布, undefined, '1 级不该给未知牌池');
  assert.equal(l1.推荐动作, undefined, '1 级不该给推荐');
  assert.equal(l1.推演, undefined);

  // 2 级：加未知牌池与进度
  assert.ok(l2.未知牌分布);
  assert.ok(l2.牌局进度);
  assert.equal(l2.推荐动作, undefined);

  // 3 级：加推荐动作
  assert.ok(Array.isArray(l3.推荐动作) && l3.推荐动作.length > 0, '3 级应当有推荐动作');
  assert.equal(l3.推演, undefined);

  // 4 级：加推演与提醒
  assert.ok(Array.isArray(l4.推演));
  assert.ok(typeof l4.提醒 === 'string');

  // 等级越高，内容只会更多
  const sizeOf = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
  assert.ok(sizeOf(l1) <= sizeOf(l2) && sizeOf(l2) <= sizeOf(l3) && sizeOf(l3) <= sizeOf(l4));
});

test('推荐动作是合法的、并且优先给能锁胜的落点', () => {
  const state = base();
  state.level = 3;
  state.turn = 1;
  state.hands = [['D5'], ['SJ', 'H2']];
  // cards[0] 是我的牌区、cards[1] 是她的；这里让她已经有 2 张
  state.forts[0] = fort([], ['SK', 'SQ']);
  const compact = buildModelView(view(state), { seat: 1 });
  assert.ok(compact.推荐动作.length > 0);
  // 推荐里的第一个应当是"放 SJ 到堡垒 1 直接锁胜"
  assert.match(compact.推荐动作[0], /p:SJ:0/);
  assert.match(compact.推荐动作[0], /锁住/);

  // 每个推荐动作都必须是真实合法的
  const legal = new Set(actionsFor(state).map(item => item.id));
  for (const line of compact.推荐动作) {
    const id = line.split('：')[0];
    assert.ok(legal.has(id), '推荐了非法动作 ' + id);
  }
});

test('未开的暗牌不会写进她的盘面', () => {
  const state = base();
  const shown = view(state);
  const compact = buildModelView(shown, { seat: 1 });
  const text = JSON.stringify(compact);
  for (const prize of state.prizes) {
    assert.equal(text.includes(cardLabel(prize)), false, '暗牌在开出前不能泄露');
  }
});

test('内置玩家总会给出合法动作', () => {
  for (const seed of [11, 12, 13]) {
    let state = base(seed);
    let guard = 0;
    while (!state.finished && guard++ < 60) {
      const action = chooseBotAction(state);
      const legal = actionsFor(state).some(item => item.id === action);
      assert.ok(legal, '种子 ' + seed + ' 选了非法动作 ' + action);
      state = act(state, action).state;
    }
    assert.equal(state.finished || guard >= 60, true);
  }
});

test('内置玩家会抓住“三张对零张”的直接胜利', () => {
  const state = base();
  state.turn = 1;
  state.hands = [['H2'], ['SJ', 'D4']];
  state.forts[0] = fort([], ['SK', 'SQ']);
  const action = chooseBotAction(state);
  assert.equal(action, 'p:SJ:0', '应当在堡垒 1 补成三张对零张直接获胜');
});
