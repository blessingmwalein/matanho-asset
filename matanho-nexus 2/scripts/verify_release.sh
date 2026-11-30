#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python -m compileall -q backend/app backend/migrations tests
node --check frontend/app.js
node --check frontend/chart-controls.js
node --check frontend/layout-refinements.js
node --test tests/test_chart_controls.cjs
python -m unittest discover -s tests -p 'test_financial_controls_stdlib.py' -v
python -m pytest tests -q --junitxml=test-results.xml
