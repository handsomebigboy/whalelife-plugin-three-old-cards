/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// 开发工具：跑一局机器人自对弈，把过程打出来。用法：
//   node scripts/demo.mjs [种子]
import { cardLabel, cardsLabel, seededRandom } from '../src/cards.mjs';
import { actionsFor, act, chooseBotAction, newGame, view } from '../src/rules.mjs';

const seed = Number(process.argv[2] ?? 7);
let state = newGame({ inviteWhale: true }, { random: seededRandom(seed) });

const names = state.seats.map(seat => seat.name);
console.log('种子 ' + seed);
console.log('起始手牌  ' + names[0] + '：' + cardsLabel(state.hands[0]));
console.log('          ' + names[1] + '：' + cardsLabel(state.hands[1]));
console.log('摸牌堆 ' + state.draw.length + ' 张，8 个堡垒各压 1 张暗牌\n');

let guard = 0;
while (!state.finished && guard++ < 200) {
  const shown = view(state);
  const who = state.pendingSwap ? state.seats[state.pendingSwap.seat].name : names[state.turn];
  const action = chooseBotAction(state);
  const label = (actionsFor(state).find(item => item.id === action) ?? {}).label ?? action;
  const drawn = state.pendingSwap ? '' : (state.draw.length ? '' : ' [牌堆已空]');
  const result = act(state, action);
  state = result.state;
  const tag = state.pendingSwap ? '（换牌）' : '';
  console.log(String(guard).padStart(2, ' ') + '. ' + who + tag + ' ' + label + drawn);
  for (const event of result.events) if (!event.startsWith(who + '把')) console.log('      · ' + event);
  void shown;
}

const finalView = view(state);
console.log('\n结果：' + finalView.result.text);
console.log('\n堡垒归属：');
for (const fort of finalView.forts) {
  const mark = fort.winner === 'you' ? '你' : fort.winner === 'ai' ? '她' : fort.winner === 'draw' ? '平' : '未定';
  const mine = fort.cards[0].map(cardLabel).join(' ') || '—';
  const theirs = fort.cards[1].map(cardLabel).join(' ') || '—';
  const prize = fort.prize ? ' 暗牌 ' + cardLabel(fort.prize) : '';
  const swapped = fort.exchanged ? ' 换出 ' + cardLabel(fort.exchanged) : '';
  console.log('  堡垒' + fort.n + '  [' + mark + ']  我 ' + mine + '  /  她 ' + theirs + prize + swapped);
}
console.log('\n最终手牌  你：' + (state.hands[0].map(cardLabel).join(' ') || '无')
  + '   她：' + (state.hands[1].map(cardLabel).join(' ') || '无'));
