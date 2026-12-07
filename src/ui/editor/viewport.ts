import type { AccessoryBarMode } from '../../core/meta/types';

export const KEYBOARD_HEIGHT_THRESHOLD_PX = 100;

export interface KeyboardMetrics {
  keyboardOpen: boolean;
  keyboardInset: number;
}

export function computeKeyboardMetrics(
  innerHeight: number,
  visualViewportHeight: number,
  visualViewportOffsetTop: number,
): KeyboardMetrics {
  if (
    !Number.isFinite(innerHeight) ||
    !Number.isFinite(visualViewportHeight) ||
    !Number.isFinite(visualViewportOffsetTop)
  ) {
    return { keyboardOpen: false, keyboardInset: 0 };
  }
  const occluded = Math.max(
    0,
    Math.round(innerHeight - visualViewportHeight - visualViewportOffsetTop),
  );
  const keyboardOpen = occluded >= KEYBOARD_HEIGHT_THRESHOLD_PX;
  return {
    keyboardOpen,
    keyboardInset: keyboardOpen ? occluded : 0,
  };
}

export interface AccessoryVisibilityInput {
  mode: AccessoryBarMode;
  activeTab: string;
  hasTextFile: boolean;
  overlayOpen: boolean;
  editorFocused: boolean;
  keyboardOpen: boolean;
  hardwareKeyboardDetected: boolean;
}

export function shouldShowAccessoryBar(input: AccessoryVisibilityInput): boolean {
  if (
    input.activeTab !== 'code' ||
    !input.hasTextFile ||
    input.overlayOpen ||
    input.mode === 'never'
  ) {
    return false;
  }
  if (input.mode === 'always') {
    return true;
  }
  return input.editorFocused && input.keyboardOpen && !input.hardwareKeyboardDetected;
}
