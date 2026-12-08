# Matanho Nexus — Research Pro v5 (copy polished)

This is an editorial refresh of the existing Nexus Research Pro v5 system, **not a change to its underlying investment model or order workflow**.

## Open the UI
- Open `web/standalone.html` in a modern browser for the complete offline demonstration.
- Or serve `web/` as a static site using `web/index.html` and `web/assets/`.

## Rebuild
From this directory run:
```
python build_frontend.py
```
The build reads `web/v3_base.html`, `web/intelligence.fragment.html`, `web/intelligence.css`, and `web/intelligence.js`. It produces the complete `web/standalone.html` and modular `web/index.html` with all generated assets. `apply_copy.py` was used once to perform the initial source edits; **do not rerun it** on already edited files.

## Optional local API
The original FastAPI reference server is included in `backend/`. To run it:
```
pip install -r requirements.txt
uvicorn backend.app:app --host 127.0.0.1 --port 8787
```
The demo uses sample data and training accounts. It is not a production authentication or trading system.

## Validation
```
python tests/browser_interactions.py
python tests/responsive_audit.py
```
These are browser-level smoke and layout checks, not financial-model validation, security accreditation or WCAG certification.

Read `COPY_STYLE_GUIDE.md` for labels, tone and editorial rules. See the previous v5 implementation SRD for engineering requirements.
