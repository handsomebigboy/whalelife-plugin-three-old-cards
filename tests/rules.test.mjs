/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DECK, seededRandom } from '../src/cards.mjs';
import {
  FORTS, FORT_LIMIT, HAND_SIZE, actionsFor, act, createAdapter, newGame, view, victorySeat,
} from '../src/rules.mjs';

function base(random = seededRandom(3)) {
  return newGame({ inviteWhale: true }, { random });
}

/** 把堡垒改成指定局面，方便手工构造场景。 */
function fort(mine, theirs) {
  return { cards: [mine, theirs], winner: null, revealed: null, exchanged: null };
}

function assertCardConservation(state) {
  const spots = [
    ...state.hands[0], ...state.hands[1], ...state.draw, ...state.prizes,
    ...state.forts.flatMap(f => [...f.cards[0], ...f.cards[1], ...(f.exchanged ? [f.exchanged] : [])]),
  ];
  assert.equal(spots.length, 48, '每张牌只能出现在一个地方');
  assert.deepEqual([...spots].sort(), [...DECK].sort());
}

test('开局：8 张暗牌 + 起始 6 张 + 摸牌堆 28 张，先手先摸一张', () => {
  const state = base();
  assert.equal(state.prizes.length, FORTS);
  assert.equal(state.hands[0].length, HAND_SIZE + 1, '先手开局也先摸一张');
  assert.equal(state.hands[1].length, HAND_SIZE);
  assert.equal(state.draw.length, 27, '28 张里先手已经摸走 1 张');
  assert.equal(state.forts.length, FORTS);
  assert.equal(state.finished, false);
  assert.equal(state.turn, 0);
  assertCardConservation(state);
});

test('每回合都是先摸后打，双方手上始终是 6+1 张', () => {
  let state = base(seededRandom(21));
  for (let round = 0; round < 6; round++) {
    const seat = state.turn;
    assert.equal(state.hands[seat].length, HAND_SIZE + 1, '第 ' + round + ' 回合行动方应当是 7 张');
    const action = actionsFor(state)[0].id;
    state = act(state, action).state;
    assert.equal(state.hands[seat].length, HAND_SIZE, '打完后回到 6 张');
  }
});

test('同一副牌不同种子会不同，同种子完全一致', () => {
  const a = base(seededRandom(11));
  const b = base(seededRandom(11));
  const c = base(seededRandom(12));
  assert.deepEqual(a.hands, b.hands);
  assert.notDeepEqual(a.hands, c.hands);
});

test('视图：8 个堡垒、开局动作 = 落点 + 投降 + 结束对局、隐藏信息不外露', () => {
  const state = base();
  const shown = view(state);
  assert.equal(shown.fortCount, FORTS);
  assert.equal(shown.forts.length, FORTS);
  assert.equal(shown.actions.length, (HAND_SIZE + 1) * FORTS + 2, '落点动作 + 投降 + 结束对局');
  assert.equal(shown.current, 0);
  assert.equal(shown.deckCount, 27);
  assert.equal(shown.finished, false);
  // 暗牌未开时不能出现在盘面上
  assert.equal(shown.forts.every(f => f.prize === null), true);
  assert.deepEqual(shown.rankings, []);
  assert.match(shown.actions[0].id, /^p:[SDCH]\d+:\d+$/);
});

test('放牌会换手，并让对方先摸一张', () => {
  const state = base();
  const card = state.hands[0][0];
  const after = act(state, 'p:' + card + ':0').state;
  assert.equal(after.hands[0].length, HAND_SIZE, '摸 7 打 1 后回到 6 张');
  assert.equal(after.forts[0].cards[0].length, 1);
  assert.equal(after.forts[0].cards[0][0], card);
  assert.equal(after.turn, 1);
  assert.equal(after.hands[1].length, HAND_SIZE + 1, '轮到对方时他已经摸过牌');
  assert.equal(after.draw.length, 26);
  assertCardConservation(after);
});

test('act 不修改传入的状态', () => {
  const state = base();
  const frozen = JSON.stringify(state);
  const card = state.hands[0][0];
  act(state, 'p:' + card + ':0');
  assert.equal(JSON.stringify(state), frozen);
});

test('非法动作被拒绝', () => {
  const state = base();
  assert.throws(() => act(state, 'p:SA:0'), /无效的牌|不在你的手牌/);
  assert.throws(() => act(state, 'p:' + state.hands[1][0] + ':0'), /不在你的手牌/);
  assert.throws(() => act(state, 'p:' + state.hands[0][0] + ':9'), /堡垒编号/);
  assert.throws(() => act(state, 'z:x'), /无效的落子动作/);
  const full = base();
  full.forts[0] = fort(['S2', 'S3', 'S4'], []);
  full.forts[0].winner = 0;
  assert.throws(() => act(full, 'p:' + full.hands[0][0] + ':0'), /已经判定/);
});

test('一侧放满 3 张、对方 0 张 → 立即获胜并开暗牌', () => {
  const state = base();
  state.turn = 0;
  state.hands = [['SJ', 'H2'], ['D3', 'D4']];
  state.forts[0] = fort(['SK', 'SQ'], []);
  const { state: after, events } = act(state, 'p:SJ:0');
  assert.equal(after.forts[0].winner, 0);
  assert.equal(typeof after.forts[0].revealed, 'string', '赢下后暗牌必须翻开');
  assert.equal(after.forts[0].revealed, after.prizes[0]);
  assert.equal(after.pendingSwap.seat, 0, '赢家会被问要不要换牌');
  assert.match(events.join(' '), /直接获胜/);
});

test('推理锁胜：♥? 之下的 K 高同花顺无法被反超', () => {
  const state = base();
  state.turn = 0;
  state.hands = [['SJ', 'H2'], ['D3', 'D4']];
  // 对方只有 ♠10，凑不出比 ♠J ♠Q ♠K 更大的同花顺（A 已被移除）
  state.forts[0] = fort(['SK', 'SQ'], ['S10']);
  const { state: after, events } = act(state, 'p:SJ:0');
  assert.equal(after.forts[0].winner, 0);
  assert.match(events.join(' '), /提前锁胜/);
  assert.equal(after.forts[0].revealed !== null, true);
});

test('推理未锁死：对方还能补出更大的顺子时不动', () => {
  const state = base();
  state.turn = 0;
  state.hands = [['D2', 'H9'], ['C2', 'C3']];
  // 我方 ♦2 ♥3 ♠4 只是 4 高的顺子；对方有 ♥5，还能补 6-7 成更大的顺子
  state.forts[0] = fort(['S4', 'H3'], ['H5']);
  const { state: after } = act(state, 'p:D2:0');
  assert.equal(after.forts[0].winner, null, '还没锁死就不能判');
  assert.equal(after.forts[0].revealed, null);
  assert.equal(after.pendingSwap, null);
});

test('双方都满 3 张时正常比牌', () => {
  const state = base();
  state.turn = 0;
  state.hands = [['SJ', 'H2'], ['D3', 'D4']];
  state.forts[0] = fort(['SK', 'SQ'], ['S10', 'H9', 'D8']);
  const { state: after, events } = act(state, 'p:SJ:0');
  assert.equal(after.forts[0].winner, 0, 'K 高同花顺胜过杂牌');
  assert.match(events.join(' '), /同花顺/);
});

test('三张完全相同判平局，且不开暗牌', () => {
  const state = base();
  state.turn = 0;
  state.hands = [['D2', 'H4'], ['D5', 'D6']];
  // 双方都是 K 高的杂牌（只比最大牌）
  state.forts[0] = fort(['SK', 'H9'], ['HK', 'C9', 'C2']);
  const { state: after } = act(state, 'p:D2:0');
  assert.equal(after.forts[0].winner, 'draw');
  assert.equal(after.forts[0].revealed, null, '平局不公开暗牌');
  assert.equal(after.pendingSwap, null, '平局没人能换牌');
});

test('赢下堡垒后可以换牌：手牌 ⇄ 暗牌，换出的牌公开在堡垒里', () => {
  const state = base();
  state.turn = 0;
  state.hands = [['SJ', 'D2'], ['D3', 'D4']];
  state.prizes[0] = 'H10';
  state.forts[0] = fort(['SK', 'SQ'], []);
  const won = act(state, 'p:SJ:0').state;
  assert.equal(won.pendingSwap.seat, 0);
  assert.equal(won.forts[0].revealed, 'H10');

  const swapped = act(won, 'w:D2').state;
  assert.equal(swapped.hands[0].includes('H10'), true, '暗牌进入手牌');
  assert.equal(swapped.hands[0].includes('D2'), false);
  assert.equal(swapped.forts[0].exchanged, 'D2', '换出的牌留在堡垒并公开');
  assert.equal(swapped.pendingSwap, null);
  assert.equal(swapped.turn, 1, '换完轮到对方');
});

test('也可以选择不换', () => {
  const state = base();
  state.turn = 0;
  state.hands = [['SJ', 'D2'], ['D3', 'D4']];
  state.prizes[0] = 'H10';
  state.forts[0] = fort(['SK', 'SQ'], []);
  const won = act(state, 'p:SJ:0').state;
  const kept = act(won, 'w:-').state;
  assert.equal(kept.forts[0].exchanged, null);
  assert.equal(kept.forts[0].revealed, 'H10');
  assert.equal(kept.hands[0].includes('D2'), true);
  assert.equal(kept.pendingSwap, null);
});

test('换牌时只能用自己手上的牌', () => {
  const state = base();
  state.turn = 0;
  state.hands = [['SJ', 'D2'], ['D3', 'D4']];
  state.prizes[0] = 'H10';
  state.forts[0] = fort(['SK', 'SQ'], []);
  const won = act(state, 'p:SJ:0').state;
  assert.throws(() => act(won, 'w:C7'), /不在你的手牌/);
  assert.throws(() => act(won, 'w:XA'), /无效的牌/);
});

test('三种获胜条件：两翼 / 连三 / 四堡', () => {
  // 'd' = 平局堡垒，谁都不占，避免另一方意外凑够条件
  const make = winners => {
    const state = base();
    state.forts = state.forts.map((f, i) => ({ ...f, winner: winners[i] === 'd' ? 'draw' : (winners[i] ?? 'draw') }));
    return state;
  };
  // 两翼（最左 + 最右）
  assert.equal(victorySeat(make([0, 'd', 'd', 'd', 'd', 'd', 'd', 0])), 0);
  // 连续三个
  assert.equal(victorySeat(make(['d', 0, 0, 0, 'd', 'd', 'd', 'd'])), 0);
  // 任意四个（不连续）
  assert.equal(victorySeat(make([0, 'd', 0, 'd', 0, 'd', 0, 'd'])), 0);
  // 三个但不连续、也不在两翼
  assert.equal(victorySeat(make([0, 'd', 0, 'd', 'd', 0, 'd', 'd'])), null);
  // 全都是平局
  assert.equal(victorySeat(make(['d', 'd', 'd', 'd', 'd', 'd', 'd', 'd'])), null);
  // 对方赢了六个
  assert.equal(victorySeat(make(['d', 1, 1, 1, 1, 1, 1, 'd'])), 1);
});

test('对局会正常结束，且 48 张牌始终不重不漏', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    let state = base(seededRandom(seed));
    let guard = 0;
    while (!state.finished && guard++ < 300) {
      const action = state.pendingSwap ? 'w:-' : actionsFor(state)[0]?.id;
      assert.ok(action, '没结束就必须有合法动作');
      state = act(state, action).state;
      assertCardConservation(state);
    }
    assert.equal(state.finished, true, '种子 ' + seed + ' 应该能打完');
    assert.ok(state.result && state.result.text.length > 0);
    assert.ok(['you', 'ai', 'draw'].includes(state.result.outcome));
    // 每方各放 20 张，共 40 张（中途达成获胜条件则提前结束）
    const placed = state.forts.reduce((sum, f) => sum + f.cards[0].length + f.cards[1].length, 0);
    const mine = state.forts.reduce((sum, f) => sum + f.cards[0].length, 0);
    const theirs = state.forts.reduce((sum, f) => sum + f.cards[1].length, 0);
    assert.ok(placed <= 40, '最多 40 张上桌');
    assert.ok(mine <= 20 && theirs <= 20, '每方最多 20 张');
    assert.equal(state.forts.every(f => f.cards[0].length <= FORT_LIMIT && f.cards[1].length <= FORT_LIMIT), true);
    assert.equal(state.forts.every(f => f.exchanged === null), true, '这几局都选择不换');
  }
});

test('可以主动结束对局：不算胜负，标记为 quit', () => {
  const state = base();
  const { state: after, events } = act(state, 'quit');
  assert.equal(after.finished, true);
  assert.equal(after.quit, true);
  assert.equal(after.result.outcome, 'quit');
  assert.match(after.result.text, /结束/);
  assert.match(events[0], /结束/);
  assert.deepEqual(view(after).actions, []);
});

test('换牌阶段也能直接结束对局', () => {
  const state = base();
  state.turn = 0;
  state.hands = [['SJ', 'D2'], ['D3', 'D4']];
  state.prizes[0] = 'H10';
  state.forts[0] = fort(['SK', 'SQ'], []);
  const won = act(state, 'p:SJ:0').state;
  assert.equal(won.pendingSwap.seat, 0);
  const { state: after } = act(won, 'quit');
  assert.equal(after.finished, true);
  assert.equal(after.pendingSwap, null, '结束时要清掉换牌状态');
});

test('可以投降：当前行动方直接判负', () => {
  const state = base();
  const done = act(state, 'surrender');
  assert.equal(done.state.finished, true);
  assert.equal(done.state.surrenderedBy, 0);
  assert.equal(done.state.result.outcome, 'ai', '我认输就是她赢');
  assert.match(done.state.result.text, /认输/);
  assert.match(done.events[0], /认输/);
  const shown = view(done.state);
  assert.equal(shown.surrenderedBy, 0);
  assert.deepEqual(shown.actions, []);
});

test('她也可以认输，算你赢', () => {
  const state = { ...base(), turn: 1 };
  const done = act(state, 'surrender');
  assert.equal(done.state.result.outcome, 'you');
  assert.equal(done.state.surrenderedBy, 1);
  assert.match(done.state.result.text, /认输/);
});

test('投降按钮对应的动作一直在动作列表里，换牌阶段除外', () => {
  const fresh = base();
  assert.ok(actionsFor(fresh).some(item => item.id === 'surrender'), '正常回合要能投降');

  const state = base();
  state.turn = 0;
  state.hands = [['SJ', 'D2'], ['D3', 'D4']];
  state.prizes[0] = 'H10';
  state.forts[0] = fort(['SK', 'SQ'], []);
  const won = act(state, 'p:SJ:0').state;
  assert.equal(won.pendingSwap.seat, 0);
  assert.equal(actionsFor(won).some(item => item.id === 'surrender'), false, '换牌阶段不给投降');
  assert.throws(() => act(won, 'surrender'), /先把这次换牌决定做完/);
});

test('结束后不能再投降', () => {
  const done = act(base(), 'surrender').state;
  assert.throws(() => act(done, 'surrender'), /已经结束/);
});

test('适配器暴露平台要求的入口', () => {
  const adapter = createAdapter({ random: seededRandom(9) });
  for (const name of ['newGame', 'view', 'act', 'bot']) {
    assert.equal(typeof adapter[name], 'function', '缺少 ' + name);
  }
  assert.equal(typeof adapter.modelView, 'function');
  const state = adapter.newGame({ inviteWhale: false });
  assert.equal(state.seats[1].role, 'bot');
  assert.equal(adapter.newGame({ inviteWhale: true }).seats[1].role, 'whale');
  const action = adapter.bot(state);
  assert.ok(actionsFor(state).some(item => item.id === action));
});
