// 生成「看她打」的回放数据：一局机器人 vs 机器人的真实对局，逐手存成快照。
// 用法：node scripts/make-tour.mjs
// 产物：web/tour.json（体积很小，去掉 actions/rules 这类大字段）
import { writeFileSync } from 'node:fs';
import { newGame, act, view, chooseBotAction } from '../src/rules.mjs';
import { seededRandom } from '../src/cards.mjs';

const SEED = 20261211;

function play(seed) {
  let state = newGame({ inviteWhale: false }, { random: seededRandom(seed) });
  const frames = [];
  const start = view(state);
  frames.push({ view: start, say: '这一局我来打，你看着就行。八座堡垒，先看我怎么抢。' });

  for (let step = 0; step < 40; step++) {
    if (state.finished) break;
    const seat = state.turn;
    const action = chooseBotAction(state, seat);
    if (!action) break;
    const { state: next, events } = act(state, action);
    state = next;
    const snapshot = view(state);
    frames.push({
      view: snapshot,
      say: events.join(' ') || (seat === 0 ? '我出手。' : '她出手。'),
      seat,
    });
  }
  return { frames, finished: state.finished };
}

// 去掉大字段，只留盘面
function slim(viewData) {
  const copy = JSON.parse(JSON.stringify(viewData));
  delete copy.actions;
  delete copy.rules;
  return copy;
}

let result = play(SEED);
if (!result.finished) {
  // 换个随机种子，保证回放里能看到终局
  for (let seed = SEED; seed < SEED + 40; seed++) {
    const attempt = play(seed);
    if (attempt.finished) { result = attempt; break; }
  }
}

// 教学用：只留关键帧（开局、堡垒易主、每 4 手、终局），避免 39 步太啰嗦
const counts = result.frames.map(frame => frame.view.forts.filter(fort => fort.winner).length);
const kept = result.frames.filter((frame, index) => index === 0
  || index === result.frames.length - 1
  || counts[index] !== counts[index - 1]
  || index % 4 === 0);

const frames = kept.map((frame, index) => ({
  ...frame,
  index,
  view: slim(frame.view),
}));

const out = {
  seed: SEED,
  title: '看她打一局',
  frames,
};
writeFileSync(new URL('../web/tour.json', import.meta.url), JSON.stringify(out), 'utf8');
console.log('帧数：' + frames.length + '，终局：' + result.finished);
console.log('最后一帧结算：' + JSON.stringify(frames.at(-1).view.result));
