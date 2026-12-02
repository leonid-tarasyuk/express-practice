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
});
