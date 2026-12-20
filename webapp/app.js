import { notebookTags, tagConcordance } from './autotags.js';

const state = {
  snapshot: null,
  loading: false,
  asking: false,
  chatHistory: [],
  index: null,
  activeTag: '',
  newMatchAlert: null,
  lastCheckSummary: '',
};

const DEFAULT_CONFIG = {
  subreddits: 'technology,artificial,MachineLearning,Futurology,science',
  keywords: 'ai,llm,agents',
  postsPerSubreddit: 120,
};

const POSTS_MIN = 20;
const POSTS_MAX = 300;
const STORAGE_VERSION = '2';

const el = {
  plannerBrief: document.getElementById('plannerBrief'),
  planBtn: document.getElementById('planBtn'),
  subreddits: document.getElementById('subreddits'),
  keywords: document.getElementById('keywords'),
  postsPerSubreddit: document.getElementById('postsPerSubreddit'),
  refreshBtn: document.getElementById('refreshBtn'),
  clearBtn: document.getElementById('clearBtn'),
  status: document.getElementById('status'),
  kpiStrip: document.getElementById('kpiStrip'),
  feedList: document.getElementById('feedList'),
  chatLog: document.getElementById('chatLog'),
  chatInput: document.getElementById('chatInput'),
  chatBtn: document.getElementById('chatBtn'),
};

function setStatus(text, isError = false) {
  el.status.textContent = text;
  el.status.classList.remove('is-processing');
  el.status.classList.toggle('negative', isError);
  el.status.classList.toggle('positive', !isError);
}

function safeNum(value, digits = 0) {
  const n = Number(value);
  if (Number.isNaN(n)) return '0';
  return n.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toPlainText(text) {
  return String(text || '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#+\s*/gm, '')
    .replace(/^\s*\*\s+/gm, '- ')
    .replace(/\)\s{2,}/g, ') ')
    .trim();
}

function sanitizeCsv(text) {
  return String(text || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .join(',');
}

function normalizeSubredditName(value) {
  let text = String(value || '').trim();
  if (!text) return '';

  text = text.replace(/^https?:\/\/(www\.)?reddit\.com\//i, '');
  text = text.replace(/^\/+|\/+$/g, '');
  text = text.replace(/^r\//i, '');
  text = text.split('/')[0];
  return text.trim();
}

function sanitizeSubreddits(text) {
  const seen = new Set();
  return String(text || '')
    .split(',')
    .map((s) => normalizeSubredditName(s))
    .filter((s) => {
      if (!s) return false;
      const key = s.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join(',');
}

function normalizePostsPerSubreddit(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_CONFIG.postsPerSubreddit;
  return Math.max(POSTS_MIN, Math.min(POSTS_MAX, Math.round(n)));
}

function getCurrentConfig() {
  return {
    subreddits: sanitizeSubreddits(el.subreddits.value),
    keywords: sanitizeCsv(el.keywords.value),
    postsPerSubreddit: normalizePostsPerSubreddit(el.postsPerSubreddit.value),
  };
}

function persistConfig() {
  const cfg = getCurrentConfig();
  localStorage.setItem('mi_subreddits', cfg.subreddits || DEFAULT_CONFIG.subreddits);
  localStorage.setItem('mi_keywords', cfg.keywords || DEFAULT_CONFIG.keywords);
  localStorage.setItem('mi_posts_per_subreddit', String(cfg.postsPerSubreddit));
  localStorage.setItem('mi_storage_version', STORAGE_VERSION);
}

function migrateStorageIfNeeded() {
  const version = localStorage.getItem('mi_storage_version');
  if (version === STORAGE_VERSION) return;

  localStorage.removeItem('mi_subreddits');
  localStorage.removeItem('mi_keywords');
  localStorage.removeItem('mi_posts_per_subreddit');
  localStorage.setItem('mi_storage_version', STORAGE_VERSION);
}

function hydrateConfig() {
  const savedSubs = localStorage.getItem('mi_subreddits');
  const savedKeywords = localStorage.getItem('mi_keywords');
  const savedPosts = localStorage.getItem('mi_posts_per_subreddit');

  el.subreddits.value = sanitizeSubreddits(savedSubs || el.subreddits.value || DEFAULT_CONFIG.subreddits);
  el.keywords.value = sanitizeCsv(savedKeywords || el.keywords.value || DEFAULT_CONFIG.keywords);
  el.postsPerSubreddit.value = String(normalizePostsPerSubreddit(savedPosts));
}

const localDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const localTime = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });

function dateLabel(iso) {
  const date = new Date(String(iso ?? '').replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return 'Time unavailable';
  return `${localDate.format(date)} at ${localTime.format(date)}`;
}


function renderOverview(snap) {
  const sample = snap.sample;
  el.kpiStrip.innerHTML = [
    [snap.kpis.posts, 'Sampled posts'], [snap.kpis.subreddits, 'Communities represented'],
    [snap.topics.length, 'Ranked terms'],
  ].map(([value,label]) => `<div><strong>${safeNum(value)}</strong><span>${label}</span></div>`).join('');
  const scope = snap.mode === 'synthetic demo'
    ? 'Generated examples with preset scores. No Reddit posts were fetched.'
    : 'Reddit search results retained only when the title or body contains a requested term or phrase.';
  document.getElementById('sampleDetails').textContent =
    `${scope} Queried ${snap.query.subreddits.map(value => 'r/' + value).join(', ')} for ${snap.query.keywords.join(', ')}. Request cap ${snap.query.per_community_cap} per community. ` +
    (sample.start ? `Observed from ${dateLabel(sample.start)} to ${dateLabel(sample.end)}. ` : '') +
    'Times are shown in your local time. This search is a sample, so it cannot tell you what all of Reddit thinks.';
}

function renderMomentum(rows) {
  const gain = bestObservedIncrease(rows);
  const node = document.getElementById('momentumSummary');
  if (!gain) {
    node.textContent = 'No increase between consecutive observed buckets. Try a broader search for more coverage.';
    return;
  }

  const { previous, current } = gain;
  const hour = 3600000;
  const unit = current.unit === hour ? 'hour' : current.unit === 24 * hour ? 'day' : 'week';
  const label = bucket => dateLabel(new Date(bucket.start).toISOString());
  node.innerHTML = `<div class="momentum-count"><strong>+${gain.gain}</strong><span>sampled posts between consecutive ${unit}s</span></div>
    <dl class="momentum-periods"><div><dt>${label(previous)}</dt><dd>${previous.posts} posts</dd></div>
    <div><dt>${label(current)}</dt><dd>${current.posts} posts</dd></div></dl>
    <p class="footnote">An increase in this sample is a lead to investigate. Check the posts before treating it as sustained growth.</p>`;
}

function renderTopics(topics) {
  const chart = document.getElementById('radarChart');
  const peak = topics[0]?.posts || 1;
  chart.innerHTML = topics.length ? topics.slice(0, 8).map((topic, index) => `
    <button type="button" class="term-row" data-topic="${index}" aria-pressed="${state.topic === topic.keyword}">
      <span class="term-label">${escapeHtml(topic.keyword)}</span>
      <span class="term-track" aria-hidden="true"><i style="--fill:${100*topic.posts/peak}%"></i></span>
      <span class="term-total">${safeNum(topic.posts)} posts</span>
    </button>`).join('') : '<p>No recurring terms met the sample threshold.</p>';
}

function renderCommunities(rows) {
  document.getElementById('positionChart').innerHTML = rows.length ? `<div class="table-wrap">
    <table><thead><tr><th>Community</th><th>Posts</th><th>Avg. engagement</th><th>Mean sentiment</th></tr></thead><tbody>
    ${rows.map((row,index)=>`<tr><th scope="row"><button type="button" class="text-button" data-community="${index}">r/${escapeHtml(row.subreddit)}</button></th>
      <td>${safeNum(row.posts)}</td><td>${safeNum(row.engagement,1)}</td><td>${safeNum(row.sentiment,2)}</td></tr>`).join('')}
    </tbody></table></div><p class="footnote">Engagement is Reddit score plus comments in live mode. Select a community for recent examples.</p>`
    : '<p>No sampled communities.</p>';
}

function renderPositionMap(rows) {
  const maxEngagement = Math.max(1, ...rows.map(row => row.engagement));
  const minEngagement = Math.min(0, ...rows.map(row => row.engagement));
  const range = maxEngagement - minEngagement;
  document.getElementById('positionMap').innerHTML = rows.length ? `
    <div class="map-y-title">Average engagement per post</div>
    <div class="labeled-map">
      <div class="map-y-ticks" aria-hidden="true"><span>${safeNum(maxEngagement, 1)}</span><span>${safeNum(minEngagement + range / 2, 1)}</span><span>${safeNum(minEngagement, 1)}</span></div>
      <div class="point-field">
        ${rows.map((row, index) => {
          const label = `r/${row.subreddit}, mean sentiment ${safeNum(row.sentiment, 2)}, average engagement ${safeNum(row.engagement, 1)}, ${row.posts} posts`;
          return `<button type="button" data-community="${index}" style="left:${50 + 43 * row.sentiment}%;bottom:${7 + 86 * (row.engagement - minEngagement) / range}%" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${index + 1}</button>`;
        }).join('')}
      </div>
      <div class="map-x-ticks" aria-hidden="true"><span>-1</span><span>0</span><span>+1</span></div>
      <div class="map-x-title">Mean sentiment score</div>
    </div>
    <ul class="map-key">${rows.map((row, index) => `<li><button type="button" data-community="${index}"><b>${index + 1}</b> r/${escapeHtml(row.subreddit)}</button></li>`).join('')}</ul>` : '<p>No communities to plot.</p>';
}

function pulseBuckets(rows) {
  if (!rows.length) return [];
  const hours = rows.map(row => [Date.parse(row.hour.replace(' ', 'T')), row]);
  const hour = 3600000;
  const span = hours.at(-1)[0] - hours[0][0];
  const unit = span <= 48 * hour ? hour : span <= 60 * 24 * hour ? 24 * hour : 7 * 24 * hour;
  const grouped = new Map();
  for (const [time, row] of hours) {
    const start = Math.floor(time / unit) * unit;
    const bucket = grouped.get(start) || { start, unit, posts: 0, scoreSum: 0 };
    bucket.posts += row.posts;
    bucket.scoreSum += row.posts * row.sentiment;
    grouped.set(start, bucket);
  }
  return [...grouped.values()].map(bucket => ({ ...bucket, sentiment: bucket.scoreSum / bucket.posts }));
}

const checkAlerts = document.getElementById('checkAlerts');
const autoRefresh = document.getElementById('autoRefresh');
const alertStatus = document.getElementById('alertStatus');

function renderAlerts(snap) {
  const live = snap.mode === 'live Reddit';
  const source = live ? 'Reddit checked' : 'Demo signals generated';
  alertStatus.classList.remove('is-processing');
  const watch = autoRefresh.checked
    ? 'Automatic checks are on.'
    : 'Automatic checks are off.';
  alertStatus.textContent = `${source} ${dateLabel(snap.generated_at)}. ${live ? watch : 'Open live mode to watch Reddit.'} ${state.lastCheckSummary}`.trim();
  const items = [...snap.alerts];
  if (live && state.newMatchAlert) items.push(state.newMatchAlert);
  items.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  document.getElementById('alertList').innerHTML = items.length ? items.map(alert =>
    `<li><strong>${escapeHtml(alert.type)}</strong><span>${escapeHtml(alert.detail)}</span><time>${dateLabel(alert.timestamp)}</time></li>`
  ).join('') : '<li>No alerts or opportunity leads in this search yet.</li>';
}

function trackNewMatches(snapshot, posts, background) {
  if (!background) {
    state.newMatchAlert = null;
    state.lastCheckSummary = '';
    return;
  }
  if (snapshot.mode !== 'live Reddit' || !state.snapshot) return;
  const previousIds = new Set(state.index.sources.map(source => source.id));
  const checkedAt = Date.parse(state.snapshot.generated_at);
  const newPosts = posts.filter(post => !previousIds.has(post.post_id) && Date.parse(post.created_utc) > checkedAt);
  state.lastCheckSummary = newPosts.length ? '' : 'No new matching posts found on this check.';
  if (!newPosts.length) return;
  const count = newPosts.length;
  state.newMatchAlert = {
    type: 'New matching posts',
    timestamp: snapshot.generated_at,
    detail: `${count} ${count === 1 ? 'post has' : 'posts have'} matched this search since ${dateLabel(state.snapshot.generated_at)}.`,
  };
}

function renderSentiment(counts) {
  const bands = [['negative', 'Negative'], ['mixed', 'Middle'], ['positive', 'Positive']];
  const total = bands.reduce((sum, [key]) => sum + counts[key], 0);
  document.getElementById('sentimentChart').innerHTML = total ? `
    <div class="sentiment-bar" aria-hidden="true">${bands.map(([key]) => `<i class="band-${key}" style="--fill:${100 * counts[key] / total}%"></i>`).join('')}</div>
    <ul class="sentiment-key">${bands.map(([key, label]) => `<li><span><i class="band-${key}"></i>${label}</span><strong>${safeNum(100 * counts[key] / total, 1)}%</strong><small>${counts[key]} posts</small></li>`).join('')}</ul>
    <details class="table-disclosure"><summary>How scores are grouped</summary><p>Negative is below -0.25. Middle is -0.25 to +0.25. Positive is above +0.25. Scores are automated estimates and may miss sarcasm or context.</p></details>`
    : '<p>No sentiment scores in this sample.</p>';
}

const communitySelect = document.getElementById('evidenceCommunity');
const clearTopic = document.getElementById('clearTopic');

function buildBusaIndex(posts) {
  const sources = posts.map(post => ({
    id: post.post_id,
    title: post.title,
    importedText: post.index_text,
    post,
  }));
  const tagsByPost = notebookTags(sources);
  const counts = new Map();
  for (const tags of tagsByPost.values()) {
    for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const ranked = [...counts].map(([tag, assigned]) => ({ tag, assigned }))
    .sort((a, b) => b.assigned - a.assigned || a.tag.localeCompare(b.tag));
  return { sources, tagsByPost, ranked };
}

function renderBusaIndex() {
  const node = document.getElementById('indexTags');
  if (!state.index?.ranked.length) {
    node.textContent = state.snapshot.mode === 'synthetic demo'
      ? 'Run a live Reddit search to index source text.'
      : 'No tags were found in this sample.';
    return;
  }
  node.innerHTML = state.index.ranked.slice(0, 20).map(({ tag, assigned }) =>
    `<button type="button" data-busa-tag="${escapeHtml(tag)}" aria-pressed="${state.activeTag === tag}">${escapeHtml(tag)} <small>${assigned}</small></button>`
  ).join('');
}

function renderEvidence() {
  const snap = state.snapshot;
  const topic = snap.topics.find(item => item.keyword === state.topic);
  const community = communitySelect.value;
  const demo = snap.mode === 'synthetic demo';
  let group = community
    ? (topic?.community_evidence ?? snap.community_evidence)[community]
    : topic ?? { evidence: snap.posts_feed, posts: snap.kpis.posts };
  const tag = state.activeTag;
  if (tag && state.index) {
    const hits = state.index.sources
      .filter(source => !community || source.post.subreddit === community)
      .map(source => ({ post: source.post, hit: tagConcordance(source, tag) }))
      .filter(row => row.hit.count);
    group = {
      posts: hits.length,
      evidence: hits.slice(0, 40).map(({ post, hit }) => ({ ...post, context: hit.context[0] })),
    };
  }
  const list = group?.evidence ?? [];
  const matches = group?.posts ?? 0;
  document.getElementById('evidenceHeading').textContent = demo ? 'Preview demo examples' : 'Read the evidence';
  document.getElementById('evidenceSource').textContent = demo
    ? 'These examples are generated from your search terms to preview the interface. Connect live Reddit data to read real posts.'
    : 'Each post matched at least one search term in its title or body. Open the original to read it in context.';
  const location = community ? ` in r/${community}` : '';
  const filter = tag ? ` containing the tag ?${tag}?` : topic ? ` for ?${topic.keyword}?` : '';
  document.getElementById('evidenceScope').textContent =
    `Showing ${list.length} of ${matches} matching ${demo ? 'demo examples' : 'posts'}${filter}${location}.`;
  clearTopic.hidden = !topic && !tag;
  document.getElementById('forecastTag').hidden = !tag;
  el.feedList.innerHTML = list.length ? list.map(post => {
    const title = escapeHtml(post.title || 'Untitled post');
    const href = /^https:\/\/www\.reddit\.com\/r\//.test(post.reddit_permalink || '') ? escapeHtml(post.reddit_permalink) : '';
    const tags = state.index?.tagsByPost.get(post.post_id) ?? [];
    return `<article class="post"><div class="post-meta">${demo ? 'Demo ? ' : ''}<strong>r/${escapeHtml(post.subreddit)}</strong> ? ${dateLabel(post.created_utc)}</div>
      <h3>${href ? `<a href="${href}" target="_blank" rel="noopener noreferrer">${title}</a>` : title}</h3>
      ${post.context ? `<blockquote class="tag-context">${escapeHtml(post.context)}</blockquote>` : ''}
      ${tags.length ? `<div class="tag-list post-tags">${tags.map(value => `<button type="button" data-busa-tag="${escapeHtml(value)}" aria-pressed="${tag === value}">${escapeHtml(value)}</button>`).join('')}</div>` : ''}
      <p>Search match: ${escapeHtml(post.matched_terms.join(', '))}</p>
      <p>Engagement ${safeNum(post.engagement)} ? Sentiment score ${safeNum(post.sentiment,2)}</p></article>`;
  }).join('') : '<p>No matches for this selection.</p>';
}

function selectEvidence(topic = '', community = '') {
  state.topic = topic;
  state.activeTag = '';
  renderBusaIndex();
  communitySelect.value = community;
  renderTopics(state.snapshot.topics);
  renderEvidence();
  document.getElementById('evidence').scrollIntoView({block:'start'});
}

document.getElementById('radarChart').addEventListener('click', event => {
  const button = event.target.closest('[data-topic]');
  if (button) selectEvidence(state.snapshot.topics[Number(button.dataset.topic)].keyword);
});
document.getElementById('communities').addEventListener('click', event => {
  const button = event.target.closest('[data-community]');
  if (button) selectEvidence('', state.snapshot.subreddit_summary[Number(button.dataset.community)].subreddit);
});
function selectBusaTag(event) {
  const button = event.target.closest('[data-busa-tag]');
  if (!button) return;
  state.activeTag = state.activeTag === button.dataset.busaTag ? '' : button.dataset.busaTag;
  if (state.activeTag) document.getElementById('trendsTerm').value = state.activeTag;
  state.topic = '';
  renderTopics(state.snapshot.topics);
  renderBusaIndex();
  renderEvidence();
  if (state.activeTag) document.getElementById('evidence').scrollIntoView({block:'start'});
}

document.getElementById('indexTags').addEventListener('click', selectBusaTag);
el.feedList.addEventListener('click', selectBusaTag);
communitySelect.addEventListener('change', renderEvidence);
clearTopic.addEventListener('click', () => selectEvidence('', communitySelect.value));

const plannerStatus = document.getElementById('plannerStatus');
const searchHelper = document.getElementById('searchHelper');

function setPlannerStatus(message, { pending = false, error = false } = {}) {
  plannerStatus.textContent = message;
  plannerStatus.classList.toggle('is-processing', pending);
  plannerStatus.classList.toggle('negative', error);
}

async function recommendConfig() {
  const brief = el.plannerBrief.value.trim();
  if (brief.length < 3) {
    setPlannerStatus('Enter a research goal (at least 3 characters).', { error: true });
    return;
  }

  el.planBtn.disabled = true;
  setPlannerStatus('Finding communities and terms...', { pending: true });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 135000);

  try {
    const res = await fetch('/api/recommend-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        brief,
        current_subreddits: el.subreddits.value,
        current_keywords: el.keywords.value,
      }),
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(typeof err.detail === 'string' ? err.detail : `Planner failed with ${res.status}`);
    }

    const data = await res.json();
    const communities = sanitizeSubreddits((data.subreddits || []).join(','));
    const terms = sanitizeCsv((data.keywords || []).join(','));
    const before = getCurrentConfig();
    const changed = communities !== before.subreddits || terms !== before.keywords;
    if (data.model === 'fallback' && !changed) {
      setPlannerStatus('The model did not return usable suggestions. Try a shorter goal or enter terms yourself.', { error: true });
      return;
    }
    el.subreddits.value = communities || el.subreddits.value;
    el.keywords.value = terms || el.keywords.value;
    persistConfig();
    if (!changed) {
      setPlannerStatus('The suggestions match the current fields. Add detail to your goal to get different terms.');
      return;
    }
    searchHelper.open = false;
    setPlannerStatus('');
    const source = data.model === 'fallback' ? 'Rule-based suggestions added.' : 'AI suggestions added.';
    setStatus(`${source} Review the fields, then select Run search.`);
    el.keywords.focus();
  } catch (err) {
    const message = err.name === 'AbortError'
      ? 'AI suggestions timed out. You can try again or enter terms yourself.'
      : err.message || 'Planner request failed';
    setPlannerStatus(message, { error: true });
  } finally {
    clearTimeout(timeout);
    el.planBtn.disabled = false;
  }
}

function appendMessage(role, text) {
  const div = document.createElement('div');
  div.className = `msg ${role}`;
  div.textContent = text;
  el.chatLog.appendChild(div);
  el.chatLog.scrollTop = el.chatLog.scrollHeight;
}

async function loadSnapshot(background = false) {
  if (state.loading) return;

  state.loading = true;
  el.refreshBtn.disabled = true;
  checkAlerts.disabled = true;
  if (background) {
    alertStatus.textContent = 'Checking Reddit for new matches?';
    alertStatus.classList.add('is-processing');
  }
  setStatus('Collecting and checking posts...');
  el.status.classList.add('is-processing');

  const cfg = background ? state.activeConfig : getCurrentConfig();
  const payload = {
    subreddits: cfg.subreddits,
    keywords: cfg.keywords,
    posts_per_subreddit: cfg.postsPerSubreddit,
  };

  if (!payload.subreddits || !payload.keywords) {
    setStatus('Please provide at least one subreddit and one keyword.', true);
    state.loading = false;
    el.refreshBtn.disabled = false;
    checkAlerts.disabled = !state.activeConfig;
    return;
  }

  if (!background) {
    el.subreddits.value = payload.subreddits;
    el.keywords.value = payload.keywords;
    el.postsPerSubreddit.value = String(payload.posts_per_subreddit);
    persistConfig();
  }

  try {
    const res = await fetch('/api/snapshot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `Snapshot failed with ${res.status}`);
    }

    const snap = await res.json();
    if (!background) {
      state.chatHistory = [];
      el.chatLog.replaceChildren();
    }
    const { index_sources: indexSources, ...summary } = snap;
    trackNewMatches(snap, indexSources ?? [], background);
    state.index = buildBusaIndex(indexSources ?? []);
    if (!background || !state.index.ranked.some(row => row.tag === state.activeTag)) state.activeTag = '';
    state.snapshot = summary;
    renderBusaIndex();
    state.activeConfig = cfg;
    autoRefresh.disabled = snap.mode !== 'live Reddit';
    autoRefresh.checked = !autoRefresh.disabled && localStorage.getItem('mi_auto_refresh') !== 'off';
    document.querySelectorAll('[data-chart]').forEach(button => {
      button.disabled = false;
      button.nextElementSibling.hidden = true;
      button.nextElementSibling.textContent = '';
      button.nextElementSibling.classList.remove('is-processing');
    });

    if (!background || !snap.topics.some(topic => topic.keyword === state.topic)) state.topic = '';
    const selectedCommunity = background ? communitySelect.value : '';
    renderOverview(snap);
    renderMomentum(snap.hourly);
    document.getElementById('topicDescription').textContent = snap.mode === 'synthetic demo'
      ? 'Your query terms in the generated examples. Select a term to preview the matching rows.'
      : 'Ranked by number of sampled posts. Select a term to read matches.';
    renderTopics(snap.topics);
    renderCommunities(snap.subreddit_summary);
    renderSentiment(snap.sample.sentiment);
    renderPositionMap(snap.subreddit_summary);
    renderAlerts(snap);
    communitySelect.replaceChildren(new Option('All communities', ''), ...snap.subreddit_summary.map(row => new Option('r/' + row.subreddit, row.subreddit)));
    if ([...communitySelect.options].some(option => option.value === selectedCommunity)) communitySelect.value = selectedCommunity;
    renderEvidence();
    document.getElementById("data-mode").textContent = snap.mode;

    setStatus(`Updated ${dateLabel(snap.generated_at)}`);
  } catch (err) {
    setStatus(err.message || 'Failed to load data', true);
    if (background) {
      alertStatus.classList.remove('is-processing');
      alertStatus.textContent = `Check failed. Showing alerts from ${dateLabel(state.snapshot?.generated_at)}.`;
    }
  } finally {
    state.loading = false;
    el.refreshBtn.disabled = false;
    checkAlerts.disabled = state.snapshot?.mode !== 'live Reddit';
  }
}

async function requestAssistant(path, payload) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    cache: 'no-store',
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.detail || `Request failed with ${response.status}`);
  return result;
}

async function explainChart(button) {
  const snapshot = state.snapshot;
  if (!snapshot) return;

  const output = button.nextElementSibling;
  button.disabled = true;
  output.hidden = false;
  output.textContent = 'Reading this chart?';
  output.classList.add('is-processing');
  try {
    const result = await requestAssistant('/api/chart-analysis', { chart: button.dataset.chart, snapshot });
    if (state.snapshot !== snapshot) return;
    const source = result.model === 'fallback' ? 'Sample summary (rules-based)' : result.model;
    output.textContent = `${toPlainText(result.analysis)}

${source}`;
  } catch (error) {
    if (state.snapshot === snapshot) output.textContent = error.message;
  } finally {
    if (state.snapshot === snapshot) {
      button.disabled = false;
      output.classList.remove('is-processing');
    }
  }
}

function copilotEvidence(question, history) {
  const ignored = new Set('about based been does from have here latest months posts sample show some step than that their them then these this three what when where which with would your'.split(' '));
  const words = text => new Set((text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter(word => !ignored.has(word)));
  const terms = words(question);
  const prior = words(history.at(-1)?.question ?? '');
  const overlap = (text, query) => [...words(text)].filter(word => query.has(word)).length;
  const community = communitySelect.value;
  const tag = state.activeTag;
  const documents = state.index?.sources ?? [];
  return documents.map(source => {
    const passages = (source.importedText ?? '').split(/\n+|(?<=[.!?])\s+/)
      .flatMap(part => part.match(/.{1,300}(?:\s|$)|.{1,300}/g) ?? []).filter(part => part.trim());
    let excerpt = '';
    let best = -1;
    for (const passage of passages) {
      const score = 2 * overlap(passage, terms) + overlap(passage, prior);
      if (score > best) {
        best = score;
        excerpt = passage.trim();
      }
    }
    const score = 4 * overlap(source.title, terms) + overlap(source.title, prior) + Math.max(best, 0)
      + (community && source.post.subreddit === community ? 4 : 0)
      + (tag && tagConcordance(source, tag).count ? 4 : 0);
    return { score, title: source.title.slice(0, 300), community: source.post.subreddit.slice(0, 32),
      excerpt: excerpt.slice(0, 360), permalink: source.post.reddit_permalink ?? '' };
  }).sort((a, b) => b.score - a.score).slice(0, 6).map(({ score, ...post }) => post);
}

function renderCopilotAnswer(result, sample) {
  const message = document.createElement('div');
  message.className = 'msg bot';
  const answer = document.createElement('p');
  answer.textContent = toPlainText(result.answer);
  message.append(answer);
  const details = [
    ['What to do', result.advice],
    ['Why', result.reason],
    ['How I checked', result.method],
  ];
  for (const [heading, text] of details) {
    if (!text) continue;
    const row = document.createElement('p');
    const label = document.createElement('strong');
    label.textContent = heading;
    row.append(label, toPlainText(text));
    message.append(row);
  }
  if (result.sources?.length) {
    const list = document.createElement('ul');
    for (const source of result.sources) {
      const item = document.createElement('li');
      const safeLink = /^https:\/\/www\.reddit\.com\/r\/[a-z0-9_]+\/comments\/[a-z0-9]+\/?$/i.test(source.permalink);
      const link = document.createElement(safeLink ? 'a' : 'span');
      link.textContent = `r/${source.community} ? ${source.title}`;
      if (safeLink) {
        link.href = source.permalink;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      item.append(link);
      if (source.excerpt) {
        const excerpt = document.createElement('blockquote');
        excerpt.className = 'tag-context';
        excerpt.textContent = source.excerpt;
        item.append(excerpt);
      }
      list.append(item);
    }
    message.append(list);
  }
  const footer = document.createElement('small');
  footer.textContent = `${result.model} | Sample collected ${sample}`;
  message.append(footer);
  el.chatLog.append(message);
}

const trendForm = document.getElementById('trendsForm');
const trendTerm = document.getElementById('trendsTerm');
const trendButton = document.getElementById('trendsBtn');
const trendStatus = document.getElementById('trendsStatus');
const trendResult = document.getElementById('trendsResult');
const trendDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const weekLabel = date => trendDate.format(new Date(`${date}T00:00:00Z`));

const axisDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function trendAxisLabels(history, forecast) {
  const series = [...history, ...forecast];
  const last = series.length - 1;
  return Array.from({ length: 7 }, (_, index) => {
    const point = Math.round(index * last / 6);
    const date = series[point].date;
    return `<time datetime="${escapeHtml(date)}" style="--position:${100 * point / last}%" class="axis-tick tick-${index}">${axisDate.format(new Date(`${date}T00:00:00Z`))}</time>`;
  }).join('');
}

const aiForm = document.getElementById('aiConnection');
const redditForm = document.getElementById('redditConnection');
const aiProvider = document.getElementById('aiProvider');
const aiKey = document.getElementById('aiKey');
const aiModel = document.getElementById('aiModel');
const aiModels = document.getElementById('aiModelList');
const aiMessage = document.getElementById('aiConnectionMessage');
const redditMessage = document.getElementById('redditConnectionMessage');

function showConnections(status) {
  aiProvider.value = status.ai.provider;
  aiModel.value = status.ai.provider === 'local' ? '' : status.ai.model;
  document.getElementById('cloudFields').hidden = status.ai.provider === 'local';
  document.getElementById('testAI').hidden = status.ai.provider === 'local';
  document.getElementById('aiConnectionStatus').textContent = `Active model: ${status.ai.model}`;
  el.chatBtn.textContent = status.ai.provider === 'local' ? 'Ask Qwen' : 'Ask AI';
  document.getElementById('redditConnectionStatus').textContent = {
    personal: 'Using your Reddit app credentials.',
    server: 'Using the Reddit connection configured on this server.',
    demo: 'Demo mode. Connect Reddit to use live posts.',
  }[status.reddit];
  document.getElementById('disconnectReddit').hidden = status.reddit !== 'personal';
}

async function connectionRequest(path = '', method = 'GET', payload) {
  const response = await fetch('/api/connections' + path, {
    method, cache: 'no-store',
    headers: payload ? { 'Content-Type': 'application/json' } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.detail || 'The connection request failed.');
  return result;
}

let checkingConnection = false;
async function connectionAction(message, text, action) {
  if (checkingConnection) return;
  checkingConnection = true;
  const controls = [...aiForm.elements, ...redditForm.elements].filter(el => !el.disabled);
  controls.forEach(el => { el.disabled = true; });
  message.textContent = text;
  message.classList.add('is-processing');
  try {
    message.textContent = await action();
  } catch (error) {
    message.textContent = error.message;
  } finally {
    controls.forEach(el => { el.disabled = false; });
    message.classList.remove('is-processing');
    checkingConnection = false;
  }
}

aiProvider.addEventListener('change', () => {
  aiKey.value = '';
  aiModel.value = '';
  aiModels.replaceChildren();
  document.getElementById('cloudFields').hidden = aiProvider.value === 'local';
});
document.getElementById('findModels').addEventListener('click', () => {
  if (!aiKey.value.trim()) {
    aiMessage.textContent = 'Enter an API key first.';
    return;
  }
  connectionAction(aiMessage, 'Finding models?', async () => {
    const { models } = await connectionRequest('/models', 'POST', { provider: aiProvider.value, key: aiKey.value });
    aiModels.replaceChildren(...models.map(model => new Option(model, model)));
    return models.length ? 'Click Model ID to choose from the available models.' : 'No chat models were listed. You can enter a model ID directly.';
  });
});
aiForm.addEventListener('submit', event => {
  event.preventDefault();
  if (aiProvider.value !== 'local' && !aiKey.value.trim()) {
    aiMessage.textContent = 'Enter an API key to save a cloud provider.';
    return;
  }
  connectionAction(aiMessage, 'Saving settings?', async () => {
    const status = aiProvider.value === 'local'
      ? await connectionRequest('/ai', 'DELETE')
      : await connectionRequest('/ai', 'PUT', { provider: aiProvider.value, key: aiKey.value, model: aiModel.value });
    aiKey.value = '';
    showConnections(status);
    return status.ai.provider === 'local' ? 'Local Qwen selected.' : 'Model saved. Use Test saved model to verify the connection.';
  });
});
document.getElementById('testAI').addEventListener('click', () => {
  connectionAction(aiMessage, 'Testing the saved model?', async () => {
    const { model } = await connectionRequest('/test-ai', 'POST');
    return `${model} answered successfully.`;
  });
});
redditForm.addEventListener('submit', event => {
  event.preventDefault();
  const id = document.getElementById('redditId');
  const secret = document.getElementById('redditSecret');
  connectionAction(redditMessage, 'Verifying Reddit access?', async () => {
    const status = await connectionRequest('/reddit', 'PUT', {
      client_id: id.value, client_secret: secret.value, user_agent: document.getElementById('redditAgent').value,
    });
    id.value = '';
    secret.value = '';
    showConnections(status);
    return 'Reddit verified. Run a search to use this connection.';
  });
});
document.getElementById('disconnectReddit').addEventListener('click', () => {
  connectionAction(redditMessage, 'Disconnecting?', async () => {
    showConnections(await connectionRequest('/reddit', 'DELETE'));
    return 'Personal Reddit connection removed. Run a new search to refresh the dashboard.';
  });
});
connectionRequest().then(showConnections).catch(error => { aiMessage.textContent = error.message; });

function drawTrends(chart, history, forecast) {
  const series = [...history, ...forecast];
  const ctx = chart.getContext('2d');
  const pad = 6;
  const width = chart.width - 2 * pad;
  const height = chart.height - 2 * pad;
  const x = index => pad + width * index / (series.length - 1);
  const y = value => pad + height * (1 - value / 100);
  ctx.strokeStyle = '#d7e1e1';
  ctx.lineWidth = 1;
  for (const value of [0, 25, 50, 75, 100]) {
    ctx.beginPath();
    ctx.moveTo(pad, y(value));
    ctx.lineTo(chart.width - pad, y(value));
    ctx.stroke();
  }
  function line(start, end, color, dash) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.setLineDash(dash);
    ctx.moveTo(x(start), y(series[start].value));
    for (let i = start + 1; i <= end; i++) ctx.lineTo(x(i), y(series[i].value));
    ctx.stroke();
  }
  line(0, history.length - 1, '#15584f', []);
  line(history.length - 1, series.length - 1, '#985222', [7, 5]);

}

function renderTrends(result, region) {
  const history = result.history.slice(-52);
  const future = result.forecast;
  const average = rows => rows.reduce((total, row) => total + row.value, 0) / rows.length;
  const recent = average(history.slice(-4));
  const predicted = average(future.slice(0, 4));
  const recentValues = history.slice(-4).map(row => row.value);
  const low = Math.min(...recentValues), high = Math.max(...recentValues);
  const change = predicted - recent;
  const visibleChange = Math.abs(change) >= 1;
  const direction = !visibleChange ? 'about the same' : change > 0 ? 'higher' : 'lower';
  const material = visibleChange && Math.abs(change) > result.model_error;
  const useModel = result.beats_flat && material;
  const advice = useModel
    ? (change > 0
      ? 'Try a small, reversible campaign or content test first. Scale up only if your own results improve.'
      : 'Keep any increase in spending or stock small until you see whether interest actually falls.')
    : 'There is no clear signal to raise or lower your plans. If you need to act now, run a small test and use its results before committing more.';
  const why = !result.beats_flat
    ? 'NeuralProphet did not beat the simple comparison in the test, so the projected direction is unreliable.'
    : material
      ? 'NeuralProphet did better than a flat forecast on this test, and the projected change is larger than its average error. One test is still limited evidence.'
      : 'The projected change is smaller than or close to the model?s recent misses, so the direction is uncertain.';
  trendResult.innerHTML = `
    <h3>${escapeHtml(result.term)} in ${escapeHtml(region)} | ${future.length}-week forecast</h3>
    <div class="forecast-guidance">
      <strong>What to do</strong><p>${advice}</p>
      <strong>What the model sees</strong><p>The next four weeks average ${safeNum(predicted, 1)}, ${direction === 'about the same' ? 'about the same as' : direction + ' than'} the average of ${safeNum(recent, 1)} in the last four weeks.</p>
      <strong>Why</strong><p>${why}</p>
    </div>
    <p><strong>What actually happened</strong><br>Search interest ranged from ${safeNum(low, 1)} to ${safeNum(high, 1)} over the last four complete weeks.</p>
    <p class="trend-legend"><span>Solid: past interest</span><span>Dashed: NeuralProphet${useModel ? '' : ' (weak signal)'}</span></p>
    <div class="trend-chart"><div aria-hidden="true"><span>100</span><span>50</span><span>0</span></div>
      <canvas width="900" height="210" role="img" aria-label="Google search interest, last 52 weeks and ${future.length} forecast weeks"></canvas>
    </div>
    <div class="trend-dates" aria-label="Dates along the chart">${trendAxisLabels(history, future)}</div>
    <p>Google scores interest from 0 to 100 for this term and region, relative to its busiest week in the five-year window. It measures search interest; it does not give search counts, sales or revenue.</p>
    ${future.length > 8 ? '<p>Use the later weeks for planning scenarios. Check again as new Google Trends readings come in.</p>' : ''}
    <details class="table-disclosure"><summary>How we checked the forecast</summary>
    <p>We hid the last ${result.test_weeks} known weeks and checked how close each forecast came. NeuralProphet missed by ${safeNum(result.model_error, 1)} points on average. A basic comparison that repeated the previous week?s score missed by ${safeNum(result.flat_error, 1)} points.</p></details>
    <details class="table-disclosure"><summary>View weekly numbers</summary><div class="table-wrap"><table><thead><tr><th>Week starting</th><th>Interest</th><th>Source</th></tr></thead><tbody>
    ${[...history, ...future].map((row, i) => `<tr><td>${weekLabel(row.date)}</td><td>${safeNum(row.value, 1)}</td><td>${i < history.length ? 'Google Trends' : 'NeuralProphet'}</td></tr>`).join('')}
    </tbody></table></div></details>`;
  drawTrends(trendResult.querySelector('canvas'), history, future);
}

document.getElementById('forecastTag').addEventListener('click', () => {
  trendTerm.value = state.activeTag;
  trendTerm.focus();
});
trendForm.addEventListener('submit', async event => {
  event.preventDefault();
  const term = trendTerm.value.trim();
  if (term.length < 2 || trendButton.disabled) return;
  const region = document.getElementById('trendsRegion');
  const regionName = region.selectedOptions[0].textContent;
  trendButton.disabled = true;
  trendResult.replaceChildren();
  trendStatus.classList.add('is-processing');
  trendStatus.textContent = 'Getting Google Trends data and training the forecast?';
  try {
    const weeks = Number(document.getElementById('trendsWeeks').value);
    const result = await requestAssistant('/api/trends-forecast', { term, region: region.value, weeks });
    renderTrends(result, regionName);
    trendStatus.textContent = '';
  } catch (error) {
    trendStatus.textContent = error.message;
  } finally {
    trendStatus.classList.remove('is-processing');
    trendButton.disabled = false;
  }
});

async function askCopilot(label) {
  const question = el.chatInput.value.trim();
  if (!question || state.asking) return;
  if (!state.snapshot) {
    appendMessage('bot', 'Run a search before asking about the sample.');
    return;
  }

  state.asking = true;
  el.chatBtn.disabled = true;
  el.clearBtn.disabled = true;
  const progress = document.getElementById('chatProgress');
  progress.hidden = false;
  progress.textContent = 'Reading the sample and writing your answer?';
  const snapshot = state.snapshot;
  const history = state.chatHistory;
  appendMessage('user', label || question);
  el.chatInput.value = '';

  try {
    const { kpis, topics, subreddit_summary, sample: sampleStats, mode, hourly, query, alerts } = snapshot;
    const metrics = { kpis, topics: topics.map(({keyword, posts}) => ({keyword, posts})),
      subreddit_summary, sample: sampleStats, mode, hourly, query, alerts };
    const evidence = copilotEvidence(question, history);
    const data = await requestAssistant('/api/chat', { question, snapshot: metrics, evidence, history: history.slice(-2) });
    if (state.chatHistory !== history) return;
    const sample = dateLabel(snapshot.generated_at);
    if (!data.truncated) {
      history.push({ question, answer: data.answer });
      if (history.length > 2) history.shift();
    }
    renderCopilotAnswer(data, sample);
  } catch (error) {
    if (state.chatHistory !== history) return;
    appendMessage('bot', `Assistant error: ${error.message}`);
    if (!el.chatInput.value) el.chatInput.value = question;
  } finally {
    state.asking = false;
    el.chatBtn.disabled = false;
    el.clearBtn.disabled = false;
    progress.textContent = '';
    progress.hidden = true;
  }
}

document.getElementById('searchForm').addEventListener('submit', event => {
  event.preventDefault();
  loadSnapshot();
});
document.querySelector('.workspace-nav a[href="#connections"]').addEventListener('click', () => {
  document.getElementById('connections').open = true;
});
checkAlerts.addEventListener('click', () => loadSnapshot(true));
autoRefresh.addEventListener('change', () => {
  localStorage.setItem('mi_auto_refresh', autoRefresh.checked ? 'on' : 'off');
  if (state.snapshot) renderAlerts(state.snapshot);
});
setInterval(() => {
  if (autoRefresh.checked && !document.hidden && state.activeConfig && !state.asking && !el.planBtn.disabled && !document.querySelector('[data-chart]:disabled')) {
    loadSnapshot(true);
  }
}, 120000);
el.planBtn.addEventListener('click', recommendConfig);
el.subreddits.addEventListener('input', persistConfig);
el.keywords.addEventListener('input', persistConfig);
el.postsPerSubreddit.addEventListener('input', persistConfig);
el.clearBtn.addEventListener('click', () => {
  el.chatLog.replaceChildren();
  state.chatHistory = [];
  el.chatInput.focus();
});
document.getElementById('chatForm').addEventListener('submit', event => {
  event.preventDefault();
  askCopilot();
});
function bestObservedIncrease(rows) {
  const buckets = pulseBuckets(rows);
  let biggestGain;
  for (let index = 1; index < buckets.length; index++) {
    const previous = buckets[index - 1], current = buckets[index];
    const gain = current.posts - previous.posts;
    if (current.start - previous.start === current.unit && gain > (biggestGain?.gain ?? 0)) {
      biggestGain = { previous, current, gain };
    }
  }
  return biggestGain;
}

function copilotBrief(name, snap) {
  const opportunities = snap.keyword_radar.slice(0, 3)
    .map(row => `${row.keyword} (score ${safeNum(row.opportunity_score, 2)}, ${row.mentions} matched posts)`).join('; ');
  const alerts = snap.alerts.map(alert => `${alert.type}: ${alert.detail}`).join('; ');
  const biggestGain = bestObservedIncrease(snap.hourly);
  const momentum = biggestGain
    ? `${biggestGain.previous.posts} to ${biggestGain.current.posts} posts in consecutive buckets, second starting ${dateLabel(new Date(biggestGain.current.start).toISOString())}`
    : 'no increase between consecutive observed buckets';
  const briefs = {
    opportunities: `Explain the top opportunities and give one way to verify them. Existing heuristic rankings: ${opportunities || 'none'}. Scores combine post count, sentiment and engagement. Treat these as leads.`,
    momentum: `Explain the strongest observed increase in post counts: ${momentum}. Say what to check before calling it sustained growth.`,
    action: `Give a three-step research action plan. Use these ranked leads: ${opportunities || 'none'}. Activity signal: ${momentum}. Include a step to read source posts.`,
    risks: `Separate detected alerts from interpretation risks. Current alerts: ${alerts || 'none'}. Flag sample coverage and limitations of automated sentiment. Do not invent alerts.`,
  };
  return briefs[name];
}

document.getElementById('assistantPrompts').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || state.asking) return;
  if (button.dataset.brief) {
    if (!state.snapshot) {
      appendMessage('bot', 'Run a search before asking about the sample.');
      return;
    }
    el.chatInput.value = copilotBrief(button.dataset.brief, state.snapshot);
    askCopilot(button.textContent.trim());
  } else if (button.dataset.question) {
    el.chatInput.value = button.dataset.question;
    el.chatInput.focus();
  }
});
document.querySelectorAll('[data-chart]').forEach(button => {
  button.addEventListener('click', () => explainChart(button));
});

migrateStorageIfNeeded();
hydrateConfig();
loadSnapshot();
