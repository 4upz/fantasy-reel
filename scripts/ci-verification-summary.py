"""Write a sanitized summary of a CI test job to the GitHub step summary.

Run from the repository root. The browser report is optional: API jobs have
none and only record the Edge runtime state.
"""
import base64, json, os, subprocess
from pathlib import Path
report = Path('apps/frontend/test-results.json')
commit = Path('verification/commit.txt')
summary = {'commit': commit.read_text().strip() if commit.exists() else None, 'browser_suite_executed': report.exists()}
if report.exists():
    data = json.loads(report.read_text())
    summary['stats'] = {key: data['stats'].get(key) for key in ['expected', 'unexpected', 'flaky', 'skipped', 'duration']}
    summary['tests'] = []
    summary['draft_pick_timings'] = []
    def record_suite(suite):
        for spec in suite.get('specs', []):
            for test in spec.get('tests', []):
                results = test.get('results', [])
                summary['tests'].append({
                    'file': spec.get('file'), 'title': spec['title'],
                    'outcome': test['status'], 'expected_status': test['expectedStatus'],
                    'statuses': [result['status'] for result in results],
                    'duration_ms': sum(result['duration'] for result in results),
                })
                for result in results:
                    for attachment in result.get('attachments', []):
                        if attachment.get('name') != 'draft-pick-latency':
                            continue
                        if attachment.get('body'):
                            timings = json.loads(base64.b64decode(attachment['body']))
                        elif attachment.get('path'):
                            path = Path(attachment['path']).resolve()
                            assert path.is_relative_to(Path.cwd().resolve())
                            timings = json.loads(path.read_text())
                        else:
                            continue
                        for timing in timings:
                            assert timing['label'] in ['first pick in recovery case', 'warm pick after observer token refresh']
                            assert isinstance(timing['status'], int) and 100 <= timing['status'] <= 599
                            assert isinstance(timing['elapsed_ms'], (int, float)) and timing['elapsed_ms'] >= 0
                            summary['draft_pick_timings'].append({key: timing[key] for key in ['label', 'status', 'elapsed_ms']})
        for child in suite.get('suites', []):
            record_suite(child)
    for suite in data.get('suites', []):
        record_suite(suite)
# Emit counts and state only. Raw logs/inspect output can contain
# credentials or payloads and must not enter this summary.
ids = subprocess.check_output(['docker', 'ps', '-aq', '--filter', 'name=supabase_edge_runtime'], text=True).split()
summary['edge_runtime'] = []
for container in ids:
    state = json.loads(subprocess.check_output(['docker', 'inspect', container], text=True))[0]['State']
    logs = subprocess.run(['docker', 'logs', container], capture_output=True, text=True)
    combined = (logs.stdout + logs.stderr).lower()
    summary['edge_runtime'].append({
        'status': state['Status'], 'oom_killed': state['OOMKilled'], 'exit_code': state['ExitCode'],
        'cpu_hard_limit_events': combined.count('cpu time hard limit'),
        'worker_acquisition_timeouts': combined.count('worker acquisition timed out'),
    })
with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as out:
    out.write('```json\n' + json.dumps(summary, indent=2) + '\n```\n')
print(json.dumps(summary, indent=2))
