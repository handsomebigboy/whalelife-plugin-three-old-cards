/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// 推理层：未知牌池、锁定判定、给小鲸的形势分析。
// 这里只做纯计算，不改状态、不替她做决定。
import {
  DECK, HAND_NAMES, SUIT_NAMES, cardLabel, cardsLabel,
  compareKeys, evaluate, rankName,
} from './cards.mjs';

/** 所有已经摊在桌面上的牌（双方放在堡垒前的牌）。 */
export function placedCards(state) {
  const all = [];
  for (const fort of state.forts) {
    all.push(...fort.cards[0], ...fort.cards[1]);
  }
  return all;
}

/** 已经翻开过的堡垒暗牌，以及换牌后放进堡垒的那张手牌。 */
export function revealedCards(state) {
  const all = [];
  for (const fort of state.forts) {
    if (fort.revealed) all.push(fort.revealed);
    if (fort.exchanged) all.push(fort.exchanged);
  }
  return all;
}

export function publicCards(state) {
  return [...placedCards(state), ...revealedCards(state)];
}

/**
 * 对 `seat` 而言，双方都不知道下落的牌：
 * 对手手牌 + 摸牌堆 + 还没翻开的堡垒暗牌。
 * 注意：对方的手牌也必须算进"未知"，因为推理不能偷看。
 */
export function unknownPool(state, seat) {
  const known = new Set([...state.hands[seat], ...publicCards(state)]);
  return DECK.filter(card => !known.has(card));
}

/** 从数组里取 k 个的组合，惰性生成。 */
export function* combinations(items, k) {
  if (k === 0) {
    yield [];
    return;
  }
  if (items.length < k) return;
  const picked = new Array(k);
  const walk = function* (start, depth) {
    if (depth === k) {
      yield picked.slice();
      return;
    }
    for (let i = start; i <= items.length - (k - depth); i++) {
      picked[depth] = items[i];
      yield* walk(i + 1, depth + 1);
    }
  };
  yield* walk(0, 0);
}

/**
 * 对手拿着现在的 k 张，是否**存在**某种补牌方式反超 `seat` 的三张？
 * 只有 seat 已放满 3 张时才有意义。
 * 返回 true 表示"还没锁死"。
 */
export function canOpponentBeat(state, seat, index) {
  const fort = state.forts[index];
  const mine = fort.cards[seat];
  if (mine.length !== 3) throw Error('只有放满三张才谈锁定');
  const theirs = fort.cards[1 - seat];
  if (theirs.length === 3) return compareKeys(evaluate(theirs).key, evaluate(mine).key) > 0;
  const need = 3 - theirs.length;
  if (need <= 0) return false;
  const mineKey = evaluate(mine).key;
  const pool = unknownPool(state, seat);
  for (const extra of combinations(pool, need)) {
    if (compareKeys(evaluate([...theirs, ...extra]).key, mineKey) > 0) return true;
  }
  return false;
}

/**
 * 站在 `seat` 的角度预判某个堡垒：
 * 'win' 已锁定胜 / 'lose' 已锁定负 / 'open' 未定 / 'draw' 已判定平局
 */
export function assess(state, seat, index) {
  const fort = state.forts[index];
  if (fort.winner === 0 || fort.winner === 1) return fort.winner === seat ? 'win' : 'lose';
  if (fort.winner === 'draw') return 'draw';
  const mine = fort.cards[seat].length;
  const theirs = fort.cards[1 - seat].length;
  if (mine === 3 && theirs === 0) return 'win';
  if (mine === 3) return canOpponentBeat(state, seat, index) ? 'open' : 'win';
  if (theirs === 3) return canOpponentBeat(state, 1 - seat, index) ? 'open' : 'lose';
  return 'open';
}

const ASSESS_TEXT = { win: '我方必赢', lose: '我方必输', open: '未定', draw: '平局' };

/**
 * 给"把这张牌放到这座堡垒"打分，并给出放下之后该堡垒的判定。
 * 只读：不改传入的对象。内置机器人和给她的推荐动作共用同一套评分。
 */
export function ratePlacement(scoped, seat, index, card) {
  const fort = scoped.forts[index];
  if (!fort || fort.winner !== null) return { score: -Infinity, verdict: 'open' };
  const theirs = fort.cards[1 - seat];
  const mineCount = fort.cards[seat].length + 1;
  if (mineCount > 3) return { score: -Infinity, verdict: 'open' };

  const next = {
    ...scoped,
    hands: scoped.hands.map((hand, i) => (i === seat ? hand.filter(value => value !== card) : hand)),
    forts: scoped.forts.map((item, i) => (i === index
      ? { ...item, cards: [[...item.cards[0]], [...item.cards[1]]] }
      : item)),
  };
  next.forts[index].cards[seat].push(card);

  if (mineCount === 3) {
    const verdict = assess(next, seat, index);
    let score = verdict === 'win' ? 1000 : verdict === 'lose' ? -600 : 120;
    if (theirs.length === 0) score += 300;
    return { score, verdict };
  }

  let score = mineCount * 20;
  // 防守：对方已经放了 2 张，我再放一张，他就必须证明自己必胜。
  if (theirs.length >= 2) score += 420;
  else if (theirs.length === 1) score += 90;
  else score -= 30;
  return { score, verdict: 'open' };
}

const VERDICT_TEXT = { win: '放下即锁住这座', lose: '放下也赢不了', open: '未定' };

/** 按评分给出前几个候选动作，附带理由。 */
export function recommendActions(scoped, seat, { limit = 6 } = {}) {
  const hand = scoped.hands[seat] ?? [];
  const picks = [];
  scoped.forts.forEach((fort, index) => {
    if (fort.winner !== null || fort.cards[seat].length >= 3) return;
    for (const card of hand) {
      const { score, verdict } = ratePlacement(scoped, seat, index, card);
      if (!Number.isFinite(score)) continue;
      picks.push({
        action: 'p:' + card + ':' + index,
        card,
        fort: index + 1,
        verdict,
        score,
      });
    }
  });
  picks.sort((a, b) => b.score - a.score);
  return picks.slice(0, limit);
}

/**
 * 给小鲸的精简盘面。只使用公开信息 + 她自己的手牌；
 * 即使视图里带了对手手牌，这里也绝不使用。
 * 等级越高，给她的分析越详细。
 */
export function buildModelView(publicView, { seat = 1 } = {}) {
  const me = seat === 0 ? 0 : 1;
  const level = Math.min(4, Math.max(1, Number(publicView?.level) || 1));
  const hand = publicView?.hands?.[me] ?? [];
  const forts = (publicView?.forts ?? []).map(fort => ({
    cards: fort.cards ?? [[], []],
    revealed: fort.prize ?? null,
    exchanged: fort.exchanged ?? null,
    winner: fort.winner === 'you' ? 0 : fort.winner === 'ai' ? 1 : fort.winner === 'draw' ? 'draw' : null,
  }));
  // 关键：对手手牌填成空数组，让它落进"未知牌池"。
  const scoped = { hands: me === 0 ? [hand, []] : [[], hand], forts };
  const theirName = (publicView?.players?.[1 - me]?.name ?? '对方');

  const lines = [];
  const swing = { win: 0, lose: 0 };
  forts.forEach((fort, index) => {
    const verdict = assess(scoped, me, index);
    if (verdict === 'win') swing.win += 1;
    if (verdict === 'lose') swing.lose += 1;
    const mine = fort.cards[me];
    const theirs = fort.cards[1 - me];
    const parts = ['堡垒' + (index + 1) + '：' + ASSESS_TEXT[verdict]];
    parts.push('我已放 ' + (mine.length ? cardsLabel(mine) : '空') + '，' + theirName + '已放 '
      + (theirs.length ? cardsLabel(theirs) : '空'));
    if (fort.revealed) parts.push('暗牌已开：' + cardLabel(fort.revealed));
    if (level >= 2 && mine.length < 3) parts.push('我还差 ' + (3 - mine.length) + ' 张才能判定');
    lines.push(parts.join('；'));
  });

  const payload = {
    rules: publicView?.rules,
    我是: (publicView?.players?.[me]?.name ?? '我') + '（第 ' + (me + 1) + ' 席）',
    我的手牌: cardsLabel(hand),
    逐堡形势: lines,
  };

  if (level >= 2) {
    const pool = unknownPool(scoped, me);
    const suits = { D: 0, C: 0, H: 0, S: 0 };
    for (const card of pool) suits[card[0]] += 1;
    payload.牌局进度 = '摸牌堆还剩 ' + (publicView?.deckCount ?? 0) + ' 张；我'
      + (swing.win ? ' 已锁定 ' + swing.win + ' 座堡垒' : '还没有锁定堡垒')
      + (swing.lose ? '，另有 ' + swing.lose + ' 座已被对方锁定' : '');
    payload.未知牌分布 = ['方块' + suits.D, '梅花' + suits.C, '红桃' + suits.H, '黑桃' + suits.S].join('、')
      + '（这些牌在哪一方手上、或在摸牌堆里，你都不知道）';
  }

  if (level >= 3) {
    payload.推荐动作 = recommendActions(scoped, me, { limit: 6 }).map(item =>
      item.action + '：' + cardLabel(item.card) + ' 放到堡垒 ' + item.fort + '（' + VERDICT_TEXT[item.verdict] + '）');
    payload.推荐说明 = '推荐只是参考，按你自己的判断选。只能从 actions 里挑一个 id。';
  }

  if (level >= 4) {
    payload.推演 = forts
      .map((fort, index) => ({ fort, index }))
      .filter(({ fort }) => fort.winner === null && fort.cards[me].length === 3)
      .map(({ index }) => ({
        index,
        verdict: assess(scoped, me, index),
        theirs: forts[index].cards[1 - me].length,
      }))
      .filter(item => item.verdict === 'open' && item.theirs > 0)
      .map(item => '堡垒 ' + (item.index + 1) + '：我已三张但还没锁死，' + theirName
        + '还有 ' + (3 - item.theirs) + ' 张可补，注意别把大牌全押在这里');
    if (!payload.推演.length) payload.推演 = ['目前没有"我已满三张但未锁死"的堡垒'];
    payload.提醒 = '别假设对手手里有或没有某张牌——判断依据只有上面的公开信息和你的手牌。';
  }

  return payload;
}

/** 牌型名，给测试和界面用。 */
export function handName(cards) {
  return HAND_NAMES[evaluate(cards).type];
}

/** 牌型细节描述，用于动作说明。 */
export function handDetail(cards) {
  const { type, key } = evaluate(cards);
  if (type === 4 || type === 1) return HAND_NAMES[type] + '(' + rankName(key[1]) + ')';
  return HAND_NAMES[type] + '(最大' + rankName(key[1]) + ')';
}

export { SUIT_NAMES, cardLabel, cardsLabel };
