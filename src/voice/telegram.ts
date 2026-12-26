// Downloads a file by its Telegram file_id. The bot token is part of both URLs and Bun puts the URL
// into fetch errors, so every failure is replaced by an error that carries no URL and no cause.

const API = 'https://api.telegram.org';
/** The Bot API itself refuses getFile above 20 MB. */
const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;

export class VoiceDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VoiceDownloadError';
  }
}

export class VoiceTooLargeError extends VoiceDownloadError {
  constructor(maxBytes: number) {
    super(`Telegram file is larger than ${maxBytes} bytes`);
    this.name = 'VoiceTooLargeError';
  }
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

export async function downloadTelegramFile(options: {
  botToken: string;
  fileId: string;
  maxBytes?: number;
  timeoutMs?: number;
}): Promise<Uint8Array> {
  const { botToken, fileId } = options;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const signal = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const metaResponse = await fetch(
      `${API}/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`,
      { signal },
    );
    const meta: unknown = await metaResponse.json();
    const result = field(meta, 'result');
    const filePath = field(result, 'file_path');
    if (typeof filePath !== 'string') {
      const description = field(meta, 'description');
      if (typeof description === 'string' && description.includes('file is too big')) {
        throw new VoiceTooLargeError(maxBytes);
      }
      throw new VoiceDownloadError(`Telegram getFile failed: HTTP ${metaResponse.status}`);
    }
    const size = field(result, 'file_size');
    if (typeof size === 'number' && size > maxBytes) throw new VoiceTooLargeError(maxBytes);

    const fileResponse = await fetch(`${API}/file/bot${botToken}/${filePath}`, { signal });
    if (!fileResponse.ok) {
      throw new VoiceDownloadError(`Telegram file download failed: HTTP ${fileResponse.status}`);
    }
    const data = new Uint8Array(await fileResponse.arrayBuffer());
    if (data.byteLength > maxBytes) throw new VoiceTooLargeError(maxBytes);
    return data;
  } catch (error) {
    if (error instanceof VoiceDownloadError) throw error;
    const reason = error instanceof Error ? error.name : 'unknown error';
    throw new VoiceDownloadError(`Telegram file download failed: ${reason}`);
  }
}
