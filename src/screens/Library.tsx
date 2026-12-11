import type { CSSProperties } from 'react';
import { useEffect, useLayoutEffect, useState } from 'react';
import { MODES } from '../../shared/modes.ts';
import { discussAgain, openCard, openMaterial, selfCheck, teachBack } from '../actions.ts';
import { BusyStrip, Empty, ErrorBanner, Icon, TopBar } from '../components/ui.tsx';
import { exportLibrary, exportNote } from '../lib/exporter.ts';
import { isMaterialNote, isNoteFor, sameConcept, tally, type Note } from '../lib/notes.ts';
import { SEARCH_MIN_CARDS, searchCards } from '../lib/search.ts';
import { returnScroll } from '../lib/motion.ts';
import { go, update, useApp } from '../store.ts';
import { Bullets, PointList } from './Review.tsx';

// 知识库：一个概念一篇笔记，每次讨论完把理解沉淀进去（#140）。只保存在这台设备上。

const date = (t: number) => new Date(t).toLocaleDateString('zh-CN');

// 知识库里有几篇概念笔记、几篇材料笔记（#166）
const countLine = (library: Note[]) => {
  const m = library.filter(isMaterialNote).length;
  return `${library.length - m} 个概念` + (m ? ` · ${m} 篇材料` : '');
};

// 材料笔记的一句话：讨论过它里面的哪些概念（#166）
const materialGist = (n: Note) =>
  n.related.length ? `讨论过：${n.related.join('、')}` : '围绕这篇材料的讨论都会沉淀在这里。';

// 每个要点一格：掌握是绿的，模糊是黄的，没讲到是灰的
function Meter({ n }: { n: Note }) {
  const c = tally(n);
  return (
    <span
      className="meter"
      aria-label={`掌握 ${c.mastered}，模糊 ${c.partial}，没讲到 ${c.missing}`}
    >
      {n.points.map((p, i) => (
        <i key={i} className={p.status} />
      ))}
    </span>
  );
}

let lastQuery = '';
export function Library() {
  const { library } = useApp();
  // 搜索词只在这一页里，不存档
  // 从卡片返回：搜索词还在，列表滚回原来的位置，卡片才能缩回它在列表里的那一格
  const [back] = useState(() => returnScroll('library'));
  const [query, setQuery] = useState(() => (back === null ? '' : lastQuery));
  useEffect(() => {
    lastQuery = query;
  }, [query]);
  useLayoutEffect(() => {
    if (back) window.scrollTo({ top: back });
  }, [back]);
  const searching = query.trim() !== '';
  const list = searching ? searchCards(library, query) : library;
  return (
    <div className="screen library">
      <TopBar
        title="知识库"
        sub={`${countLine(library)} · 只保存在这台设备`}
        right={
          library.length > 0 && (
            <button
              className="icon-btn"
              aria-label="导出知识库"
              onClick={() => exportLibrary(library)}
            >
              <Icon name="download" />
            </button>
          )
        }
      />
      <div className="stack pad">
        {library.length === 0 ? (
          <Empty
            title="知识库还是空的"
            text="每讨论完一个概念，复盘会整理成它的笔记，越讨论越完整。"
            action={
              <button className="primary" onClick={() => go('learn')}>
                开始学习
              </button>
            }
          />
        ) : (
          <>
            {library.length >= SEARCH_MIN_CARDS && (
              <label className="search-box">
                <Icon name="search" size={18} />
                <input
                  type="search"
                  value={query}
                  placeholder="搜概念、要点、例子、术语"
                  aria-label="搜索概念笔记"
                  enterKeyHint="search"
                  onChange={e => setQuery(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Escape') setQuery('');
                  }}
                />
                {searching && (
                  <button
                    className="search-clear"
                    aria-label="清除搜索"
                    onClick={() => setQuery('')}
                  >
                    <Icon name="close" size={16} />
                  </button>
                )}
              </label>
            )}
            {searching && list.length > 0 && (
              <p className="muted search-count" role="status">
                找到 {list.length} 个概念
              </p>
            )}
            {list.length === 0 ? (
              <div className="center stack-sm">
                <p className="muted">没有找到和“{query.trim()}”有关的笔记。</p>
                <button className="ghost" onClick={() => setQuery('')}>
                  清除搜索
                </button>
              </div>
            ) : (
              <ul className="card-list">
                {list.map(n => {
                  const c = tally(n);
                  const weak = c.partial + c.missing;
                  return (
                    <li key={n.id}>
                      <button
                        className="kcard"
                        style={{ '--vtn': 'card-' + n.id } as CSSProperties}
                        onClick={() => openCard(n.id)}
                      >
                        <span className="row between">
                          <b>{isMaterialNote(n) ? `《${n.concept}》` : n.concept}</b>
                          {isMaterialNote(n) ? (
                            <small className="kind-tag">材料</small>
                          ) : (
                            weak > 0 && <small className="weak-tag">{weak} 处还模糊</small>
                          )}
                        </span>
                        <span
                          className={'kline' + (n.summary || isMaterialNote(n) ? '' : ' muted')}
                        >
                          {isMaterialNote(n)
                            ? materialGist(n)
                            : n.summary || '还没有用自己的话说清它，再讨论一次就能补上。'}
                        </span>
                        <Meter n={n} />
                        <small className="muted">
                          {n.sources.length} 次讨论 · 更新于 {date(n.updated)}
                          {n.checks.length ? ` · ${n.checks.length} 道自检` : ''}
                        </small>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// 自检：先自己想（最好说出来或写下来），再看参考要点，标答出来没有。结果会改对应要点的状态
function SelfChecks({ n }: { n: Note }) {
  const [open, setOpen] = useState<number[]>([]);
  if (!n.checks.length) return null;
  return (
    <section className="panel">
      <h3 className="section-label">自检</h3>
      <ol className="checks">
        {n.checks.map((c, i) => {
          const point = c.point ? n.points.find(p => sameConcept(p.label, c.point!)) : undefined;
          return (
            <li key={i}>
              <p className="knowledge">{c.q}</p>
              {open.includes(i) ? (
                <div className="check-answer">
                  <p>
                    <b>参考要点</b>
                    {c.answer}
                  </p>
                  <div className="row">
                    <button className="secondary grow" onClick={() => selfCheck(n.id, i, false)}>
                      没答出
                    </button>
                    <button className="primary grow" onClick={() => selfCheck(n.id, i, true)}>
                      答出来了
                    </button>
                  </div>
                  {point && (
                    <p className="fineprint">
                      检验的是“{point.label}”
                      {point.checked ? `，上次自检在 ${date(point.checked)}` : ''}。
                    </p>
                  )}
                </div>
              ) : (
                <button className="ghost" onClick={() => setOpen([...open, i])}>
                  想好了，看参考要点
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <p className="fineprint">先用自己的话说一遍，再展开参考要点对照。</p>
    </section>
  );
}

// 一篇概念笔记：从上到下是“它是什么、什么时候用、要点（带依据）、例子、易错、边界、立场、相关、术语、自检、来源”
export function CardView() {
  const { library, ui } = useApp();
  const n = library.find(x => x.id === ui.openCard);
  if (!n)
    return (
      <div className="screen">
        <TopBar title="概念笔记" back="library" />
        <Empty title="找不到这篇笔记" text="它可能已经被清除。" />
      </div>
    );
  const c = tally(n);
  const material = isMaterialNote(n);
  const open = (concept: string) => {
    const other = library.find(x => isNoteFor(x, concept));
    if (other) return openCard(other.id);
    // 知识库里还没有：去学习页讨论它
    update(st => {
      st.config.concept = concept;
      st.ui.context = null;
    });
    go('learn');
  };
  return (
    <div className="screen card-view" style={{ '--vtn': 'card-' + n.id } as CSSProperties}>
      <TopBar
        title={material ? `《${n.concept}》` : n.concept}
        sub={`${material ? '材料笔记 · ' : ''}${n.sources.length} 次讨论 · 掌握 ${c.mastered}/${n.points.length}`}
        back="library"
        right={
          <button className="icon-btn" aria-label="导出这篇笔记" onClick={() => exportNote(n)}>
            <Icon name="download" />
          </button>
        }
      />
      <div className="stack pad">
        <section className="note-gist">
          {material ? (
            <p className="muted">
              围绕这篇材料的讨论都记在这里；核心概念的笔记在下面的“相关概念”里。
            </p>
          ) : (
            <p className="display-sm">
              {n.summary || (
                <span className="muted">还没有用自己的话说清它。再讨论一次，复盘会补上。</span>
              )}
            </p>
          )}
          {n.useWhen && (
            <p className="use-when">
              <b>什么时候想到它</b>
              {n.useWhen}
            </p>
          )}
        </section>
        {n.points.length > 0 && (
          <section className="panel">
            <h3 className="section-label">要点</h3>
            <PointList points={n.points} />
          </section>
        )}
        <Bullets title="你举过的例子" items={n.examples} />
        {n.misconceptions.length > 0 && (
          <section className="panel">
            <h3 className="section-label">易错</h3>
            {n.misconceptions.map((m, i) => (
              <div key={i} className="fix">
                <p className="said">{m.said}</p>
                <p className="right">
                  <Icon name="chevron" size={14} />
                  {m.fix}
                </p>
              </div>
            ))}
          </section>
        )}
        <Bullets title="边界" items={n.boundaries} note="它不是什么、和哪些相近的概念容易混。" />
        {n.stances.length > 0 && (
          <section className="panel">
            <h3 className="section-label">我的立场</h3>
            {n.stances.map((m, i) => (
              <div key={i} className="stance">
                <p className="said">{m.said}</p>
                {m.note && <p className="note">{m.note}</p>}
              </div>
            ))}
          </section>
        )}
        {n.related.length > 0 && (
          <section className="panel">
            <h3 className="section-label">相关概念</h3>
            <div className="related">
              {n.related.map(r => {
                const has = library.some(x => isNoteFor(x, r));
                return (
                  <button key={r} className={'chip' + (has ? ' on' : '')} onClick={() => open(r)}>
                    {r}
                    {!has && <small> · 去讨论</small>}
                  </button>
                );
              })}
            </div>
          </section>
        )}
        {n.terms.length > 0 && (
          <section className="panel">
            <h3 className="section-label">术语</h3>
            <dl className="glossary">
              {n.terms.map(t => (
                <div key={t.term}>
                  <dt>{t.term}</dt>
                  <dd>
                    {t.definition}
                    {t.relation && <small>{t.relation}</small>}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        <SelfChecks n={n} />
        <section className="panel">
          <h3 className="section-label">来源</h3>
          <ul className="sources">
            {n.sources
              .slice()
              .reverse()
              .map(x => (
                <li key={x.sessionId}>
                  <small className="muted">
                    {date(x.at)} · {MODES[x.mode]?.name ?? x.mode}
                    {x.source === 'demo' ? ' · 演示' : ''}
                  </small>
                  <span>{x.topic}</span>
                  {x.material && <small>读《{x.material}》</small>}
                  {x.oneLine && <small>{x.oneLine}</small>}
                </li>
              ))}
          </ul>
        </section>
      </div>
      <div className="dock">
        <ErrorBanner />
        <BusyStrip />
        {material ? (
          // 材料笔记：回到这篇材料，接着围绕它讨论（材料只在这台设备上，删了就打不开）
          <button
            className="primary block"
            disabled={!!ui.busy || !n.materialId}
            onClick={() => n.materialId && void openMaterial(n.materialId)}
          >
            回到这篇材料接着讨论
          </button>
        ) : (
          <div className="row">
            {/* 讲给 AI 听：最能检验是不是真懂；讲完的复盘合并回这篇笔记（#142） */}
            {n.points.length >= 2 && (
              <button className="secondary" disabled={!!ui.busy} onClick={() => teachBack(n)}>
                <Icon name="swap" size={16} />
                讲给 AI 听
              </button>
            )}
            <button className="primary grow" disabled={!!ui.busy} onClick={() => discussAgain(n)}>
              {c.partial + c.missing > 0 ? '从模糊处再讨论' : '再讨论一次'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
