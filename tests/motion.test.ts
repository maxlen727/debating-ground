// 连贯动效：导航方向判断；Node 里没有 View Transitions 时直接切换
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  autoScrollHeld,
  followTracker,
  holdAutoScroll,
  inTransition,
  litTracker,
  navKind,
  ownEntry,
  returnScroll,
  scrollMotion,
  transition,
} from '../src/lib/motion.ts';

const v = (screen: Parameters<typeof navKind>[0]['screen'], overlay: string | null = null) => ({
  screen,
  overlay,
});

test('going deeper is forward, coming back is back', () => {
  assert.equal(navKind(v('learn'), v('prepare')), 'forward');
  assert.equal(navKind(v('prepare'), v('session')), 'forward');
  assert.equal(navKind(v('session'), v('review')), 'forward');
  assert.equal(navKind(v('review'), v('session')), 'back');
  assert.equal(navKind(v('prepare'), v('learn')), 'back');
});

test('bottom tabs slide sideways in tab order; a library card expands and collapses', () => {
  assert.equal(navKind(v('learn'), v('library')), 'left');
  assert.equal(navKind(v('settings'), v('learn')), 'right');
  assert.equal(navKind(v('learn'), v('session')), 'left', 'the 讨论 tab is a sibling of 学习');
  assert.equal(navKind(v('library'), v('card')), 'expand');
  assert.equal(navKind(v('card'), v('library')), 'collapse');
});

test('sheets open, close and swap on the same screen', () => {
  assert.equal(navKind(v('session'), v('session', 'tree')), 'open');
  assert.equal(navKind(v('session', 'tree'), v('session')), 'close');
  assert.equal(navKind(v('session', 'a'), v('session', 'b')), 'swap');
});

test('without View Transitions the change is applied at once', () => {
  let done = 0;
  transition(v('learn'), v('prepare'), () => {
    done++;
  });
  assert.equal(done, 1);
});

// 模拟页面的滚动位置，记下滚动和提交新状态的先后
function fakeWindow(y: number) {
  const g = globalThis as Record<string, unknown>;
  const log: string[] = [];
  g.scrollY = y;
  g.scrollTo = ({ top }: { top: number }) => {
    g.scrollY = top;
    log.push('scroll ' + top);
  };
  return {
    log,
    restore: () => {
      delete g.scrollY;
      delete g.scrollTo;
    },
  };
}

test('changing screens scrolls to the top before the new screen is drawn', () => {
  const w = fakeWindow(800);
  try {
    // 先滚再画：新页面挂上时自己决定停在哪（讨论页停在最新的发言），不会被回到顶部盖掉
    transition(v('learn'), v('session'), () => w.log.push('commit'));
    assert.deepEqual(w.log, ['scroll 0', 'commit']);
    w.log.length = 0;
    transition(v('session'), v('session', 'tree'), () => w.log.push('commit'));
    assert.deepEqual(w.log, ['commit'], 'opening a sheet keeps the page where it is');
  } finally {
    w.restore();
  }
});

test('coming back from a card restores where the library list was scrolled', () => {
  const w = fakeWindow(0);
  try {
    transition(v('learn'), v('library'), () => {});
    (globalThis as Record<string, unknown>).scrollY = 1240;
    transition(v('library'), v('card'), () => {});
    assert.equal(returnScroll('library'), null, 'not while the card is open');
    transition(v('card'), v('library'), () => {});
    assert.equal(returnScroll('library'), 1240);
    assert.equal(returnScroll('library'), 1240, 'asking twice (StrictMode) gives the same answer');
    transition(v('library'), v('settings'), () => {});
    transition(v('settings'), v('library'), () => {});
    assert.equal(returnScroll('library'), null, 'arriving from a tab starts at the top');
  } finally {
    w.restore();
  }
});

test('a point pops only when it lights up, not when the page shows it already lit', () => {
  const fresh = litTracker(700);
  let f = fresh('s1', [0, 2], 1000);
  assert.equal(f(0), false, 'already lit when the session was opened');
  assert.equal(f(2), false);
  f = fresh('s1', [0, 2, 3], 2000);
  assert.equal(f(3), true, 'just lit');
  f = fresh('s1', [0, 2, 3], 2500);
  assert.equal(f(3), true, 'still popping on a re-render shortly after');
  f = fresh('s1', [0, 2, 3], 2800);
  assert.equal(f(3), false, 'done popping');
  fresh('s1', [0, 2], 3000);
  f = fresh('s1', [0, 2, 3], 3100);
  assert.equal(f(3), true, 'lit again after going out');
  f = fresh('s2', [1], 3200);
  assert.equal(f(1), false, 'another session starts from what it already has');
});

test('script scrolls follow the reduced-motion setting', () => {
  const g = globalThis as Record<string, unknown>;
  assert.equal(scrollMotion(), 'smooth');
  g.matchMedia = (q: string) => ({ matches: q.includes('reduce') });
  try {
    assert.equal(scrollMotion(), 'auto');
  } finally {
    delete g.matchMedia;
  }
});

test('jumping to an entry holds the automatic scroll to the bottom for a moment', () => {
  assert.equal(autoScrollHeld(), false);
  holdAutoScroll(1000);
  assert.equal(autoScrollHeld(), true);
  holdAutoScroll(0);
  assert.equal(autoScrollHeld(), false);
});

test('the discussion stops following the latest message while the user reads further up', () => {
  const f = followTracker(160);
  assert.equal(f.away, false);
  f.scrolled(40, 0);
  assert.equal(f.away, false, 'near the bottom still follows');
  f.scrolled(900, 10);
  assert.equal(f.away, true, 'scrolled up to read');
  f.toBottom(1000, 700);
  assert.equal(f.away, false, 'our own scroll to the bottom follows again');
  f.scrolled(900, 1200);
  assert.equal(f.away, false, 'scroll events during our smooth scroll are not the user');
  f.scrolled(900, 1800);
  assert.equal(f.away, true, 'after it settles, scrolling up counts again');
  f.toBottom(2000, 700);
  f.toBottom(2100, 0);
  f.scrolled(900, 2300);
  assert.equal(f.away, false, 'an instant scroll does not cut a smooth one short');
  f.toBottom(3000, 0);
  f.scrolled(900, 3010);
  assert.equal(f.away, true, 'instant scrolls while text streams in do not block the user');
});

test('only my own messages and summaries pull the discussion back to the bottom', () => {
  assert.equal(ownEntry({ kind: 'msg', who: 'learner' }), true);
  assert.equal(ownEntry({ kind: 'reflect' }), true);
  assert.equal(ownEntry({ kind: 'msg', who: 'tutor' }), false);
  assert.equal(ownEntry({ kind: 'sys' }), false);
  assert.equal(ownEntry(undefined), false);
  assert.equal(ownEntry({ kind: 'msg', who: 'learner', memberId: 'a' }, 'a'), true);
  assert.equal(
    ownEntry({ kind: 'msg', who: 'learner', memberId: 'b' }, 'a'),
    false,
    'a classmate in a room',
  );
});

test('outside a page transition nothing counts as arriving in one', () => {
  assert.equal(inTransition(), false);
});

test('light: flashing without a page (Node, tests) is a no-op', async () => {
  const { flash } = await import('../src/lib/light.ts');
  assert.doesNotThrow(() => flash({ x: 1, y: 2 }));
  assert.doesNotThrow(() => flash(null));
});
