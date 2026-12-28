#!/usr/bin/env python3
"""Count feature-specific words in the backend source and migrations, and compare the 21 files the branch changed.

usage (in a clone that has both commits below, with the host checked out): python3 count-feature-lines.py > counts.json
"""
import json
import re
import subprocess

BASE = '9d30504933'[:9]
BRANCH = 'ab3aa584f94fdda60a325d853e2cdaf4c360576d'
HOST = 'HEAD'
PATHS = ['packages/backend/src', 'packages/backend/migration']
WORDS = re.compile(r'mogomogo|モゴモゴ|聞き耳|mutter|tapper|tapping', re.IGNORECASE)
# Words of the feature's domain, checked only in the lines the host adds
DOMAIN = re.compile(r'mogo|speak|listener|audio|voice|webrtc|sfu\b|broadcaster', re.IGNORECASE)


def git(*args):
    return subprocess.run(['git', *args], capture_output=True, text=True, check=True).stdout


def hits(ref):
    out = subprocess.run(['git', 'grep', '-I', '-n', '-i', '-E', WORDS.pattern, ref, '--', *PATHS], capture_output=True, text=True)
    return out.stdout.splitlines()


def numstat(a, b, path):
    line = git('diff', '--numstat', a, b, '--', path).split()
    return {'added': int(line[0]), 'removed': int(line[1])} if line else {'added': 0, 'removed': 0}


def added_lines(a, b, path):
    return [l[1:] for l in git('diff', '-U0', a, b, '--', path).splitlines() if l.startswith('+') and not l.startswith('+++')]


changed = [l.split('\t') for l in git('diff', '--name-status', BASE, BRANCH, '--', 'packages/backend/src').splitlines()]
modified = [path for status, path in changed if status == 'M']
created = [path for status, path in changed if status == 'A']
host_added = added_lines(BASE, HOST, 'packages/backend/src') + added_lines(BASE, HOST, 'packages/backend/migration')

print(json.dumps({
    'host_commit': git('rev-parse', HOST).strip(),
    'word_pattern': WORDS.pattern,
    'matching_lines': {'base': len(hits(BASE)), 'branch': len(hits(BRANCH)), 'plugin_host': len(hits(HOST))},
    'domain_pattern_in_added_lines': DOMAIN.pattern,
    'domain_matches_in_host_added_lines': [l.strip() for l in host_added if DOMAIN.search(l)],
    'branch_files_modified': len(modified),
    'branch_files_created': len(created),
    'branch_created_files_present_in_host': [p for p in created if subprocess.run(['git', 'cat-file', '-e', f'{HOST}:{p}'], capture_output=True).returncode == 0],
    'per_modified_file': [{
        'path': path,
        'branch': numstat(BASE, BRANCH, path),
        'host': numstat(BASE, HOST, path),
        'host_added_lines_with_feature_words': sum(1 for l in added_lines(BASE, HOST, path) if WORDS.search(l)),
    } for path in modified],
    'host_total': git('diff', '--shortstat', BASE, HOST, '--', *PATHS).strip(),
}, ensure_ascii=False, indent=2))
