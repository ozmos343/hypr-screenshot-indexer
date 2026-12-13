# screenshot-indexer (asynchronous semantic screenshot engine)

an asynchronous, zero-latency screenshot ingestion, vision summarization, and semantic search daemon for Arch Linux and Hyprland. screenshots go in as anonymous rectangles and come out with names, opinions, and a searchable past.

`screenshot-indexer` intercepts Wayland screen captures, instantly copies them to your clipboard in under 100ms, and dispatches background workers that analyze the image with **Gemini Vision** (model negotiated at runtime from Gemini's advertised model list — no model name is hardcoded), rename the file with descriptive semantic slugs, and index metadata into a local **SQLite FTS5 (full-text search)** database. the clipboard never waits for the librarian; the librarian catches up in the background.

---

## key features

- **Sub-100ms Clipboard Availability**:
  - Raw image bytes pipe into `wl-copy` immediately upon capture.
  - The heavy vision analysis and indexing execute in an independent background worker (`nohup bun run ... &`), ensuring zero freeze or lag in your compositor.
- **Context-Aware Multimodal Vision Analysis**:
  - When capturing a clipped area (`--clip`), the daemon takes a rapid full-screen context snapshot in `/tmp/` before launching `slurp`.
  - Both the crop and the full context are provided to Gemini Vision so it understands the wider application, active window, and workflow surrounding the crop.
  - The temporary context image is cleaned up immediately after analysis.
- **Structured Storage Segregation**:
  - `~/ss/clip/`: Cropped / area captures.
  - `~/ss/full/`: Full-screen captures.
  - Files are automatically renamed to `YYYY-MM-DD_<descriptive-kebab-slug>.png` (e.g. `2026-11-09_zellij-terminal-gemini-ai.png`).
- **SQLite + FTS5 Full-Text Search Engine**:
  - Automatically indexes file path, semantic slug, OCR text, window names, and relevant category tags.
  - Maintains automatic SQLite triggers to keep the FTS5 virtual table synchronized.
  - Also outputs to a portable JSON Lines log (`~/.local/share/screenshots/index.jsonl`).
- **Interactive Search & Retrieval (`search-screenshots`)**:
  - Launches an interactive searchable list via `wofi` or `walker`.
  - Default: Opens the screenshot in your default viewer (`xdg-open` / `imv`).
  - `--copy` flag: Directs the raw PNG image bytes straight back into the Wayland clipboard (`wl-copy`).
- **Clipboard Image to Path Converter (`paste-clip-path`)**:
  - Converts an image currently sitting in the Wayland clipboard into a temporary staged file (`/tmp/clip_<timestamp>.png`) and copies its absolute path string to the clipboard, ready to paste into shells, scripts, or LLM chat bars.

---

## system prerequisites

- **OS**: Arch Linux (or any Linux distribution running Hyprland under Wayland)
- **Capture Utilities**:
  - `grim` (Wayland image grabber)
  - `slurp` (screen region selector)
  - `wl-clipboard` (`wl-copy`, `wl-paste`)
- **Database & Runtimes**:
  - [Bun](https://bun.sh/) (tested on v1.2+)
  - `sqlite3`
- **Menu & Notifications**:
  - `wofi` or `walker` (for the search menu)
  - `libnotify` (`notify-send` for desktop alerts)

---

## repository structure

```text
~/.config/hypr/screenshot-indexer/
├── bin/
│   ├── smart-screenshot      # Dual-mode capture runner (clip/full, clipboard-only/indexed)
│   ├── search-screenshots    # Interactive FTS5 fuzzy search menu
│   └── paste-clip-path       # Converts clipboard image to file path on demand
├── src/
│   ├── config.ts             # Dynamic path and environment loader
│   ├── db.ts                 # SQLite schema, FTS5 virtual table & indexer
│   ├── search.ts             # FTS5 search formatter for dmenu/wofi
│   ├── vision.ts             # Gemini multimodal analysis client
│   ├── model_negotiation.ts  # Runtime model selection vs Gemini's models list (+ tests)
│   └── worker.ts             # Background asynchronous ingestion worker
├── package.json
├── tsconfig.json
├── .env.example              # Example environment configuration
├── LICENSE                   # WTFPL License
└── README.md
```

---

## setup & installation

### 1. one-step automated install (recommended)
clone the repository anywhere and run the installer — it does the linking, you do the watching:
```bash
git clone https://github.com/<your-user>/screenshot-indexer.git
cd screenshot-indexer
./install.sh
```
the installer automatically:
- Checks system dependencies (`bun`, `grim`, `slurp`, `wl-copy`, `sqlite3`).
- Links the repository into `~/.config/hypr/screenshot-indexer`.
- Initializes destination directories (`~/ss/clip` and `~/ss/full`).
- Generates a secure `~/.config/hypr/screenshot-indexer/.env` (mode `600`) if not already present.
- Links `smart-screenshot`, `search-screenshots`, and `paste-clip-path` into `~/.local/bin/`.

### 2. configure your API key
Edit `~/.config/hypr/screenshot-indexer/.env`:
```ini
GEMINI_API_KEY=AIzaSy...your_gemini_api_key_here

# Optional overrides:
# SCREENSHOTS_DIR=/home/user/ss
# SCREENSHOT_MODEL=<model-id>  # explicit pin; unset negotiates the
#                              # cheapest sufficient advertised model
```

**model selection:** no model name is hardcoded. Unless `SCREENSHOT_MODEL` pins one explicitly, each worker negotiates against Gemini's models-list endpoint: general-purpose chat models only (`generateContent`, input ≥ 32,768 tokens, output ≥ 2,048 tokens, specialist embedding/image/audio/live families excluded — the call sends inline PNGs and needs a JSON reply), cheapest sufficient first. Gemini's list advertises neither pricing nor modalities, so "cheapest" follows the provider's tier vocabulary (lite-ish < flash < unmarked < pro-ish, stable before preview); see `src/model_negotiation.ts` for the full policy. The list is cached 24h on disk; a stale cache is used with a warning when offline, and with no cache the worker fails loudly (screenshot still saved, unindexed) rather than calling an invented name.

### 3. configure Hyprland bindings

#### Hyprland Lua (`~/.config/hypr/hyprland.lua`):
```lua
local mainMod = "SUPER"

-- Area selection:
--   Cmd + Ctrl + /       -> Pure clipboard ONLY (no indexing, no disk write)
--   Cmd + Ctrl + Alt + / -> Save to disk (~/ss/clip/) & index with Gemini Vision
hl.bind(mainMod .. " + CONTROL + slash", hl.dsp.exec_cmd("~/.local/bin/smart-screenshot --clip --clipboard-only"))
hl.bind(mainMod .. " + CONTROL + ALT + slash", hl.dsp.exec_cmd("~/.local/bin/smart-screenshot --clip --disk"))

-- Full screen:
--   Cmd + Ctrl + \       -> Pure clipboard ONLY (no indexing, no disk write)
--   Cmd + Ctrl + Alt + \ -> Save to disk (~/ss/full/) & index with Gemini Vision
hl.bind(mainMod .. " + CONTROL + backslash", hl.dsp.exec_cmd("~/.local/bin/smart-screenshot --full --clipboard-only"))
hl.bind(mainMod .. " + CONTROL + ALT + backslash", hl.dsp.exec_cmd("~/.local/bin/smart-screenshot --full --disk"))

-- Search semantic screenshot index:
hl.bind(mainMod .. " + CONTROL + SHIFT + slash", hl.dsp.exec_cmd("~/.local/bin/search-screenshots"))

-- Convert clipboard image to file path:
hl.bind(mainMod .. " + CONTROL + V", hl.dsp.exec_cmd("~/.local/bin/paste-clip-path"))
hl.bind(mainMod .. " + SHIFT + V", hl.dsp.exec_cmd("~/.local/bin/paste-clip-path"))
```

#### legacy Hyprland config (`~/.config/hypr/hyprland.conf`):
```ini
# Area selection:
bind = SUPER CONTROL, slash, exec, ~/.local/bin/smart-screenshot --clip --clipboard-only
bind = SUPER CONTROL ALT, slash, exec, ~/.local/bin/smart-screenshot --clip --disk

# Full screen:
bind = SUPER CONTROL, backslash, exec, ~/.local/bin/smart-screenshot --full --clipboard-only
bind = SUPER CONTROL ALT, backslash, exec, ~/.local/bin/smart-screenshot --full --disk

# Search semantic screenshot index:
bind = SUPER CONTROL SHIFT, slash, exec, ~/.local/bin/search-screenshots

# Convert clipboard image to file path:
bind = SUPER CONTROL, V, exec, ~/.local/bin/paste-clip-path
bind = SUPER SHIFT, V, exec, ~/.local/bin/paste-clip-path
```

reload Hyprland, so it notices its new toys:
```bash
hyprctl reload
```

---

## shortcut reference

| Shortcut | Action | Destination / Behavior |
| :--- | :--- | :--- |
| `Cmd + Ctrl + /` | **Instant Area Crop** | Selected area piped directly to clipboard (`wl-copy`). No disk write, zero overhead. |
| `Cmd + Ctrl + Alt + /` | **Smart Area Capture** | Full context + area crop analyzed by Gemini Vision, saved to `~/ss/clip/<slug>.png`, and indexed in SQLite. |
| `Cmd + Ctrl + \` | **Instant Fullscreen** | Full screen copied directly to clipboard (`wl-copy`). |
| `Cmd + Ctrl + Alt + \` | **Smart Fullscreen** | Full screen saved to `~/ss/full/<slug>.png` and indexed in SQLite. |
| `Cmd + Ctrl + Shift + /` | **Search Screenshot Index** | Opens interactive FTS5 search menu. Selecting an item opens it in viewer or copies via `--copy`. |
| `Cmd + Ctrl + V` / `Cmd + Shift + V` | **Image to Path** | Saves clipboard image to `/tmp/clip_<timestamp>.png` and replaces clipboard with the file path string. |

---

## license

DO WHAT THE FUCK YOU WANT TO PUBLIC LICENSE (WTFPL). see [LICENSE](LICENSE) for details. the license is the documentation voice already; it needed no help.
