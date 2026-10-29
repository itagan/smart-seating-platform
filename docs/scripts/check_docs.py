#!/usr/bin/env python3
"""Check project inline/reference links, fenced blocks and generated UX ledger.

Standard-library only. Does not validate remote URLs, heading anchors, inline HTML
or full CommonMark syntax. Relative paths are resolved from each Markdown file.
"""
from pathlib import Path
import os
import re
import sys
from urllib.parse import unquote, urlsplit

from render_acceptance import TARGET, render

ROOT = Path(__file__).resolve().parents[2]
EXCLUDED = {'.git', 'node_modules', 'dist', '.venv', '__pycache__', 'coverage'}
LINK = re.compile(r'(?<!!)\[[^\]\n]*\]\((<[^>]+>|[^\s)]+)(?:\s+"[^"\n]*")?\)|!\[[^\]\n]*\]\((<[^>]+>|[^\s)]+)(?:\s+"[^"\n]*")?\)')
REFERENCE = re.compile(r'^\s{0,3}\[[^\]]+\]:\s*(<[^>]+>|\S+)')
FENCE = re.compile(r'^\s{0,3}(`{3,}|~{3,})(.*)$')


def check_markdown(path, root=ROOT):
    errors = []
    fence = None
    fence_line = 0
    for number, line in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
        match = FENCE.match(line)
        if fence:
            if match and match[1][0] == fence[0] and len(match[1]) >= len(fence) and not match[2].strip():
                fence = None
            continue
        if match:
            fence, fence_line = match[1], number
            continue
        destinations = [m[1] or m[2] for m in LINK.finditer(line)]
        reference = REFERENCE.match(line)
        if reference:
            destinations.append(reference[1])
        for raw in destinations:
            target = raw.strip('<>')
            parsed = urlsplit(target)
            if parsed.scheme or parsed.netloc or not parsed.path:
                continue
            local = unquote(parsed.path)
            if Path(local).is_absolute():
                errors.append(f'{path.relative_to(root)}:{number}: use a repository-relative path: {local}')
                continue
            resolved = (path.parent / local).resolve()
            if not resolved.is_relative_to(root.resolve()) or not resolved.exists():
                errors.append(f'{path.relative_to(root)}:{number}: missing or nonportable link: {target}')
    if fence:
        errors.append(f'{path.relative_to(root)}:{fence_line}: unclosed code fence')
    return errors


def main():
    errors, count = [], 0
    for directory, names, files in os.walk(ROOT):
        names[:] = [name for name in names if name not in EXCLUDED and not Path(directory, name).is_symlink()]
        for name in sorted(files):
            if name.endswith('.md'):
                count += 1
                errors.extend(check_markdown(Path(directory, name)))
    try:
        if TARGET.read_text(encoding='utf-8') != render():
            errors.append('UX ledger is stale: run python3 docs/scripts/render_acceptance.py')
    except (ValueError, KeyError, OSError) as exc:
        errors.append(f'UX ledger invalid: {exc}')
    if errors:
        print('\n'.join(errors), file=sys.stderr)
        return 1
    print(f'{count} Markdown files: local links/fences pass; UX ledger matches CSV.')
    print('Not checked: remote URLs, heading anchors, visual quality, or business correctness.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
