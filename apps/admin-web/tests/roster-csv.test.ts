import { describe, expect, it } from 'vitest';
import { parseBatchRosterText, parseDelimitedRow } from '../src/seating/roster-csv';

describe('roster-csv', () => {
  it('保留连续空列并正确处理双引号内的逗号', () => {
    expect(parseDelimitedRow('张三,,研发中心,"VP, Sales",VIP', ',')).toEqual([
      '张三', '', '研发中心', 'VP, Sales', 'VIP',
    ]);
    expect(parseDelimitedRow('李四\t\t市场部\t"总监""A"""\t普通', '\t')).toEqual([
      '李四', '', '市场部', '总监"A"', '普通',
    ]);
  });

  it('无表头时留空工号不会导致部门和职务串列', () => {
    const parsed = parseBatchRosterText('张三,,研发中心,总监,VIP', {
      existingExternalIds: new Set(),
      registeredCustomColumns: [],
      mode: 'skip',
      idSuffix: '9999',
    });
    expect(parsed.usedHeader).toBe(false);
    expect(parsed.rows).toHaveLength(1);
    const row = parsed.rows[0];
    expect(row.error).toBeUndefined();
    expect(row.name).toBe('张三');
    expect(row.externalIdAuto).toBe(true);
    expect(row.externalId).toBe('IMP-001-9999');
    expect(row.department).toBe('研发中心');
    expect(row.title).toBe('总监');
    expect(row.vipLevel).toBe('VIP');
  });

  it('支持表头反向列序（编号,姓名）、自定义字段及 skip/upsert 模式切换', () => {
    const csv = [
      '编号,姓名,部门,职务,等级,状态,代表团',
      'P-001,王敏,战略部,副总裁,VVIP,CONFIRMED,华东团',
      'P-002,赵六,财务部,经理,普通,请假,华北团',
    ].join('\n');
    const skipRes = parseBatchRosterText(csv, {
      existingExternalIds: new Set(['p-001']),
      registeredCustomColumns: ['代表团'],
      mode: 'skip',
    });
    expect(skipRes.usedHeader).toBe(true);
    expect(skipRes.detectedCustomColumns).toEqual(['代表团']);
    expect(skipRes.rows[0].error).toContain('跳过');
    expect(skipRes.rows[1].error).toBeUndefined();
    expect(skipRes.rows[1].status).toBe('ABSENT');
    expect(skipRes.rows[1].customFields).toEqual({ 代表团: '华北团' });

    const upsertRes = parseBatchRosterText(csv, {
      existingExternalIds: new Set(['p-001']),
      registeredCustomColumns: ['代表团'],
      mode: 'upsert',
    });
    expect(upsertRes.rows[0].error).toBeUndefined();
    expect(upsertRes.rows[0].vipLevel).toBe('VIP');
    expect(upsertRes.rows[0].customFields).toEqual({ 代表团: '华东团' });
  });
});
