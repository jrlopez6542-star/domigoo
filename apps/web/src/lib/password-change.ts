export const CHANGE_PASSWORD_MIN_LENGTH = 12;
export const CHANGE_PASSWORD_MAX_LENGTH = 72;

export type ChangePasswordValidationResult =
  | { ok: true; payload: { currentPassword: string; newPassword: string } }
  | { ok: false; message: string };

export function validateChangePasswordFields(input: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): ChangePasswordValidationResult {
  if (input.currentPassword.length === 0) {
    return { ok: false, message: "Ingresa tu contraseña actual." };
  }
  if (
    input.newPassword.length < CHANGE_PASSWORD_MIN_LENGTH ||
    input.newPassword.length > CHANGE_PASSWORD_MAX_LENGTH
  ) {
    return {
      ok: false,
      message: `La nueva contraseña debe tener entre ${String(CHANGE_PASSWORD_MIN_LENGTH)} y ${String(CHANGE_PASSWORD_MAX_LENGTH)} caracteres.`,
    };
  }
  if (input.newPassword !== input.confirmPassword) {
    return { ok: false, message: "La confirmación no coincide con la nueva contraseña." };
  }
  if (input.newPassword === input.currentPassword) {
    return { ok: false, message: "La nueva contraseña debe ser distinta de la actual." };
  }
  return {
    ok: true,
    payload: {
      currentPassword: input.currentPassword,
      newPassword: input.newPassword,
    },
  };
}
