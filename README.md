# propedge-mobile

Phone pages for PropEdge, served by GitHub Pages. Each tool lives in its own folder.

- `halftime/` — NBA halftime scanner, ported from PropEdge `halftime_nba.py` v1.15. Rules live in `halftime/logic.js`; keep them in sync with the Python script. `#demo` runs it on last night's finals as a layout check. `halftime/test.html` is the connection test. Scans save every Pick6 line on the phone; **Send log** shares them as a CSV to AirDrop to the Mac, where PropEdge's `grade_halftime_nba.py` grades them. On the Mac, PropEdge's `halftime_web.py` serves this same page at `localhost:8502` and handles the files, lines and log itself (`LOCAL` in `index.html`).
- `nba/` — NBA plays on the phone: the Mac page (`pe_nba_web.py`) minus logging. Runs the real PropEdge `PE_NBA.py` and `fetch_lines_nba.py` with Pyodide (`nba/py-worker.js`, glue in `nba/app.py`, which holds no engine code). Those files are never stored here: the page loads them from the private repo with a read-only GitHub token saved on the phone, and keeps a copy in that browser for when GitHub can't be reached. On the Mac, `python3 nba/app.py summary …` and `python3 nba/app.py fp …` (read-only) check a phone fetch or run against the Mac's.

No keys, data or engine code live here: the Odds API key, GitHub token and SaberSim CSV are entered on the phone and stay in that browser's storage.
