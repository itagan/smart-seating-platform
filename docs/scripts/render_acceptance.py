#!/usr/bin/env python3
"""Render the acceptance ledger from its sole editable CSV source."""
import argparse
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'product/需求与验收追踪表.csv'
TARGET = ROOT / 'product/需求与验收追踪表.md'


def render():
    with SOURCE.open(encoding='utf-8-sig', newline='') as stream:
        rows = list(csv.DictReader(stream))
    ids = [row['编号'] for row in rows]
    if len(ids) != len(set(ids)):
        raise ValueError('Duplicate acceptance IDs')
    expected = [f'UX{i:02}' for i in range(1, len(rows) + 1)]
    if ids != expected:
        raise ValueError('Acceptance IDs must remain ordered and continuous')
    def cell(value):
        return value.replace('|', '&#124;').replace('\r', '').replace('\n', '<br>')
    output = [
        '# 需求与验收追踪表', '',
        '<!-- GENERATED: edit 需求与验收追踪表.csv, then run docs/scripts/render_acceptance.py -->', '',
        '本页由 [CSV](需求与验收追踪表.csv) 自动生成，禁止手工维护重复条目。版本变化见[版本记录](../CHANGELOG.md)。', '',
        '“已演示”只覆盖声明的本地样例，不等于生产通过；“待实现”包括未完成的验收子句。历史原型旅程矩阵见[原型交付说明](原型开发交付说明.md)。', '',
        '| 编号 | 轮次/范围 | 场景与页面 | 流程/图号 | 状态 | 证据与限制 | 完整验收依据 |',
        '| --- | --- | --- | --- | --- | --- | --- |',
    ]
    for row in rows:
        values = [row['编号'], row['轮次'] + ' / ' + row['范围'],
                  row['需求场景'] + ' / ' + row['页面状态'],
                  row['流程'] + ' / ' + row['设计图号'], row['原型验收状态'],
                  row['证据/限制'], row['完整验收依据']]
        output.append('| ' + ' | '.join(map(cell, values)) + ' |')
    return '\n'.join(output) + '\n'


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    content = render()
    if args.check:
        if TARGET.read_text() != content:
            raise SystemExit('Acceptance Markdown is stale; regenerate it.')
        print('Acceptance ledger matches CSV.')
    else:
        TARGET.write_text(content)
        print(f'Generated {TARGET.name}.')
