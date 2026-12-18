/**
 * Casos de verificación de reglas de seguridad Firestore para SonidoHDMI.
 * Referencia documental de los 12 payloads de security_spec.md.
 */

export const DIRTY_DOZEN_EXPECTATIONS = [
  { id: 1, case: 'Unauthenticated read /users/u1', expected: 'PERMISSION_DENIED' },
  { id: 2, case: 'Cross-user read /users/u2 as u1', expected: 'PERMISSION_DENIED' },
  { id: 3, case: 'Admin email with email_verified=false', expected: 'PERMISSION_DENIED' },
  { id: 4, case: 'Create audioRoom with spoofed ownerId', expected: 'PERMISSION_DENIED' },
  { id: 5, case: 'Create audioRoom with shadow field isAdmin', expected: 'PERMISSION_DENIED' },
  { id: 6, case: 'Create audioRoom with >128 char doc ID', expected: 'PERMISSION_DENIED' },
  { id: 7, case: 'Create audioRoom with forged createdAt', expected: 'PERMISSION_DENIED' },
  { id: 8, case: 'Update audioRoom changing ownerId', expected: 'PERMISSION_DENIED' },
  { id: 9, case: 'Update audioRoom with bufferMs=99999', expected: 'PERMISSION_DENIED' },
  { id: 10, case: 'Create state log under non-existent room', expected: 'PERMISSION_DENIED' },
  { id: 11, case: 'List audioRooms without owner filter', expected: 'PERMISSION_DENIED' },
  { id: 12, case: 'Create device with invalid connectionState', expected: 'PERMISSION_DENIED' },
] as const;
