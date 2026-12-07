# Real iPhone Device Test Checklist (PocketIDE v1)

Run this checklist on a physical iPhone (iOS 18+ Safari) against the deployed GitHub Pages URL:
`https://eend1ch.github.io/pocket-ide/`

---

## 1. Install as PWA & First-Load Cross-Origin Isolation

- **1.1 First visit & automatic reload**
  - Open `https://eend1ch.github.io/pocket-ide/` in Safari (fresh tab / cleared website data).
  - Verify the isolation banner briefly appears (`Applying isolation headers...`) and the page automatically reloads once into an isolated session (banner disappears).
  - Result: `[ ] Pass  [ ] Fail`
  - Notes: ________________________________________________

- **1.2 Install to Home Screen & Standalone Launch**
  - Tap Share -> **Add to Home Screen** -> open **PocketIDE** from the Home Screen icon.
  - Verify it opens in standalone full-screen mode (no Safari URL bar), respects the Dynamic Island / notch and home indicator safe areas, and has zero horizontal scroll.
  - Result: `[ ] Pass  [ ] Fail`
  - Notes: ________________________________________________

- **1.3 Interface Languages (EN / RU / UK)**
  - Open Settings -> General and switch between **English**, **Русский**, and **Українська**.
  - Verify UI text updates cleanly without clipping or overflow.
  - Result: `[ ] Pass  [ ] Fail`
  - Notes: ________________________________________________

---

## 2. Python: Run, Interactive `input()`, and Memory Visualizer Trace

- **2.1 Python Starter Run**
  - Create a project from the **Python** template and tap **Run**.
  - Verify the download skeleton shows MB progress (`~12.3 MB`), finishes, and prints `factorial(5) = 120` and `squares = [1, 4, 9, 16, 25]`.
  - Result: `[ ] Pass  [ ] Fail`
  - Notes: ________________________________________________

- **2.2 Python Memory Visualizer Trace**
  - Switch to the **Memory** tab and tap **Trace Execution**.
  - Verify stack frames (`factorial`) build up and unwind when stepping backward with the slider / **Back** button, changed values highlight in amber, and portrait **Code / Memory** swipe + landscape side-by-side layout both render cleanly.
  - Optional: trace a small `class Node` linked list and confirm curved SVG arrows connect `Node` cards cleanly on retina iOS WebKit.
  - Result: `[ ] Pass  [ ] Fail`
  - Notes: ________________________________________________

---

## 3. C / C++: Hello World & Interactive `std::cin`

- **3.1 C++ Hello / Multi-file Build**
  - Create a **C++ Console** or **C++ Multi-file** project and tap **Run**.
  - Verify the Clang/LLVM engine (`~104 MB`) downloads with MB progress without Safari OOM/reloading the tab, compiles, and prints the expected output.
  - Edit `src/main.cpp` slightly and tap **Run** again; verify unchanged `.o` units report `cached` and the second build is noticeably faster.
  - Result: `[ ] Pass  [ ] Fail`
  - Notes: ________________________________________________

- **3.2 Interactive `std::cin`**
  - Run a program reading from `std::cin` (e.g., the **C++ Console** template without pre-filled stdin, or a simple `std::string name; std::cin >> name; std::cout << "Hi " << name << "\n";`).
  - Verify the **Program is waiting for input...** banner appears, type input into the stdin prompt, tap **Send**, and confirm the program resumes and prints the expected output.
  - Result: `[ ] Pass  [ ] Fail`
  - Notes: ________________________________________________

---

## 4. Persistence Across App Kill & Reopen (iOS Jetsam / Cold Restart)

- **4.1 Kill & Reopen PWA**
  - Swipe up to force-quit the PocketIDE PWA from the iOS App Switcher, wait 5 seconds, and reopen it from the Home Screen icon.
  - Verify your created Python and C++ projects and their edited files are still present in OPFS.
  - Result: `[ ] Pass  [ ] Fail`
  - Notes: ________________________________________________

- **4.2 Engine Cache Persistence (Including Airplane Mode)**
  - Enable **Airplane Mode** (or stay online and open Settings -> Storage).
  - Verify Python and C++ still show **Installed** without re-downloading, and run both a Python script and a C++ program cleanly offline.
  - Result: `[ ] Pass  [ ] Fail`
  - Notes: ________________________________________________

---

## 5. Storage Screen Numbers & Cleanup

- **5.1 Storage Bar & Breakdown**
  - Open **Settings -> Storage**.
  - Verify the usage bar and breakdown numbers are reasonable:
    - Python (`~12 MB`) + C/C++ (`~104 MB`) reflected in **Engines**
    - C++ `.o` cache reflected in **Build Cache**
    - User files reflected in **Projects**
  - Result: `[ ] Pass  [ ] Fail`
  - Notes: ________________________________________________

- **5.2 Engine Removal Updates Bar**
  - Tap **Remove** on one installed engine (e.g., Python).
  - Verify its status changes to **Not installed** and the **Engines** byte total & storage bar shrink immediately.
  - Result: `[ ] Pass  [ ] Fail`
  - Notes: ________________________________________________
