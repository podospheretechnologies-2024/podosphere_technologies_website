/** Files somebody drags in from their computer. A dragged post or thumbnail has none. */
export function dragHasFiles(data: Pick<DataTransfer, 'types'> | null): boolean {
  return Boolean(data?.types.includes('Files'));
}

/** Text that only says which files were copied. A Mac puts the names of copied files next to them. */
function onlyNames(text: string, files: readonly File[]): boolean {
  const names = new Set(files.map((file) => file.name));
  return text
    .split(/\r?\n|\r/)
    .filter((line) => line.trim())
    .every((line) => names.has(line.trim().split(/[\\/]/).pop()!));
}

/**
 * The files of a paste, or none when it is a paste of text. Word and Excel put a picture of the
 * text next to it; whoever pastes that wants the text.
 */
export function pastedFiles(data: Pick<DataTransfer, 'files' | 'getData'> | null): File[] {
  const files = Array.from(data?.files ?? []);
  if (files.length === 0) return [];
  return onlyNames(data!.getData('text/plain'), files) ? files : [];
}
