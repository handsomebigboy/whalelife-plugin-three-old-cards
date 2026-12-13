/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// 三张旧牌 · 规则状态机。纯函数：act 不改传入的 state。
import {
  DECK as ALL_CARDS, cardLabel, compareKeys, evaluate, isCard, shuffled,
} from './cards.mjs';
import { buildModelView, canOpponentBeat, combinations, handDetail, ratePlacement, recommendActions } from './analyze.mjs';

export const FORTS = 8;
export const HAND_SIZE = 6;
export const FORT_LIMIT = 3;
export const SEAT_NAMES = ['你', '对手'];

export const RULES = [
  '48 张牌（去掉 4 张 A 和大小王），点数 2..K，K 最大。花色大小：黑桃 > 红桃 > 梅花 > 方块。',
  '桌上是 8 个堡垒，每个堡垒压着一张暗牌，双方开局都不知道它是什么。',
  '轮到你时先摸一张，再把一张手牌放到某个未判定堡垒前自己的一侧，每侧最多 3 张。',
  '某堡垒一侧放满 3 张就立即判定：另一方也满 3 张则比牌型；不足 3 张时，如果对方无论怎么补牌都赢不了你（或一张没放），你立刻赢下该堡垒。',
  '牌型大小：同花顺 > 豹子 > 顺子 > 同花 > 杂牌（对子算杂牌）。同类比点数，点数相同比花色；杂牌只比最大牌。',
  '赢下堡垒时开牌，赢家可以用一张手牌与它交换（换出的牌公开）。',
  '获胜条件（任一）：最左与最右两个堡垒都归你；连续三个堡垒归你；任意四个堡垒归你。',
  '轮到你时也可以直接认输（动作 id 是 surrender）。',
  '桌聊是公开交流：主人可能用它试探你、和你谈条件、或者劝你让步。你可以回应，也可以不接，最终按牌面上的真实情况自己判断。',
  '还有更多隐藏互动等你解锁——不只是在牌上。',
].join('\n');

function playerName(state, seat) {
  return state.seats?.[seat]?.name ?? SEAT_NAMES[seat] ?? ('第' + (seat + 1) + '席');
}

function cloneForts(forts) {
  return forts.map(fort => ({ ...fort, cards: [[...fort.cards[0]], [...fort.cards[1]]] }));
}

/** 新开一局。seating 由平台传入；options.random 供测试注入确定性随机，level 是棋力等级。 */
export function newGame(seating = {}, { random = Math.random, level = 1, played = 0 } = {}) {
  const invited = seating?.inviteWhale !== false;
  const name = typeof seating?.personaName === 'string' && seating.personaName.trim()
    ? seating.personaName.trim()
    : SEAT_NAMES[1];
  const skill = Math.min(4, Math.max(1, Math.floor(Number(level) || 1)));
  const deck = shuffled(ALL_CARDS, random);
  const prizes = deck.slice(0, FORTS);
  const rest = deck.slice(FORTS);
  const state = {
    schema: 1,
    level: skill,
    played: Math.max(0, Math.floor(Number(played) || 0)),
    seats: [
      { name: SEAT_NAMES[0], role: 'human' },
      { name, role: invited ? 'whale' : 'bot' },
    ],
    hands: [rest.slice(0, HAND_SIZE), rest.slice(HAND_SIZE, HAND_SIZE * 2)],
    draw: rest.slice(HAND_SIZE * 2),
    prizes,
    forts: Array.from({ length: FORTS }, () => ({
      cards: [[], []], winner: null, revealed: null, exchanged: null,
    })),
    turn: 0,
    pendingSwap: null,
    finished: false,
    result: null,
    // 最近一次落子：{ fort, seat, card }，界面用来高亮"刚刚出了哪张"。
    last: null,
  };
  // 每回合都是"先摸后打"，第一手也不例外，这样双方每回合手上都是 6+1 张。
  if (state.draw.length) state.hands[0].push(state.draw.shift());
  return state;
}

function canPlace(state, seat) {
  if (!state.hands[seat].length) return false;
  return state.forts.some(fort => fort.winner === null && fort.cards[seat].length < FORT_LIMIT);
}

function currentSeat(state) {
  if (state.pendingSwap) return state.pendingSwap.seat;
  return state.turn;
}

/** 某席位占领的堡垒数。 */
export function fortCount(state, seat) {
  return state.forts.filter(fort => fort.winner === seat).length;
}

/** 满足获胜条件的席位，没有则 null。 */
export function victorySeat(state) {
  const won = state.forts.map(fort => fort.winner);
  const satisfies = seat => {
    const own = index => won[index] === seat;
    if (own(0) && own(FORTS - 1)) return true;
    for (let i = 0; i + 2 < FORTS; i++) if (own(i) && own(i + 1) && own(i + 2)) return true;
    return won.filter(value => value === seat).length >= 4;
  };
  const hits = [0, 1].filter(satisfies);
  if (!hits.length) return null;
  if (hits.length === 1) return hits[0];
  // 终局补判时可能两边同时达成：占领多的算赢。
  return fortCount(state, 0) >= fortCount(state, 1) ? 0 : 1;
}

function outcomeOf(seat) {
  return seat === 0 ? 'you' : 'ai';
}

function describeVictory(state, seat) {
  const own = index => state.forts[index].winner === seat;
  let how = '占领了四个堡垒';
  if (own(0) && own(FORTS - 1)) how = '拿下了最左和最右两个堡垒';
  else {
    for (let i = 0; i + 2 < FORTS; i++) {
      if (own(i) && own(i + 1) && own(i + 2)) { how = '连续拿下堡垒 ' + (i + 1) + '~' + (i + 3); break; }
    }
  }
  return playerName(state, seat) + ' ' + how + '，赢下这一局。';
}

/** 判定一个已经放满的堡垒。就地修改 state（state 必须是本次调用的副本）。 */
function resolveFort(state, index, events) {
  const fort = state.forts[index];
  const a = fort.cards[0].length;
  const b = fort.cards[1].length;
  if (a !== FORT_LIMIT && b !== FORT_LIMIT) return;

  if (a === FORT_LIMIT && b === FORT_LIMIT) {
    const cmp = compareKeys(evaluate(fort.cards[0]).key, evaluate(fort.cards[1]).key);
    if (cmp === 0) {
      fort.winner = 'draw';
      events.push('堡垒 ' + (index + 1) + '：双方三张牌完全相同，判平局');
      return;
    }
    fort.winner = cmp > 0 ? 0 : 1;
    events.push('堡垒 ' + (index + 1) + '：' + playerName(state, fort.winner) + '以 '
      + handDetail(fort.cards[fort.winner]) + '胜过 ' + handDetail(fort.cards[1 - fort.winner]));
  } else {
    const full = a === FORT_LIMIT ? 0 : 1;
    const other = 1 - full;
    const placed = fort.cards[other].length;
    if (placed === 0) {
      fort.winner = full;
      events.push('堡垒 ' + (index + 1) + '：对方一张未放，' + playerName(state, full) + '直接获胜');
    } else if (!canOpponentBeat(state, full, index)) {
      fort.winner = full;
      events.push('堡垒 ' + (index + 1) + '：对方只剩 ' + (FORT_LIMIT - placed)
        + ' 张可补，怎么补都赢不了 ' + handDetail(fort.cards[full]) + '，'
        + playerName(state, full) + '提前锁胜');
    } else {
      return;
    }
  }

  if (fort.winner !== 'draw') fort.revealed = state.prizes[index];
}

function checkVictory(state, events) {
  const seat = victorySeat(state);
  if (seat === null) return;
  state.finished = true;
  state.pendingSwap = null;
  state.result = { outcome: outcomeOf(seat), text: describeVictory(state, seat) };
  events.push(state.result.text);
}

/** 终局：补判未决定的堡垒，再按占领数定胜负。 */
function finish(state, events) {
  const next = { ...state, forts: cloneForts(state.forts), pendingSwap: null };
  for (let index = 0; index < FORTS; index++) {
    const fort = next.forts[index];
    if (fort.winner !== null) continue;
    const a = fort.cards[0].length;
    const b = fort.cards[1].length;
    if (a === FORT_LIMIT && b < FORT_LIMIT) {
      fort.winner = 0;
      fort.revealed = next.prizes[index];
      events.push('终局补判：堡垒 ' + (index + 1) + ' 归 ' + playerName(next, 0) + '（对方已无法补牌）');
    } else if (b === FORT_LIMIT && a < FORT_LIMIT) {
      fort.winner = 1;
      fort.revealed = next.prizes[index];
      events.push('终局补判：堡垒 ' + (index + 1) + ' 归 ' + playerName(next, 1) + '（对方已无法补牌）');
    }
  }
  const seat = victorySeat(next);
  next.finished = true;
  if (seat !== null) {
    next.result = { outcome: outcomeOf(seat), text: describeVictory(next, seat) };
  } else {
    const mine = fortCount(next, 0);
    const theirs = fortCount(next, 1);
    if (mine === theirs) next.result = { outcome: 'draw', text: '八个堡垒判定完毕，双方占领数相同（' + mine + ' 比 ' + theirs + '），和棋。' };
    else next.result = {
      outcome: mine > theirs ? 'you' : 'ai',
      text: '八个堡垒判定完毕，' + playerName(next, mine > theirs ? 0 : 1) + '占领 ' + Math.max(mine, theirs)
        + ' 座，多于对方的 ' + Math.min(mine, theirs) + ' 座。',
    };
  }
  events.push(next.result.text);
  return next;
}

/**
 * 推进到下一个行动者。
 * 开局那一手不摸牌；之后每次轮到你，都是在上一家结束时**先摸一张**，
 * 所以轮到你时 view.actions 里已经包含新摸到的牌。
 */
function advance(state, events) {
  if (state.finished) return state;
  if (state.draw.length === 0 && state.hands[0].length === 0 && state.hands[1].length === 0) return finish(state, events);
  const canAct = seat => canPlace(state, seat) || state.draw.length > 0;
  const other = 1 - state.turn;
  if (!canAct(other)) {
    if (!canAct(state.turn)) return finish(state, events);
    return state; // 对方已经无牌可出，仍由自己继续，且不再摸牌
  }
  const hands = state.hands.map(hand => [...hand]);
  const draw = [...state.draw];
  if (draw.length) hands[other].push(draw.shift());
  return { ...state, turn: other, hands, draw };
}

function maybeOfferSwap(state, index, events) {
  const fort = state.forts[index];
  if (fort.winner !== 0 && fort.winner !== 1) return;
  const winner = fort.winner;
  if (!state.hands[winner].length) return;
  state.pendingSwap = { seat: winner, index };
  events.push(playerName(state, winner) + '赢下堡垒 ' + (index + 1) + '，开出的暗牌是 '
    + cardLabel(fort.revealed) + '，可以用一张手牌换走它');
}


/** 把 AI 可能写歪的牌面写法拉回内部 id：♠10 / 10♠ / 黑桃10 / s10 都能认。 */
function normalizeCardToken(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return '';
  value = value.replace(/[\uFE0F\u200D\s]/g, '');
  value = value
    .replace(/黑桃/g, 'S')
    .replace(/红桃/g, 'H')
    .replace(/梅花/g, 'C')
    .replace(/方块/g, 'D')
    .replace(/♠/g, 'S')
    .replace(/♥/g, 'H')
    .replace(/♣/g, 'C')
    .replace(/♦/g, 'D')
    .toUpperCase();
  if (/^[SHCD](?:10|[2-9JQK])$/.test(value)) return value;
  const swapped = /^(10|[2-9JQK])([SHCD])$/.exec(value);
  if (swapped) return swapped[2] + swapped[1];
  return value;
}

function place(state, action) {
  const matched = /^p:([^:]+):(\d+)$/.exec(String(action));
  if (!matched) throw Error('无效的落子动作');
  const card = normalizeCardToken(matched[1]);
  const index = Number(matched[2]);
  if (!Number.isInteger(index) || index < 0 || index >= FORTS) throw Error('堡垒编号无效');
  if (!isCard(card)) throw Error('无效的牌');
  const seat = state.turn;
  if (!state.hands[seat].includes(card)) throw Error('这张牌不在你的手牌里');
  const fort = state.forts[index];
  if (fort.winner !== null) throw Error('这个堡垒已经判定，不能再放牌');
  if (fort.cards[seat].length >= FORT_LIMIT) throw Error('这个堡垒前你已经放满三张了');

  const hands = state.hands.map(hand => [...hand]);
  hands[seat] = hands[seat].filter(value => value !== card);
  const forts = cloneForts(state.forts);
  forts[index].cards[seat].push(card);

  const events = [playerName(state, seat) + '把 ' + cardLabel(card) + ' 放到堡垒 ' + (index + 1)];
  let next = { ...state, hands, forts, pendingSwap: null };
  next.last = { fort: index + 1, seat, card };

  if (forts[index].cards[seat].length === FORT_LIMIT) resolveFort(next, index, events);
  checkVictory(next, events);
  if (!next.finished) maybeOfferSwap(next, index, events);
  if (!next.pendingSwap) next = advance(next, events);

  return { state: next, events };
}

function resolveSwap(state, action) {
  const matched = /^w:(.+)$/.exec(String(action));
  if (!matched) throw Error('无效的换牌动作');
  const { seat, index } = state.pendingSwap;
  const fort = state.forts[index];
  const prize = fort.revealed;
  if (!prize) throw Error('这个堡垒没有可换的暗牌');

  const hands = state.hands.map(hand => [...hand]);
  const forts = cloneForts(state.forts);
  const events = [];

  if (matched[1] === '-') {
    events.push(playerName(state, seat) + '没有换走堡垒 ' + (index + 1) + ' 的 ' + cardLabel(prize));
  } else {
    const card = normalizeCardToken(matched[1]);
    if (!isCard(card)) throw Error('无效的牌');
    if (!hands[seat].includes(card)) throw Error('这张牌不在你的手牌里');
    hands[seat] = hands[seat].filter(value => value !== card);
    hands[seat].push(prize);
    forts[index].exchanged = card;
    events.push(playerName(state, seat) + '用 ' + cardLabel(card) + ' 换走了堡垒 '
      + (index + 1) + ' 的 ' + cardLabel(prize));
  }

  const next = advance({ ...state, hands, forts, pendingSwap: null }, events);
  return { state: next, events };
}

export function act(state, action) {
  const before = state.forts.map(fort => fort.winner);
  const result = actInner(state, action);
  // 教学局：把"某个堡垒刚刚易主"这件事抛给页面，用来弹解说
  if (result.state?.tutorial && Array.isArray(result.state.forts)) {
    const changes = [];
    result.state.forts.forEach((fort, index) => {
      if (fort.winner && fort.winner !== before[index]) {
        changes.push({ id: 'f' + index + 'r' + (result.state.round ?? 0), fort: index + 1, winner: fort.winner });
      }
    });
    if (changes.length) result.state.tutorialEvents = changes;
  }
  return result;
}

function actInner(state, action) {
  if (state.finished) throw Error('这一局已经结束了');
  if (String(action) === 'surrender') {
    if (state.pendingSwap) throw Error('先把这次换牌决定做完');
    return surrender(state);
  }
  if (String(action) === 'quit') return quit(state);
  return state.pendingSwap ? resolveSwap(state, action) : place(state, action);
}

/** 结束对局：玩家主动收桌，不算胜负。 */
function quit(state) {
  const text = '你结束了这一局，没有分出胜负。';
  return {
    state: { ...state, finished: true, pendingSwap: null, quit: true, result: { outcome: 'quit', text } },
    events: [text],
  };
}

/** 认输：当前行动方直接判负。 */
function surrender(state) {
  const seat = currentSeat(state);
  const winner = 1 - seat;
  const text = playerName(state, seat) + '认输了，' + playerName(state, winner) + '赢下这一局。';
  return {
    state: {
      ...state,
      finished: true,
      pendingSwap: null,
      surrenderedBy: seat,
      result: { outcome: outcomeOf(winner), text },
    },
    events: [text],
  };
}

/** 本回合的合法动作。 */
export function actionsFor(state) {
  if (state.finished) return [];
  if (state.pendingSwap) {
    const { seat, index } = state.pendingSwap;
    const prize = state.forts[index].revealed;
    const actions = [{ id: 'w:-', label: '不换（保留 ' + cardLabel(prize) + ' 在堡垒里）' }];
    for (const card of state.hands[seat]) {
      actions.push({ id: 'w:' + card, label: '用 ' + cardLabel(card) + ' 换走 ' + cardLabel(prize) });
    }
    return actions;
  }
  const seat = state.turn;
  const actions = [];
  for (let index = 0; index < FORTS; index++) {
    const fort = state.forts[index];
    if (fort.winner !== null || fort.cards[seat].length >= FORT_LIMIT) continue;
    for (const card of state.hands[seat]) {
      actions.push({ id: 'p:' + card + ':' + index, label: cardLabel(card) + ' → 堡垒 ' + (index + 1) });
    }
  }
  actions.push({ id: 'surrender', label: '投降（认输）' });
  actions.push({ id: 'quit', label: '结束这一局' });
  return actions;
}

export function view(state) {
  const finished = state.finished === true;
  const moves = state.forts.reduce((sum, fort) => sum + fort.cards[0].length + fort.cards[1].length, 0);
  return {
    rules: RULES,
    fortCount: FORTS,
    // 棋力等级（按累计对局数解锁），只影响给她的分析详细程度。
    level: state.level ?? 1,
    played: state.played ?? 0,
    // 平台的通用界面会显示「第 N / M 回合」：这里 N 是下一手，M 是两边合计可放的上限。
    round: moves + 1,
    rounds: 40,
    players: state.seats.map((seat, index) => ({ name: seat.name, role: seat.role, seat: index })),
    // 数据层同时含双方手牌，由界面各自隐藏对方；模型那份由 modelView 只保留自己的。
    hands: state.hands.map(hand => [...hand]),
    forts: state.forts.map((fort, index) => ({
      n: index + 1,
      cards: [[...fort.cards[0]], [...fort.cards[1]]],
      winner: fort.winner === 'draw' ? 'draw' : fort.winner === 0 ? 'you' : fort.winner === 1 ? 'ai' : null,
      prize: fort.revealed,
      exchanged: fort.exchanged,
    })),
    deckCount: state.draw.length,
    turn: state.turn,
    current: currentSeat(state),
    last: state.last ? { ...state.last } : null,
    pendingSwap: state.pendingSwap
      ? { seat: state.pendingSwap.seat, n: state.pendingSwap.index + 1 }
      : null,
    finished,
    result: finished && state.result ? { outcome: state.result.outcome, text: state.result.text } : null,
    // 人机对局时给一条"教练提示"：这是给小白的引导，不参与胜负
    coach: (() => {
      if (state.finished || state.pendingSwap) return null;
      if (!state.tutorial && state.seats?.[1]?.role !== 'bot') return null;
      if (currentSeat(state) !== 0) return null;
      const picks = recommendActions({ hands: state.hands, forts: state.forts }, 0, { limit: 1 });
      const best = picks[0];
      if (!best) return null;
      const hint = best.verdict === 'win' ? '这样能直接拿下这座'
        : best.verdict === 'lose' ? '这样会输掉这座'
          : best.verdict === 'draw' ? '这样是平手'
            : '先占住，等后面补牌';
      return '试试把 ' + cardLabel(best.card) + ' 放到堡垒 ' + best.fort + '（' + hint + '），不行也没关系。';
    })(),    surrenderedBy: state.surrenderedBy ?? null,
    // 教学解说：刚发生了什么 + 现在该做什么
    tutorialTip: (() => {
      if (!state.tutorial || state.finished) return null;
      const parts = [];
      const last = state.last;
      if (last && last.seat === 1) {
        const fort = state.forts[last.fort - 1];
        const mine = fort?.cards?.[0]?.length ?? 0;
        const hers = fort?.cards?.[1]?.length ?? 0;
        if (fort?.winner === 1) parts.push('她把堡垒 ' + last.fort + ' 拿下了，因为她那边先凑齐了三张。');
        else if (mine > 0 && hers === 1) parts.push('她必须在这儿顶一张：你那边已经放了 ' + mine + ' 张，她一张不放的话，你凑满三张就直接赢走这座。');
        else parts.push('她把 ' + cardLabel(last.card) + ' 放到堡垒 ' + last.fort + '，那边她现在有 ' + hers + ' 张。');
      }
      if (last && last.seat === 0) {
        const fort = state.forts[last.fort - 1];
        const count = fort?.cards?.[0]?.length ?? 0;
        parts.push('你把 ' + cardLabel(last.card) + ' 放到堡垒 ' + last.fort + '，那里你现在有 ' + count + ' 张');
        if (fort?.winner === 0) parts.push('这座归你了');
        else if (fort?.winner === 1) parts.push('可惜，这座被她拿走了');
        parts[0] = parts[0] + '。';
      }
      if (currentSeat(state) === 0) parts.push('轮到你：先点一张手牌，再点一座堡垒。');
      return parts.join(' ') || null;
    })(),    tutorial: Boolean(state.tutorial),
    guest: state.guest ? { name: state.guest.name } : null,
    tutorialEvents: Array.isArray(state.tutorialEvents) ? state.tutorialEvents.map(item => ({ ...item })) : [],
    rankings: finished ? [...state.seats.keys()].map(seat => ({
      seat,
      name: state.seats[seat].name,
      rank: state.result?.outcome === 'draw' ? 1 : (state.result?.outcome === 'you') === (seat === 0) ? 1 : 2,
      forts: fortCount(state, seat),
    })) : [],
    actions: actionsFor(state),
  };
}

/** 一手牌里最好的三张组合的比较键；不足三张返回 null。 */
function bestHandKey(cards) {
  if (cards.length < 3) return null;
  let best = null;
  for (const combo of combinations(cards, 3)) {
    const key = evaluate(combo).key;
    if (!best || compareKeys(key, best) > 0) best = key;
  }
  return best;
}

/** 换牌只在确实能改善手上的最佳三张时才建议。 */
function bestSwap(state, seat, prize) {
  const hand = state.hands[seat];
  if (!hand.length) return null;
  const base = bestHandKey(hand);
  let bestId = null;
  let bestKey = null;
  for (const card of hand) {
    const next = hand.filter(value => value !== card).concat(prize);
    const key = bestHandKey(next);
    if (!key || !base) continue;
    if (compareKeys(key, base) <= 0) continue;
    if (!bestKey || compareKeys(key, bestKey) > 0) {
      bestKey = key;
      bestId = 'w:' + card;
    }
  }
  return bestId;
}

/** 内置玩家（没邀请她时顶替对手席）：一层贪心，按锁定收益挑落点。 */
export function chooseBotAction(state) {
  const actions = actionsFor(state);
  if (!actions.length) throw Error('没有可执行的动作');
  const seat = currentSeat(state);
  if (state.pendingSwap) {
    return bestSwap(state, seat, state.forts[state.pendingSwap.index].revealed) ?? actions[0].id;
  }

  let bestAction = actions[0].id;
  let bestScore = -Infinity;
  for (const action of actions) {
    const matched = /^p:([^:]+):(\d+)$/.exec(action.id);
    if (!matched) continue;
    const { score } = ratePlacement(state, seat, Number(matched[2]), matched[1]);
    if (score > bestScore) {
      bestScore = score;
      bestAction = action.id;
    }
  }
  return bestAction;
}

export function createAdapter({ random = Math.random, signal, skill = () => ({ level: 1, played: 0 }) } = {}) {
  void signal;
  return {
    newGame(seating) {
      const info = typeof skill === 'function' ? skill(seating) : skill;
      return newGame(seating, { random, level: info?.level ?? 1, played: info?.played ?? 0 });
    },
    view,
    act,
    bot: chooseBotAction,
    modelView: buildModelView,
  };
}
