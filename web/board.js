/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// 三张旧牌 的桌面渲染。两处共用：大厅通用桌面页的 renderBoard，以及本插件自己的 table.js。
// 只读 match.view，不改存档；落子通过回调交给宿主去 POST。
const SUIT_GLYPH = { D: '♦', C: '♣', H: '♥', S: '♠' };
const RED = new Set(['H', 'D']);
const HAND_LIMIT = 3;

let selected = null;      // 当前选中的手牌 id，跨重绘保留
let surrenderArmed = false; // 投降要点两次，第一次只是举起白旗

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function suitOf(card) {
  return card?.[0];
}

function rankOf(card) {
  return card?.slice(1);
}

function cardNode(card, className = '') {
  const node = el('span', 'cl-card' + (RED.has(suitOf(card)) ? ' is-red' : '') + (className ? ' ' + className : ''));
  node.append(el('span', 'cl-rank', rankOf(card)), el('span', 'cl-suit', SUIT_GLYPH[suitOf(card)] ?? '?'));
  node.dataset.card = card;
  return node;
}

function backNode() {
  const node = el('span', 'cl-card is-back');
  node.append(el('span', 'cl-back-mark', '?'));
  return node;
}

function playerOf(match, seat) {
  return match?.view?.players?.[seat] ?? { name: seat === 0 ? '你' : '对手' };
}

function myTurn(match) {
  const view = match?.view;
  if (!view || view.finished) return false;
  return view.current === 0 && !view.pendingSwap;
}

function mySwap(match) {
  const view = match?.view;
  return Boolean(view?.pendingSwap && view.pendingSwap.seat === 0);
}

function statusText(match) {
  const view = match?.view ?? {};
  const other = playerOf(match, 1).name;
  if (view.finished) return view.result?.text ?? '本局结束。';
  if (view.pendingSwap) {
    const seatName = playerOf(match, view.pendingSwap.seat).name;
    if (view.pendingSwap.seat === 0) return '你赢下堡垒 ' + view.pendingSwap.n + '，可以换牌。';
    return seatName + '赢下堡垒 ' + view.pendingSwap.n + '，正在决定要不要换牌…';
  }
  const last = view.last;
  const lastText = last
    ? playerOf(match, last.seat).name + '刚把 ' + cardText(last.card) + ' 放到堡垒 ' + last.fort
    : '';
  if (view.current === 1) return other + '正在思考…' + (lastText ? '（' + lastText + '）' : '');
  if (selected) return '已选 ' + cardText(selected) + '，点一座堡垒放下。';
  return lastText ? lastText + '，轮到你了。' : '轮到你了：先点一张手牌，再点一座堡垒。';
}

function cardText(card) {
  return (SUIT_GLYPH[suitOf(card)] ?? '') + rankOf(card);
}

/** 行内牌面：花色按红黑上色，用在按钮和说明里（纯文本拿不到颜色）。 */
function cardLabelNode(card) {
  const wrap = el('span', 'cl-inline-card');
  wrap.append(el('span', 'cl-inline-suit' + (RED.has(suitOf(card)) ? ' is-red' : ''), SUIT_GLYPH[suitOf(card)] ?? '?'));
  wrap.append(el('span', 'cl-inline-rank', rankOf(card)));
  return wrap;
}

function fortMark(winner) {
  if (winner === 'you') return { text: '你的', className: 'is-mine' };
  if (winner === 'ai') return { text: '她的', className: 'is-theirs' };
  if (winner === 'draw') return { text: '平局', className: 'is-draw' };
  return { text: '', className: '' };
}

function chipNode(card, fresh = false) {
  const node = el('span', 'cl-chip' + (RED.has(suitOf(card)) ? ' is-red' : '') + (fresh ? ' is-fresh' : ''));
  node.append(el('span', 'cl-chip-suit', SUIT_GLYPH[suitOf(card)] ?? '?'), el('span', 'cl-chip-rank', rankOf(card)));
  node.dataset.card = card;
  return node;
}

function emptyChip() {
  return el('span', 'cl-chip is-empty');
}

/**
 * 一侧的牌区：填充条 + 三个格子 + 名字。
 * 以中间的暗牌为轴做镜像：
 *   她在上方 → 牌向下长（第一张贴着暗牌）、名字在最下面、填充条从下往上；
 *   我在下方 → 牌向上长（第一张贴着暗牌）、名字在最上面、填充条从上往下。
 */
function sideBlock(match, seat, cards, { freshIndex = -1 } = {}) {
  const mine = seat === 0;
  const block = el('div', 'cl-sideblock' + (mine ? ' is-mine' : ' is-theirs'));
  const name = el('span', 'cl-name', playerOf(match, seat).name);
  const track = el('div', 'cl-track');
  const meter = el('span', 'cl-meter');
  const fill = el('span', 'cl-fill');
  fill.style.height = Math.round((cards.length / HAND_LIMIT) * 100) + '%';
  meter.append(fill);

  const slots = el('div', 'cl-slots');
  if (mine) {
    // 我的牌区在暗牌下方：第一张贴着暗牌，往下排。
    for (let i = 0; i < HAND_LIMIT; i++) {
      slots.append(i < cards.length ? chipNode(cards[i], i === freshIndex) : emptyChip());
    }
  } else {
    // 她的牌区在暗牌上方：第一张贴着暗牌，往上排。
    for (let i = HAND_LIMIT - 1; i >= 0; i--) {
      slots.append(i < cards.length ? chipNode(cards[i], i === freshIndex) : emptyChip());
    }
  }
  track.append(meter, slots);

  if (mine) block.append(name, track);
  else block.append(track, name);
  return block;
}

function buildFort(match, fort, index, handlers) {
  const view = match?.view ?? {};
  const mine = fort.cards?.[0] ?? [];
  const theirs = fort.cards?.[1] ?? [];
  const mark = fortMark(fort.winner);
  // 最近一手落在哪座堡垒：整列高亮，并且把那张牌单独标出来。
  const recent = view.last && view.last.fort === fort.n ? view.last : null;
  const won = fort.winner === 'you' ? ' cl-won-you'
    : fort.winner === 'ai' ? ' cl-won-ai'
      : fort.winner === 'draw' ? ' cl-won-draw' : '';
  const column = el('div', 'cl-fort ' + mark.className + won + (recent ? ' is-fresh' : ''));

  const head = el('div', 'cl-fort-head');
  head.append(el('span', 'cl-fort-no', String(fort.n)));
  if (mark.text) head.append(el('span', 'cl-fort-mark', mark.text));
  if (recent) head.append(el('span', 'cl-fresh-tag', recent.seat === 0 ? '你刚放' : '她刚放'));
  column.append(head);

  column.append(sideBlock(match, 1, theirs, {
    freshIndex: recent && recent.seat === 1 ? theirs.length - 1 : -1,
  }));

  const prizeCell = el('div', 'cl-prize');
  prizeCell.append(fort.prize ? cardNode(fort.prize, 'is-prize') : backNode());
  if (fort.exchanged) {
    const note = el('span', 'cl-swapped');
    note.append(el('span', '', '换出 '), cardLabelNode(fort.exchanged));
    prizeCell.append(note);
  }
  column.append(prizeCell);

  column.append(sideBlock(match, 0, mine, {
    freshIndex: recent && recent.seat === 0 ? mine.length - 1 : -1,
  }));

  const open = fort.winner === null;
  const canDrop = open && mine.length < HAND_LIMIT;
  if (canDrop && selected && myTurn(match)) {
    column.classList.add('is-droppable');
    column.addEventListener('click', () => {
      const card = selected;
      selected = null;
      handlers?.onPlace?.(('p:' + card + ':' + index));
    });
  }
  return column;
}

function buildHand(match, handlers) {
  const view = match?.view ?? {};
  const hand = view.hands?.[0] ?? [];
  const wrap = el('div', 'cl-hand');
  wrap.append(el('p', 'cl-hand-title', '你的手牌（' + hand.length + ' 张）'));
  const row = el('div', 'cl-hand-row');
  const interactive = myTurn(match);
  for (const card of hand) {
    const node = cardNode(card, selected === card ? 'is-selected' : '');
    if (interactive) {
      node.classList.add('is-clickable');
      node.addEventListener('click', () => {
        selected = selected === card ? null : card;
        handlers?.onSelect?.(selected);
      });
    }
    row.append(node);
  }
  wrap.append(row);
  if (interactive) {
    const bar = el('div', 'cl-hand-actions');
    const button = el('button', 'cl-btn' + (surrenderArmed ? ' is-danger' : ''),
      surrenderArmed ? '确定投降？（再点一次确认）' : '投降');
    button.type = 'button';
    button.addEventListener('click', () => {
      if (!surrenderArmed) {
        surrenderArmed = true;
        handlers?.onSelect?.(null);
        return;
      }
      surrenderArmed = false;
      handlers?.onPlace?.('surrender');
    });
    bar.append(button);
    wrap.append(bar);
  }
  if (!interactive && !view.finished) {
    wrap.append(el('p', 'cl-hint', view.pendingSwap ? '正在结算换牌…' : '等她出牌…'));
  }
  return wrap;
}

function buildSwap(match, handlers) {
  const view = match?.view ?? {};
  const swap = view.pendingSwap;
  if (!swap) return null;
  const fort = view.forts?.[swap.n - 1];
  const prize = fort?.prize;
  const mine = swap.seat === 0;
  const hand = view.hands?.[swap.seat] ?? [];

  const box = el('div', 'cl-swap' + (mine ? ' is-mine' : ''));
  const title = el('p', 'cl-swap-title');
  if (mine) {
    title.append(el('span', '', '你赢下堡垒 ' + swap.n + '，开出的暗牌是 '));
    if (prize) title.append(cardLabelNode(prize));
    else title.append(el('span', '', '？'));
    title.append(el('span', '', '，可以用一张手牌换走它'));
  } else {
    title.append(el('span', '', playerOf(match, swap.seat).name + '赢下堡垒 ' + swap.n + '（暗牌 '));
    if (prize) title.append(cardLabelNode(prize));
    else title.append(el('span', '', '？'));
    title.append(el('span', '', '）'));
  }
  box.append(title);

  if (mine) {
    const row = el('div', 'cl-swap-row');
    const skip = el('button', 'cl-btn', '不换');
    skip.type = 'button';
    skip.addEventListener('click', () => handlers?.onPlace?.('w:-'));
    row.append(skip);
    for (const card of hand) {
      const button = el('button', 'cl-btn is-card');
      button.type = 'button';
      button.append(el('span', '', '用 '), cardLabelNode(card), el('span', '', ' 换'));
      button.addEventListener('click', () => handlers?.onPlace?.('w:' + card));
      row.append(button);
    }
    box.append(row);
  } else {
    box.append(el('p', 'cl-hint', '正在等她决定…'));
  }
  return box;
}

export function renderGame(container, match, handlers) {
  const root = container ?? document.body;
  const view = match?.view ?? {};
  if (!myTurn(match)) surrenderArmed = false;
  const wrap = el('div', 'cl');
  const banner = el('p', 'cl-turn' + (view.finished ? ' is-over' : view.current === 0 ? ' is-mine' : ' is-theirs'),
    view.finished ? '本局结束' : view.current === 0 ? '轮到你' : playerOf(match, 1).name + ' 的回合');
  wrap.append(banner);
  wrap.append(el('p', 'cl-status', statusText(match)));

  const swap = buildSwap(match, handlers);
  if (swap) wrap.append(swap);

  // 她的手牌：只显示张数，用背面牌表示
  const herHand = el('div', 'cl-their-hand');
  herHand.append(el('span', 'cl-their-hand-title',
    playerOf(match, 1).name + '的手牌（' + (view.hands?.[1]?.length ?? 0) + ' 张）'));
  const herRow = el('div', 'cl-their-hand-row');
  for (let i = 0; i < (view.hands?.[1]?.length ?? 0); i++) herRow.append(backNode());
  herHand.append(herRow);
  wrap.append(herHand);

  const forts = el('div', 'cl-forts');
  (view.forts ?? []).forEach((fort, index) => forts.append(buildFort(match, fort, index, handlers)));
  wrap.append(forts);

  const deckLine = el('p', 'cl-deck', '摸牌堆还剩 ' + (view.deckCount ?? 0) + ' 张');
  wrap.append(deckLine);
  wrap.append(buildHand(match, handlers));

  root.replaceChildren(wrap);
}

function postAction(match, actionId) {
  return fetch('/plugins/games/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ op: 'action', id: match.id, version: match.version, action: actionId }),
  }).then(async response => {
    if (response.ok) return;
    const body = await response.json().catch(() => ({}));
    throw Error(body.error || '这一手没有成功');
  });
}

// ---- 大厅通用桌面页用的渲染器 ----

export function hasWhale(match) {
  return Array.isArray(match?.roles) && match.roles.includes('whale');
}

export function renderBoard({ match, board, details }) {
  const root = board ?? document.body;
  const live = !root.closest?.('#replay');
  const handlers = live && match?.id
    ? { onPlace: actionId => postAction(match, actionId), onSelect: () => renderBoard({ match, board, details }) }
    : {};
  renderGame(root, match, handlers);
  if (!hasWhale(match)) {
    root.append(el('p', 'cl-warn', '这桌没有邀请她：对面是内置机器人，不会说话，也不会记得这局。'));
  }
  if (details) {
    details.hidden = true;
    details.textContent = '';
  }
}

export function renderPlayers({ match, root }) {
  if (!root) return;
  const view = match?.view ?? {};
  const list = el('div', 'cl-players');
  (view.players ?? []).forEach((player, seat) => {
    const row = el('div', 'cl-player' + (!view.finished && view.current === seat ? ' is-current' : ''));
    row.append(el('span', 'cl-player-name', player.name ?? ''),
      el('span', 'cl-player-hand', '手牌 ' + (view.hands?.[seat]?.length ?? 0) + ' 张'));
    list.append(row);
  });
  root.replaceChildren(list);
}

export function renderRanking({ match, root }) {
  if (!root) return;
  const view = match?.view ?? {};
  const card = el('div', 'cl-ranking');
  const outcome = view.result?.outcome;
  card.append(el('p', 'cl-outcome ' + (outcome ? 'is-' + outcome : ''),
    outcome === 'you' ? '你赢了这局' : outcome === 'ai' ? ((view.players?.[1]?.name ?? '对手') + '赢了这局')
      : outcome === 'draw' ? '和棋' : '本局结束'));
  if (view.result?.text) card.append(el('p', 'cl-verdict', view.result.text));
  for (const row of Array.isArray(view.rankings) ? view.rankings : []) {
    const line = el('p', 'cl-rank');
    line.append(el('span', 'cl-rank-no', '第 ' + (row.rank ?? 1) + ' 名'),
      el('span', '', (row.name ?? '') + ' · ' + (row.forts ?? 0) + ' 座堡垒'));
    card.append(line);
  }
  root.replaceChildren(card);
}

export function resetSelection() {
  selected = null;
}
