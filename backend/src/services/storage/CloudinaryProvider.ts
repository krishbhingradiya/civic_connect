import { v2 as cloudinary } from 'cloudinary';
import { FileUploadInput, FileUploadResult, IStorageProvider } from './types';
import { env } from '../../config/env';

export class CloudinaryProvider implements IStorageProvider {
  constructor() {
    if (env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET) {
      cloudinary.config({
        cloud_name: env.CLOUDINARY_CLOUD_NAME,
        api_key: env.CLOUDINARY_API_KEY,
        api_secret: env.CLOUDINARY_API_SECRET,
      });
    }
  }

  validateFile(file: FileUploadInput): { valid: boolean; error?: string } {
    if (!file?.buffer || file.buffer.length === 0) {
      return { valid: false, error: 'Uploaded file is empty' };
    }

    const mimetype = String(file.mimetype || '').toLowerCase();
    const isImage = mimetype.startsWith('image/');
    const isAudio = mimetype.startsWith('audio/');
    const isVideo = mimetype.startsWith('video/');

    if (!isImage && !isAudio && !isVideo) {
      return { valid: false, error: `Unsupported media type: ${file.mimetype || 'unknown'}` };
    }

    const maxMb = isAudio
      ? env.MAX_AUDIO_SIZE_MB
      : isVideo
      ? env.MAX_VIDEO_SIZE_MB
      : env.MAX_IMAGE_SIZE_MB;

    if (file.size > maxMb * 1024 * 1024) {
      return { valid: false, error: `File size exceeds ${maxMb}MB limit` };
    }
    return { valid: true };
  }

  async uploadFile(file: FileUploadInput): Promise<FileUploadResult> {
    const validation = this.validateFile(file);
    if (!validation.valid) {
      throw new Error(validation.error || 'Invalid file');
    }

    const mimetype = String(file.mimetype || '').toLowerCase();
    const isAudio = mimetype.startsWith('audio/');
    const isVideo = mimetype.startsWith('video/');
    // Cloudinary classifies both video/* and audio/* under resource_type: 'video'
    const resourceType: 'image' | 'video' = isAudio || isVideo ? 'video' : 'image';

    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder: 'civicconnect',
          resource_type: resourceType,
        },
        (error, result) => {
          if (error || !result) {
            return reject(error || new Error('Cloudinary upload failed'));
          }
          resolve({
            url: result.secure_url,
            provider: 'cloudinary',
            publicId: result.public_id,
            mimeType: file.mimetype,
            sizeBytes: result.bytes || file.size,
            filename: result.original_filename || file.originalname,
          });
        }
      );

      uploadStream.end(file.buffer);
    });
  }

  async deleteFile(publicId: string): Promise<boolean> {
    try {
      const res = await cloudinary.uploader.destroy(publicId, { resource_type: 'image' });
      if (res.result === 'ok') return true;
      const videoRes = await cloudinary.uploader.destroy(publicId, { resource_type: 'video' });
      return videoRes.result === 'ok';
    } catch (e) {
      console.warn('Cloudinary delete error:', e);
      return false;
    }
  }

  getFileUrl(publicId: string): string {
    return cloudinary.url(publicId, { secure: true });
  }
}
