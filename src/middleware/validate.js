import { BadRequestError } from '../utils/errors.js';

// An empty query parameter (e.g. `?minFuel=`) means "not given": drop it before parsing,
// so it can neither coerce to 0 nor trip a min(1) check.
const dropEmpty = (query) => Object.fromEntries(Object.entries(query ?? {}).filter(([, v]) => v !== ''));

export function validate(schemas) {
  return (req, res, next) => {
    const validated = {};
    for (const part of ['params', 'query', 'body']) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(part === 'query' ? dropEmpty(req.query) : req[part]);
      if (!result.success) {
        const details = result.error.issues.map((i) => ({
          path: [part, ...i.path].join('.'),
          message: i.message,
        }));
        return next(new BadRequestError('Invalid request', details));
      }
      validated[part] = result.data;
    }
    req.validated = validated;
    next();
  };
}
