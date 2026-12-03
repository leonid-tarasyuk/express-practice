import { describe, it, expect, afterEach, vi } from 'vitest';
import { createCarBody } from '../../src/validation/car.schemas.js';
import { Car } from '../../src/models/car.model.js';

const body = (year) => ({
  vin: '1HGCM82633A004352',
  registrationNumber: 'AB1234CD',
  production: { make: 'Toyota', model: 'Corolla', year },
  location: { coordinates: [27.5, 53.9] },
});

// The "next year" limit must follow the clock at validation time, not at module load.
describe('production.year upper bound', () => {
  afterEach(() => vi.useRealTimers());

  it('Zod schema uses the current year at validation time', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2040-06-01T00:00:00Z'));
    expect(createCarBody.safeParse(body(2041)).success).toBe(true);
    const tooNew = createCarBody.safeParse(body(2042));
    expect(tooNew.success).toBe(false);
    expect(tooNew.error.issues[0].path).toEqual(['production', 'year']);
  });

  it('Mongoose model uses the current year at validation time', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2040-06-01T00:00:00Z'));
    expect(new Car(body(2041)).validateSync()).toBeUndefined();
    expect(new Car(body(2042)).validateSync().errors['production.year']).toBeDefined();
  });
});
