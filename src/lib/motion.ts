// 页面和面板的连贯动效：从哪里来，回哪里去。
// 换页面、开关面板时，状态在 View Transitions 里提交：浏览器拍下前后两帧，
// 同名（view-transition-name）的元素从旧位置变形到新位置，其余部分按前进/后退的方向滑入滑出。
// 面板从点开它的那个按钮长出来，关上时缩回那个按钮。
// 不支持 View Transitions、或者用户要求减少动效时，直接切换。
import { useState } from 'react';
import { flushSync } from 'react-dom';
import type { Screen } from '../store.ts';

export interface View {
  screen: Screen;
  overlay: string | null;
}

// 页面的层级：越深越“往里走”。同一层的标签页之间按标签顺序左右滑
const DEPTH: Record<Screen, number> = {
  learn: 0,
  library: 0,
  settings: 0,
  join: 0,
  prepare: 1,
  card: 1,
  material: 1,
  session: 2,
  review: 3,
};
const TABS: Screen[] = ['learn', 'session', 'library', 'settings'];

export type Nav =
  'forward' | 'back' | 'left' | 'right' | 'expand' | 'collapse' | 'open' | 'close' | 'swap';
// 有的导航方向从页面层级看不出来：从学习页“一句话开始”直接进讨论，是往里走，不是切标签
let forced: Nav | null = null;
export const forceNav = (kind: Nav) => {
  forced = kind;
};
export function navKind(from: View, to: View): Nav {
  if (forced) {
    const k = forced;
    forced = null;
    return k;
  }
  if (from.screen !== to.screen) {
    // 知识库的卡片点开时长成整页，返回时缩回列表里原来的位置
    if (from.screen === 'library' && to.screen === 'card') return 'expand';
    if (from.screen === 'card' && to.screen === 'library') return 'collapse';
    const a = DEPTH[from.screen],
      b = DEPTH[to.screen];
    // 标签栏上的“讨论”和“学习”“知识库”是平级的：底部导航来回切按左右滑
    const ta = TABS.indexOf(from.screen),
      tb = TABS.indexOf(to.screen);
    if (a === b || (ta >= 0 && tb >= 0 && (a === 0 || b === 0) && Math.abs(a - b) === 2))
      return tb > ta ? 'left' : 'right';
    return b > a ? 'forward' : 'back';
  }
  if (!from.overlay && to.overlay) return 'open';
  if (from.overlay && !to.overlay) return 'close';
  return 'swap';
}

// 记下最近一次点的是哪个元素：面板从它长出来
let pressed: Element | null = null;
let sheetOrigin: HTMLElement | null = null;
let opened = 0; // 打开过几次面板：用来认出“关上之后又打开了”
const ORIGIN = 'button, [role="button"], a, label, .kcard';
export function trackOrigins() {
  document.addEventListener(
    'pointerdown',
    e => {
      pressed = (e.target as Element | null)?.closest?.(ORIGIN) ?? null;
    },
    true,
  );
  document.addEventListener(
    'keydown',
    e => {
      if (e.key === 'Enter' || e.key === ' ') pressed = document.activeElement;
    },
    true,
  );
  if (canAnimate()) document.documentElement.classList.add('vt');
}

const reduced = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
// 脚本里的滚动（滚到最新发言、把要点滚到中间）也要尊重“减少动态效果”：CSS 的设置管不到它们
export const scrollMotion = (): ScrollBehavior => (reduced() ? 'auto' : 'smooth');

// 这个组件是不是在一次页面过渡里出现的：是的话，由过渡负责它的出场，不再叠一层自己的入场动画
// （否则面板、学习页的开始按钮会一边从按钮变形过来，一边自己从底下升起）
export const inTransition = () =>
  typeof document !== 'undefined' && !!document.documentElement.dataset.nav;
export const useArrivedInTransition = () => useState(inTransition)[0];
const canAnimate = () =>
  typeof document !== 'undefined' &&
  typeof document.startViewTransition === 'function' &&
  !reduced();

const name = (el: HTMLElement | null, value: string) => {
  if (el?.isConnected) el.style.viewTransitionName = value;
};
let running: ViewTransition | null = null;
// 浏览器拍下旧画面之前，界面不能先变：这段时间里别的状态更新先不通知界面，等过渡回调里一起画
let capturing = false;
export const holdingRenders = () => capturing;

// 换页时记下离开的页面滚到了哪里：从知识库卡片回到列表时滚回原处，卡片才能缩回它原来的位置
const scrolled = new Map<Screen, number>();
let returning: { screen: Screen; top: number } | null = null;
// 新页面挂上时问一句：这次是不是回到原来的地方，原来滚到了哪（下一次换页就作废）
export const returnScroll = (screen: Screen): number | null =>
  returning?.screen === screen ? returning.top : null;

// commit 负责把新状态交给界面；screen 变了时先回到页面顶部再画新页面（在新的一帧里做，旧画面不会先跳一下）。
// 先滚再画：新页面挂上时可以自己决定停在哪（讨论页停在最新的发言，知识库回到原来的位置），不会被这里盖掉
export function transition(from: View, to: View, commit: () => void) {
  const toTop = from.screen !== to.screen;
  if (toTop) {
    scrolled.set(from.screen, globalThis.scrollY ?? 0);
    returning =
      from.screen === 'card' && to.screen === 'library'
        ? { screen: 'library', top: scrolled.get('library') ?? 0 }
        : null;
  }
  const apply = () => {
    if (toTop) globalThis.scrollTo?.({ top: 0 });
    commit();
  };
  if (!canAnimate()) {
    forced = null;
    return apply();
  }
  const kind = navKind(from, to);
  const root = document.documentElement;
  root.dataset.nav = kind;
  // 打开：被点的元素和面板同名，前一帧是按钮，后一帧是面板
  const origin = kind === 'open' && pressed instanceof HTMLElement ? pressed : null;
  if (origin) {
    sheetOrigin = origin;
    opened++;
    name(origin, 'sheet');
  }
  // 关上时接住名字的那个按钮。记在这次过渡自己身上：关上之后马上又打开别的面板时，
  // 这次过渡结束的收尾不能把新面板的来处清掉
  const closingTo = kind === 'close' ? sheetOrigin : null;
  const openedBefore = opened;
  running?.skipTransition();
  capturing = true;
  const vt = document.startViewTransition(() => {
    capturing = false;
    flushSync(apply);
    if (origin) origin.style.viewTransitionName = '';
    // 关上：面板已经不在了，让原来那个按钮接过这个名字，面板缩回去
    if (closingTo) name(closingTo, 'sheet');
  });
  running = vt;
  // 过渡被跳过时回调也会执行；万一没执行，别让界面一直不更新
  vt.updateCallbackDone.catch(() => {
    if (capturing) {
      capturing = false;
      apply();
    }
  });
  void vt.finished.finally(() => {
    // 关上之后又从同一个按钮打开了面板：名字归新的那次过渡管，这里不动
    const reopened = opened !== openedBefore && sheetOrigin === closingTo;
    if (closingTo && !reopened) {
      closingTo.style.viewTransitionName = '';
      if (sheetOrigin === closingTo) sheetOrigin = null;
    }
    if (running === vt) {
      running = null;
      delete root.dataset.nav;
    }
  });
}

// 从分支图跳到某条发言时，讨论页这次换分支不自动滚到底（不然先滚到底、再滚回那条发言）
let quietUntil = 0;
export const holdAutoScroll = (ms: number) => {
  quietUntil = Date.now() + ms;
};
export const autoScrollHeld = () => Date.now() < quietUntil;

// 要点刚点亮时弹一下。元素一出现就会把 CSS 动画播一遍，所以进讨论页、换分支时已经亮着的不算“刚点亮”。
// key 是“哪场讨论的哪个分支”，换了就重新记；同一个要点熄灭后再亮，还会弹
export function litTracker(window = 700) {
  let key: string | null = null;
  let since = new Map<number, number>();
  return (k: string, covered: number[], now: number) => {
    if (k !== key) {
      key = k;
      since = new Map(covered.map(i => [i, -Infinity]));
    }
    for (const i of [...since.keys()]) if (!covered.includes(i)) since.delete(i);
    for (const i of covered) if (!since.has(i)) since.set(i, now);
    return (i: number) => now - (since.get(i) ?? -Infinity) < window;
  };
}

// 讨论页跟着最新发言往下走，但用户自己往上翻着看的时候，别人的新发言、AI 的回复不把他拽回底部。
// 只看用户自己的滚动：我们刚发起的滚到底（平滑滚动要滚一会儿）期间的滚动事件不算
export function followTracker(threshold = 160) {
  let away = false;
  let autoUntil = 0;
  return {
    // 页面滚动时调用，gap 是视口底边到页面底部的距离
    scrolled(gap: number, now: number) {
      if (now < autoUntil) return;
      away = gap > threshold;
    },
    // 我们要把页面滚到底时调用。平滑滚动要滚一会儿，settle 是这段时间；瞬间滚动传 0
    toBottom(now: number, settle = 700) {
      away = false;
      autoUntil = Math.max(autoUntil, now + settle);
    },
    get away() {
      return away;
    },
  };
}
// 这条是不是“我”刚发的：单人讨论里学习者的发言和小结，多人房间里只算自己的
export function ownEntry(
  e: { kind: string; who?: string; memberId?: string } | undefined,
  me?: string,
): boolean {
  if (!e) return false;
  if (e.kind === 'reflect') return true;
  return e.kind === 'msg' && e.who === 'learner' && (!e.memberId || e.memberId === me);
}
