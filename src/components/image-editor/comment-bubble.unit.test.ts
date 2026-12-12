import { describe, expect, it } from 'vitest';

import { bubbleKeySaves, focusLeavesBubble } from './comment-bubble';

describe('comment bubble keyboard and focus', () => {
  it('saves on Escape from anywhere in the bubble, and on Enter from the text field', () => {
    expect(bubbleKeySaves('Escape', false)).toBe(true); // focus on ×
    expect(bubbleKeySaves('Escape', true)).toBe(true);
    expect(bubbleKeySaves('Enter', true)).toBe(true);
    expect(bubbleKeySaves('Enter', false)).toBe(false); // Enter on × deletes instead
    expect(bubbleKeySaves('a', true)).toBe(false);
  });

  it('saves when focus moves to another control but not inside it or to nowhere', () => {
    const inside = {} as Node;
    const bubble = { contains: (node: Node | null) => node === inside };
    expect(focusLeavesBubble(bubble, {} as Node)).toBe(true);
    expect(focusLeavesBubble(bubble, inside)).toBe(false);
    expect(focusLeavesBubble(bubble, null)).toBe(false);
    expect(focusLeavesBubble(null, {} as Node)).toBe(false);
  });
});
