import { describe, expect, it } from 'vitest';
import { useVenuePanels } from '../src/venue/useVenuePanels';

describe('venue panel session layout', () => {
  it('restores independent preferences after leaving focus', () => {
    const panels = useVenuePanels();
    panels.toggle('resources');
    panels.focused.value = true;
    expect(panels.inspectorVisible.value).toBe(false);
    panels.focused.value = false;
    expect(panels.resourcesVisible.value).toBe(false);
    expect(panels.inspectorVisible.value).toBe(true);
  });
  it('an explicit resource request leaves focus without hiding the inspector', () => {
    const panels = useVenuePanels();
    panels.focused.value = true;
    panels.toggle('resources');
    expect(panels.focused.value).toBe(false);
    expect(panels.resourcesVisible.value).toBe(true);
    expect(panels.inspectorVisible.value).toBe(true);
  });
});
