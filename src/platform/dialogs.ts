export interface FileFilter { name: string; extensions: string[] }

/** Native path pickers. Each resolves to null when the user cancels. */
export interface Dialogs {
  pickDirectory(title: string): Promise<string | null>;
  pickFile(title: string, filters: FileFilter[]): Promise<string | null>;
  saveFile(title: string, defaultName: string, filters: FileFilter[]): Promise<string | null>;
}
