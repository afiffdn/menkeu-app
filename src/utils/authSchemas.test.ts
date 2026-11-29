import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInviteMemberPayload,
  buildRegisterPayload,
  forgotPasswordSchema,
  inviteMemberSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
} from './authSchemas';

test('loginSchema rejects invalid email or empty password', () => {
  const bad = loginSchema.safeParse({ email: 'bukan-email', password: '' });
  assert.equal(bad.success, false);

  const ok = loginSchema.safeParse({ email: ' user@contoh.id ', password: 'secret123' });
  assert.equal(ok.success, true);
  if (ok.success) {
    assert.equal(ok.data.email, 'user@contoh.id');
  }
});

test('registerSchema enforces matching confirmation password and optional family name', () => {
  const mismatch = registerSchema.safeParse({
    name: 'Budi Santoso',
    email: 'budi@contoh.id',
    family_name: 'Keluarga Santoso',
    password: 'password123',
    confirm_password: 'password456',
  });
  assert.equal(mismatch.success, false);

  const validPrivate = registerSchema.safeParse({
    name: 'Budi Santoso',
    email: 'Budi@Contoh.id',
    family_name: '   ',
    password: 'password123',
    confirm_password: 'password123',
  });
  assert.equal(validPrivate.success, true);
  if (validPrivate.success) {
    const payload = buildRegisterPayload(validPrivate.data);
    assert.equal(payload.email, 'budi@contoh.id');
    assert.equal('family_name' in payload, false);
  }
});

test('forgotPasswordSchema and resetPasswordSchema validate email, token, and matching new password', () => {
  assert.equal(forgotPasswordSchema.safeParse({ email: 'salah' }).success, false);
  assert.equal(forgotPasswordSchema.safeParse({ email: ' User@Contoh.id ' }).success, true);

  const mismatch = resetPasswordSchema.safeParse({
    email: 'user@contoh.id',
    token: 'abcdef1234567890',
    password: 'PasswordBaru1',
    confirm_password: 'PasswordBeda2',
  });
  assert.equal(mismatch.success, false);

  const shortToken = resetPasswordSchema.safeParse({
    email: 'user@contoh.id',
    token: '123',
    password: 'PasswordBaru1',
    confirm_password: 'PasswordBaru1',
  });
  assert.equal(shortToken.success, false);

  const valid = resetPasswordSchema.safeParse({
    email: ' User@Contoh.id ',
    token: 'token-konfirmasi-panjang-123',
    password: 'PasswordBaru1',
    confirm_password: 'PasswordBaru1',
  });
  assert.equal(valid.success, true);
  if (valid.success) {
    assert.equal(valid.data.email, 'user@contoh.id');
  }
});

test('inviteMemberSchema allows empty password or >= 6 chars and buildInviteMemberPayload omits blank password', () => {
  const shortPass = inviteMemberSchema.safeParse({
    name: 'Nadia Pratama',
    email: 'nadia@contoh.id',
    role: 'member',
    password: '123',
  });
  assert.equal(shortPass.success, false);

  const withoutPass = inviteMemberSchema.safeParse({
    name: 'Nadia Pratama',
    email: ' Nadia@Contoh.id ',
    relationship: '  Pasangan ',
    role: 'admin',
    password: '   ',
  });
  assert.equal(withoutPass.success, true);
  if (withoutPass.success) {
    const payload = buildInviteMemberPayload(withoutPass.data);
    assert.equal(payload.email, 'nadia@contoh.id');
    assert.equal(payload.relationship, 'Pasangan');
    assert.equal('password' in payload, false);
  }

  const withPass = inviteMemberSchema.safeParse({
    name: 'Rafi Pratama',
    email: 'rafi@contoh.id',
    role: 'member',
    password: 'Rahasia123!',
  });
  assert.equal(withPass.success, true);
  if (withPass.success) {
    const payload = buildInviteMemberPayload(withPass.data);
    assert.equal(payload.password, 'Rahasia123!');
  }
});
