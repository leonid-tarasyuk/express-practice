import { BadRequestError } from '../utils/errors.js';

export function validate(schemas) {
  return (req, res, next) => {
    const validated = {};
    for (const part of ['params', 'query', 'body']) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part]);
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
