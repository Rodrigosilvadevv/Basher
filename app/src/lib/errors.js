const MESSAGES = {
  AUTH_REQUIRED: 'Entre na sua conta para continuar.',
  UNDERAGE: 'O Basher é exclusivo para maiores de 18 anos.',
  BIRTHDATE_LOCKED: 'Sua data de nascimento já foi verificada e não pode ser alterada.',
  BIRTHDATE_REQUIRED: 'Informe sua data de nascimento.',
  USER_NOT_FOUND: 'Nenhuma conta com esse e-mail. A pessoa precisa criar a conta no app primeiro.',
  ABOUT_TOO_SHORT: 'Conte um pouco mais sobre você (pelo menos 20 caracteres).',
  ALREADY_AMBASSADOR: 'Você já é embaixador(a) Basher.',
  NAME_REQUIRED: 'Escolha um nome para o perfil.',
  CONSENT_REQUIRED: 'Aceite os termos para continuar.',
  AGE_VERIFICATION_REQUIRED: 'Precisamos confirmar que você tem 18 anos ou mais.',
  AGE_SIGNAL_MISSING: 'Não conseguimos confirmar sua idade agora.',
  PRO_REQUIRED: 'Recurso exclusivo do Basher Pro.',
  VIDEO_LIMIT: 'Limite de vídeos neste álbum (1 no grátis, 3 no Pro).',
  REFERRAL_USED: 'Esta conta já usou um ID de indicação.',
  REFERRAL_EXPIRED: 'O prazo para usar um ID (2 dias após criar a conta) acabou.',
  REFERRAL_INVALID: 'Código ou ID não encontrado.',
  REFERRAL_SELF: 'Você não pode usar o seu próprio ID.',
  CALL_NEEDS_CHAT: 'Vocês precisam trocar mensagens antes de ligar.',
  CALLS_DISABLED: 'Essa pessoa não está recebendo ligações nesta conversa.',
  ALBUM_QUOTA_EXCEEDED: 'Você usou seus 20 envios de álbum deste mês.',
  ALBUM_REQUEST_NOT_ALLOWED: 'Vocês precisam ter conversado ou estar por perto para pedir o álbum.',
  GROUP_CREDIT_REQUIRED: 'Criar um grupo é uma compra avulsa (ou é grátis no Pro).',
  BLOCKED: 'Não é possível interagir com este perfil.',
  NOT_FOUND: 'Não encontrado.',
  FORBIDDEN: 'Você não tem permissão para isso.',
  PHOTO_LIMIT: 'Máximo de 6 fotos no perfil.',
  INVALID_LOCATION: 'Localização inválida.',
  SUSPENDED: 'Sua conta está em análise pela moderação.',
  IAP_NATIVE_ONLY: 'As compras são feitas pelo app do Basher no iPhone.',
  IAP_CANCELLED: 'Compra cancelada.',
  NETWORK: 'Sem conexão. Tente de novo.',
  TITLE_REQUIRED: 'Dê um nome ao grupo.',
  EMAIL_TAKEN: 'Já existe uma conta com este e-mail. Toque em Entrar.',
  INVALID_CREDENTIALS: 'E-mail ou senha incorretos.',
  WEAK_PASSWORD: 'Senha fraca. Use pelo menos 6 caracteres.',
  INVALID_EMAIL: 'Informe um e-mail válido.',
  EMAIL_NOT_CONFIRMED: 'Não foi possível entrar agora. Tente de novo em instantes ou fale com o suporte.',
  ACCOUNT_MISMATCH: 'Esta assinatura foi feita em outra conta do Basher. Entre na conta que assinou e toque em Restaurar compras.',
  CODE_INVALID: 'Código inválido: use de 3 a 20 letras e números, com pelo menos uma letra.',
  NAME_REQUIRED: 'Informe o nome.',
  RATE_LIMIT: 'Muitas tentativas. Aguarde um pouco e tente de novo.',
};

export class AppError extends Error {
  constructor(code, message) {
    super(message || MESSAGES[code] || code);
    this.code = code;
  }
}

export function toAppError(err) {
  if (!err) return new AppError('UNKNOWN', 'Algo deu errado.');
  if (err instanceof AppError) return err;
  const raw = String(err.message || err.error_description || err);
  const code = Object.keys(MESSAGES).find((k) => raw.includes(k));
  if (code) return new AppError(code);
  if (/fetch|network|Failed to fetch/i.test(raw)) return new AppError('NETWORK');
  // Erros de login do Supabase em português
  if (/invalid login credentials/i.test(raw)) return new AppError('INVALID_CREDENTIALS');
  if (/already registered|already been registered|user_already_exists/i.test(raw)) return new AppError('EMAIL_TAKEN');
  if (/password should be|weak.?password/i.test(raw)) return new AppError('WEAK_PASSWORD');
  if (/invalid.*email|email.*invalid/i.test(raw)) return new AppError('INVALID_EMAIL');
  if (/email not confirmed/i.test(raw)) return new AppError('EMAIL_NOT_CONFIRMED');
  if (/rate limit|too many/i.test(raw)) return new AppError('RATE_LIMIT');
  // Mensagens amigáveis em português vindas do servidor podem aparecer.
  if (raw.length < 140 && /[áéíóúâêôãõç]/i.test(raw) && !/[{}_<>]|uuid|relation|column|sql|key|token|jwt|[0-9a-f]{8}-/i.test(raw)) return new AppError('UNKNOWN', raw);
  // Nunca mostrar ao usuário mensagens técnicas (IDs, tabelas, chaves, SQL, tokens).
  console.warn('[erro]', raw);
  return new AppError('UNKNOWN', 'Algo deu errado. Tente de novo.');
}

export const errorMessage = (e) => toAppError(e).message;
