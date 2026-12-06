export type ProjectLang = 'web' | 'typescript' | 'python' | 'cpp' | 'empty';

export type TemplateId =
  | 'web'
  | 'typescript'
  | 'python'
  | 'python-visualizer'
  | 'cpp-console'
  | 'cpp-multifile'
  | 'empty';

export interface ProjectConfig {
  name: string;
  lang: ProjectLang;
  entry: string;
  sources?: string[];
  include?: string[];
  flags?: string[];
  stdinPresets?: string[];
}

export interface ProjectTemplate {
  id: TemplateId;
  lang: ProjectLang;
  nameKey: string;
  descKey: string;
  config: Omit<ProjectConfig, 'name'>;
  files: Record<string, string>;
}
