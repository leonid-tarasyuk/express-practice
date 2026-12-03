import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import { validate } from '../../src/middleware/validate.js';
import { BadRequestError } from '../../src/utils/errors.js';

function run(schemas, req) {
  const next = vi.fn();
  validate(schemas)(req, {}, next);
  return { req, next };
}

describe('validate middleware', () => {
  it('stores parsed and coerced params, query and body in req.validated', () => {
    const { req, next } = run(
      {
        params: z.object({ id: z.string() }),
        query: z.object({ page: z.coerce.number().default(1) }),
        body: z.object({ name: z.string().trim() }),
      },
      { params: { id: 'a' }, query: { page: '3' }, body: { name: '  Ann ' } },
    );
    expect(next).toHaveBeenCalledWith();
    expect(req.validated).toEqual({ params: { id: 'a' }, query: { page: 3 }, body: { name: 'Ann' } });
  });

  it('skips parts without a schema and leaves the raw request untouched', () => {
    const { req, next } = run({ body: z.object({ n: z.coerce.number() }) }, { query: { x: '1' }, body: { n: '2' } });
    expect(next).toHaveBeenCalledWith();
    expect(req.validated).toEqual({ body: { n: 2 } });
    expect(req.body).toEqual({ n: '2' });
  });

  it('calls next with a BadRequestError whose details are prefixed with the part', () => {
    const { req, next } = run(
      { body: z.object({ fuelLevel: z.number().max(100), nested: z.object({ a: z.string() }) }) },
      { body: { fuelLevel: 120, nested: { a: 1 } } },
    );
    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(BadRequestError);
    expect(err.status).toBe(400);
    expect(err.code).toBe('VALIDATION_ERROR');
    expect(err.message).toBe('Invalid request');
    expect(err.details.map((d) => d.path).sort()).toEqual(['body.fuelLevel', 'body.nested.a']);
    expect(err.details.every((d) => typeof d.message === 'string')).toBe(true);
    expect(req.validated).toBeUndefined();
  });

  it('treats empty query parameters as absent (query only)', () => {
    const { req, next } = run(
      {
        query: z.object({ minFuel: z.coerce.number().optional(), page: z.coerce.number().min(1).default(1) }),
        body: z.object({ name: z.string() }),
      },
      { query: { minFuel: '', page: '' }, body: { name: '' } },
    );
    expect(next).toHaveBeenCalledWith();
    expect(req.validated.query).toEqual({ page: 1 });
    expect(req.validated.body).toEqual({ name: '' });
  });

  it('stops at the first invalid part (params before query before body)', () => {
    const body = { safeParse: vi.fn(() => ({ success: true, data: {} })) };
    const { next } = run(
      { params: z.object({ id: z.string().length(24) }), body },
      { params: { id: 'short' }, body: {} },
    );
    expect(next.mock.calls[0][0].details[0].path).toBe('params.id');
    expect(body.safeParse).not.toHaveBeenCalled();
  });
});
