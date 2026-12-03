import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import CanvasOnboardingModal from './CanvasOnboardingModal';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('CanvasOnboardingModal smooth close motion', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    jest.useFakeTimers();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    jest.useRealTimers();
  });

  it('keeps dialog mounted with is-closing class during leave animation before unmounting', () => {
    const onClose = jest.fn();
    act(() => {
      root.render(<CanvasOnboardingModal open={true} onClose={onClose} />);
    });

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.classList.contains('metro-onboarding-backdrop')).toBe(true);
    expect(dialog?.classList.contains('is-closing')).toBe(false);

    // Close triggers smooth leave animation rather than instant DOM removal
    act(() => {
      root.render(<CanvasOnboardingModal open={false} onClose={onClose} />);
    });
    const closingDialog = document.body.querySelector('[role="dialog"]');
    expect(closingDialog).not.toBeNull();
    expect(closingDialog?.classList.contains('is-closing')).toBe(true);

    // After leave duration elapses, DOM unmounts cleanly
    act(() => {
      jest.advanceTimersByTime(170);
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });
});
