import { describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import { createErrorHandler } from '../../src/middleware/errorHandler.js';
import { AppError, NotFoundError } from '../../src/utils/errors.js';

function run(handler, err) {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() };
  handler(err, {}, res, vi.fn());
  return { res, body: res.json.mock.calls[0][0] };
}

const dev = createErrorHandler({ isProduction: false });

describe('errorHandler', () => {
  it('maps AppError to its status and code', () => {
    const { res, body } = run(dev, new NotFoundError('Car', '1'));
    expect(res.status).toHaveBeenCalledWith(404);
    expect(body.error).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    const custom = run(dev, new AppError(418, 'TEAPOT', 'short', [1]));
    expect(custom.body.error).toEqual({ status: 418, code: 'TEAPOT', message: 'short', details: [1] });
  });

  it('maps mongoose ValidationError to 400 with per-field details', () => {
    const Model = mongoose.model('ErrHandlerTmp', new mongoose.Schema({ name: { type: String, required: true } }));
    const err = new Model().validateSync();
    const { res, body } = run(dev, err);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details).toEqual([expect.objectContaining({ path: 'name' })]);
  });

  it('maps duplicate key 11000 to 409 DUPLICATE_KEY naming the field', () => {
    const err = Object.assign(new Error('dup'), { code: 11000, keyValue: { licensePlate: 'X' } });
    const { res, body } = run(dev, err);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(body.error.code).toBe('DUPLICATE_KEY');
    expect(body.error.message).toContain('licensePlate');
  });

  it('maps CastError to 400', () => {
    const err = new mongoose.Error.CastError('ObjectId', 'abc', '_id');
    const { res, body } = run(dev, err);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('maps unknown error to 500 INTERNAL_ERROR without leaking message in production', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { res, body } = run(createErrorHandler({ isProduction: true }), new Error('secret db detail'));
    expect(res.status).toHaveBeenCalledWith(500);
    expect(body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(body)).not.toContain('secret');
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('maps body-parser entity.too.large to 413 PAYLOAD_TOO_LARGE', () => {
    const err = Object.assign(new Error('request entity too large'), {
      type: 'entity.too.large',
      status: 413,
      statusCode: 413,
      expose: true,
    });
    const { res, body } = run(dev, err);
    expect(res.status).toHaveBeenCalledWith(413);
    expect(body.error).toEqual({ status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' });
  });

  it('keeps INVALID_JSON for body parse errors', () => {
    const err = Object.assign(new SyntaxError('Unexpected token'), { type: 'entity.parse.failed', status: 400 });
    const { res, body } = run(dev, err);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(body.error.code).toBe('INVALID_JSON');
  });

  it('passes through other exposed 4xx http errors with their status', () => {
    const err = Object.assign(new Error('unsupported charset "UTF-7"'), {
      type: 'charset.unsupported',
      status: 415,
      expose: true,
    });
    const { res, body } = run(dev, err);
    expect(res.status).toHaveBeenCalledWith(415);
    expect(body.error).toEqual({ status: 415, code: 'UNSUPPORTED_MEDIA_TYPE', message: 'unsupported charset "UTF-7"' });

    const generic = run(dev, Object.assign(new Error('aborted'), { status: 400, expose: true }));
    expect(generic.res.status).toHaveBeenCalledWith(400);
    expect(generic.body.error.code).toBe('BAD_REQUEST');
  });

  it('does not treat a 5xx status on an error as a client error', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { res, body } = run(dev, Object.assign(new Error('boom'), { status: 503 }));
    expect(res.status).toHaveBeenCalledWith(500);
    expect(body.error.code).toBe('INTERNAL_ERROR');
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('delegates to next(err) when headers were already sent', () => {
    const res = { headersSent: true, status: vi.fn(), json: vi.fn() };
    const next = vi.fn();
    const err = new Error('late');
    dev(err, {}, res, next);
    expect(next).toHaveBeenCalledWith(err);
    expect(res.status).not.toHaveBeenCalled();
  });

  it('logs AppErrors with status >= 500', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    run(dev, new AppError(503, 'UNAVAILABLE', 'down'));
    expect(spy).toHaveBeenCalled();
    spy.mockClear();
    run(dev, new NotFoundError('Car'));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
