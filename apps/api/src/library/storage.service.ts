import {
  CopyObjectCommand,
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { ApiEnv, Logger } from '@studyos/config';
import { AppError } from '../common/app-error.js';
import { API_ENV, API_LOGGER } from '../config/tokens.js';

export const DEFAULT_UPLOAD_URL_TTL_SECONDS = 300;
export const MAX_UPLOAD_URL_TTL_SECONDS = 300;
export const DEFAULT_READ_URL_TTL_SECONDS = 60;
export const MAX_READ_URL_TTL_SECONDS = 60;

export interface StorageAdapter {
  ensureBucketExists(): Promise<void>;
  createUploadUrl(key: string, contentType: string, expiresSeconds?: number): Promise<string>;
  createReadUrl(key: string, expiresSeconds?: number): Promise<string>;
  getObjectBytes(key: string, maxBytes: number): Promise<Buffer>;
  putObjectBytes(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  copyObject(srcKey: string, destKey: string): Promise<void>;
  deleteObject(key: string): Promise<void>;
}

function assertValidObjectKey(key: string): void {
  const trimmed = key.trim();
  if (
    trimmed.length === 0 ||
    trimmed !== key ||
    trimmed.startsWith('/') ||
    trimmed.includes('\0') ||
    trimmed.split('/').some((seg) => seg === '..' || seg === '.' || seg.length === 0)
  ) {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid object storage key');
  }
}

function getS3HttpStatus(error: unknown): number | undefined {
  if (error !== null && typeof error === 'object' && '$metadata' in error) {
    const metadata = (error as { $metadata?: unknown }).$metadata;
    if (
      metadata !== null &&
      typeof metadata === 'object' &&
      'httpStatusCode' in metadata &&
      typeof metadata.httpStatusCode === 'number'
    ) {
      return metadata.httpStatusCode;
    }
  }
  return undefined;
}

function getS3ErrorName(error: unknown): string {
  if (error instanceof Error && error.name.length > 0) {
    return error.name;
  }
  return 'UnknownS3Error';
}

function isNotFoundS3Error(error: unknown): boolean {
  const status = getS3HttpStatus(error);
  const name = getS3ErrorName(error);
  return (
    status === 404 ||
    name === 'NotFound' ||
    name === 'NoSuchBucket' ||
    name === 'NoSuchKey'
  );
}

function isBucketAlreadyExistsError(error: unknown): boolean {
  const status = getS3HttpStatus(error);
  const name = getS3ErrorName(error);
  return (
    status === 409 ||
    name === 'BucketAlreadyOwnedByYou' ||
    name === 'BucketAlreadyExists'
  );
}

function encodeCopySource(bucket: string, srcKey: string): string {
  const encodedKey = srcKey
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${bucket}/${encodedKey}`;
}

@Injectable()
export class StorageService implements StorageAdapter, OnModuleDestroy {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly maxReadTtlSeconds: number;
  private readonly logger: Logger;
  private bucketReadyPromise: Promise<void> | null = null;

  public constructor(
    @Inject(API_ENV) env: ApiEnv,
    @Inject(API_LOGGER) logger: Logger,
  ) {
    this.bucket = env.S3_BUCKET;
    this.logger = logger;
    this.maxReadTtlSeconds = Math.max(
      1,
      Math.min(env.S3_PRESIGN_TTL_SECONDS, MAX_READ_URL_TTL_SECONDS),
    );

    const hasExplicitCredentials =
      typeof env.S3_ACCESS_KEY_ID === 'string' &&
      env.S3_ACCESS_KEY_ID.length > 0 &&
      typeof env.S3_SECRET_ACCESS_KEY === 'string' &&
      env.S3_SECRET_ACCESS_KEY.length > 0;

    this.client = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      ...(hasExplicitCredentials
        ? {
            credentials: {
              accessKeyId: env.S3_ACCESS_KEY_ID!,
              secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
            },
          }
        : {}),
    });
  }

  public async ensureBucketExists(): Promise<void> {
    if (this.bucketReadyPromise !== null) {
      return this.bucketReadyPromise;
    }

    const pending = this.checkOrCreateBucket().catch((error: unknown) => {
      this.bucketReadyPromise = null;
      throw error;
    });
    this.bucketReadyPromise = pending;
    return pending;
  }

  public async createUploadUrl(
    key: string,
    contentType: string,
    expiresSeconds: number = DEFAULT_UPLOAD_URL_TTL_SECONDS,
  ): Promise<string> {
    assertValidObjectKey(key);
    await this.ensureBucketExists();

    const ttl = Math.max(
      1,
      Math.min(Math.floor(expiresSeconds), MAX_UPLOAD_URL_TTL_SECONDS),
    );

    try {
      const command = new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: contentType,
      });
      // Never log the returned presigned URL.
      return await getSignedUrl(this.client, command, { expiresIn: ttl });
    } catch (error) {
      this.logStorageFailure('create_upload_url_failed', error);
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Object storage is unavailable');
    }
  }

  public async createReadUrl(
    key: string,
    expiresSeconds: number = DEFAULT_READ_URL_TTL_SECONDS,
  ): Promise<string> {
    assertValidObjectKey(key);
    const ttl = Math.max(1, Math.min(Math.floor(expiresSeconds), this.maxReadTtlSeconds));

    try {
      const command = new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentType: 'application/pdf',
        ResponseContentDisposition: 'inline',
      });
      // Never log the returned presigned URL.
      return await getSignedUrl(this.client, command, { expiresIn: ttl });
    } catch (error) {
      this.logStorageFailure('create_read_url_failed', error);
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Object storage is unavailable');
    }
  }

  public async getObjectBytes(key: string, maxBytes: number): Promise<Buffer> {
    assertValidObjectKey(key);
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid maximum byte limit');
    }

    let response;
    try {
      response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
    } catch (error) {
      if (isNotFoundS3Error(error)) {
        throw new AppError(404, 'NOT_FOUND', 'Uploaded object not found');
      }
      this.logStorageFailure('get_object_failed', error);
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Object storage is unavailable');
    }

    const body = response.Body;
    if (body === undefined) {
      throw new AppError(404, 'NOT_FOUND', 'Uploaded object body is empty');
    }

    if (typeof response.ContentLength === 'number' && response.ContentLength > maxBytes) {
      destroyReadableIfPossible(body);
      throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Uploaded file exceeds maximum allowed size');
    }

    try {
      return await readStreamBounded(body, maxBytes);
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      this.logStorageFailure('read_object_stream_failed', error);
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Object storage is unavailable');
    }
  }

  public async putObjectBytes(
    key: string,
    bytes: Uint8Array,
    contentType: string,
  ): Promise<void> {
    assertValidObjectKey(key);
    await this.ensureBucketExists();

    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: bytes,
          ContentType: contentType,
        }),
      );
    } catch (error) {
      this.logStorageFailure('put_object_failed', error);
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Object storage is unavailable');
    }
  }

  public async copyObject(srcKey: string, destKey: string): Promise<void> {
    assertValidObjectKey(srcKey);
    assertValidObjectKey(destKey);
    await this.ensureBucketExists();

    try {
      await this.client.send(
        new CopyObjectCommand({
          Bucket: this.bucket,
          Key: destKey,
          CopySource: encodeCopySource(this.bucket, srcKey),
        }),
      );
    } catch (error) {
      if (isNotFoundS3Error(error)) {
        throw new AppError(404, 'NOT_FOUND', 'Source object not found');
      }
      this.logStorageFailure('copy_object_failed', error);
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Object storage is unavailable');
    }
  }

  public async deleteObject(key: string): Promise<void> {
    assertValidObjectKey(key);
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
    } catch (error) {
      if (isNotFoundS3Error(error)) {
        return;
      }
      this.logStorageFailure('delete_object_failed', error);
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Object storage is unavailable');
    }
  }

  public onModuleDestroy(): void {
    this.client.destroy();
  }

  private async checkOrCreateBucket(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return;
    } catch (error) {
      if (!isNotFoundS3Error(error)) {
        this.logStorageFailure('head_bucket_failed', error);
        throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Object storage is unavailable');
      }
    }

    try {
      await this.client.send(
        new CreateBucketCommand({
          Bucket: this.bucket,
        }),
      );
    } catch (error) {
      if (isBucketAlreadyExistsError(error)) {
        return;
      }
      this.logStorageFailure('create_bucket_failed', error);
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Object storage is unavailable');
    }
  }

  private logStorageFailure(event: string, error: unknown): void {
    this.logger.warn(event, {
      errorName: getS3ErrorName(error),
      statusCode: getS3HttpStatus(error) ?? null,
    });
  }
}

function destroyReadableIfPossible(body: unknown): void {
  if (
    body !== null &&
    typeof body === 'object' &&
    'destroy' in body &&
    typeof (body as { destroy?: unknown }).destroy === 'function'
  ) {
    try {
      (body as { destroy: () => void }).destroy();
    } catch {
      // ignore stream teardown failures
    }
  }
}

async function readStreamBounded(body: unknown, maxBytes: number): Promise<Buffer> {
  if (body instanceof Uint8Array) {
    if (body.byteLength > maxBytes) {
      throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Uploaded file exceeds maximum allowed size');
    }
    return Buffer.from(body);
  }

  if (
    body !== null &&
    typeof body === 'object' &&
    Symbol.asyncIterator in body &&
    typeof (body as AsyncIterable<unknown>)[Symbol.asyncIterator] === 'function'
  ) {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    for await (const rawChunk of body as AsyncIterable<unknown>) {
      const chunk = Buffer.isBuffer(rawChunk)
        ? rawChunk
        : rawChunk instanceof Uint8Array
          ? Buffer.from(rawChunk.buffer, rawChunk.byteOffset, rawChunk.byteLength)
          : Buffer.from(String(rawChunk));
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        destroyReadableIfPossible(body);
        throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Uploaded file exceeds maximum allowed size');
      }
      chunks.push(chunk);
    }

    return Buffer.concat(chunks, totalBytes);
  }

  if (
    body !== null &&
    typeof body === 'object' &&
    'transformToByteArray' in body &&
    typeof (body as { transformToByteArray?: unknown }).transformToByteArray === 'function'
  ) {
    const arr = await (body as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray();
    if (arr.byteLength > maxBytes) {
      throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Uploaded file exceeds maximum allowed size');
    }
    return Buffer.from(arr);
  }

  throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Object storage stream is unsupported');
}
