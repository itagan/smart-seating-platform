import type {RoomObject} from './room-core';
import {objectVisible,type VenueLayers} from './venue-layers';

export interface SelectionCompositionInput {
  objects: readonly RoomObject[];
  selectedIds: readonly string[];
  primaryId: string;
  layers: VenueLayers;
}

export interface SelectionComposition {
  total: number;
  primaryName: string;
  tables: number;
  equipment: number;
  locked: number;
  hidden: number;
  seats: number;
  mixed: boolean;
}

export function selectionComposition(input: SelectionCompositionInput): SelectionComposition {
  const selected = new Set(input.selectedIds);
  const objects = input.objects.filter(o => selected.has(o.entityId));
  const primary = objects.find(o => o.entityId === input.primaryId) || objects[0];
  const seats = objects.reduce((total,o)=>total+(o.entity?.seats.length||0),0);
  const tables = objects.filter(o=>!!o.entity?.seats.length).length;
  return {
    total: objects.length,
    primaryName: primary?.entity?.name || primary?.entityId || '',
    tables,
    equipment: objects.length-tables,
    locked: objects.filter(o=>o.entity?.locked).length,
    hidden: objects.filter(o=>!objectVisible(o,input.layers)).length,
    seats,
    mixed: tables>0 && tables<objects.length,
  };
}

export function describeSelectionComposition(summary: SelectionComposition): string {
  const parts = [
    `主选 ${summary.primaryName || '无'}`,
    `${summary.tables} 桌组`,
    `${summary.equipment} 设备`,
    `${summary.seats} 业务席位`,
  ];
  if (summary.locked) parts.push(`${summary.locked} 布局锁定`);
  if (summary.hidden) parts.push(`${summary.hidden} 已隐藏`);
  if (summary.mixed) parts.push('混合选择仅共同位置操作');
  return parts.join(' · ');
}
