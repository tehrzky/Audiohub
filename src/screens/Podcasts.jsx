// Podcast building blocks: the show page, episode rows, show grid, playEpisode.
// (The old "Podcasts" bottom tab is gone — Library → Podcasts and Discover cover it.)
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Icon } from '../components/icons.jsx';
import { toast, TopBar } from '../components/common.jsx';
import { useStore, progress, useStoreKey, useSelect } from '../lib/store.js';
import { nav } from '../lib/nav.js';
import { fmtDuration } from '../lib/format.js';
import * as player from '../lib/player.js';
import { usePlayer } from '../components/player-ui.jsx';
import * as pod from '../sources/podcasts.js';
import { downloads, canDownload, downloadBook } from '../lib/downloads.js';

const ago = (t) => {
  if (!t) return '';
  const d = Math.round((Date.now() - t) / 86400e3);
  return d <= 0 ? 'Today' : d === 1 ? 'Yesterday' : d < 7 ? `${d} days ago` : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d > 300 ? 'numeric' : undefined });
};

// Episode filters: unplayed (show page), short, downloaded, started.
const FILTERS = [
  ['all', 'All'],
  ['short', 'Under 30 min'],
  ['downloaded', 'Downloaded'],
  ['started', 'Started'],
];
const SORTS = [
  ['newest', 'Newest first'],
  ['oldest', 'Oldest first'],
];
// Which episodes are started / finished: changes rarely, unlike the position saves every few seconds.
const progSig = (all) =>
  Object.entries(all || {})
    .filter(([, p]) => p && ((p.time || 0) > 0 || p.finished))
    .map(([k, p]) => (p.finished ? k + '!' : k))
    .join('|');

function passes(ep, f, dls, prog = progress.get()) {
  if (f === 'short') return ep.duration > 0 && ep.duration < 30 * 60;
  if (f === 'downloaded') return dls[ep.uid]?.status === 'done';
  if (f === 'started') return (prog[ep.uid]?.time || 0) > 0 && !prog[ep.uid]?.finished;
  if (f === 'unplayed') return !pod.isPlayed(ep);
  return true;
}

/** Per-show settings: own speed, skip the intro and the outro, auto-download. */
function ShowSettings({ feedUrl }) {
  const prefs = useStore(pod.showPrefs)[feedUrl] || {};
  const set = (patch) => pod.setShowPref(feedUrl, patch);
  const secs = [0, 10, 20, 30, 45, 60, 90, 120];
  const label = (n) => (n ? (n < 60 ? `${n}s` : `${n / 60} min`) : 'Off');
  return (
    <div class="show-settings pad">
      <b>Speed for this show</b>
      <div class="chips">
        {[0, 1, 1.2, 1.3, 1.5, 1.75, 2].map((r) => (
          <button class={'pill small' + ((prefs.speed || 0) === r ? ' active' : '')} onClick={() => set({ speed: r })}>
            {r ? `${r}×` : 'Usual'}
          </button>
        ))}
      </div>
      <b>Skip the intro</b>
      <div class="chips">
        {secs.map((n) => (
          <button class={'pill small' + ((prefs.intro || 0) === n ? ' active' : '')} onClick={() => set({ intro: n })}>
            {label(n)}
          </button>
        ))}
      </div>
      <b>Skip the outro</b>
      <div class="chips">
        {secs.map((n) => (
          <button class={'pill small' + ((prefs.outro || 0) === n ? ' active' : '')} onClick={() => set({ outro: n })}>
            {label(n)}
          </button>
        ))}
      </div>
      {canDownload && (
        <>
          <b>Download new episodes by themselves</b>
          <div class="chips">
            {[0, 1, 3, 5, 10].map((n) => (
              <button
                class={'pill small' + ((prefs.autoDl || 0) === n ? ' active' : '')}
                onClick={() => {
                  set({ autoDl: n });
                  if (n) import('../lib/podauto.js').then((m) => m.autoDownload({ refresh: false }));
                }}
              >
                {n ? `Newest ${n}` : 'Off'}
              </button>
            ))}
          </div>
        </>
      )}
      <small class="muted">
        Applies to every episode of this show. The outro skip ends the episode early and moves on to Up Next. New episodes download on Wi-Fi when the app opens; played ones beyond the newest few
        are removed.
      </small>
    </div>
  );
}

export function playEpisode(ep, podcast) {
  nav.openOverlay('player');
  player.playBook(pod.asBook(ep, podcast));
}

/**
 * One episode: tap the row resumes. Two core actions stay visible (Up next, Download);
 * everything else (mark played, votes) lives in the ⋯ sheet.
 */
export function EpisodeRow({ ep, podcast, showShow = false }) {
  const p = useStore(pod.podcasts);
  const prog = useStoreKey(progress, ep.uid);
  const dl = useStore(downloads)[ep.uid];
  const ps = usePlayer();
  const [menu, setMenu] = useState(false);
  const vote = useStore(pod.episodeVotes)[ep.uid];
  const played = !!p.played[ep.uid] || !!prog?.finished;
  const queued = p.queue.some((q) => q.uid === ep.uid);
  const current = ps.book?.uid === ep.uid;
  const pct = prog && !prog.finished ? Math.round((prog.percent || 0) * 100) : 0;
  const left = ep.duration && prog && !prog.finished ? ep.duration - (prog.global || prog.time || 0) : 0;
  const art = ep.image || ep.podcast?.cover || podcast?.cover;
  const showName = ep.podcast?.title || ep.show || podcast?.title || '';
  const meta = [ep.duration ? (left > 60 ? `${fmtDuration(left)} left` : fmtDuration(ep.duration)) : '', ago(ep.date), dl?.status === 'done' ? 'Downloaded' : dl?.status === 'downloading' ? 'Downloading…' : ''].filter(Boolean);
  const queue = (e) => {
    e.stopPropagation();
    if (queued) return pod.dequeue(ep.uid);
    pod.enqueue(ep, podcast || ep.podcast);
    toast('Added to Up next');
  };
  return (
    <div class={'ep ep2' + (played ? ' played' : '') + (current ? ' current' : '')}>
      <div class="ep-main" onClick={() => (current ? player.toggle() : playEpisode(ep, podcast))}>
        {art ? <Thumb class="ep-art" src={art} size={120} /> : <div class="ep-art ep-art-ph">{showName[0] || '♪'}</div>}
        <div class="ep-text">
          <b>{ep.title}</b>
          {showShow && showName && (
            <span
              class="ep-show"
              role="button"
              onClick={(e) => {
                e.stopPropagation();
                nav.push('podcast', { show: podcast || ep.podcast || { feedUrl: ep.feedUrl, title: showName } });
              }}
            >
              {showName}
            </span>
          )}
          <small>{meta.join(' · ')}</small>
          {pct > 0 && (
            <span class="progress-bar slim">
              <i style={{ width: pct + '%' }} />
            </span>
          )}
        </div>
        {queued && (
          <span class="ep-flag" title="In Up next">
            <Icon name="list" size={13} />
          </span>
        )}
        <button class="ep-q" aria-label={queued ? 'Remove from Up next' : 'Up next'} aria-pressed={queued} onClick={queue}>
          <Icon name="clock" size={16} />
        </button>
        {canDownload && dl?.status !== 'done' && (
          <button
            class="ep-dl"
            disabled={dl?.status === 'downloading'}
            aria-label="Download"
            onClick={(e) => {
              e.stopPropagation();
              downloadBook(pod.asBook(ep, podcast || ep.podcast))
                .then(() => toast('Episode downloaded'))
                .catch((er) => toast(er.message));
            }}
          >
            <Icon name="download" size={16} />
          </button>
        )}
        <button class="ep-more" aria-label="More actions" onClick={(e) => (e.stopPropagation(), setMenu(true))}>
          <Icon name="dots" size={18} stroke={3.5} />
        </button>
      </div>
      {menu && (
        <div class="sheet-backdrop" onClick={() => setMenu(false)}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            <div class="sheet-handle" />
            <h3>{ep.title}</h3>
            <button class="sheet-row" onClick={() => (setMenu(false), pod.markPlayed(ep, !played))}>
              <Icon name="check" size={18} /> {played ? 'Mark unplayed' : 'Mark played'}
            </button>
            <button
              class={'sheet-row' + (vote === 1 ? ' on' : '')}
              onClick={() => (setMenu(false), pod.voteEpisode(ep, vote === 1 ? null : 1))}
            >
              👍 Liked it
            </button>
            <button
              class={'sheet-row' + (vote === -1 ? ' on' : '')}
              onClick={() => (setMenu(false), pod.voteEpisode(ep, vote === -1 ? null : -1))}
            >
              👎 Not for me
            </button>
            <button
              class={'sheet-row' + (vote === 'no' ? ' on' : '')}
              onClick={() => {
                setMenu(false);
                pod.voteEpisode(ep, vote === 'no' ? null : 'no');
                if (vote !== 'no') toast('Hidden from new episodes');
              }}
            >
              🚫 Not interested
            </button>
            {ep.notes && <p class="ep-notes">{ep.notes}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

export function Thumb({ src, size = 200, class: cls = '' }) {
  const [broken, setBroken] = useState(false);
  const small = pod.thumbUrl(src, size);
  return <img class={cls} src={broken ? src : small} alt="" loading="lazy" decoding="async" onError={() => small !== src && !broken && setBroken(true)} />;
}

export function ShowGrid({ shows, small }) {
  return (
    <div class={'show-grid' + (small ? ' small' : '')}>
      {shows.map((s) => (
        <button class="show-card" onClick={() => nav.push('podcast', { show: s })}>
          {s.cover ? <Thumb src={s.cover} size={small ? 160 : 240} /> : <div class="show-ph">{s.title?.[0]}</div>}
          <b>{s.title}</b>
          {!small && <small>{s.author}</small>}
        </button>
      ))}
    </div>
  );
}

/** A show: subscribe, description, all episodes — with one Filter & Sort sheet instead of pills. */
export function Podcast({ show }) {
  const p = useStore(pod.podcasts);
  const [feed, setFeed] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('newest');
  const [sheet, setSheet] = useState(null); // 'filter' | 'settings'
  const subscribed = p.subs.some((s) => s.feedUrl === show.feedUrl);
  useEffect(() => {
    let alive = true;
    pod
      .loadFeed(show.feedUrl)
      .then((f) => alive && setFeed(f))
      .catch((e) => alive && setError(e.message));
    return () => (alive = false);
  }, [show.feedUrl]);
  const info = { ...show, ...(feed?.podcast || {}) };
  const dls = useStore(downloads);
  useSelect(progress, progSig);
  const prog = progress.get();
  useStore(pod.episodeVotes); // re-render when votes change
  const [shown, setShown] = useState(40);
  const hasPrefs = !!useStore(pod.showPrefs)[show.feedUrl];
  const eps = useMemo(() => {
    const list = (feed?.episodes || []).filter((e) => passes(e, filter, dls, prog));
    const dir = sort === 'oldest' ? 1 : -1;
    return [...list].sort((a, b) => dir * ((a.date || 0) - (b.date || 0)));
  }, [feed, filter, sort, dls, prog]);
  const filtered = filter !== 'all' || sort !== 'newest';
  return (
    <div class="screen podcast">
      <TopBar title={info.title} />
      <div class="pod-hero">
        {info.cover && <Thumb src={info.cover} size={400} />}
        <div>
          <h2>{info.title}</h2>
          <p class="muted">{info.author}</p>
          <button
            class={'btn ' + (subscribed ? 'outline' : 'primary')}
            disabled={busy}
            onClick={async () => {
              if (subscribed) return pod.unsubscribe(show.feedUrl);
              setBusy(true);
              try {
                toast(`Subscribed to ${await pod.subscribe(show)}`);
              } catch (e) {
                toast(e.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <span class="spinner small" /> : <Icon name={subscribed ? 'check' : 'plus'} size={16} />} {subscribed ? 'Subscribed' : 'Subscribe'}
          </button>
        </div>
      </div>
      {info.description && <p class="pad pod-desc">{info.description.slice(0, 600)}</p>}
      <div class="lib-toolbar">
        <button class={'pill small' + (filtered ? ' active' : '')} onClick={() => setSheet('filter')}>
          <Icon name="list" size={14} /> Filter & Sort{filtered ? ' · on' : ''}
        </button>
        <button class={'icon-btn' + (hasPrefs ? ' active' : '')} aria-label="Show settings" onClick={() => setSheet('settings')}>
          <Icon name="settings" size={18} />
        </button>
      </div>
      {sheet === 'settings' && (
        <div class="sheet-backdrop" onClick={() => setSheet(null)}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            <div class="sheet-handle" />
            <h3>Show settings</h3>
            <ShowSettings feedUrl={show.feedUrl} />
          </div>
        </div>
      )}
      {sheet === 'filter' && (
        <div class="sheet-backdrop" onClick={() => setSheet(null)}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            <div class="sheet-handle" />
            <h3>Filter & Sort</h3>
            <b class="sheet-sub">Sort</b>
            <div class="chips">
              {SORTS.map(([k, l]) => (
                <button class={'pill small' + (sort === k ? ' active' : '')} onClick={() => setSort(k)}>
                  {l}
                </button>
              ))}
            </div>
            <b class="sheet-sub">Filter</b>
            <div class="chips">
              {[['unplayed', 'Unplayed'], ...FILTERS].map(([k, l]) => (
                <button class={'pill small' + (filter === k ? ' active' : '')} onClick={() => setFilter(k)}>
                  {l}
                </button>
              ))}
            </div>
            <small class="muted pad">Episodes you marked “Not interested” are always hidden.</small>
          </div>
        </div>
      )}
      <section class="pad">
        {error ? (
          <p class="err">{/feed|xml|parse/i.test(error) ? "That link isn't a podcast feed (RSS). Check it's the feed address, not the show's web page." : error}</p>
        ) : !feed ? (
          <p class="muted">
            <span class="spinner small" /> Loading episodes…
          </p>
        ) : eps.length ? (
          <>
            {eps.slice(0, shown).map((ep) => (
              <EpisodeRow ep={ep} podcast={info} />
            ))}
            {eps.length > shown && (
              <button class="btn ghost-wide" onClick={() => setShown(shown + 60)}>
                Show more ({eps.length - shown})
              </button>
            )}
          </>
        ) : (
          <p class="muted">No episodes match this filter.</p>
        )}
      </section>
      <div class="footer-space" />
    </div>
  );
}
