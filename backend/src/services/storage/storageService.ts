import { env } from '../../config/env';
import { metricsRegistry } from '../../middleware/observability';
import { CloudinaryProvider } from './CloudinaryProvider';
import { LocalStorageProvider } from './LocalStorageProvider';
import { FileUploadInput, FileUploadResult, IStorageProvider } from './types';

export class StorageService implements IStorageProvider {
  private provider: IStorageProvider;
  private activeProviderName: 'cloudinary' | 'local';

  constructor() {
    if (
      env.STORAGE_PROVIDER === 'cloudinary' &&
      env.CLOUDINARY_CLOUD_NAME &&
      env.CLOUDINARY_API_KEY &&
      env.CLOUDINARY_API_SECRET
    ) {
      this.provider = new CloudinaryProvider();
      this.activeProviderName = 'cloudinary';
    } else {
      if (env.NODE_ENV === 'production') {
        console.warn(
          '⚠️ [Storage] Falling back to LocalStorageProvider in production. Configure CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET for persistent media.'
        );
      }
      this.provider = new LocalStorageProvider();
      this.activeProviderName = 'local';
    }
  }

  getProviderName(): 'cloudinary' | 'local' {
    return this.activeProviderName;
  }

  async uploadFile(file: FileUploadInput): Promise<FileUploadResult> {
    try {
      const result = await this.provider.uploadFile(file);
      metricsRegistry.recordUpload(true);
      return result;
    } catch (err) {
      metricsRegistry.recordUpload(false);
      throw err;
    }
  }

  // Alias for convenient usage
  async upload(file: FileUploadInput): Promise<FileUploadResult> {
    return this.uploadFile(file);
  }

  async deleteFile(publicIdOrUrl: string): Promise<boolean> {
    // Preserve backward compatibility for historical local /uploads/* URLs even after enabling Cloudinary
    if (publicIdOrUrl?.startsWith('/uploads/') && this.activeProviderName !== 'local') {
      return new LocalStorageProvider().deleteFile(publicIdOrUrl);
    }
    return this.provider.deleteFile(publicIdOrUrl);
  }

  getFileUrl(publicIdOrFilename: string): string {
    return this.provider.getFileUrl(publicIdOrFilename);
  }

  validateFile(file: FileUploadInput): { valid: boolean; error?: string } {
    return this.provider.validateFile(file);
  }
}

export const storageService = new StorageService();
export * from './types';
