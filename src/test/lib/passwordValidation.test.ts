import { describe, it, expect } from 'vitest';
import {
  calculatePasswordStrength,
  passwordRequirementError,
  validatePasswordRequirements,
} from '../../lib/passwordValidation';

/**
 * Sign-up, the reset page, the profile form and the strength meter share
 * these rules. Before, sign-up counted "-" or "_" as a symbol while the
 * meter and the profile form did not, and a reset accepted any 8 characters.
 */
describe('password rules', () => {
  it('names the first rule a password breaks', () => {
    expect(passwordRequirementError('Ab1!')).toBe('Password must be at least 8 characters.');
    expect(passwordRequirementError('abcdefg1!')).toBe(
      'Password must contain at least one uppercase letter.',
    );
    expect(passwordRequirementError('ABCDEFG1!')).toBe(
      'Password must contain at least one lowercase letter.',
    );
    expect(passwordRequirementError('Abcdefgh!')).toBe(
      'Password must contain at least one number.',
    );
    expect(passwordRequirementError('Abcdefgh1')).toBe(
      'Password must contain at least one special character.',
    );
    expect(passwordRequirementError('Abcdefg1!')).toBeNull();
  });

  it('counts any symbol as special, the same way everywhere', () => {
    for (const symbol of ['-', '_', '~', '!', '@', '#', '/', '[', '€']) {
      const password = `Abcdefg1${symbol}`;
      expect(passwordRequirementError(password), password).toBeNull();
      expect(validatePasswordRequirements(password).hasSpecialChar, password).toBe(true);
      expect(calculatePasswordStrength(password).isValid, password).toBe(true);
    }
  });

  it('does not count a space as a symbol', () => {
    expect(passwordRequirementError('Abcdefg1 ')).toBe(
      'Password must contain at least one special character.',
    );
  });
});
