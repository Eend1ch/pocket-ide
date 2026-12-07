# Real iPhone Device Test Checklist - UX Round 2

Run this short manual checklist on a physical iPhone in both **iOS Safari tab** and **Home Screen standalone PWA** modes. Mark `[Pass]` / `[Fail]` and add short notes for each item that cannot be fully reproduced in headless WebKit.

---

## 1. Navigation & Running State
- [ ] **History Back & iOS edge-swipe (Safari tab + standalone PWA)**: Open a project -> open Settings -> swipe back from left edge: goes cleanly from Settings -> Workspace -> Home without exiting the app. Result: `[Pass / Fail]` | Note: `_____`
- [ ] **Reload restores last project**: Inside a project, reload/reopen app -> opens straight back into the last project and active file. Result: `[Pass / Fail]` | Note: `_____`
- [ ] **Close Project clears restore**: Open Files drawer -> tap **Close Project** -> reload app -> stays on Home instead of re-opening the closed project. Result: `[Pass / Fail]` | Note: `_____`
- [ ] **Running Stop + leave confirmation**: Run a Python/C++ loop producing stdout -> tap header Back or edge-swipe -> **Stop & Leave** dialog appears cleanly; Cancel keeps running, Confirm stops worker and exits. Result: `[Pass / Fail]` | Note: `_____`

## 2. Bottom Area & Soft Keyboard (`visualViewport`)
- [ ] **Single compact swipeable row above keyboard**: Tap into `.py`/`.cpp` code -> single scrollable extra-keys row docks flush above the iOS keyboard (no second row, hidden when keyboard dismisses). Result: `[Pass / Fail]` | Note: `_____`
- [ ] **Header & tabbar collapse while typing**: While software keyboard is open in Code tab, top header and bottom tab bar hide cleanly so maximum code lines remain visible, and reappear when keyboard closes. Result: `[Pass / Fail]` | Note: `_____`

## 3. Safari Toolbar & Layout Jumps
- [ ] **No header jump (~96px vs ~181px) in Safari tab**: Scroll Home list and long code files so Safari's URL bar collapses/expands -> top bar and bottom tab bar stay fixed with proper top/bottom safe-area insets and zero disappearing bars. Result: `[Pass / Fail]` | Note: `_____`

## 4. Typing Smoothness & Hidden Perf Overlay
- [ ] **Fluid keystroke latency**: Type rapidly in a 200+ line file -> zero noticeable stutter between keystrokes and debounced Save pill update. Result: `[Pass / Fail]` | Note: `_____`
- [ ] **Hidden Perf HUD (5 taps)**: In Settings -> General, tap **PocketIDE v0.1.0** 5 times -> compact FPS / Long tasks / Input delay overlay toggles on/off cleanly. Result: `[Pass / Fail]` | Note: `_____`

## 5. Selection & Gestures
- [ ] **Toolbar taps keep focus & selection**: Select a word, then tap symbols, Undo/Redo, or selection strip keys -> keyboard stays open and selection/edit applies without dropping focus. Result: `[Pass / Fail]` | Note: `_____`
- [ ] **Double-tap / triple-tap & caret scroll-into-view**: Double-tap selects word, triple-tap selects full line, and tapping near the bottom of the screen scrolls the caret cleanly above the keyboard + bar. Result: `[Pass / Fail]` | Note: `_____`
- [ ] **Selection strip actions**: With text selected, **Indent**, **Outdent**, **Comment**, **Duplicate**, **Move ↑**, **Move ↓** execute accurately. Result: `[Pass / Fail]` | Note: `_____`

## 6. Settings UI
- [ ] **Single-row sticky tabs & wrapped theme previews**: Switch EN/RU/UK tabs in Settings -> tabs stay single-row without truncated labels; theme descriptions wrap completely; each card's Light/Dark switch toggles its 3-line mini syntax preview independently. Result: `[Pass / Fail]` | Note: `_____`
