<script lang="ts">
  export type IconName =
    | 'back'
    | 'chevron-right'
    | 'chevron-down'
    | 'chevron-up'
    | 'close'
    | 'plus'
    | 'minus'
    | 'more'
    | 'settings'
    | 'folder'
    | 'file'
    | 'file-plus'
    | 'folder-plus'
    | 'search'
    | 'play'
    | 'stop'
    | 'check'
    | 'alert'
    | 'upload'
    | 'download'
    | 'trash'
    | 'undo'
    | 'redo'
    | 'code'
    | 'palette'
    | 'sparkles'
    | 'database'
    | 'sync'
    | 'globe'
    | 'keyboard-hide'
    | 'refresh'
    | 'maximize'
    | 'minimize'
    | 'logout'
    | 'share'
    | 'arrow-left'
    | 'arrow-right'
    | 'arrow-up'
    | 'arrow-down'
    | 'step-call'
    | 'step-end'
    | 'sliders'
    | 'backspace'
    | 'cursor-trackpad'
    | 'keyboard'
    | 'shift'
    | 'shift-caps'
    | 'enter'
    | 'tab'
    | 'mic';

  interface Props {
    name: IconName;
    size?: number;
    class?: string;
  }

  let { name, size = 18, class: className = '' }: Props = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.75"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  class={className}
>
  {#if name === 'back' || name === 'arrow-left'}
    <path d="M15 18l-6-6 6-6" />
  {:else if name === 'chevron-right' || name === 'arrow-right'}
    <path d="M9 18l6-6-6-6" />
  {:else if name === 'chevron-down' || name === 'arrow-down'}
    <path d="M6 9l6 6 6-6" />
  {:else if name === 'chevron-up' || name === 'arrow-up'}
    <path d="M18 15l-6-6-6 6" />
  {:else if name === 'close'}
    <path d="M18 6L6 18M6 6l12 12" />
  {:else if name === 'plus'}
    <path d="M12 5v14M5 12h14" />
  {:else if name === 'minus'}
    <path d="M5 12h14" />
  {:else if name === 'more'}
    <circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none" />
  {:else if name === 'settings'}
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  {:else if name === 'folder'}
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
  {:else if name === 'file'}
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
    <path d="M14 2v6h6" />
  {:else if name === 'file-plus'}
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
    <path d="M14 2v6h6M12 18v-6M9 15h6" />
  {:else if name === 'folder-plus'}
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
    <path d="M12 11v6M9 14h6" />
  {:else if name === 'search'}
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  {:else if name === 'play'}
    <polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none" />
  {:else if name === 'stop'}
    <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />
  {:else if name === 'check'}
    <path d="M20 6L9 17l-5-5" />
  {:else if name === 'alert'}
    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
    <path d="M12 9v4M12 17h.01" />
  {:else if name === 'upload'}
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <path d="M17 8l-5-5-5 5M12 3v12" />
  {:else if name === 'download'}
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <path d="M7 10l5 5 5-5M12 15V3" />
  {:else if name === 'trash'}
    <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
  {:else if name === 'undo'}
    <path d="M9 14L4 9l5-5" />
    <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
  {:else if name === 'redo'}
    <path d="M15 14l5-5-5-5" />
    <path d="M4 20v-7a4 4 0 0 1 4-4h12" />
  {:else if name === 'code'}
    <path d="M16 18l6-6-6-6M8 6l-6 6 6 6" />
  {:else if name === 'palette'}
    <circle cx="12" cy="12" r="9" />
    <path d="M12 3v18" />
  {:else if name === 'sparkles'}
    <path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z" />
  {:else if name === 'database'}
    <ellipse cx="12" cy="5" rx="8" ry="3" />
    <path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5" />
    <path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
  {:else if name === 'sync'}
    <path d="M21 12a9 9 0 0 1-15.4 6.4M3 12a9 9 0 0 1 15.4-6.4" />
    <path d="M16 5h3v3M8 19H5v-3" />
  {:else if name === 'globe'}
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
  {:else if name === 'keyboard-hide'}
    <rect x="2" y="4" width="20" height="12" rx="2" />
    <path d="M8 20l4 2 4-2" />
  {:else if name === 'refresh'}
    <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
    <path d="M21 3v5h-5" />
  {:else if name === 'maximize'}
    <path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3" />
  {:else if name === 'minimize'}
    <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
  {:else if name === 'logout'}
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
  {:else if name === 'share'}
    <path d="M12 3v12M8 7l4-4 4 4M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
  {:else if name === 'step-call'}
    <path d="M5 12h11M13 7l5 5-5 5" />
  {:else if name === 'step-end'}
    <path d="M5 5l10 7-10 7V5ZM19 5v14" />
  {:else if name === 'sliders'}
    <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
  {:else if name === 'backspace'}
    <path d="M21 5H9l-6 7 6 7h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2Z" />
    <path d="M18 9l-6 6M12 9l6 6" />
  {:else if name === 'cursor-trackpad'}
    <path d="M12 3v18" />
    <path d="M8 8l-4 4 4 4" />
    <path d="M16 8l4 4-4 4" />
  {:else if name === 'keyboard'}
    <rect x="2" y="5" width="20" height="14" rx="2" />
    <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M10 13h.01M14 13h.01M18 13h.01M8 16h8" />
  {:else if name === 'shift'}
    <path d="M12 4l8 8h-4v7H8v-7H4l8-8z" />
  {:else if name === 'shift-caps'}
    <path d="M12 4l8 8h-4v4H8v-4H4l8-8z" fill="currentColor" stroke="none" />
    <path d="M8 19h8" />
  {:else if name === 'enter'}
    <path d="M20 5v8a2 2 0 0 1-2 2H5" />
    <path d="M9 11l-4 4 4 4" />
  {:else if name === 'tab'}
    <path d="M4 12h13M13 7l5 5-5 5M20 6v12" />
  {:else if name === 'mic'}
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" />
  {/if}
</svg>
