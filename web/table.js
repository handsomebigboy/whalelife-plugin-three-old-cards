/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// 三张旧牌 自己的桌面页：堡垒图占主区，聊天在右侧。只走平台的公开 HTTP 接口。
import { renderGame, resetSelection } from './board.js';

const API = '/plugins/games/api';
const GAME = 'three-old-cards';
const PROGRESS_API = '/plugins/games/three-old-cards/progress';

const area = document.getElementById('cl-area');
const meta = document.getElementById('cl-meta');
const levelLine = document.getElementById('cl-level');
const recordBody = document.getElementById('cl-record-body');
const persuade = document.getElementById('cl-persuade');
const PERSUADE_TEXT = '这局你翻不了了，认输吧。';
const startPanel = document.getElementById('cl-start');
const openButton = document.getElementById('cl-open');
const invite = document.getElementById('cl-invite');
const settle = document.getElementById('cl-settle');
const recover = document.getElementById('cl-recover');
const chatList = document.getElementById('cl-chat');
const playersLabel = document.getElementById('cl-players');
const form = document.getElementById('cl-form');
const input = document.getElementById('cl-text');
const hint = document.getElementById('cl-hint');

let current = null;
let data = null;
let busy = false;
let pollTimer = null;
let chatCount = -1;
let lastFinished = false;

function requestId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return 'req-' + Date.now() + '-' + Math.random().toString(16).slice(2, 10);
}

async function json(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(body.error || '暂时无法连接游戏桌');
  return body;
}

function post(command) {
  return json(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
}

function settled(match) {
  if (!match?.finished) return false;
  const mode = match.contextMode ?? (match.keepReflection === false ? 'off' : 'summary');
  return mode === 'off' || ['saved', 'stopped'].includes(match.reflectionStatus);
}

function nameOf(match, seat) {
  return match?.view?.players?.[seat]?.name ?? '同桌';
}

function renderChat(match) {
  const events = (match?.events ?? []).filter(event => event.kind === 'chat');
  if (events.length === chatCount && chatList.childElementCount) return;
  chatCount = events.length;
  const atBottom = chatList.scrollHeight - chatList.scrollTop - chatList.clientHeight < 40;
  chatList.replaceChildren();
  if (!events.length) {
    chatList.append(Object.assign(document.createElement('p'), { className: 'cl-empty', textContent: '还没有人说话。' }));
    return;
  }
  for (const event of events) {
    const row = document.createElement('div');
    row.className = 'cl-bubble' + (event.seat === 0 ? ' is-me' : '');
    const who = document.createElement('span');
    who.className = 'cl-bubble-who';
    who.textContent = nameOf(match, event.seat) + (event.phase === 'postgame' ? ' · 局后' : '');
    const body = document.createElement('p');
    body.className = 'cl-bubble-text';
    body.textContent = event.text;
    row.append(who, body);
    chatList.append(row);
  }
  if (atBottom) chatList.scrollTop = chatList.scrollHeight;
}

function renderAlerts(match) {
  recover.replaceChildren();
  const error = data?.error;
  const noWhale = Boolean(match?.id) && !(match.roles ?? []).includes('whale');
  if (!error && !noWhale) {
    recover.hidden = true;
    return;
  }
  recover.hidden = false;
  recover.classList.toggle('is-warn', !error && noWhale);
  if (error) {
    const text = document.createElement('p');
    text.className = 'cl-hint';
    text.textContent = '这一手暂停了：' + error;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'cl-primary';
    retry.textContent = '重试这一步';
    retry.addEventListener('click', async () => {
      retry.disabled = true;
      try {
        await post({ op: 'retry', id: match.id });
        await refresh();
      } catch (retryError) {
        text.textContent = retryError.message;
      } finally {
        retry.disabled = false;
      }
    });
    recover.append(text, retry);
  }
  if (noWhale) {
    const text = document.createElement('p');
    text.className = 'cl-hint';
    text.textContent = '这局没有邀请她：对面是内置机器人，不会说话，也不会记得这局。开新局时勾上「邀请」。';
    recover.append(text);
  }
}

function renderSettlement(match) {
  if (!match.finished) {
    settle.hidden = true;
    settle.replaceChildren();
    return;
  }
  settle.hidden = false;
  settle.replaceChildren();
  const outcome = match.view?.result?.outcome;
  const title = document.createElement('p');
  title.className = 'cl-outcome ' + (outcome ? 'is-' + outcome : '');
  title.textContent = outcome === 'you' ? '你赢了这局'
    : outcome === 'ai' ? (nameOf(match, 1) + '赢了这局')
      : outcome === 'draw' ? '和棋' : '本局结束';
  settle.append(title);
  if (match.view?.result?.text) {
    const text = document.createElement('p');
    text.className = 'cl-verdict';
    text.textContent = match.view.result.text;
    settle.append(text);
  }
  const line = document.createElement('p');
  line.className = 'cl-hint';
  if (match.reflectionStatus === 'pending' || match.reflectionStatus === 'writing') line.textContent = '正在把这局的记录写回主干会话…';
  else if (match.contextMode === 'off') line.textContent = '这局没有邀请她，只留了本地记录。';
  else line.textContent = '这局已记在游戏平台的历史里，也可以回主干会话里继续聊。';
  settle.append(line);
  const again = document.createElement('button');
  again.type = 'button';
  again.className = 'cl-primary';
  again.textContent = '再来一局';
  again.addEventListener('click', () => {
    current = null;
    render();
  });
  settle.append(again);
}

function render() {
  const match = current?.match ?? null;
  if (!data) return;
  if (!data.games?.some(game => game.id === GAME)) {
    meta.textContent = '三张旧牌 插件未启用。';
    startPanel.hidden = true;
    settle.hidden = true;
    return;
  }
  const other = data.active && data.active.gameId !== GAME && !settled(data.active);
  if (other) {
    meta.textContent = '';
    startPanel.hidden = true;
    settle.hidden = true;
    area.replaceChildren(Object.assign(document.createElement('p'), {
      className: 'cl-hint', textContent: '当前桌被《' + data.active.title + '》占用，先收桌再开一局。',
    }));
    return;
  }

  if (!match || settled(match)) {
    startPanel.hidden = false;
    meta.textContent = match ? '上一局已结束' : '还没有开局';
    playersLabel.textContent = '';
    resetSelection();
    area.replaceChildren();
    renderAlerts(null);
    if (match) {
      renderChat(match);
      renderSettlement(match);
    } else {
      chatList.replaceChildren();
      settle.hidden = true;
      settle.replaceChildren();
    }
    return;
  }

  startPanel.hidden = true;
  settle.hidden = true;
  const players = match.view?.players ?? [];
  meta.textContent = players.map(player => player.name).join(' vs ')
    + ' · 已放 ' + (match.view?.round ? match.view.round - 1 : 0) + ' 张';
  if (levelLine) {
    const skill = match.view?.level || 1;
    const before = match.view?.played || 0;
    levelLine.textContent = '她的棋力 ' + skill + ' 级 · 此前已对弈 ' + before + ' 局';
  }
  const waiting = match.view?.pendingSwap;
  playersLabel.textContent = match.view?.finished ? '已结算'
    : waiting ? (waiting.seat === 0 ? '等你换牌' : '等她换牌')
      : (match.view?.current === 0 ? '轮到你了' : '等她出牌');
  renderGame(area, match, { onPlace: place, onSelect: () => render() });
  renderChat(match);
  renderAlerts(match);
  if (match.finished) renderSettlement(match);
}

function renderRecord(info) {
  if (!recordBody) return;
  recordBody.replaceChildren();
  const list = Array.isArray(info?.personas) ? info.personas : [];
  if (!list.length) {
    recordBody.append(Object.assign(document.createElement('p'), {
      className: 'cl-hint', textContent: '还没有对局记录，打完一局就会出现在这里。',
    }));
    return;
  }
  const table = document.createElement('table');
  table.className = 'cl-table';
  const head = document.createElement('tr');
  for (const label of ['人格', '对局', '她赢', '你赢', '和棋', '胜率']) {
    const cell = document.createElement('th');
    cell.textContent = label;
    head.append(cell);
  }
  table.append(head);
  for (const item of list) {
    const row = document.createElement('tr');
    for (const value of [item.key + '（' + item.level + ' 级）', item.played, item.won, item.lost, item.draw, item.winRate + '%']) {
      const cell = document.createElement('td');
      cell.textContent = String(value);
      row.append(cell);
    }
    table.append(row);
  }
  recordBody.append(table);

  const recent = Array.isArray(info.recent) ? info.recent : [];
  if (!recent.length) return;
  const title = document.createElement('p');
  title.className = 'cl-hint';
  title.textContent = '最近对局';
  recordBody.append(title);
  const listNode = document.createElement('ul');
  listNode.className = 'cl-recent';
  for (const item of recent) {
    const line = document.createElement('li');
    const when = item.at ? new Date(item.at).toLocaleString('zh-CN', { hour12: false }).replaceAll('/', '-') : '';
    const result = item.outcome === 'ai' ? '她赢了' : item.outcome === 'you' ? '你赢了' : '和棋';
    line.textContent = when + ' · ' + item.persona + ' · ' + result;
    listNode.append(line);
  }
  recordBody.append(listNode);
}

async function loadProgress() {
  try {
    const info = await json(PROGRESS_API);
    renderRecord(info);
    if (!levelLine) return;
    const list = Array.isArray(info.personas) ? info.personas : [];
    if (!list.length) {
      levelLine.textContent = '还没有对局记录';
      return;
    }
    levelLine.textContent = list
      .map(item => item.key + ' ' + item.level + ' 级（' + item.name + '）· ' + item.played + ' 局')
      .join('　｜　');
  } catch (error) {
    if (levelLine) levelLine.textContent = '';
    if (recordBody) {
      recordBody.replaceChildren(Object.assign(document.createElement('p'), {
        className: 'cl-hint', textContent: '读不到战绩：' + error.message,
      }));
    }
  }
}

async function refresh() {
  try {
    data = await json(API);
    const active = data.active && data.active.gameId === GAME ? data.active : null;
    if (active) {
      const same = current?.match?.id === active.id && current?.match?.version === active.version;
      current = { match: active, view: active.view };
      if (!same) chatCount = -1;
      if (active.finished && !lastFinished) loadProgress();
      lastFinished = Boolean(active.finished);
    } else if (current) {
      current = null;
      chatCount = -1;
      lastFinished = false;
      resetSelection();
    }
    render();
  } catch (error) {
    meta.textContent = error.message;
  } finally {
    schedulePoll();
  }
}

function schedulePoll() {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = setTimeout(() => {
    if (document.hidden) return;
    refresh();
  }, 1500);
}

async function place(actionId) {
  if (busy || !current?.match) return;
  busy = true;
  try {
    await post({ op: 'action', id: current.match.id, version: current.match.version, action: actionId });
    resetSelection();
  } catch (error) {
    hint.textContent = error.message;
  } finally {
    busy = false;
    refresh();
  }
}

openButton.addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  openButton.disabled = true;
  try {
    await post({ op: 'start', gameId: GAME, seating: { inviteWhale: invite.checked } });
    current = null;
    chatCount = -1;
    lastFinished = false;
    resetSelection();
    await refresh();
  } catch (error) {
    hint.textContent = error.message;
  } finally {
    busy = false;
    openButton.disabled = false;
  }
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text || !current?.match || busy) return;
  busy = true;
  try {
    await post({ op: 'chat', id: current.match.id, text, requestId: requestId() });
    input.value = '';
    chatCount = -1;
    await refresh();
  } catch (error) {
    hint.textContent = error.message;
  } finally {
    busy = false;
  }
});

persuade?.addEventListener('click', async () => {
  if (!current?.match || busy) return;
  busy = true;
  persuade.disabled = true;
  try {
    await post({ op: 'chat', id: current.match.id, text: PERSUADE_TEXT, requestId: requestId() });
    chatCount = -1;
    await refresh();
  } catch (error) {
    hint.textContent = error.message;
  } finally {
    busy = false;
    persuade.disabled = false;
  }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    loadProgress();
    refresh();
  }
});

loadProgress();
refresh();
