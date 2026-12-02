import { z } from 'zod';
import type { FamilyRole } from '../types/finance';

export const loginSchema = z.object({
  email: z.string().trim().min(1, 'Alamat email wajib diisi').email('Format email tidak valid'),
  password: z.string().min(1, 'Kata sandi wajib diisi'),
});

export const registerSchema = z
  .object({
    name: z.string().trim().min(2, 'Nama lengkap minimal 2 karakter').max(120, 'Nama maksimal 120 karakter'),
    email: z.string().trim().min(1, 'Alamat email wajib diisi').email('Format email tidak valid'),
    family_name: z
      .string()
      .trim()
      .max(120, 'Nama keluarga maksimal 120 karakter')
      .optional(),
    password: z.string().min(10, 'Kata sandi minimal 10 karakter'),
    confirm_password: z.string().min(1, 'Konfirmasi kata sandi wajib diisi'),
  })
  .refine((data) => data.password === data.confirm_password, {
    message: 'Konfirmasi kata sandi tidak cocok',
    path: ['confirm_password'],
  });

export const forgotPasswordSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'Alamat email wajib diisi')
    .email('Format email tidak valid')
    .transform((v) => v.toLowerCase()),
});

export const resetPasswordSchema = z
  .object({
    email: z
      .string()
      .trim()
      .min(1, 'Alamat email wajib diisi')
      .email('Format email tidak valid')
      .transform((v) => v.toLowerCase()),
    token: z.string().trim().min(10, 'Token konfirmasi dari email wajib diisi'),
    password: z.string().min(10, 'Kata sandi baru minimal 10 karakter'),
    confirm_password: z.string().min(1, 'Konfirmasi kata sandi wajib diisi'),
  })
  .refine((data) => data.password === data.confirm_password, {
    message: 'Konfirmasi kata sandi tidak cocok',
    path: ['confirm_password'],
  });

export const changePasswordSchema = z
  .object({
    current_password: z.string().min(1, 'Kata sandi saat ini wajib diisi'),
    password: z.string().min(10, 'Kata sandi baru minimal 10 karakter'),
    confirm_password: z.string().min(1, 'Konfirmasi kata sandi wajib diisi'),
  })
  .refine((data) => data.password === data.confirm_password, {
    message: 'Konfirmasi kata sandi tidak cocok',
    path: ['confirm_password'],
  });

export const inviteMemberSchema = z.object({
  name: z.string().trim().min(2, 'Nama anggota minimal 2 karakter'),
  email: z.string().trim().min(1, 'Alamat email wajib diisi').email('Format email tidak valid'),
  relationship: z.string().optional(),
  role: z.enum(['admin', 'member', 'viewer']),
  can_view_private: z.boolean().default(false),
  password: z
    .string()
    .optional()
    .refine((val) => !val || val.trim() === '' || val.length >= 10, {
      message: 'Password awal minimal 10 karakter jika diisi',
    }),
});

export type LoginFormValues = z.infer<typeof loginSchema>;
export type RegisterFormValues = z.infer<typeof registerSchema>;
export type ForgotPasswordFormValues = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordFormValues = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordFormValues = z.infer<typeof changePasswordSchema>;
export type InviteMemberFormInput = z.input<typeof inviteMemberSchema>;
export type InviteMemberFormValues = z.output<typeof inviteMemberSchema>;

export function buildRegisterPayload(values: RegisterFormValues): {
  name: string;
  email: string;
  password: string;
  family_name?: string;
} {
  const familyName = values.family_name?.trim();
  return {
    name: values.name.trim(),
    email: values.email.trim().toLowerCase(),
    password: values.password,
    ...(familyName ? { family_name: familyName } : {}),
  };
}

export function buildInviteMemberPayload(values: InviteMemberFormValues): {
  name: string;
  email: string;
  role: FamilyRole;
  relationship: string | null;
  can_view_private: boolean;
  password?: string;
} {
  const relationship = values.relationship?.trim() || null;
  const rawPassword = values.password && values.password.trim().length > 0 ? values.password : undefined;
  return {
    name: values.name.trim(),
    email: values.email.trim().toLowerCase(),
    role: values.role,
    relationship,
    can_view_private: Boolean(values.can_view_private),
    ...(rawPassword ? { password: rawPassword } : {}),
  };
}
