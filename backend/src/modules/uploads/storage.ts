import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { v2 as cloudinary } from 'cloudinary';
import type { Env } from '../../config/env.js';

export type StoredFile = { url: string; key: string };

export interface Storage {
  save(data: Buffer, opts: { folder: StorageFolder; ext: FileExt; contentType: string }): Promise<StoredFile>;
}

export const STORAGE_FOLDERS = ['images', 'certificates'] as const;
export type StorageFolder = (typeof STORAGE_FOLDERS)[number];
export const FILE_EXTS = ['png', 'jpg', 'webp', 'pdf'] as const;
export type FileExt = (typeof FILE_EXTS)[number];

/** Files on local disk, served by GET /uploads/:folder/:file. Fine for development and a single VPS. */
export class LocalStorage implements Storage {
  constructor(
    private readonly dir: string,
    private readonly publicBase: string,
  ) {}

  async save(data: Buffer, { folder, ext }: { folder: StorageFolder; ext: FileExt }) {
    const name = `${randomUUID()}.${ext}`;
    const target = path.resolve(this.dir, folder);
    await mkdir(target, { recursive: true });
    await writeFile(path.join(target, name), data, { flag: 'wx' });
    return { key: `${folder}/${name}`, url: `${this.publicBase}/uploads/${folder}/${name}` };
  }
}

export class CloudinaryStorage implements Storage {
  constructor(private readonly env: Env) {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
  }

  save(data: Buffer, { folder, ext }: { folder: StorageFolder; ext: FileExt }): Promise<StoredFile> {
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: `${this.env.CLOUDINARY_FOLDER}/${folder}`,
          public_id: randomUUID(),
          resource_type: ext === 'pdf' ? 'raw' : 'image',
          format: ext === 'pdf' ? undefined : ext,
          overwrite: false,
        },
        (err, res) => (err || !res ? reject(err ?? new Error('Upload failed')) : resolve({ url: res.secure_url, key: res.public_id })),
      );
      stream.end(data);
    });
  }
}

export const createStorage = (env: Env): Storage =>
  env.STORAGE_DRIVER === 'cloudinary' ? new CloudinaryStorage(env) : new LocalStorage(env.UPLOAD_DIR, env.PUBLIC_API_URL);

/** Identify an image by its first bytes; never trust the client's filename or MIME type. */
export function sniffImage(buf: Buffer): { ext: FileExt; contentType: string } | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return { ext: 'png', contentType: 'image/png' };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', contentType: 'image/jpeg' };
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP')
    return { ext: 'webp', contentType: 'image/webp' };
  return null;
}
