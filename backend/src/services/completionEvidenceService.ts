import { storageService } from './storage/storageService';
import { LifecycleError } from './complaintLifecycleService';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);
const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/ogg']);
const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024; // 10MB

/**
 * Validates file buffer magic bytes against declared MIME type.
 */
export function hasValidMediaMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (!buffer || buffer.length < 12) return false;
  const mime = mimeType.toLowerCase();

  if (mime === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mime === 'image/png') {
    return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  }
  if (mime === 'image/webp') {
    return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  }
  if (mime === 'image/heic' || mime === 'image/heif') {
    return buffer.toString('ascii', 4, 8) === 'ftyp';
  }
  if (mime === 'video/mp4' || mime === 'video/quicktime') {
    return buffer.toString('ascii', 4, 8) === 'ftyp' || buffer.toString('ascii', 4, 8) === 'moov';
  }
  if (mime === 'video/webm') {
    return buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;
  }
  if (mime === 'video/ogg') {
    return buffer.toString('ascii', 0, 4) === 'OggS';
  }
  return false;
}

function isTrustedStoredUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.startsWith('/uploads/')) return true;
  if (trimmed.startsWith('https://res.cloudinary.com/')) return true;
  return false;
}

export interface ParsedCompletionMedia {
  photos: string[];
  videos: string[];
  firstPhotoBuffer?: Buffer;
}

/**
 * Validates and persists completion evidence from multipart files and/or base64 data URLs.
 * Rejects arbitrary external image URLs and spoofed/corrupted file buffers.
 */
export async function processCompletionMedia(input: {
  files?: Express.Multer.File[];
  bodyPhotos?: any;
  bodyVideos?: any;
}): Promise<ParsedCompletionMedia> {
  const photos: string[] = [];
  const videos: string[] = [];
  let firstPhotoBuffer: Buffer | undefined;

  // 1. Multipart files (preferred)
  if (input.files && Array.isArray(input.files)) {
    for (const file of input.files) {
      const mime = (file.mimetype || '').toLowerCase();
      const isImage = ALLOWED_IMAGE_MIMES.has(mime);
      const isVideo = ALLOWED_VIDEO_MIMES.has(mime);
      if (!isImage && !isVideo) {
        throw new LifecycleError(400, 'UNSUPPORTED_MEDIA_TYPE', `Unsupported evidence MIME type: ${file.mimetype}`);
      }
      if (!file.buffer || file.buffer.length === 0 || file.buffer.length > MAX_EVIDENCE_BYTES) {
        throw new LifecycleError(400, 'INVALID_FILE_SIZE', 'Evidence file is empty or exceeds 10MB limit.');
      }
      if (!hasValidMediaMagicBytes(file.buffer, mime)) {
        throw new LifecycleError(400, 'INVALID_IMAGE_EVIDENCE', `File '${file.originalname}' failed binary signature validation.`);
      }

      const uploaded = await storageService.uploadFile({
        buffer: file.buffer,
        originalname: file.originalname,
        mimetype: mime,
        size: file.size,
      });

      if (isVideo) {
        videos.push(uploaded.url);
      } else {
        photos.push(uploaded.url);
        if (!firstPhotoBuffer) firstPhotoBuffer = file.buffer;
      }
    }
  }

  // 2. Base64 data URLs or trusted internal storage URLs from JSON body
  const parseList = (raw: any): string[] => {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw.filter((v) => typeof v === 'string' && v.trim());
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((v) => typeof v === 'string' && v.trim());
      } catch {
        // single string
      }
      return raw.trim() ? [raw.trim()] : [];
    }
    return [];
  };

  const handleStringMedia = async (item: string, prefix: string) => {
    const trimmed = item.trim();
    if (trimmed.startsWith('data:')) {
      const matches = trimmed.match(/^data:([^;]+);base64,(.+)$/i);
      if (!matches) {
        throw new LifecycleError(400, 'INVALID_EVIDENCE_DATA', 'Malformed base64 media payload.');
      }
      const mime = matches[1].trim().toLowerCase();
      const isImage = ALLOWED_IMAGE_MIMES.has(mime);
      const isVideo = ALLOWED_VIDEO_MIMES.has(mime);
      if (!isImage && !isVideo) {
        throw new LifecycleError(400, 'UNSUPPORTED_MEDIA_TYPE', `Unsupported base64 media MIME type: ${mime}`);
      }
      const buffer = Buffer.from(matches[2], 'base64');
      if (buffer.length === 0 || buffer.length > MAX_EVIDENCE_BYTES) {
        throw new LifecycleError(400, 'INVALID_FILE_SIZE', 'Encoded evidence exceeds size limits.');
      }
      if (!hasValidMediaMagicBytes(buffer, mime)) {
        throw new LifecycleError(400, 'INVALID_IMAGE_EVIDENCE', 'Encoded media failed binary signature validation.');
      }
      const ext = isVideo ? (mime.includes('webm') ? 'webm' : 'mp4') : mime.includes('png') ? 'png' : 'jpg';
      const uploaded = await storageService.uploadFile({
        buffer,
        originalname: `${prefix}_${Date.now()}.${ext}`,
        mimetype: mime,
        size: buffer.length,
      });
      if (isVideo) videos.push(uploaded.url);
      else {
        photos.push(uploaded.url);
        if (!firstPhotoBuffer) firstPhotoBuffer = buffer;
      }
      return;
    }

    if (!isTrustedStoredUrl(trimmed)) {
      throw new LifecycleError(
        400,
        'EXTERNAL_EVIDENCE_URL_REJECTED',
        'Arbitrary external URLs are not accepted as completion evidence. Upload live photo/video evidence.'
      );
    }

    const isVid = trimmed.endsWith('.webm') || trimmed.endsWith('.mp4') || trimmed.endsWith('.mov');
    if (isVid) videos.push(trimmed);
    else photos.push(trimmed);
  };

  for (const p of parseList(input.bodyPhotos)) {
    await handleStringMedia(p, 'live_photo');
  }
  for (const v of parseList(input.bodyVideos)) {
    await handleStringMedia(v, 'live_video');
  }

  return { photos, videos, firstPhotoBuffer };
}
