# Decision Record: Browser-Based C/C++ Toolchain

- **Status:** Accepted
- **Date:** 2026-12-05
- **Phase:** Phase 4 (C / C++)

## Context

PocketIDE v1 must compile and execute single- and multi-file C and C++20 projects completely client-side and offline inside iOS Safari 18+ WebKit with strict Cross-Origin Isolation (`COOP: same-origin`, `COEP: require-corp`). Requirements include:

1. Self-hosted assets stored in the Cache API without runtime CDN dependencies.
2. Separate compile/link steps capable of producing `.o` object files so unchanged translation units can be cached across builds.
3. Execution inside a dedicated Web Worker with synchronous `std::cin` / `scanf` support backed by `SharedArrayBuffer` + `Atomics.wait`, plus instant `Stop` termination on infinite loops.
4. Compatibility with WebKit memory constraints and standard C++20 library headers (`<iostream>`, `<vector>`, `<string>`, `<numeric>`).

## Candidates Evaluated

1. **`@yowasp/clang` (`22.0.0-git20695-13`) + `@bjorn3/browser_wasi_shim` (`0.4.2`)**
   - Ships an upstream LLVM/Clang 22 WASI toolchain (`clang`, `clang++`, `wasm-ld`, `ar`, etc.) with `wasi-libc` and `libc++` sysroot in `llvm-resources.tar` plus four compiled WebAssembly modules (`llvm.core.wasm` + `llvm.core2..4.wasm`).
   - Runs clang driver (`-c`, multi-TU `.o` compilation, link to `.wasm`) over an in-memory file tree with `stdout`/`stderr` byte callbacks.
   - Pairs cleanly with `@bjorn3/browser_wasi_shim` (~10-12 KB gzipped) to execute the compiled WASI `.wasm` binary with custom synchronous `StdinFd` and streaming `StdoutFd`/`StderrFd`.
2. **`wasm-clang` (`binji` / `schell/wasm-clang`)**
   - Uses an older LLVM ~8/10 build without modern C++20 standard library parity and relies on bespoke Emscripten glue / MemFS conventions rather than maintained npm ES modules.
3. **Emscripten WASM ports / remote compilation**
   - Remote compilation violates PocketIDE's offline-first guarantee; heavyweight Emscripten JS runtimes add higher bundle maintenance burden than modular WASI binaries.

## Verification Findings (Node.js 22 & Playwright WebKit iPhone 15)

We executed an end-to-end verification spike inside Playwright WebKit (`devices['iPhone 15']`, `crossOriginIsolated === true`, `COOP: same-origin`, `COEP: require-corp`):

1. **Asset Set & Self-Hosting (`104,399,981` bytes total):**
   - `bundle.js` (`253,926` B)
   - `llvm.core.wasm` (`74,467,624` B)
   - `llvm.core2.wasm` (`37,626` B)
   - `llvm.core3.wasm` (`5,458` B)
   - `llvm.core4.wasm` (`787` B)
   - `llvm-resources.tar` (`29,634,560` B, served with `Content-Type: application/x-tar`)
   - Note: `vite.config.ts` dev middleware, `scripts/serve-dist.mjs`, and `src/core/engines/cache.ts` all map `.tar` to `application/x-tar`.

2. **C++ Exception Runtime Finding (`-fno-exceptions` Required):**
   - Compiling multi-file C++20 code using `std::string` (`src/greeter.cpp`) without `-fno-exceptions` initially failed during `wasm-ld` with:
     ```
     wasm-ld: error: greeter.o: undefined symbol: __cxa_allocate_exception
     wasm-ld: error: greeter.o: undefined symbol: __cxa_throw
     ```
   - `@yowasp/clang`'s WebAssembly WASI sysroot omits zero-cost C++ exception unwinding tables and `libc++abi` throw runtime symbols.
   - Passing `-fno-exceptions` resolves the undefined symbols completely; STL headers (`<string>`, `<vector>`, `<iostream>`, `<numeric>`) compile, link, and run cleanly.
   - **Action:** The C++ compiler driver automatically appends `-fno-exceptions` to C++ compilation flags unless explicitly present.

3. **WebKit Performance & Multi-File Execution:**
   - **Multi-file C++20 build (`include/utils.hpp`, `src/math_utils.cpp`, `src/greeter.cpp`, `src/main.cpp`):**
     - Cold load + WASM compilation + `llvm-resources.tar` unpack + first TU compile: **11,782 ms**.
     - Remaining 2 TUs + `clang++` link to `program.wasm` (`590,967` B): **7,879 ms**.
     - Node link-only step (cached `.o` files): **~407 ms**.
   - **C17 (`clang -std=c17 -O1`):** Compiled, linked, and executed `printf` with exit code `0`.
   - **Interactive `std::cin`:** Custom `Fd` subclass over `@bjorn3/browser_wasi_shim` using `SharedArrayBuffer` + `Atomics.wait` blocked until stdin bytes arrived from the UI and resumed cleanly with output `"Hello, WebKit! sum=12\n"`.
   - WebKit loaded and retained the compiler without OOM crashes.

## Decision

Adopt **`@yowasp/clang@22.0.0-git20695-13`** paired with **`@bjorn3/browser_wasi_shim@0.4.2`**, packaged under `dist/engines/cpp-22.0.0-git20695-13/` and downloaded on demand into Cache API storage (`engine-cpp-22.0.0-git20695-13`).

### Key Architectural Choices

1. **Two-Worker Split (Compiler Worker + WASI Run Worker):**
   - Keeping `@yowasp/clang` initialized inside its own persistent module Worker preserves the unpacked sysroot and compiled LLVM modules (~104 MB) across repeated edits and incremental rebuilds.
   - Running user binaries in a lightweight, disposable WASI Run Worker allows `Stop` to terminate infinite loops via `worker.terminate()` without forcing a 12-second reload of LLVM on the next build.
2. **Per-Translation-Unit SHA-256 Object Cache (`.cache/build/<projectId>/`):**
   - Each `.cpp`/`.c` file is hashed with its compiler version, effective flags, source bytes, and all transitively resolved project headers (`#include "..."`).
   - Unchanged translation units reuse cached `.o` binaries directly from workspace storage and jump straight to linking.
3. **Automatic `-fno-exceptions` Injection for C++ Units:**
   - Applied automatically to C++ translation units (`.cpp`, `.cc`, `.cxx`) unless explicitly overridden.
