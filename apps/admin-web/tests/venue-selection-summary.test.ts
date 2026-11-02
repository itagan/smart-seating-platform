import {describe,expect,it} from 'vitest';
import {createObject} from '../src/room-objects';
import {DEFAULT_VENUE_LAYERS} from '../src/venue-layers';
import {describeSelectionComposition,selectionComposition} from '../src/venue-selection-summary';

describe('venue selection composition', () => {
  it('summarizes mixed primary, equipment, locks and hidden facts without changing selection order', () => {
    const table=createObject('圆桌','table-primary',2,2), equipment=createObject('讲台','equipment-second',8,2);
    equipment.entity!.locked=true;
    const summary=selectionComposition({
      objects:[table,equipment],
      selectedIds:['equipment-second','table-primary'],
      primaryId:'table-primary',
      layers:{...DEFAULT_VENUE_LAYERS,tables:false},
    });
    expect(summary).toMatchObject({total:2,primaryName:table.entity!.name,tables:1,equipment:1,locked:1,hidden:1,mixed:true});
    expect(describeSelectionComposition(summary)).toContain('混合选择仅共同位置操作');
  });
});
