// WR-20: saving a file. Where the browser offers a save-file picker the page
// uses it; elsewhere the finished bytes are saved as a download. Both get the
// same bytes from the same writers.

export interface SaveFilePickerOptions {
  suggestedName?: string;
  types?: { description: string; accept: Record<string, string[]> }[];
}

/** The picker, where the browser has one (Chrome and Edge on desktop computers). */
const picker = (): ((options?: SaveFilePickerOptions) => Promise<FileSystemFileHandle>) | undefined =>
  (window as unknown as { showSaveFilePicker?: (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandle> }).showSaveFilePicker;

/** Whether this browser offers the save-file picker. */
export function hasSavePicker(): boolean {
  return typeof picker() === 'function';
}

/** Asks where to save; null when the user cancels. Only call where hasSavePicker() holds. */
export async function pickFile(options: SaveFilePickerOptions): Promise<FileSystemFileHandle | null> {
  try {
    return await picker()!.call(window, options);
  } catch {
    return null; // cancelled
  }
}

/** Saves finished bytes as a download, under the suggested name. */
export function download(name: string, parts: BlobPart[], type: string): void {
  const url = URL.createObjectURL(new Blob(parts, { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  // The download has its own copy of the bytes once it starts; the address is released a little later.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const MIME: Record<'3mf' | 'stl' | 'json' | 'zip' | 'txt', string> = {
  '3mf': 'model/3mf',
  stl: 'model/stl',
  json: 'application/json',
  zip: 'application/zip',
  txt: 'text/plain;charset=utf-8',
};

/**
 * PG-01: saves text as UTF-8, with the save-file picker where there is one,
 * or as a download of the same bytes. Says what happened, or null when the
 * user cancelled the picker.
 */
export async function saveText(name: string, text: string, description: string): Promise<string | null> {
  const bytes = new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
  if (!hasSavePicker()) {
    download(name, [bytes], MIME.txt);
    return `Downloaded ${name}.`;
  }
  const handle = await pickFile({ suggestedName: name, types: [{ description, accept: { 'text/plain': ['.txt'] } }] });
  if (!handle) return null;
  const writable = await handle.createWritable();
  await writable.write(bytes);
  await writable.close();
  return `Saved ${handle.name}.`;
}
