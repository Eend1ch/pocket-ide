import type {
  Frame,
  HeapObject,
  PrimitiveValue,
  Step,
  Trace,
  TraceEventKind,
} from '../../core/trace/types';

export interface BuildPythonTraceRunnerOptions {
  entryPath: string;
  maxSteps: number;
  maxHeapCollectionItems: number;
}

export interface ParsePythonTraceOptions {
  entry: string;
  sources: Record<string, string>;
  limit: number;
}

interface RawTracePayload {
  steps?: unknown;
  truncated?: unknown;
  truncationReason?: unknown;
  error?: unknown;
}

/**
 * Generates a self-contained Python script that executes `entryPath` inside
 * Pyodide under `sys.settrace`, capturing execution steps, call frames,
 * reachable heap objects (with cycle protection), stdout, and exceptions.
 */
export function buildPythonTraceRunnerScript(
  options: BuildPythonTraceRunnerOptions,
): string {
  const entryPathLiteral = JSON.stringify(options.entryPath);
  const maxSteps = Math.max(1, Math.floor(options.maxSteps));
  const maxHeapItems = Math.max(1, Math.floor(options.maxHeapCollectionItems));

  return `
def __pocket_run_trace():
    import importlib
    import json
    import linecache
    import math
    import os
    import sys
    import traceback
    import types

    entry_path = ${entryPathLiteral}
    max_steps = ${maxSteps}
    max_heap_items = ${maxHeapItems}
    max_str_len = 500
    max_safe_int = 9007199254740991

    class _PocketIdeStepLimitReached(BaseException):
        pass

    class _TraceStream:
        def __init__(self, target, chunks):
            self._target = target
            self._chunks = chunks
            self.encoding = getattr(target, "encoding", "utf-8")
            self.errors = getattr(target, "errors", "replace")

        def write(self, s):
            if not isinstance(s, str):
                s = str(s)
            if s:
                self._chunks.append(s)
                if self._target is not None:
                    try:
                        self._target.write(s)
                    except Exception:
                        pass
            return len(s)

        def writelines(self, lines):
            for line in lines:
                self.write(line)

        def flush(self):
            if self._target is not None and hasattr(self._target, "flush"):
                try:
                    self._target.flush()
                except Exception:
                    pass

        def isatty(self):
            return False

        def fileno(self):
            raise OSError("fileno not supported")

    sys.stdout = sys.__stdout__
    sys.stderr = sys.__stderr__
    sys.stdin = sys.__stdin__

    # Evict cached project modules so edits on disk reload cleanly each trace.
    for mod_name, mod in list(sys.modules.items()):
        if mod_name == "__main__":
            continue
        mod_file = getattr(mod, "__file__", None)
        if isinstance(mod_file, str) and (
            mod_file == "/project" or mod_file.startswith("/project/")
        ):
            del sys.modules[mod_name]
            continue
        mod_path = getattr(mod, "__path__", None)
        if mod_path is not None:
            try:
                if any(
                    isinstance(p, str)
                    and (p == "/project" or p.startswith("/project/"))
                    for p in mod_path
                ):
                    del sys.modules[mod_name]
            except Exception:
                pass

    importlib.invalidate_caches()
    linecache.clearcache()

    sys.path[:] = [p for p in sys.path if p != "/project"]
    sys.path.insert(0, "/project")
    os.chdir("/project")

    prev_argv = sys.argv
    sys.argv = [entry_path]

    saved_stdout = sys.stdout
    saved_stderr = sys.stderr
    saved_stdin = sys.stdin
    prev_main = sys.modules.get("__main__")
    prev_trace = sys.gettrace()

    stdout_chunks = []
    stderr_chunks = []

    state = {
        "steps": [],
        "next_frame_seq": 1,
        "active_frame_ids": {},
        "next_heap_seq": 1,
        "prev_objs_by_id": {},
        "in_tracer": False,
        "truncated": False,
        "truncation_reason": None,
        "error": None,
    }

    def _normalize_user_file(filename):
        if not isinstance(filename, str) or not filename or filename.startswith("<"):
            return None
        norm = filename.replace(chr(92), "/")
        if norm.startswith("/project/"):
            rel = norm[9:]
        elif not norm.startswith("/"):
            joined = os.path.normpath(os.path.join("/project", norm)).replace(chr(92), "/")
            if not joined.startswith("/project/"):
                return None
            rel = joined[9:]
        else:
            return None
        if not rel or "/__pycache__/" in norm or rel.endswith(".pyc"):
            return None
        return rel

    def _safe_repr(val, max_len=120):
        try:
            text = repr(val)
        except Exception:
            text = f"<{type(val).__name__}>"
        if len(text) > max_len:
            return text[: max_len - 3] + "..."
        return text

    def _safe_ref_repr(val, is_instance=False):
        cls = type(val)
        if is_instance and getattr(cls, "__repr__", None) is object.__repr__:
            return f"<{cls.__name__}>"
        if isinstance(val, (list, tuple, set, frozenset, dict)):
            try:
                if len(val) > max_heap_items:
                    return f"<{cls.__name__} len={len(val)}>"
            except Exception:
                return f"<{cls.__name__}>"
        return _safe_repr(val, 80)

    def _extract_instance_fields(val, serialize_fn):
        fields = []
        seen = set()
        has_container = False

        try:
            obj_dict = object.__getattribute__(val, "__dict__")
        except Exception:
            obj_dict = None

        if isinstance(obj_dict, dict):
            has_container = True
            for k, v in list(obj_dict.items()):
                if not isinstance(k, str) or k.startswith("__"):
                    continue
                seen.add(k)
                fields.append({"name": k, "value": serialize_fn(v)})

        cls = type(val)
        for base in cls.__mro__:
            slots = base.__dict__.get("__slots__")
            if not slots:
                continue
            has_container = True
            if isinstance(slots, str):
                slots = (slots,)
            for slot_name in slots:
                if (
                    not isinstance(slot_name, str)
                    or slot_name in ("__dict__", "__weakref__")
                    or slot_name.startswith("__")
                    or slot_name in seen
                ):
                    continue
                seen.add(slot_name)
                try:
                    slot_val = object.__getattribute__(val, slot_name)
                except Exception:
                    continue
                fields.append({"name": slot_name, "value": serialize_fn(slot_val)})

        if not has_container:
            mod_name = getattr(cls, "__module__", "")
            mod = sys.modules.get(mod_name) if isinstance(mod_name, str) else None
            mod_file = getattr(mod, "__file__", None) if mod is not None else None
            if mod_name == "__main__" or (
                isinstance(mod_file, str) and mod_file.startswith("/project/")
            ):
                has_container = True

        return has_container, fields

    def _record_step(frame, rel_file, event, arg):
        curr_heap = {}
        curr_objs_by_id = {}
        prev_objs_by_id = state["prev_objs_by_id"]

        def _alloc_heap_id(obj):
            obj_py_id = id(obj)
            existing = curr_objs_by_id.get(obj_py_id)
            if existing is not None:
                return existing[0], False
            prev = prev_objs_by_id.get(obj_py_id)
            if prev is not None and prev[1] is obj:
                heap_id = prev[0]
            else:
                heap_id = f"obj_{state['next_heap_seq']}"
                state["next_heap_seq"] += 1
            curr_objs_by_id[obj_py_id] = (heap_id, obj)
            return heap_id, True

        def _serialize_value(val):
            if val is None:
                return {"kind": "none", "repr": "None"}

            if isinstance(val, bool):
                return {
                    "kind": "bool",
                    "value": bool(val),
                    "repr": "True" if val else "False",
                }

            if isinstance(val, int):
                if -max_safe_int <= val <= max_safe_int:
                    return {"kind": "number", "value": val, "repr": str(val)}
                text = str(val)
                return {"kind": "number", "value": text, "repr": text}

            if isinstance(val, float):
                text = repr(val)
                if math.isnan(val) or math.isinf(val):
                    return {"kind": "number", "value": text, "repr": text}
                return {"kind": "number", "value": val, "repr": text}

            if isinstance(val, complex):
                return {
                    "kind": "special",
                    "typeName": "complex",
                    "repr": _safe_repr(val, 120),
                }

            if isinstance(val, str):
                if len(val) > max_str_len:
                    clipped = val[:max_str_len]
                    return {
                        "kind": "string",
                        "value": clipped,
                        "repr": _safe_repr(val[: max_str_len - 3] + "...", 512),
                    }
                return {
                    "kind": "string",
                    "value": val,
                    "repr": _safe_repr(val, 512),
                }

            if isinstance(val, (bytes, bytearray, memoryview)):
                return {
                    "kind": "special",
                    "typeName": type(val).__name__,
                    "repr": _safe_repr(val, 120),
                }

            if isinstance(val, range):
                return {
                    "kind": "special",
                    "typeName": "range",
                    "repr": _safe_repr(val, 120),
                }

            if isinstance(val, types.ModuleType):
                return {
                    "kind": "special",
                    "typeName": "module",
                    "repr": f"<module {getattr(val, '__name__', '?')}>",
                }

            if isinstance(val, types.FunctionType):
                fn_name = getattr(val, "__name__", None) or "lambda"
                return {
                    "kind": "special",
                    "typeName": "function",
                    "repr": f"<fn {fn_name}>",
                }

            if isinstance(
                val,
                (
                    types.MethodType,
                    types.BuiltinFunctionType,
                    types.BuiltinMethodType,
                ),
            ):
                fn_name = getattr(val, "__name__", None) or _safe_repr(val, 60)
                return {
                    "kind": "special",
                    "typeName": "function",
                    "repr": f"<fn {fn_name}>",
                }

            if isinstance(val, type):
                return {
                    "kind": "special",
                    "typeName": "class",
                    "repr": f"<class {getattr(val, '__name__', '?')}>",
                }

            if isinstance(
                val,
                (types.GeneratorType, types.CoroutineType, types.AsyncGeneratorType),
            ):
                return {
                    "kind": "special",
                    "typeName": type(val).__name__,
                    "repr": f"<{type(val).__name__}>",
                }

            if isinstance(val, BaseException):
                return {
                    "kind": "special",
                    "typeName": type(val).__name__,
                    "repr": _safe_repr(val, 120),
                }

            if isinstance(val, (list, tuple, set, frozenset)):
                heap_id, is_new = _alloc_heap_id(val)
                ref_repr = _safe_ref_repr(val, is_instance=False)
                if is_new:
                    kind = (
                        "list"
                        if isinstance(val, list)
                        else "tuple"
                        if isinstance(val, tuple)
                        else "set"
                    )
                    heap_entry = {
                        "id": heap_id,
                        "kind": kind,
                        "typeName": type(val).__name__,
                        "items": [],
                    }
                    curr_heap[heap_id] = heap_entry
                    items = []
                    truncated_col = False
                    try:
                        for idx, item in enumerate(val):
                            if idx >= max_heap_items:
                                truncated_col = True
                                break
                            items.append(_serialize_value(item))
                    except Exception:
                        pass
                    heap_entry["items"] = items
                    if truncated_col:
                        heap_entry["truncated"] = True
                return {"kind": "ref", "id": heap_id, "repr": ref_repr}

            if isinstance(val, dict):
                heap_id, is_new = _alloc_heap_id(val)
                ref_repr = _safe_ref_repr(val, is_instance=False)
                if is_new:
                    heap_entry = {
                        "id": heap_id,
                        "kind": "dict",
                        "typeName": type(val).__name__,
                        "entries": [],
                    }
                    curr_heap[heap_id] = heap_entry
                    entries = []
                    truncated_col = False
                    try:
                        for idx, (k, v) in enumerate(list(val.items())):
                            if idx >= max_heap_items:
                                truncated_col = True
                                break
                            entries.append(
                                {
                                    "key": _serialize_value(k),
                                    "value": _serialize_value(v),
                                }
                            )
                    except Exception:
                        pass
                    heap_entry["entries"] = entries
                    if truncated_col:
                        heap_entry["truncated"] = True
                return {"kind": "ref", "id": heap_id, "repr": ref_repr}

            heap_id, is_new = _alloc_heap_id(val)
            if is_new:
                curr_heap[heap_id] = None
                has_container, fields = _extract_instance_fields(val, _serialize_value)
                if has_container:
                    curr_heap[heap_id] = {
                        "id": heap_id,
                        "kind": "instance",
                        "className": type(val).__name__,
                        "fields": fields,
                    }
                else:
                    curr_heap.pop(heap_id, None)
                    curr_objs_by_id.pop(id(val), None)
                    return {
                        "kind": "special",
                        "typeName": type(val).__name__,
                        "repr": _safe_repr(val, 120),
                    }
            else:
                if heap_id not in curr_heap and id(val) not in curr_objs_by_id:
                    return {
                        "kind": "special",
                        "typeName": type(val).__name__,
                        "repr": _safe_repr(val, 120),
                    }

            return {
                "kind": "ref",
                "id": heap_id,
                "repr": _safe_ref_repr(val, is_instance=True),
            }

        raw_frames = []
        cursor = frame
        while cursor is not None:
            cursor_rel = _normalize_user_file(cursor.f_code.co_filename)
            if cursor_rel is not None:
                raw_frames.append((cursor, cursor_rel))
            cursor = cursor.f_back
        raw_frames.reverse()

        active_ids = state["active_frame_ids"]
        live_py_ids = {id(f) for f, _ in raw_frames}
        for stale_id in list(active_ids.keys()):
            if stale_id not in live_py_ids:
                del active_ids[stale_id]

        serialized_frames = []
        for f_obj, f_rel in raw_frames:
            f_py_id = id(f_obj)
            frame_id = active_ids.get(f_py_id)
            if frame_id is None:
                frame_id = f"f{state['next_frame_seq']}"
                state["next_frame_seq"] += 1
                active_ids[f_py_id] = frame_id

            locals_list = []
            try:
                local_items = list(f_obj.f_locals.items())
            except Exception:
                local_items = []

            for var_name, var_val in local_items:
                if not isinstance(var_name, str) or var_name.startswith("__"):
                    continue
                if isinstance(var_val, types.ModuleType):
                    continue
                locals_list.append(
                    {"name": var_name, "value": _serialize_value(var_val)}
                )

            f_line = f_obj.f_lineno
            if not isinstance(f_line, int) or f_line <= 0:
                f_line = f_obj.f_code.co_firstlineno or 1

            frame_dict = {
                "id": frame_id,
                "name": f_obj.f_code.co_name or "<module>",
                "file": f_rel,
                "line": f_line,
                "locals": locals_list,
            }
            if event == "return" and f_obj is frame:
                frame_dict["returnValue"] = _serialize_value(arg)

            serialized_frames.append(frame_dict)

        state["prev_objs_by_id"] = curr_objs_by_id

        if event == "return":
            active_ids.pop(id(frame), None)

        step_line = frame.f_lineno
        if not isinstance(step_line, int) or step_line <= 0:
            step_line = frame.f_code.co_firstlineno or 1

        step_dict = {
            "index": len(state["steps"]),
            "line": step_line,
            "file": rel_file,
            "event": event,
            "frames": serialized_frames,
            "heap": {k: v for k, v in curr_heap.items() if v is not None},
            "stdout": "".join(stdout_chunks),
        }

        if event == "exception" and isinstance(arg, tuple) and len(arg) >= 2:
            exc_type_obj = arg[0]
            exc_val_obj = arg[1]
            exc_name = getattr(exc_type_obj, "__name__", str(exc_type_obj))
            try:
                exc_msg = str(exc_val_obj)
            except Exception:
                exc_msg = ""
            step_dict["exception"] = {
                "type": exc_name,
                "message": exc_msg,
            }

        state["steps"].append(step_dict)

    def _trace_dispatch(frame, event, arg):
        if state["in_tracer"] or state["truncated"]:
            return None
        rel_file = _normalize_user_file(frame.f_code.co_filename)
        if rel_file is None:
            return None
        if event not in ("call", "line", "return", "exception"):
            return _trace_dispatch

        if len(state["steps"]) >= max_steps:
            state["truncated"] = True
            state["truncation_reason"] = "max_steps"
            sys.settrace(None)
            raise _PocketIdeStepLimitReached()

        state["in_tracer"] = True
        try:
            _record_step(frame, rel_file, event, arg)
        finally:
            state["in_tracer"] = False

        return _trace_dispatch

    main_mod = types.ModuleType("__main__")
    main_mod.__file__ = entry_path
    main_mod.__package__ = None
    main_mod.__builtins__ = __builtins__
    sys.modules["__main__"] = main_mod

    sys.stdout = _TraceStream(saved_stdout, stdout_chunks)
    sys.stderr = _TraceStream(saved_stderr, stderr_chunks)

    try:
        with open(entry_path, "r", encoding="utf-8") as entry_file:
            source_text = entry_file.read()
        code_obj = compile(source_text, entry_path, "exec")
        sys.settrace(_trace_dispatch)
        try:
            exec(code_obj, main_mod.__dict__, main_mod.__dict__)
        finally:
            sys.settrace(None)
    except _PocketIdeStepLimitReached:
        pass
    except SystemExit as exc:
        if exc.code not in (None, 0):
            state["truncated"] = True
            state["truncation_reason"] = "error"
            state["error"] = f"SystemExit: {exc.code}"
            if not isinstance(exc.code, int):
                saved_stderr.write(f"{exc.code}\\n")
    except BaseException as exc:
        tb = exc.__traceback__
        if tb is not None:
            tb = tb.tb_next
        lines = traceback.format_exception(type(exc), exc, tb)
        saved_stderr.write("".join(lines))
        state["truncated"] = True
        state["truncation_reason"] = "error"
        try:
            exc_msg = str(exc)
        except Exception:
            exc_msg = ""
        state["error"] = (
            f"{type(exc).__name__}: {exc_msg}" if exc_msg else type(exc).__name__
        )
    finally:
        sys.settrace(prev_trace)
        sys.argv = prev_argv
        if prev_main is not None:
            sys.modules["__main__"] = prev_main
        else:
            sys.modules.pop("__main__", None)
        for stream in (sys.stdout, sys.stderr):
            try:
                if stream is not None and hasattr(stream, "flush"):
                    stream.flush()
            except Exception:
                pass
        sys.stdout = saved_stdout
        sys.stderr = saved_stderr
        sys.stdin = saved_stdin
        for stream in (saved_stdout, saved_stderr):
            try:
                if stream is not None and hasattr(stream, "flush"):
                    stream.flush()
            except Exception:
                pass

    payload = {
        "steps": state["steps"],
        "truncated": state["truncated"],
        "truncationReason": state["truncation_reason"],
        "error": state["error"],
    }
    return json.dumps(payload, allow_nan=False)

__pocket_run_trace()
`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeTraceEventKind(raw: unknown): TraceEventKind {
  if (
    raw === 'line' ||
    raw === 'call' ||
    raw === 'return' ||
    raw === 'exception'
  ) {
    return raw;
  }
  return 'line';
}

function normalizePrimitiveValue(raw: unknown): PrimitiveValue {
  if (!isRecord(raw)) {
    return { kind: 'none', repr: 'None' };
  }

  switch (raw.kind) {
    case 'none':
      return {
        kind: 'none',
        repr: typeof raw.repr === 'string' ? raw.repr : 'None',
      };
    case 'bool':
      return {
        kind: 'bool',
        value: Boolean(raw.value),
        repr:
          typeof raw.repr === 'string'
            ? raw.repr
            : raw.value
              ? 'True'
              : 'False',
      };
    case 'number': {
      const value =
        typeof raw.value === 'number' || typeof raw.value === 'string'
          ? raw.value
          : 0;
      return {
        kind: 'number',
        value,
        repr: typeof raw.repr === 'string' ? raw.repr : String(value),
      };
    }
    case 'string': {
      const value = typeof raw.value === 'string' ? raw.value : '';
      return {
        kind: 'string',
        value,
        repr: typeof raw.repr === 'string' ? raw.repr : JSON.stringify(value),
      };
    }
    case 'ref':
      return {
        kind: 'ref',
        id: typeof raw.id === 'string' ? raw.id : '',
        repr: typeof raw.repr === 'string' ? raw.repr : '<ref>',
      };
    case 'special':
      return {
        kind: 'special',
        typeName:
          typeof raw.typeName === 'string' ? raw.typeName : 'object',
        repr: typeof raw.repr === 'string' ? raw.repr : '<object>',
      };
    default:
      return {
        kind: 'special',
        typeName: 'unknown',
        repr: typeof raw.repr === 'string' ? raw.repr : String(raw),
      };
  }
}

function normalizeFrame(raw: unknown, fallbackIndex: number): Frame {
  if (!isRecord(raw)) {
    return {
      id: `f${fallbackIndex}`,
      name: '<module>',
      file: '',
      line: 1,
      locals: [],
    };
  }

  const locals: Array<{ name: string; value: PrimitiveValue }> = [];
  if (Array.isArray(raw.locals)) {
    for (const item of raw.locals) {
      if (isRecord(item) && typeof item.name === 'string') {
        locals.push({
          name: item.name,
          value: normalizePrimitiveValue(item.value),
        });
      }
    }
  }

  const line =
    typeof raw.line === 'number' && Number.isFinite(raw.line) && raw.line > 0
      ? Math.floor(raw.line)
      : 1;

  const frame: Frame = {
    id: typeof raw.id === 'string' ? raw.id : `f${fallbackIndex}`,
    name: typeof raw.name === 'string' ? raw.name : '<module>',
    file: typeof raw.file === 'string' ? raw.file : '',
    line,
    locals,
  };

  if (raw.returnValue !== undefined) {
    frame.returnValue = normalizePrimitiveValue(raw.returnValue);
  }

  return frame;
}

function normalizeHeapObject(id: string, raw: unknown): HeapObject | null {
  if (!isRecord(raw)) {
    return null;
  }

  const objId = typeof raw.id === 'string' ? raw.id : id;

  if (raw.kind === 'list' || raw.kind === 'tuple' || raw.kind === 'set') {
    const items = Array.isArray(raw.items)
      ? raw.items.map((item) => normalizePrimitiveValue(item))
      : [];
    const obj: HeapObject = {
      id: objId,
      kind: raw.kind,
      typeName: typeof raw.typeName === 'string' ? raw.typeName : raw.kind,
      items,
      ...(raw.truncated === true ? { truncated: true } : {}),
    };
    return obj;
  }

  if (raw.kind === 'dict') {
    const entries: Array<{ key: PrimitiveValue; value: PrimitiveValue }> = [];
    if (Array.isArray(raw.entries)) {
      for (const entry of raw.entries) {
        if (isRecord(entry)) {
          entries.push({
            key: normalizePrimitiveValue(entry.key),
            value: normalizePrimitiveValue(entry.value),
          });
        }
      }
    }
    return {
      id: objId,
      kind: 'dict',
      typeName: typeof raw.typeName === 'string' ? raw.typeName : 'dict',
      entries,
      ...(raw.truncated === true ? { truncated: true } : {}),
    };
  }

  if (raw.kind === 'instance') {
    const fields: Array<{ name: string; value: PrimitiveValue }> = [];
    if (Array.isArray(raw.fields)) {
      for (const field of raw.fields) {
        if (isRecord(field) && typeof field.name === 'string') {
          fields.push({
            name: field.name,
            value: normalizePrimitiveValue(field.value),
          });
        }
      }
    }
    return {
      id: objId,
      kind: 'instance',
      className:
        typeof raw.className === 'string' ? raw.className : 'object',
      fields,
    };
  }

  return {
    id: objId,
    kind: raw.kind === 'function' ? 'function' : 'other',
    typeName: typeof raw.typeName === 'string' ? raw.typeName : 'object',
    repr: typeof raw.repr === 'string' ? raw.repr : '<object>',
  };
}

function normalizeStep(raw: unknown, idx: number): Step {
  if (!isRecord(raw)) {
    return {
      index: idx,
      line: 1,
      file: '',
      event: 'line',
      frames: [],
      heap: {},
      stdout: '',
    };
  }

  const frames = Array.isArray(raw.frames)
    ? raw.frames.map((frame, fIdx) => normalizeFrame(frame, fIdx))
    : [];

  const heap: Record<string, HeapObject> = {};
  if (isRecord(raw.heap)) {
    for (const [key, val] of Object.entries(raw.heap)) {
      const normalized = normalizeHeapObject(key, val);
      if (normalized) {
        heap[key] = normalized;
      }
    }
  }

  const line =
    typeof raw.line === 'number' && Number.isFinite(raw.line) && raw.line > 0
      ? Math.floor(raw.line)
      : 1;

  const step: Step = {
    index:
      typeof raw.index === 'number' && Number.isFinite(raw.index)
        ? Math.floor(raw.index)
        : idx,
    line,
    file: typeof raw.file === 'string' ? raw.file : '',
    event: normalizeTraceEventKind(raw.event),
    frames,
    heap,
    stdout: typeof raw.stdout === 'string' ? raw.stdout : '',
  };

  if (isRecord(raw.exception)) {
    step.exception = {
      type:
        typeof raw.exception.type === 'string' ? raw.exception.type : 'Error',
      message:
        typeof raw.exception.message === 'string' ? raw.exception.message : '',
    };
  }

  return step;
}

/**
 * Parses JSON serialized by the Python `sys.settrace` runner into a typed `Trace`.
 */
export function parsePythonTracePayload(
  jsonStr: string,
  options: ParsePythonTraceOptions,
): Trace {
  const { entry, sources, limit } = options;

  if (!jsonStr || !jsonStr.trim()) {
    return {
      lang: 'python',
      entry,
      sources,
      steps: [],
      truncated: true,
      truncationReason: 'error',
      limit,
      error: 'Empty Python trace payload.',
    };
  }

  let parsed: RawTracePayload;
  try {
    parsed = JSON.parse(jsonStr) as RawTracePayload;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      lang: 'python',
      entry,
      sources,
      steps: [],
      truncated: true,
      truncationReason: 'error',
      limit,
      error: `Failed to parse Python trace JSON: ${message}`,
    };
  }

  if (!isRecord(parsed)) {
    return {
      lang: 'python',
      entry,
      sources,
      steps: [],
      truncated: true,
      truncationReason: 'error',
      limit,
      error: 'Invalid Python trace payload.',
    };
  }

  const rawSteps = Array.isArray(parsed.steps) ? parsed.steps : [];
  const steps = rawSteps.map((step, idx) => normalizeStep(step, idx));

  const truncated = Boolean(parsed.truncated);
  const truncationReason =
    parsed.truncationReason === 'max_steps' ||
    parsed.truncationReason === 'error'
      ? parsed.truncationReason
      : undefined;
  const error =
    typeof parsed.error === 'string' && parsed.error.length > 0
      ? parsed.error
      : undefined;

  return {
    lang: 'python',
    entry,
    sources,
    steps,
    truncated,
    ...(truncationReason ? { truncationReason } : {}),
    limit,
    ...(error ? { error } : {}),
  };
}
