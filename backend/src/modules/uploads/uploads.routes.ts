import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { AppError } from '../../common/errors/app-error.js';
import { Envelope, StringEnum } from '../../common/schemas/common.js';
import { ok } from '../../common/utils/http.js';
import { sniffImage, STORAGE_FOLDERS } from './storage.js';

const uploadsRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.post(
    '/admin/uploads',
    {
      preHandler: app.authorize('uploads:create'),
      schema: {
        tags: ['Uploads', 'Admin'],
        summary: 'Upload an image (PNG, JPEG or WebP) and get its URL',
        description: 'multipart/form-data with one field named `file`. Use the URL for speaker photos, sponsor logos, gallery images and banners.',
        security: [{ bearerAuth: [] }],
        consumes: ['multipart/form-data'],
        response: { 201: Envelope(Type.Object({ url: Type.String(), contentType: Type.String(), size: Type.Integer() })) },
      },
    },
    async (req, reply) => {
      if (!req.isMultipart()) throw AppError.badRequest('Send multipart/form-data with a file field');
      const file = await req.file();
      if (!file) throw AppError.badRequest('No file uploaded', [{ field: 'file', message: 'Required' }]);
      const buf = await file.toBuffer(); // throws 413 past MAX_UPLOAD_MB
      const kind = sniffImage(buf);
      if (!kind) throw AppError.badRequest('Only PNG, JPEG and WebP images are allowed', [{ field: 'file', message: 'Unsupported type' }]);
      const stored = await app.services.storage.save(buf, { folder: 'images', ext: kind.ext, contentType: kind.contentType });
      await app.services.audit.record({ actorId: req.auth?.id, ip: req.ip }, 'upload.created', 'Upload', stored.key, { size: buf.length });
      return reply.code(201).send(ok({ url: stored.url, contentType: kind.contentType, size: buf.length }, 'Uploaded'));
    },
  );
};

/** Serves files saved by LocalStorage. Names are generated UUIDs, so the pattern is strict. */
export const localFilesRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const root = path.resolve(app.env.UPLOAD_DIR);
  const types: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf' };
  app.get(
    '/uploads/:folder/:file',
    {
      schema: {
        hide: true,
        params: Type.Object({
          folder: StringEnum(STORAGE_FOLDERS),
          file: Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(png|jpg|webp|pdf)$' }),
        }),
      },
    },
    async (req, reply) => {
      const full = path.join(root, req.params.folder, req.params.file);
      if (!full.startsWith(root + path.sep)) throw AppError.notFound('File');
      const info = await stat(full).catch(() => null);
      if (!info?.isFile()) throw AppError.notFound('File');
      const ext = req.params.file.split('.').pop()!;
      return reply
        .header('Content-Type', types[ext]!)
        .header('Content-Length', info.size)
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cross-Origin-Resource-Policy', 'cross-origin')
        .send(createReadStream(full));
    },
  );
};

export default uploadsRoutes;
