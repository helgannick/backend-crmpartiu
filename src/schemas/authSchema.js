import { z } from 'zod';

// Troca de senha pelo próprio usuário (POST /auth/change-password).
// Regra: ≥ 10 caracteres, letras e números, diferente da atual. Máx. 72 (limite do bcrypt).
export const changePasswordSchema = z
  .object({
    current_password: z.string().min(1, 'Informe a senha atual'),
    new_password: z
      .string()
      .min(10, 'A nova senha precisa ter pelo menos 10 caracteres')
      .max(72, 'A nova senha pode ter no máximo 72 caracteres')
      .regex(/[A-Za-z]/, 'Use pelo menos uma letra')
      .regex(/[0-9]/, 'Use pelo menos um número'),
  })
  .refine((d) => d.current_password !== d.new_password, {
    message: 'A nova senha precisa ser diferente da atual',
    path: ['new_password'],
  });
