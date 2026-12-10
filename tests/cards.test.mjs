/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DECK, HAND, compareHands, describe, evaluate, isCard, rankOf, seededRandom, shuffled, suitOf,
} from '../src/cards.mjs';

test('牌组是 48 张：去掉 4 张 A 与大小王', () => {
  assert.equal(DECK.length, 48);
  assert.equal(new Set(DECK).size, 48, '不能有重复');
  assert.equal(DECK.some(card => card.includes('A')), false, '不能有 A');
  assert.equal(DECK.some(card => card === 'JOKER' || card.includes('X')), false);
  assert.equal(DECK.filter(card => rankOf(card) === 13).length, 4, '四个花色的 K');
  assert.equal(DECK.filter(card => rankOf(card) === 2).length, 4);
  for (const card of DECK) assert.equal(isCard(card), true, card);
});

test('花色强度：黑桃 > 红桃 > 梅花 > 方块', () => {
  assert.ok(suitOf('SK') > suitOf('HK'));
  assert.ok(suitOf('HK') > suitOf('CK'));
  assert.ok(suitOf('CK') > suitOf('DK'));
  assert.equal(suitOf('SK'), suitOf('S2'));
});

test('五种牌型都认得出来', () => {
  assert.equal(evaluate(['SJ', 'SQ', 'SK']).type, HAND.STRAIGHT_FLUSH);
  assert.equal(evaluate(['SK', 'HK', 'DK']).type, HAND.TRIPS);
  assert.equal(evaluate(['SK', 'HQ', 'DJ']).type, HAND.STRAIGHT);
  assert.equal(evaluate(['SK', 'S9', 'S2']).type, HAND.FLUSH);
  assert.equal(evaluate(['SK', 'H9', 'D2']).type, HAND.HIGH);
});

test('对子算杂牌（没有对子这一档）', () => {
  const pair = evaluate(['SK', 'HK', 'D2']);
  assert.equal(pair.type, HAND.HIGH);
  // 对子也只比最大牌：K 对 + 2，和 K 9 2 一样大。
  assert.equal(compareHands(['SK', 'HK', 'D2'], ['SK', 'H9', 'D2']), 0);
});

test('牌型优先级：同花顺 > 豹子 > 顺子 > 同花 > 杂牌', () => {
  const hands = [
    ['SJ', 'SQ', 'SK'],   // 同花顺
    ['SK', 'HK', 'DK'],   // 豹子
    ['SK', 'HQ', 'DJ'],   // 顺子
    ['SK', 'S9', 'S2'],   // 同花
    ['SK', 'H9', 'D2'],   // 杂牌
  ];
  for (let i = 0; i < hands.length - 1; i++) {
    assert.equal(compareHands(hands[i], hands[i + 1]), 1, hands[i].join('') + ' 应大于 ' + hands[i + 1].join(''));
    assert.equal(compareHands(hands[i + 1], hands[i]), -1);
  }
});

test('同类比点数', () => {
  assert.equal(compareHands(['SK', 'HK', 'DK'], ['SQ', 'HQ', 'DQ']), 1);
  assert.equal(compareHands(['SK', 'HQ', 'DJ'], ['SQ', 'HJ', 'D10']), 1);
  assert.equal(compareHands(['SK', 'S9', 'S2'], ['SQ', 'S9', 'S2']), 1);
});

test('点数相同比花色', () => {
  // 都是 K 高的顺子，比最大牌的花色
  assert.equal(compareHands(['SK', 'HQ', 'DJ'], ['HK', 'CQ', 'DJ']), 1);
  // 都是同花且点数相同，比花色
  assert.equal(compareHands(['SK', 'S9', 'S2'], ['HK', 'H9', 'H2']), 1);
  // 同花顺点数相同也比花色
  assert.equal(compareHands(['SJ', 'SQ', 'SK'], ['HJ', 'HQ', 'HK']), 1);
});

test('杂牌只比最大牌，其余全相同即平局', () => {
  // 注意：♣K ♣9 ♣2 是同花，不是杂牌，所以这里换成不同花色。
  assert.equal(compareHands(['SK', 'H9', 'D2'], ['HK', 'C9', 'D2']), 0, '点数只比最大牌');
  assert.equal(compareHands(['SK', 'H2', 'D3'], ['HK', 'C10', 'C4']), 0, '最大牌相同即平局');
  assert.equal(compareHands(['H9', 'D3', 'C2'], ['HK', 'C10', 'C4']), -1, '最大牌小的输');
});

test('顺子最高到 J-Q-K；2-3-4 是合法顺子', () => {
  assert.equal(evaluate(['SJ', 'HQ', 'DK']).type, HAND.STRAIGHT);
  assert.equal(evaluate(['DJ', 'CQ', 'HK']).key[1], 13);
  assert.equal(evaluate(['S4', 'H3', 'D2']).type, HAND.STRAIGHT);
  assert.equal(evaluate(['S4', 'H3', 'D2']).key[1], 4);
  // 不能跨到 A
  assert.equal(isCard('SA'), false);
});

test('非法输入会报错', () => {
  assert.throws(() => evaluate(['SK', 'HK']), /三张/);
  assert.throws(() => evaluate(['SK', 'HK', 'DK', 'CK']), /三张/);
  assert.throws(() => evaluate(['SK', 'HA', 'D2']), /非法牌/);
  assert.throws(() => evaluate(null), /三张/);
});

test('牌型描述可读', () => {
  assert.match(describe(['SJ', 'SQ', 'SK']), /同花顺/);
  assert.match(describe(['SK', 'HK', 'DK']), /豹子/);
  assert.match(describe(['SK', 'HQ', 'DJ']), /顺子/);
});

test('洗牌是同一种子可复现、且不丢牌', () => {
  const a = shuffled(DECK, seededRandom(7));
  const b = shuffled(DECK, seededRandom(7));
  assert.deepEqual(a, b, '同一种子必须给同一副牌');
  assert.deepEqual([...a].sort(), [...DECK].sort(), '洗牌不能丢牌或多牌');
  const c = shuffled(DECK, seededRandom(8));
  assert.notDeepEqual(a, c, '不同种子应当不同');
});
