/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */

// 牌组与牌型。48 张：四种花色 × 点数 2..K（A 与大小王已被移除）。
// 花色强度递增：方块 < 梅花 < 红桃 < 黑桃，正好是数组下标。
export const SUITS = ['D', 'C', 'H', 'S'];
export const SUIT_NAMES = { D: '方块', C: '梅花', H: '红桃', S: '黑桃' };
export const SUIT_GLYPHS = { D: '♦', C: '♣', H: '♥', S: '♠' };
export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

const RANK_VALUE = { 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, J: 11, Q: 12, K: 13 };
export const MAX_RANK = 13;

/** 全部 48 张，牌 id 形如 "SK"、"H10"。 */
export const DECK = SUITS.flatMap(suit => RANKS.map(rank => suit + rank));

const CARD_SET = new Set(DECK);

export function isCard(card) {
  return typeof card === 'string' && CARD_SET.has(card);
}

export function suitOf(card) {
  return SUITS.indexOf(card[0]);
}

export function rankOf(card) {
  return RANK_VALUE[card.slice(1)];
}

export function rankLabel(card) {
  return card.slice(1);
}

/** 给人看的牌面，如 ♠K、♥10。 */
export function cardLabel(card) {
  return SUIT_GLYPHS[card[0]] + card.slice(1);
}

export function cardsLabel(cards) {
  return cards.map(cardLabel).join(' ');
}

// 牌型强度，数字越大越强。
export const HAND = {
  HIGH: 1,
  FLUSH: 2,
  STRAIGHT: 3,
  TRIPS: 4,
  STRAIGHT_FLUSH: 5,
};

export const HAND_NAMES = {
  1: '杂牌',
  2: '同花',
  3: '顺子',
  4: '豹子',
  5: '同花顺',
};

/**
 * 三张牌的比较键。按字典序比较即可。
 * 同花顺：最大点数 → 花色
 * 豹子：点数（同点数不可能双方同时出现）
 * 顺子：最大点数 → 最大牌的花色
 * 同花：最大 → 次大 → 最小 → 花色
 * 杂牌：只比最大牌（点数相同即平局）
 */
export function evaluate(cards) {
  if (!Array.isArray(cards) || cards.length !== 3) throw Error('比牌必须恰好三张');
  if (!cards.every(isCard)) throw Error('比牌里有非法牌');

  const ranks = cards.map(rankOf).sort((a, b) => b - a);
  const suits = cards.map(suitOf);
  const flush = suits.every(suit => suit === suits[0]);
  const distinct = new Set(ranks).size === 3;
  const straight = distinct && ranks[0] - ranks[2] === 2;
  const trips = ranks[0] === ranks[2];

  if (flush && straight) return { type: HAND.STRAIGHT_FLUSH, key: [HAND.STRAIGHT_FLUSH, ranks[0], suits[0]] };
  if (trips) return { type: HAND.TRIPS, key: [HAND.TRIPS, ranks[0]] };
  if (straight) {
    const top = cards.find(card => rankOf(card) === ranks[0]);
    return { type: HAND.STRAIGHT, key: [HAND.STRAIGHT, ranks[0], suitOf(top)] };
  }
  if (flush) return { type: HAND.FLUSH, key: [HAND.FLUSH, ranks[0], ranks[1], ranks[2], suits[0]] };
  return { type: HAND.HIGH, key: [HAND.HIGH, ranks[0]] };
}

/** 字典序比较两个比较键：a 大返回 1，相同返回 0，小返回 -1。 */
export function compareKeys(a, b) {
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const left = a[i] ?? -1;
    const right = b[i] ?? -1;
    if (left !== right) return left > right ? 1 : -1;
  }
  return 0;
}

/** 比较两组三张牌：1 表示 a 大，0 平，-1 表示 b 大。 */
export function compareHands(a, b) {
  return compareKeys(evaluate(a).key, evaluate(b).key);
}

/** 人类可读的牌型描述，如「顺子（最大 K）」。 */
export function describe(cards) {
  const { type, key } = evaluate(cards);
  const name = HAND_NAMES[type];
  if (type === HAND.TRIPS) return name + '（' + rankName(key[1]) + '）';
  if (type === HAND.HIGH) return name + '（' + rankName(key[1]) + '）';
  return name + '（最大 ' + rankName(key[1]) + '）';
}

export function rankName(value) {
  const found = Object.keys(RANK_VALUE).find(key => RANK_VALUE[key] === value);
  return found ?? String(value);
}

/** 确定性洗牌，方便测试与复盘。 */
export function shuffled(deck, random) {
  const cards = [...deck];
  for (let i = cards.length - 1; i > 0; i--) {
    const raw = Number(random());
    const safe = Number.isFinite(raw) && raw >= 0 ? Math.min(raw, 1) : 0;
    const j = Math.min(i, Math.floor(safe * (i + 1)));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

/** mulberry32：给定种子得到可复现的随机序列。 */
export function seededRandom(seed) {
  let state = (Number(seed) >>> 0) || 1;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
