// SPDX-License-Identifier: Apache-2.0

import { dateArgError, firstDateArgError } from './date-arg';

describe('date-arg', () => {
  describe('dateArgError', () => {
    it.each(['not-a-date', '2026-13-45T00:00:00Z', '', '   ', 20260810])(
      'rejects %p with a readable error naming the field',
      (value) => {
        const error = dateArgError('dueDate', value);
        expect(error).toContain('dueDate');
        expect(error).not.toMatch(/\n\s+at\s/);
      },
    );

    it('accepts absent values', () => {
      expect(dateArgError('dueDate', undefined)).toBeNull();
      expect(dateArgError('dueDate', null)).toBeNull();
    });

    it.each(['2026-08-10', '2026-08-10T18:00:00Z', '2026-08-10T18:00:00+08:00'])(
      'accepts the valid ISO value %p',
      (value) => {
        expect(dateArgError('dueDate', value)).toBeNull();
      },
    );
  });

  describe('firstDateArgError', () => {
    it('returns null when every present field parses', () => {
      expect(
        firstDateArgError({ startDate: '2026-08-10', endDate: undefined }, ['startDate', 'endDate']),
      ).toBeNull();
    });

    it('names the first offending field', () => {
      expect(
        firstDateArgError({ startDate: '2026-08-10', endDate: 'nope' }, ['startDate', 'endDate']),
      ).toContain('endDate');
    });
  });
});
