// =============================================================================
// halftime/logic.js — NBA halftime scanner rules, ported from PropEdge
// halftime_nba.py v1.15. Pure functions only (no page, no network) so the same
// games can be checked against the Python version.
//
// KEEP IN SYNC with halftime_nba.py: thresholds, STATS, Fair and Bet (MIN_FIT,
// STAT_FIT, stat_rows, over_pct, best_bet), other_lined, choose_plays / player_rank, half_phase, and the
// line log (LOG_COLS / log_rows): grade_halftime_nba.py reads both devices' files.
// =============================================================================

const HT = (() => {
  const VERSION = '1.15';            // saved with every logged line
  const RULES = {
    margin: 10,        // close game = halftime margin <= this
    hotPct: 55,        // stands out = 1H stat >= this % of full-game projection
    coldPct: 35,       // cold start = 1H stat <= this % of projection
  };
  const NEAR_HALF_SECONDS = 180;   // 2nd quarter with this little left is scanned like halftime (v1.9)
  const FOUL_FLAG = 3;
  const MIN_SS_MINUTES = 12;
  const MAX_STATS_SHOWN = 2;
  const COLD_MIN_SS_MINUTES = 24;
  const COLD_MIN_1H_SHARE = 0.35;
  const COLD_MIN_PROJ = { 'Points': 12, 'Rebounds': 6, 'Assists': 4, 'Pts+Rebs': 18,
    'Pts+Asts': 18, 'Rebs+Asts': 9, 'Pts+Rebs+Asts': 22 };

  // Stat label → [box score keys, SaberSim columns, min 1H value to show]
  const STATS = {
    'Points':        [['PTS'],               ['PTS'],              8],
    'Rebounds':      [['REB'],               ['RB'],               5],
    'Assists':       [['AST'],               ['AST'],              4],
    'Threes':        [['FG3M'],              ['3PT'],              3],
    'Pts+Rebs':      [['PTS', 'REB'],        ['PTS', 'RB'],        12],
    'Pts+Asts':      [['PTS', 'AST'],        ['PTS', 'AST'],       12],
    'Rebs+Asts':     [['REB', 'AST'],        ['RB', 'AST'],        8],
    'Pts+Rebs+Asts': [['PTS', 'REB', 'AST'], ['PTS', 'RB', 'AST'], 15],
  };
  const SS_COLS = ['Min', 'PTS', 'RB', 'AST', '3PT'];

  const PICK6_MARKETS = {
    player_points: 'Points', player_rebounds: 'Rebounds', player_assists: 'Assists',
    player_threes: 'Threes', player_points_rebounds: 'Pts+Rebs',
    player_points_assists: 'Pts+Asts', player_rebounds_assists: 'Rebs+Asts',
    player_points_rebounds_assists: 'Pts+Rebs+Asts',
  };
  const LIVE_MIN_HIT = 60;         // ✅ when the better side's chance is at least this (÷ the payout multiplier)
  const HIT_RATE_CAP = 90;         // shown rates capped here
  // Fair (v1.13) and Bet (v1.15), same numbers as halftime_nba.py
  const HALF_MIN = 24;
  const MIN_FIT = [-1.2, 0.33, 0.45];   // 2H minutes = a + b x projected + c x 1H minutes
  const PRIOR_MIN = 200;                // SaberSim's rate counts as this many minutes next to the 1st half's
  const STAT_FIT = {                    // stat → [scale on rate x minutes, spread: SD = spread x √expected,
                                        //         lean: skew = lean ÷ √expected, at most MAX_SKEW]
    'Points': [0.984, 1.811, 2.28], 'Rebounds': [0.983, 1.184, 1.46], 'Assists': [0.954, 1.144, 1.58], 'Threes': [0.966, 1.064, 1.07],
    'Pts+Rebs': [0.982, 1.798, 2.27], 'Pts+Asts': [0.977, 1.742, 2.17], 'Rebs+Asts': [0.971, 1.229, 1.50], 'Pts+Rebs+Asts': [0.977, 1.754, 2.14],
  };
  const MAX_SKEW = 1.5;                 // only reached when he's expected to add about 2 or fewer
  const Z_MIN_HIT = 0.2533471031357997; // normal-curve z for LIVE_MIN_HIT (60%)
  // Line log columns (v1.12), same names and order as LOG_COLS in halftime_nba.py
  const LOG_COLS = ['Date', 'Game', 'Scanned At', 'Device', 'Version', 'Phase', 'Clock',
    'Player', 'Team', 'Lead', 'Starter', 'PF', 'Min 1H', 'Proj Min',
    'Stat', '1H', 'Proj', 'List', 'Fair',
    'Over Line', 'Under Line', 'Over Mult', 'Under Mult', 'Bet Side', 'Bet %'];
  const RAW_FALLBACK = { 'Points': 14, 'Rebounds': 7, 'Assists': 6, 'Threes': 3 };
  const NAME_ALIASES = {};

  // ESPN abbreviation → NBA tricode where they differ
  const ESPN_TRI = { WSH: 'WAS', GS: 'GSW', NO: 'NOP', NY: 'NYK', SA: 'SAS', UTAH: 'UTA', PHO: 'PHX' };
  // Odds API team name → NBA tricode
  const TEAM_TRI = {
    'Atlanta Hawks': 'ATL', 'Boston Celtics': 'BOS', 'Brooklyn Nets': 'BKN', 'Charlotte Hornets': 'CHA',
    'Chicago Bulls': 'CHI', 'Cleveland Cavaliers': 'CLE', 'Dallas Mavericks': 'DAL', 'Denver Nuggets': 'DEN',
    'Detroit Pistons': 'DET', 'Golden State Warriors': 'GSW', 'Houston Rockets': 'HOU', 'Indiana Pacers': 'IND',
    'Los Angeles Clippers': 'LAC', 'LA Clippers': 'LAC', 'Los Angeles Lakers': 'LAL', 'Memphis Grizzlies': 'MEM',
    'Miami Heat': 'MIA', 'Milwaukee Bucks': 'MIL', 'Minnesota Timberwolves': 'MIN', 'New Orleans Pelicans': 'NOP',
    'New York Knicks': 'NYK', 'Oklahoma City Thunder': 'OKC', 'Orlando Magic': 'ORL', 'Philadelphia 76ers': 'PHI',
    'Phoenix Suns': 'PHX', 'Portland Trail Blazers': 'POR', 'Sacramento Kings': 'SAC', 'San Antonio Spurs': 'SAS',
    'Toronto Raptors': 'TOR', 'Utah Jazz': 'UTA', 'Washington Wizards': 'WAS',
  };

  const tri = abbr => ESPN_TRI[abbr] || abbr;
  const isNum = v => typeof v === 'number' && !Number.isNaN(v);

  function normalizeName(s) {
    return String(s).normalize('NFKD').replace(/[^\x00-\x7F]/g, '').toLowerCase()
      .replace(/\s+(jr\.?|sr\.?|iii|ii|iv)$/, '').replace(/[^a-z]/g, '');
  }

  // ---------------------------------------------------------------- SaberSim
  function parseCSV(text) {
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(f); rows.push(row); row = []; f = '';
      } else f += c;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    return rows.filter(r => r.length > 1);
  }

  // One SaberSim CSV → {normName: {name, team, Min, PTS, RB, AST, 3PT}} (SS Proj > 0 only),
  // or null when it isn't a SaberSim NBA export.
  function sabersimFromCSV(text) {
    const rows = parseCSV(text);
    const hdr = rows[0] || [];
    const ix = c => hdr.indexOf(c);
    if (ix('Name') < 0 || ix('SS Proj') < 0) return null;
    const out = {};
    for (const r of rows.slice(1)) {
      if (!(parseFloat(r[ix('SS Proj')]) > 0)) continue;
      const rec = { name: r[ix('Name')], team: ix('Team') >= 0 ? r[ix('Team')] : '' };
      for (const c of SS_COLS) {
        const v = ix(c) >= 0 ? parseFloat(r[ix(c)]) : NaN;
        rec[c] = Number.isNaN(v) ? null : v;
      }
      const k = normalizeName(rec.name);
      if (!(k in out)) out[k] = rec;
    }
    return out;
  }

  // Merge several files' players, newest file first: first one wins per player.
  function mergeSabersim(files) {
    const ss = {};
    for (const f of files.slice().sort((a, b) => b.modified - a.modified)) {
      for (const [k, v] of Object.entries(f.players)) if (!(k in ss)) ss[k] = v;
    }
    return ss;
  }

  // ------------------------------------------------------------------ ESPN
  function gamesFromScoreboard(sb) {
    return (sb.events || []).map(e => {
      const comps = e.competitions[0].competitors;
      const away = comps.find(c => c.homeAway === 'away'), home = comps.find(c => c.homeAway === 'home');
      const st = e.status || {}, type = st.type || {};
      const g = { id: e.id, away: tri(away.team.abbreviation), home: tri(home.team.abbreviation),
        period: st.period || 0, state: type.name || '', detail: type.shortDetail || '',
        clock: clockSeconds(st.clock ?? st.displayClock),
        awayPts: +away.score || 0, homePts: +home.score || 0, start: e.date };
      g.label = `${g.away} @ ${g.home}`;
      if (g.state === 'STATUS_HALFTIME') { g.status = 2; g.text = 'Halftime'; }
      else if (g.state === 'STATUS_FINAL') { g.status = 3; g.text = 'Final'; }
      else if (g.state === 'STATUS_SCHEDULED') { g.status = 1; g.text = g.detail.split(' - ').pop(); }
      else { g.status = 2; g.text = g.detail; }
      return g;
    });
  }

  // Seconds left in the period from ESPN's number or '2:45' / '45.3'; null if unreadable
  function clockSeconds(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const s = String(v ?? '').trim();
    let m = s.match(/^(\d+):(\d+(?:\.\d+)?)$/);
    if (m) return +m[1] * 60 + +m[2];
    m = s.match(/^\d+(?:\.\d+)?$/);
    return m ? +s : null;
  }

  // Where a live game is relative to the half (v1.9), same as half_phase():
  // 'half' at halftime / end of 2nd; 'near' 2nd quarter with NEAR_HALF_SECONDS
  // or less left (scanned like halftime); '2h' 3rd quarter or later (only when
  // the page's "Show 2nd-half games" box is ticked); null otherwise.
  function halfPhase(g) {
    if (g.status !== 2) return null;
    const t = g.text.toLowerCase();
    if (t.includes('half') || (g.period === 2 && t.startsWith('end'))) return 'half';
    if (g.period >= 3) return '2h';
    if (g.period === 2 && g.clock !== null && g.clock !== undefined) {
      if (g.clock <= 0) return 'half';
      if (g.clock <= NEAR_HALF_SECONDS) return 'near';
    }
    return null;
  }

  // ESPN summary → {players, teamPts}
  function boxFromSummary(data) {
    const teamPts = {};
    const comps = (((data.header || {}).competitions || [{}])[0] || {}).competitors || [];
    for (const c of comps) teamPts[tri(c.team.abbreviation)] = parseInt(c.score, 10) || 0;
    const split = v => { const m = /(\d+)-(\d+)/.exec(String(v || '')); return m ? [+m[1], +m[2]] : [0, 0]; };
    const int = v => parseInt(v, 10) || 0;
    const players = [];
    for (const team of ((data.boxscore || {}).players || [])) {
      const t = tri(team.team.abbreviation);
      for (const block of (team.statistics || [])) {
        const keys = block.keys || [];
        for (const a of (block.athletes || [])) {
          if (a.didNotPlay || !a.stats || !a.stats.length) continue;
          const st = {}; keys.forEach((k, i) => { st[k] = a.stats[i]; });
          const mins = parseFloat(st.minutes) || 0;
          if (mins <= 0) continue;
          const [fgm, fga] = split(st['fieldGoalsMade-fieldGoalsAttempted']);
          const [tpm, tpa] = split(st['threePointFieldGoalsMade-threePointFieldGoalsAttempted']);
          players.push({ name: (a.athlete || {}).displayName || '', team: t, min: mins,
            PTS: int(st.points), REB: int(st.rebounds), AST: int(st.assists), FG3M: tpm,
            PF: int(st.fouls), FGM: fgm, FGA: fga, FG3A: tpa, starter: !!a.starter });
        }
      }
    }
    return { players, teamPts };
  }

  // ---------------------------------------------------------------- Pick6
  // Odds API event odds → {"normName|Stat": {name, O: line, U: line, OM: payout multiplier, UM}}
  function pick6Lines(odds) {
    const lines = {};
    for (const bk of (odds.bookmakers || [])) {
      for (const mk of (bk.markets || [])) {
        const stat = PICK6_MARKETS[mk.key];
        for (const o of (mk.outcomes || [])) {
          const side = { Over: 'O', Under: 'U' }[o.name];
          if (!stat || !side || o.point == null) continue;
          const k = normalizeName(o.description || '') + '|' + stat;
          lines[k] = lines[k] || { name: o.description || '' };
          if (!(side in lines[k])) {
            lines[k][side] = +o.point;
            if (o.multiplier != null) lines[k][side + 'M'] = +o.multiplier;
          }
        }
      }
    }
    return lines;
  }

  // Error function from its all-positive series (exact to ~1e-15 here), to match Python's math.erf
  function erf(x) {
    const a = Math.abs(x);
    if (a > 5) return Math.sign(x);
    let term = a, sum = a;
    for (let n = 1; n < 300 && term > sum * 1e-17; n++) { term *= 2 * a * a / (2 * n + 1); sum += term; }
    return Math.sign(x) * 2 / Math.sqrt(Math.PI) * Math.exp(-a * a) * sum;
  }

  // Chance (%) the Over wins at this line. A whole-number line counts as half a point
  // lower, since Pick6 ties are an Over win. null once he's passed it.
  function overPct(r, line) {
    const l = Number.isInteger(line) ? line - 0.5 : line;
    if (r.h1 > l) return null;
    const g = r.skew, b = Math.max(g / 2 * (l - r.fair) / r.sd + 1, 0);
    const z = 6 / g * (Math.cbrt(b) - 1) + g / 6;      // the line on an even curve (Wilson-Hilferty)
    return 50 * (1 - erf(z / Math.SQRT2));
  }

  // overPct backwards: the exact line at z on the even curve (Z_MIN_HIT above = Under 60%)
  const lineAt = (r, z) => r.fair + r.sd * 2 / r.skew * ((r.skew / 6 * (z - r.skew / 6) + 1) ** 3 - 1);

  const fmtLine = v => String(+v);   // 7.5 → "7.5", 7 → "7" (Python :g)

  // Better side for this row at Pick6's line: {side: 'O', rate, ok} or nulls.
  // With a payout multiplier, ✅ needs LIVE_MIN_HIT ÷ multiplier.
  function bestBet(r, ln) {
    let best = { side: null, rate: null, ok: false }, worth = 0;
    for (const side of ['O', 'U']) {
      const over = ln[side] != null ? overPct(r, ln[side]) : null;
      if (over === null) continue;
      const rate = Math.min(side === 'O' ? over : 100 - over, HIT_RATE_CAP);
      const val = rate * (ln[side + 'M'] ?? 1);
      if (val > worth) { best = { side, rate, ok: val >= LIVE_MIN_HIT }; worth = val; }
    }
    return best;
  }

  // Highest half-point line where the Over is LIVE_MIN_HIT or better (null if he's past
  // every such line), and the lowest where the Under is.
  function overMax(r) {
    const line = Math.floor(lineAt(r, -Z_MIN_HIT) - 0.5) + 0.5;
    return line > r.h1 ? line : null;
  }
  const underMin = r => Math.ceil(lineAt(r, Z_MIN_HIT) - 0.5) + 0.5;

  // Pick6's line as shown: '21.5' (both sides), 'O 7.5/U 6.5', 'O 7.5'. A payout
  // multiplier is added only when it isn't 1x: 'O 21.5 0.8x/U 21.5'.
  function lineText(ln) {
    const one = side => fmtLine(ln[side]) + (ln[side + 'M'] != null && ln[side + 'M'] !== 1 ? ` ${fmtLine(ln[side + 'M'])}x` : '');
    if (ln.O != null && ln.U != null && one('O') === one('U')) return one('O');
    return ['O', 'U'].filter(side => ln[side] != null).map(side => `${side} ${one(side)}`).join('/');
  }

  // Live and Bet for one row: {live: '21.5', side: 'O', rate: 73, ok: true} or blanks.
  // flag=false (game past halftime): line only, no Bet.
  function liveCols(r, lines, flag) {
    const ln = lines[normalizeName(r.p.name) + '|' + r.stat];
    if (!ln) return { live: '', side: '', rate: null, ok: false };
    const best = bestBet(r, ln);
    if (best.side === null || !flag) return { live: lineText(ln), side: '', rate: null, ok: false };
    return { live: lineText(ln), side: best.side, rate: Math.floor(best.rate), ok: best.ok };   // rounded down, so 60% always has its ✅
  }

  // ------------------------------------------------------------ scan logic
  // Game minutes behind the box score: 24 at the half, less in the last 3:00 of the 2nd
  // (near), more for a 2nd-half game's current stats.
  function gameElapsed(g, near, current) {
    const secs = g.clock || 0;
    if (near) return HALF_MIN - secs / 60;
    if (current) return Math.min(12 * g.period - secs / 60, 2 * HALF_MIN);
    return HALF_MIN;
  }

  // Minutes he should still play, same as remaining_minutes() in halftime_nba.py
  function remainingMinutes(mins, ssMin, elapsed = HALF_MIN) {
    if (!isNum(ssMin) || ssMin <= 0) return null;
    const [a, b, c] = MIN_FIT, half = mins * HALF_MIN / elapsed;
    const second = Math.max(a + b * ssMin + c * half, 0);
    if (elapsed <= HALF_MIN) return second + (half - mins);
    return second * (2 * HALF_MIN - elapsed) / HALF_MIN;
  }

  function statRows(p, ss, rules, elapsed = HALF_MIN) {
    const ssMin = ss.Min;
    const rem = remainingMinutes(p.min, ssMin, elapsed);
    const rows = [];
    for (const [stat, [boxKeys, ssCols, min1h]] of Object.entries(STATS)) {
      if (ssCols.some(c => !isNum(ss[c]))) continue;
      const proj = ssCols.reduce((a, c) => a + ss[c], 0);
      if (proj <= 0) continue;
      const actual = boxKeys.reduce((a, k) => a + p[k], 0);
      const pct = actual / proj * 100;
      // Fair: 1H + expected 2nd half. The rate is SaberSim's, nudged by the 1st half.
      const [scale, spread, lean] = STAT_FIT[stat];
      const more = rem !== null
        ? Math.max(scale * ((proj / ssMin * PRIOR_MIN + actual) / (PRIOR_MIN + p.min)) * rem, 0.05)
        : Math.max(scale * proj / 2, 0.05);
      let list = '';
      if (isNum(ssMin) && ssMin < MIN_SS_MINUTES) { /* skip */ }
      else if (actual >= min1h && pct >= rules.hotPct) list = 'HOT';
      else if (stat in COLD_MIN_PROJ && proj >= COLD_MIN_PROJ[stat] && pct <= rules.coldPct
               && isNum(ssMin) && ssMin >= COLD_MIN_SS_MINUTES && p.min >= COLD_MIN_1H_SHARE * ssMin) list = 'COLD';
      rows.push({ p, stat, h1: actual, proj, pct, fair: actual + more, sd: spread * Math.sqrt(more),
        skew: Math.min(lean / Math.sqrt(more), MAX_SKEW), ssMin, rem, list });
    }
    return rows;
  }

  function evaluate(players, ss, rules, elapsed = HALF_MIN) {
    const hot = [], cold = [], raw = [];
    const haveSS = ss && Object.keys(ss).length > 0;
    for (const p of players) {
      if (!haveSS) {
        for (const [stat, need] of Object.entries(RAW_FALLBACK)) {
          const actual = STATS[stat][0].reduce((a, k) => a + p[k], 0);
          if (actual >= need) raw.push({ p, stat, h1: actual });
        }
        continue;
      }
      const norm = normalizeName(p.name);
      const row = ss[NAME_ALIASES[norm] || norm];
      if (!row) continue;
      for (const r of statRows(p, row, rules, elapsed)) {
        if (r.list === 'HOT') hot.push(r);
        else if (r.list === 'COLD') cold.push(r);
      }
    }
    return { hot, cold, raw };
  }

  // Rows on neither list that Pick6 has a line for (v1.14), same as other_lined(): the
  // rating only compares Fair with the line, so an ordinary start doesn't hide an edge.
  function otherLined(players, ss, rules, lines, elapsed = HALF_MIN) {
    const out = [];
    for (const p of players) {
      const norm = normalizeName(p.name), row = ss[NAME_ALIASES[norm] || norm];
      if (!row || !isNum(row.Min) || row.Min < MIN_SS_MINUTES || p.min < COLD_MIN_1H_SHARE * row.Min) continue;
      out.push(...statRows(p, row, rules, elapsed).filter(r => !r.list && lines[norm + '|' + r.stat]));
    }
    return out;
  }

  function minShare(p, ssMin) {
    return isNum(ssMin) && ssMin > 0 ? p.min / ssMin : null;
  }

  // Players with a ✅ first, best Bet first; then by 1H minutes-share tier:
  // 0.55–0.60 → 0.50–0.55 → over 0.60 → under 0.50. 3+ PF last.
  function playerRank(rs, bets) {
    const p = rs[0].p, fouls = p.PF >= FOUL_FLAG ? 1 : 0;
    const ok = rs.map(r => bets.get(r)).filter(b => b.ok).map(b => b.rate);
    if (ok.length) return [fouls, 0, 0, -Math.max(...ok)];
    const share = minShare(p, rs[0].ssMin);
    if (share === null) return [fouls, 1, 4, -p.min];
    const tier = share >= 0.55 && share <= 0.60 ? 0 : share >= 0.50 && share < 0.55 ? 1 : share > 0.60 ? 2 : 3;
    return [fouls, 1, tier, -share];
  }
  const cmpTuple = (a, b) => { for (let i = 0; i < a.length; i++) { if (a[i] < b[i]) return -1; if (a[i] > b[i]) return 1; } return 0; };

  const STAT_KEYS = {
    HOT: r => [r.stat.includes('+') ? 0 : 1, -r.pct],   // without a line: combos first, then furthest above
    COLD: r => [r.pct],
    OTHER: r => [-r.pct],
    RAW: r => [-r.h1],
  };

  // Rows → players in display order, each with the stats to show: the ones with a Pick6
  // line first (best Bet first), then by STAT_KEYS, MAX_STATS_SHOWN in all plus any
  // further ✅. lines = Pick6 lines or null; flag=false → no Bet (game past halftime).
  function buildList(rows, kind, lines, flag) {
    const rated = kind !== 'RAW', sk = STAT_KEYS[kind];
    const lineOf = r => (lines && lines[normalizeName(r.p.name) + '|' + r.stat]) || null;
    const bets = new Map(rows.map(r => [r, flag && rated && lineOf(r) ? bestBet(r, lineOf(r)) : { side: null, rate: null, ok: false }]));
    const byPlayer = new Map();
    for (const r of rows) {
      if (!byPlayer.has(r.p.name)) byPlayer.set(r.p.name, []);
      byPlayer.get(r.p.name).push(r);
    }
    const order = [...byPlayer.values()].map(rs => ({ rs, key: playerRank(rs, bets) }))
      .sort((a, b) => cmpTuple(a.key, b.key)).map(x => x.rs);
    return order.map((rs, i) => {
      const p = rs[0].p, ssMin = rs[0].ssMin;
      const share = rated ? minShare(p, ssMin) : null;
      const plays = rs.map(r => ({ r, key: [lineOf(r) ? 0 : 1, -(bets.get(r).rate || 0), ...sk(r)] }))
        .sort((a, b) => cmpTuple(a.key, b.key))
        .filter(({ r }, n) => n < MAX_STATS_SHOWN || bets.get(r).ok).map(({ r }) => {
          const out = { stat: r.stat, h1: r.h1, row: r };
          if (rated) {
            Object.assign(out, { proj: r.proj, fair: r.fair, over: overMax(r), under: underMin(r) });
            if (lines) Object.assign(out, liveCols(r, lines, flag));
          }
          return out;
        });
      return { n: i + 1, name: p.name, team: p.team, starter: !!p.starter, min: p.min,
        ssMin: isNum(ssMin) ? ssMin : null, share, fgm: p.FGM, fga: p.FGA, pf: p.PF, fouls: p.PF >= FOUL_FLAG, plays };
    });
  }

  // --------------------------------------------------------- line log (v1.12)
  // Rows for one game, same as log_rows() in halftime_nba.py: every player x stat with
  // a Pick6 line, plus HOT/COLD rows Pick6 has no line for. shown = the rows on screen;
  // only those get a Bet. scannedAt = 'YYYY-MM-DD HH:MM:SS' ET.
  function logRows(g, box, ss, rules, lines, shown, date, near, scannedAt, device = 'phone') {
    const secs = near ? Math.floor(g.clock || 0) : 0;
    const scan = [date, g.label, scannedAt, device, VERSION, near ? 'near' : 'half',
      `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`];
    const elapsed = gameElapsed(g, near);
    const onscreen = new Set(shown.map(r => normalizeName(r.p.name) + '|' + r.stat));
    const num = (v, d) => isNum(v) ? v.toFixed(d) : '';
    const gen = v => v == null ? '' : fmtLine(v);
    const out = [], seen = new Set();
    const add = (norm, name, p, stat, r) => {
      const k = norm + '|' + stat, ln = lines[k] || {};
      let lead = '';
      if (p) lead = (box.teamPts[p.team] || 0) - (box.teamPts[p.team === g.away ? g.home : g.away] || 0);
      const bet = r && onscreen.has(k) ? bestBet(r, ln) : { side: null, rate: null };
      out.push([...scan, name, p ? p.team : '', lead, p ? (p.starter ? 'S' : 'B') : '',
        p ? p.PF : '', p ? num(p.min, 1) : '', r ? num(r.ssMin, 2) : '',
        stat, p ? STATS[stat][0].reduce((a, b) => a + p[b], 0) : '', r ? num(r.proj, 3) : '',
        r ? r.list : '', r ? num(r.fair, 2) : '',
        gen(ln.O), gen(ln.U), gen(ln.OM), gen(ln.UM),
        { O: 'Over', U: 'Under' }[bet.side] || '', bet.rate === null ? '' : (Math.floor(bet.rate * 10) / 10).toFixed(1)]);
      seen.add(k);
    };
    for (const p of box.players) {
      const norm = normalizeName(p.name), row = ss[NAME_ALIASES[norm] || norm];
      const rows = {};
      if (row) for (const r of statRows(p, row, rules, elapsed)) rows[r.stat] = r;
      for (const stat of Object.keys(STATS)) {
        const r = rows[stat];
        if (lines[norm + '|' + stat] || (r && r.list)) add(norm, p.name, p, stat, r);
      }
    }
    for (const [k, ln] of Object.entries(lines)) {
      if (!seen.has(k)) { const i = k.indexOf('|'); add(k.slice(0, i), ln.name, null, k.slice(i + 1), null); }
    }
    return out;
  }

  const csvCell = v => { const t = String(v); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const toCSV = rows => [LOG_COLS, ...rows].map(r => r.map(csvCell).join(',')).join('\n') + '\n';

  return { VERSION, LOG_COLS, RULES, LIVE_MIN_HIT, HIT_RATE_CAP, PICK6_MARKETS, TEAM_TRI, MIN_SS_MINUTES,
    NEAR_HALF_SECONDS, normalizeName, parseCSV, sabersimFromCSV, mergeSabersim, gamesFromScoreboard,
    clockSeconds, halfPhase,
    boxFromSummary, pick6Lines, gameElapsed, overPct, bestBet, overMax, underMin, liveCols, lineText, statRows, evaluate, otherLined, buildList, logRows, toCSV };
})();

if (typeof module !== 'undefined') module.exports = HT;
