export type Locale = 'en' | 'ru' | 'uk';

export type TranslationParams = Record<string, string | number>;

export interface TranslationDict {
  'app.name': string;
  'app.tagline': string;
  'app.headline': string;
  'app.description': string;

  'phase.badge': string;
  'phase.statusLabel': string;
  'phase.ready': string;
  'phase.initializing': string;
  'phase.attention': string;
  'phase.summaryReady': string;
  'phase.summaryPending': string;
  'phase.summaryUnsupported': string;
  'phase.readinessCount': string;

  'coi.label': string;
  'coi.state.isolated': string;
  'coi.state.reloading': string;
  'coi.state.pending': string;
  'coi.state.unsupported': string;
  'coi.detail.isolated': string;
  'coi.detail.reloading': string;
  'coi.detail.pending': string;
  'coi.detail.unsupported': string;
  'coi.errorDetail': string;

  'sab.label': string;
  'sab.ready': string;
  'sab.unavailable': string;
  'sab.detail.ready': string;
  'sab.detail.unavailable': string;

  'sw.label': string;
  'sw.active': string;
  'sw.registering': string;
  'sw.detail.active': string;
  'sw.detail.registering': string;

  'offline.label': string;
  'offline.badgeReady': string;
  'offline.online': string;
  'offline.offline': string;
  'offline.detail.online': string;
  'offline.detail.offline': string;

  'arch.sectionTitle': string;
  'arch.storage.title': string;
  'arch.storage.desc': string;
  'arch.engines.title': string;
  'arch.engines.desc': string;
  'arch.visualizer.title': string;
  'arch.visualizer.desc': string;

  'language.label': string;
  'language.en': string;
  'language.ru': string;
  'language.uk': string;
  'language.short.en': string;
  'language.short.ru': string;
  'language.short.uk': string;

  'theme.label': string;
  'theme.system': string;
  'theme.dark': string;
  'theme.light': string;

  'common.cancel': string;
  'common.save': string;
  'common.create': string;
  'common.rename': string;
  'common.move': string;
  'common.delete': string;
  'common.close': string;
  'common.confirm': string;
  'common.export': string;
  'common.import': string;
  'common.back': string;
  'common.search': string;
  'common.loading': string;
  'common.error': string;

  'home.title': string;
  'home.newProject': string;
  'home.newProjectTitle': string;
  'home.importFiles': string;
  'home.exportAll': string;
  'home.settings': string;
  'home.emptyTitle': string;
  'home.emptyDesc': string;
  'home.filesCount': string;
  'home.updatedAt': string;
  'home.openProject': string;
  'home.deleteProject': string;
  'home.deleteProjectConfirm': string;
  'home.renameProject': string;
  'home.exportProject': string;
  'home.projectActions': string;
  'home.projectsListLabel': string;
  'home.projectName': string;
  'home.projectNamePlaceholder': string;
  'home.chooseTemplate': string;
  'home.exportAllSuccess': string;
  'home.importSuccess': string;
  'home.lang.web': string;
  'home.lang.typescript': string;
  'home.lang.python': string;
  'home.lang.cpp': string;
  'home.lang.empty': string;

  'time.justNow': string;
  'time.minutesAgo': string;
  'time.hoursAgo': string;
  'time.daysAgo': string;

  'templates.web.name': string;
  'templates.web.desc': string;
  'templates.typescript.name': string;
  'templates.typescript.desc': string;
  'templates.python.name': string;
  'templates.python.desc': string;
  'templates.cppConsole.name': string;
  'templates.cppConsole.desc': string;
  'templates.cppMulti.name': string;
  'templates.cppMulti.desc': string;
  'templates.empty.name': string;
  'templates.empty.desc': string;

  'workspace.tabs.code': string;
  'workspace.tabs.output': string;
  'workspace.tabs.preview': string;
  'workspace.tabs.memory': string;
  'workspace.run': string;
  'workspace.stop': string;
  'workspace.saved': string;
  'workspace.saving': string;
  'workspace.noFileOpen': string;
  'workspace.openFiles': string;
  'workspace.quickOpen': string;
  'workspace.placeholderOutput': string;
  'workspace.placeholderPreview': string;
  'workspace.placeholderMemory': string;

  'files.title': string;
  'files.newFile': string;
  'files.newFolder': string;
  'files.importIntoProject': string;
  'files.exportProject': string;
  'files.exportFile': string;
  'files.rename': string;
  'files.move': string;
  'files.delete': string;
  'files.namePrompt': string;
  'files.movePrompt': string;
  'files.deleteConfirm': string;
  'files.empty': string;
  'files.quickOpenTitle': string;
  'files.quickOpenPlaceholder': string;
  'files.quickOpenEmpty': string;
  'files.pathInvalid': string;
  'files.newFileTitle': string;
  'files.newFolderTitle': string;
  'files.renameTitle': string;
  'files.moveTitle': string;
  'files.deleteTitle': string;
  'files.newFilePlaceholder': string;
  'files.newFolderPlaceholder': string;
  'files.movePlaceholder': string;
  'files.entryActions': string;
  'files.folderToggle': string;
  'files.treeLabel': string;
  'files.contextMenuLabel': string;

  'editor.findPlaceholder': string;
  'editor.fontSizeLabel': string;
  'editor.binaryNotice': string;

  'accessory.undo': string;
  'accessory.redo': string;
  'accessory.tab': string;
  'accessory.snippets': string;
  'accessory.next': string;
  'accessory.arrowLeft': string;
  'accessory.arrowRight': string;
  'accessory.arrowUp': string;
  'accessory.arrowDown': string;
  'accessory.snippet.for': string;
  'accessory.snippet.if': string;
  'accessory.snippet.while': string;
  'accessory.snippet.function': string;
  'accessory.snippet.class': string;
  'accessory.snippet.print': string;

  'settings.title': string;
  'settings.tabs.general': string;
  'settings.tabs.storage': string;
  'settings.language': string;
  'settings.theme': string;
  'settings.fontSize': string;
  'settings.fontSizePx': string;
  'settings.fontSizeDecrease': string;
  'settings.fontSizeIncrease': string;
  'settings.accessoryMode': string;
  'settings.accessoryMode.auto': string;
  'settings.accessoryMode.always': string;
  'settings.accessoryMode.never': string;
  'settings.storageTitle': string;
  'settings.storageComingSoon': string;

  'preview.refresh': string;
  'preview.fullscreen': string;
  'preview.exitFullscreen': string;
  'preview.loading': string;
  'preview.empty': string;
  'preview.consoleForwarded': string;

  'console.title': string;
  'console.clear': string;
  'console.running': string;
  'console.idle': string;
  'console.exitCode': string;
  'console.stopped': string;
  'console.empty': string;
  'console.stdinToggle': string;
  'console.stdinPresets': string;
  'console.stdinBufferLabel': string;
  'console.stdinBufferPlaceholder': string;
  'console.stdinPromptPlaceholder': string;
  'console.stdinSend': string;
  'console.stdinEof': string;
  'console.stdinWaiting': string;
  'console.stdinActiveHint': string;
  'console.diagnosticsCount': string;

  'engine.downloading': string;
  'engine.downloadSkeletonTitle': string;
  'engine.downloadOfflineHint': string;
  'engine.progressMb': string;
  'engine.installing': string;
  'engine.ready': string;
  'engine.web.name': string;
  'engine.typescript.name': string;
  'engine.python.name': string;
  'engine.cpp.name': string;
}

export type TranslationKey = keyof TranslationDict;
