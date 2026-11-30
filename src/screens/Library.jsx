// Library — the single collection. One switch at the top: Audiobooks | Podcasts | Ebooks.
// No nested tabs, no front page: each kind shows Continue first, then everything else.
import { useMemo, useRef, useState } from 'preact/hooks';
import { useStore, persisted, progress, library, downloads } from '../lib/store.js';
import { fmtDuration } from '../lib/format.js';
import { Icon } from '../components/icons.jsx';
import { toast } from '../components/common.jsx';
import { nav } from '../lib/nav.js';
import { getDetails } from '../sources/index.js';
import * as player from '../lib/player.js';
import { sameWork } from '../lib/works.js';
import * as pod from '../sources/podcasts.js';
import { ShowGrid } from './Podcasts.jsx';

// View state: which kind, how sorted/filtered. One home for all three.
export const libView = persisted('libView', { tab: 'audio', sort: 'recent', where: 'all', hidePlayed: false });
const setView = (patch) => libView.set((v) => ({ ...v, ...patch }));

const TABS = [
  ['audio', 'Audiobooks', 'headphones'],
  ['pod', 'Podcasts', 'podcast'],
  ['text', 'Ebooks', 'book'],
];

/** In-progress books of one kind, most recent first, one entry per book. */
const useContinue = (kind) => {
  const prog = useStore(progress);
  return useMemo(() => {
    const rows = [];
    for (const [uid, p] of Object.entries(prog)) {
      if (!p?.book || p.finished || p.hidden || (p.time || p.global || 0) < 1) continue;
      if (/^(lbl?|sum):/.test(uid)) continue;
      const isText = p.book.kind === 'text';
      if (kind === 'text' ? !isText : isText) continue;
      rows.push(p);
    }
    rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return rows.filter((p, i) => !rows.slice(0, i).some((q) => sameWork(q.book, p.book))).slice(0, 12);
  }, [prog, kind]);
};

/** In-progress podcasts: ONE entry per show (the most recently played episode). */
const usePodContinue = () => {
  const prog = useStore(progress);
  return useMemo(() => {
    const byShow = new Map();
    for (const p of Object.values(prog)) {
      if (!p?.book || p.book.source !== 'pod' || p.finished || p.hidden || (p.time || p.global || 0) < 30) continue;
      const k = p.book.feedUrl || p.book.author || p.book.uid;
      const cur = byShow.get(k);
      if (!cur || (p.updatedAt || 0) > (cur.updatedAt || 0)) byShow.set(k, p);
    }
    return [...byShow.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 12);
  }, [prog]);
};

/** Saved books of one kind, sorted and filtered per the Sort & Filter sheet. */
const useItems = (kind, v) => {
  const lib = useStore(library);
  const dls = useStore(downloads);
  const prog = useStore(progress);
  return useMemo(() => {
    let items = Object.values(lib).filter((b) => b && (kind === 'text' ? b.kind === 'text' : b.kind !== 'text'));
    if (v.hidePlayed) items = items.filter((b) => { const p = prog[b.uid]; return !(p?.finished || (p?.percent || 0) >= 0.97); });
    if (v.where === 'downloaded') items = items.filter((b) => dls[b.uid]?.status === 'done');
    if (v.where === 'started') items = items.filter((b) => (prog[b.uid]?.time || 0) > 0 && !prog[b.uid]?.finished);
    const by = {
      recent: (a, b) => (b.addedAt || 0) - (a.addedAt || 0),
      title: (a, b) => (a.title || '').localeCompare(b.title || ''),
      author: (a, b) => (a.author || '').localeCompare(b.author || ''),
    };
    return [...items].sort(by[v.sort] || by.recent);
  }, [lib, dls, prog, kind, v.sort, v.where, v.hidePlayed]);
};

const resume = (p, kind) => {
  if (kind === 'text') return nav.push('reader', { book: p.book });
  nav.openOverlay('player');
  if (p.book.source === 'pod') return player.playBook(p.book); // direct — never the audiobook lookup
  player.openAndPlay(p.book, getDetails);
};

/** Continue card: tap resumes (reader or player), straight in, no middle page. */
function ContinueCard({ p, kind }) {
  const pct = Math.round((p.percent || 0) * 100);
  const left = p.total ? ` · ${fmtDuration(Math.max(0, p.total - (p.global || p.time || 0)))} left` : '';
  return (
    <button class="lib-card" onClick={() => resume(p, kind)}>
      <div class="lib-art">
        {p.book.cover ? <img src={p.book.cover} alt="" loading="lazy" /> : <div class="ep-art-ph">{(p.book.title || '?')[0]}</div>}
        {pct > 0 && (
          <div class="d-prog">
            <i style={{ width: pct + '%' }} />
          </div>
        )}
      </div>
      <b>{p.book.title}</b>
      <small>
        {p.book.author || (kind === 'text' ? 'Reading' : 'Listening')}
        {left}
      </small>
    </button>
  );
}

/** Podcast Continue card: tap the card resumes the episode; tap the show name opens the show. */
function PodCard({ p }) {
  const pct = Math.round((p.percent || 0) * 100);
  const left = p.total ? ` · ${fmtDuration(Math.max(0, p.total - (p.global || p.time || 0)))} left` : '';
  return (
    <button class="lib-card" onClick={() => resume(p, 'pod')}>
      <div class="lib-art">
        {p.book.cover ? <img src={p.book.cover} alt="" loading="lazy" /> : <div class="ep-art-ph">{(p.book.author || '♪')[0]}</div>}
        {pct > 0 && (
          <div class="d-prog">
            <i style={{ width: pct + '%' }} />
          </div>
        )}
      </div>
      <b>{p.book.title}</b>
      <small
        class="lib-show"
        onClick={(e) => {
          e.stopPropagation();
          nav.push('podcast', { show: { feedUrl: p.book.feedUrl, title: p.book.author || '' } });
        }}
      >
        {p.book.author || 'Podcast'}
        {left}
      </small>
    </button>
  );
}

/** A saved book: tap opens it directly (reader or player). */
function MediaCard({ b, kind }) {
  const prog = useStore(progress)[b.uid];
  const pct = prog && !prog.finished ? Math.round((prog.percent || 0) * 100) : 0;
  const open = () => {
    if (kind === 'text') return nav.push('reader', { book: b });
    nav.openOverlay('player');
    player.openAndPlay(b, getDetails);
  };
  return (
    <button class="lib-card" onClick={open}>
      <div class="lib-art">
        {b.cover ? <img src={b.cover} alt="" loading="lazy" /> : <div class="ep-art-ph">{(b.title || '?')[0]}</div>}
        {pct > 0 && (
          <div class="d-prog">
            <i style={{ width: pct + '%' }} />
          </div>
        )}
      </div>
      <b>{b.title}</b>
      <small>{b.author || (kind === 'text' ? 'Ebook' : 'Audiobook')}</small>
    </button>
  );
}

/** One sheet, everywhere: sort + filter + hide played. */
function MediaSheet({ kind, onClose }) {
  const v = useStore(libView);
  const sorts = [
    ['recent', 'Recently added'],
    ['title', 'Title'],
    ['author', 'Author'],
  ];
  const filters = [
    ['all', 'All'],
    ['started', 'Started'],
    ['downloaded', 'Downloaded'],
  ];
  return (
    <div class="sheet-backdrop" onClick={onClose}>
      <div class="sheet" onClick={(e) => e.stopPropagation()}>
        <div class="sheet-handle" />
        <h3>Sort & Filter</h3>
        <b class="sheet-sub">Sort</b>
        <div class="chips">
          {sorts.map(([k, l]) => (
            <button class={'pill small' + (v.sort === k ? ' active' : '')} onClick={() => setView({ sort: k })}>
              {l}
            </button>
          ))}
        </div>
        <b class="sheet-sub">Show</b>
        <div class="chips">
          {filters.map(([k, l]) => (
            <button class={'pill small' + (v.where === k ? ' active' : '')} onClick={() => setView({ where: k })}>
              {l}
            </button>
          ))}
        </div>
        <label class="set-row">
          <div>
            <b>Hide played</b>
            <small>Finished books disappear from the grid</small>
          </div>
          <input type="checkbox" class="switch" checked={!!v.hidePlayed} onChange={(e) => setView({ hidePlayed: e.currentTarget.checked })} />
        </label>
      </div>
    </div>
  );
}

function MediaLibrary({ kind }) {
  const v = useStore(libView);
  const [sheet, setSheet] = useState(false);
  const cont = useContinue(kind);
  const items = useItems(kind, v);
  const dls = useStore(downloads);
  const active = v.where !== 'all' || v.hidePlayed || v.sort !== 'recent';
  return (
    <>
      <div class="lib-toolbar">
        <button class={'pill small' + (active ? ' active' : '')} onClick={() => setSheet(true)}>
          <Icon name="list" size={14} /> Sort & Filter
        </button>
        <button class="pill small ghost" onClick={() => nav.push('downloads')}>
          <Icon name="download" size={14} /> Downloads{Object.values(dls).some((d) => d && d.status === 'downloading') ? '…' : ''}
        </button>
      </div>
      {!!cont.length && (
        <section class="d-sec">
          <div class="d-head">
            <span class="d-ico">
              <Icon name="play" size={20} />
            </span>
            <h3>Continue</h3>
          </div>
          <div class="lib-cont-row">
            {cont.map((p) => (
              <ContinueCard key={p.book.uid} p={p} kind={kind} />
            ))}
          </div>
        </section>
      )}
      <section class="d-sec">
        <div class="d-head">
          <span class="d-ico">
            <Icon name={kind === 'text' ? 'book' : 'headphones'} size={20} />
          </span>
          <h3>
            {kind === 'text' ? 'Ebooks' : 'Audiobooks'}
            {items.length ? ` · ${items.length}` : ''}
          </h3>
        </div>
        {items.length ? (
          <div class="lib-grid">
            {items.map((b) => (
              <MediaCard key={b.uid} b={b} kind={kind} />
            ))}
          </div>
        ) : (
          <p class="muted pad">{v.where === 'all' ? (kind === 'text' ? 'No ebooks yet — save one from Discover.' : 'Nothing here yet — save audiobooks from Discover, or download them.') : 'Nothing matches this filter.'}</p>
        )}
      </section>
      {sheet && <MediaSheet kind={kind} onClose={() => setSheet(false)} />}
    </>
  );
}

function PodLibrary() {
  const subs = useStore(pod.podcasts).subs;
  const cont = usePodContinue();
  const fileRef = useRef();
  return (
    <>
      <div class="lib-toolbar">
        <button class="pill small" onClick={() => nav.tab('discover')}>
          <Icon name="compass" size={14} /> Find podcasts
        </button>
        <button class="pill small ghost" onClick={() => nav.push('downloads')}>
          <Icon name="download" size={14} /> Downloads
        </button>
      </div>
      {!!cont.length && (
        <section class="d-sec">
          <div class="d-head">
            <span class="d-ico">
              <Icon name="play" size={20} />
            </span>
            <h3>Continue listening</h3>
          </div>
          <div class="lib-grid">
            {cont.map((p) => (
              <PodCard key={p.book.feedUrl || p.book.uid} p={p} />
            ))}
          </div>
        </section>
      )}
      <section class="d-sec">
        <div class="d-head">
          <span class="d-ico">
            <Icon name="podcast" size={20} />
          </span>
          <h3>
            Your shows{subs.length ? ` · ${subs.length}` : ''}
          </h3>
        </div>
        {subs.length ? (
          <ShowGrid shows={subs} small />
        ) : (
          <p class="muted pad">Subscribe from Discover → Podcasts, or import from another app below.</p>
        )}
        <div class="pad-x lib-opml">
          <button class="pill small" onClick={() => fileRef.current?.click()}>
            <Icon name="upload" size={14} /> Import (OPML)
          </button>
          {subs.length > 0 && (
            <button
              class="pill small"
              onClick={() => {
                const a = document.createElement('a');
                a.href = URL.createObjectURL(new Blob([pod.exportOpml()], { type: 'text/x-opml' }));
                a.download = 'audioyam-podcasts.opml';
                a.click();
              }}
            >
              <Icon name="download" size={14} /> Export OPML
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept=".opml,.xml,text/xml,text/x-opml"
            hidden
            onChange={async (e) => {
              const f = e.currentTarget.files?.[0];
              if (!f) return;
              try {
                toast(await pod.importOpml(await f.text()));
              } catch (err) {
                toast(err.message);
              }
            }}
          />
        </div>
      </section>
    </>
  );
}

export function Library() {
  const v = useStore(libView);
  const tab = ['audio', 'pod', 'text'].includes(v.tab) ? v.tab : 'audio';
  return (
    <div class="screen library lib3">
      <header class="lib-head">
        <h1 class="screen-title">Library</h1>
      </header>
      <div class="seg3" role="tablist">
        {TABS.map(([k, label, icon]) => (
          <button key={k} role="tab" aria-selected={tab === k} class={tab === k ? 'on' : ''} onClick={() => setView({ tab: k })}>
            <Icon name={icon} size={17} /> {label}
          </button>
        ))}
      </div>
      {tab === 'pod' ? <PodLibrary /> : <MediaLibrary kind={tab} />}
      <div class="footer-space" />
    </div>
  );
}
