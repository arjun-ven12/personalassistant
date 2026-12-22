"""Aggregate the retained synthetic and historical evidence, without private IDs."""
import json
from pathlib import Path
from decimal import Decimal

HERE = Path(__file__).resolve().parent
EVIDENCE = HERE.parent / 'evidence'

def read(name):
    return json.loads((EVIDENCE / f'PHASE_28_LIVE_{name}.json').read_text())

research = read('RESEARCH_20261024')
cohort = [
    ('research', True, Decimal(research['modelLedger']['actual_cost_usd'])),
    ('brand', True, Decimal(read('BRAND_20261024')['knownModelCostUsd'])),
    ('social', True, Decimal(read('SOCIAL_20261101')['knownModelCostUsd'])),
    ('growth', False, Decimal(read('GROWTH_20261101')['knownModelCostUsd'])),
    ('launch', False, Decimal(read('LAUNCH_20261024')['knownModelCostUsd'])),
]
for name in ('local-initial-runs.jsonl', 'local-runs.jsonl'):
    rows = [json.loads(line) for line in (HERE / name).read_text().splitlines()]
    print(name, 'passed', sum(row['pass'] for row in rows), '/', len(rows),
          'elapsed seconds', sum(row['elapsedMs'] for row in rows) / 1000)
completed = sum(row[1] for row in cohort)
known_cost = sum(row[2] for row in cohort)
print('Historical packages ready', completed, '/', len(cohort))
print('Known model USD, including blocked campaigns', known_cost)
print('Known model USD per ready package', known_cost / completed)
# Illustrative assumptions, in minutes. Failed workflows include manual fallback.
manual = [30, 45, 30, 45, 45]
assisted = [15, 30, 20, 55, 55]
b, a = sum(manual), sum(assisted)
rate = Decimal(50)
allowance = Decimal(5)
manual_cost = Decimal(b) / 60 * rate
assisted_cost = Decimal(a) / 60 * rate + known_cost + allowance
print('Estimated manual/assisted minutes', b, a)
print('Estimated hours saved', (b-a)/60)
print('Estimated time savings %', (b-a)/b*100)
print('Estimated throughput increase % (human-hour)', (b/a-1)*100)
print('Estimated total cost reduction %', (1-assisted_cost/manual_cost)*100)

# Synthetic microtask sensitivity scenario. Two configured requests per domain.
manual_seconds = [60, 40, 90, 40]
asserted_failed_manual_fallback_seconds = [60, 40, 0, 0]
assisted_seconds = [60 + 30 + fallback for fallback in asserted_failed_manual_fallback_seconds]
print('Microtask estimated manual/assisted seconds', sum(manual_seconds), sum(assisted_seconds))
print('Microtask estimated labor savings %', (1-sum(assisted_seconds)/sum(manual_seconds))*100)
print('Microtask estimated throughput increase %', (sum(manual_seconds)/sum(assisted_seconds)-1)*100)
