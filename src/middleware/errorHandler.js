import mongoose from 'mongoose';
import config from '../config/env.js';
import { AppError } from '../utils/errors.js';

// Codes for client errors raised by body-parser / http-errors (they carry `status` and `expose`).
const HTTP_ERROR_CODES = {
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
};

const isClientHttpError = (err) =>
  Number.isInteger(err?.status) && err.status >= 400 && err.status < 500 && err.expose !== false;

export function createErrorHandler({ isProduction }) {
  // Express identifies error middleware by its 4-argument arity.
  return function errorHandler(err, req, res, next) {
    // Too late to send a JSON error: let Express close the connection.
    if (res.headersSent) return next(err);

    let status = 500;
    let code = 'INTERNAL_ERROR';
    let message = isProduction ? 'Internal server error' : err?.message || 'Internal server error';
    let details;

    if (err instanceof AppError) {
      ({ status, code, message, details } = err);
    } else if (err instanceof mongoose.Error.ValidationError) {
      status = 400;
      code = 'VALIDATION_ERROR';
      message = 'Validation failed';
      details = Object.values(err.errors).map((e) => ({ path: e.path, message: e.message }));
    } else if (err instanceof mongoose.Error.CastError) {
      status = 400;
      code = 'VALIDATION_ERROR';
      message = `Invalid value for ${err.path}`;
      details = [{ path: err.path, message }];
    } else if (err?.code === 11000) {
      const field = Object.keys(err.keyValue ?? {})[0];
      status = 409;
      code = 'DUPLICATE_KEY';
      message = field ? `Duplicate value for ${field}` : 'Duplicate key';
    } else if (err?.type === 'entity.parse.failed') {
      status = 400;
      code = 'INVALID_JSON';
      message = 'Malformed JSON in request body';
    } else if (err?.type === 'entity.too.large') {
      status = 413;
      code = 'PAYLOAD_TOO_LARGE';
      message = 'Request body is too large';
    } else if (isClientHttpError(err)) {
      status = err.status;
      code = HTTP_ERROR_CODES[status] ?? 'BAD_REQUEST';
      message = err.message;
    }

    if (status >= 500) console.error(err?.stack ?? err);

    const error = { status, code, message };
    if (details !== undefined) error.details = details;
    res.status(status).json({ error });
  };
}

export const errorHandler = createErrorHandler({ isProduction: config.nodeEnv === 'production' });
export default errorHandler;
