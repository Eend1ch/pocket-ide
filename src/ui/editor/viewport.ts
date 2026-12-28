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

export const KEYBOARD_SETTLE_MS = 120;
export const ACCESSORY_ROW_HEIGHT_PX = 52;
export const DEFAULT_BOTTOM_BAR_HEIGHT_PX = 60;

export interface WorkspaceBottomPaddingInput {
  keyboardOpen: boolean;
  keyboardInset: number;
  accessoryVisible: boolean;
  accessoryHeight?: number;
  bottomBarHeight?: number;
}

/**
 * Computes bottom padding for the code stage without depending on selection-strip
 * visibility, because selection actions share the exact same single 52px row.
 */
export function computeWorkspaceBottomPadding(
  input: WorkspaceBottomPaddingInput,
): number {
  if (!input.keyboardOpen || input.keyboardInset <= 0) {
    return 0;
  }
  const bottomBar = input.bottomBarHeight ?? DEFAULT_BOTTOM_BAR_HEIGHT_PX;
  const accessory = input.accessoryVisible
    ? (input.accessoryHeight ?? ACCESSORY_ROW_HEIGHT_PX)
    : 0;
  return Math.max(0, Math.round(input.keyboardInset - bottomBar) + accessory);
}
