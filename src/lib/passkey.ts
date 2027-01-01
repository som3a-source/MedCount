// Browser-native WebAuthn (Passkey / Phone Fingerprint) helpers

function base64UrlToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    bytes[i] = raw.charCodeAt(i);
  }
  return bytes;
}

function bufferToBase64Url(buf: ArrayBuffer | null): string {
  if (!buf) return '';
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function isPasskeySupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(
      navigator.credentials &&
        typeof navigator.credentials.create === 'function' &&
        typeof navigator.credentials.get === 'function'
    )
  );
}

export function detectDefaultDeviceName(): string {
  if (typeof navigator === 'undefined') return 'هاتف المدير';
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) {
    const m = ua.match(/Android\s+[\d.]+;\s*([^;)]+?)(?:\s+Build|\))/i);
    if (m && m[1]) return m[1].trim().slice(0, 40);
    return 'هاتف Android';
  }
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Mac/i.test(ua)) return 'Mac';
  return 'جهاز المدير';
}

export function explainPasskeyError(err: unknown): string {
  if (!err || typeof err !== 'object') {
    return 'تعذّر التحقق بالبصمة';
  }
  const e = err as { name?: string; message?: string };
  const msg = String(e.message || '');
  if (e.name === 'SecurityError' || /feature policy|permissions policy|iframe/i.test(msg)) {
    return 'البصمة متاحة عند فتح البرنامج في متصفح الهاتف أو كتطبيق مثبّت مباشرة (ليست داخل إطار المعاينة).';
  }
  if (e.name === 'NotAllowedError') {
    if (/not allowed|cancelled|canceled|abort|timeout/i.test(msg)) {
      return 'تم إلغاء طلب البصمة أو انتهى الوقت.';
    }
    return 'تعذّر استخدام البصمة هنا — جرّب فتح البرنامج في تبويب مستقل أو كتطبيق مثبّت على الهاتف.';
  }
  if (e.name === 'InvalidStateError') {
    return 'هذا الجهاز مسجّل بالفعل بالبصمة.';
  }
  if (e.name === 'NotSupportedError') {
    return 'هذا الجهاز أو المتصفح لا يدعم تسجيل الدخول بالبصمة.';
  }
  if (msg) return msg;
  return 'تعذّر التحقق بالبصمة';
}

export interface ServerRegistrationOptionsJSON {
  challenge: string;
  rp: { name: string; id?: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: PublicKeyCredentialParameters[];
  timeout?: number;
  excludeCredentials?: { id: string; type: 'public-key'; transports?: AuthenticatorTransport[] }[];
  authenticatorSelection?: AuthenticatorSelectionCriteria;
  attestation?: AttestationConveyancePreference;
  extensions?: AuthenticationExtensionsClientInputs;
}

export interface ServerAuthenticationOptionsJSON {
  challenge: string;
  timeout?: number;
  rpId?: string;
  allowCredentials?: { id: string; type: 'public-key'; transports?: AuthenticatorTransport[] }[];
  userVerification?: UserVerificationRequirement;
  extensions?: AuthenticationExtensionsClientInputs;
}

export async function runPasskeyRegistration(options: ServerRegistrationOptionsJSON) {
  const publicKey: PublicKeyCredentialCreationOptions = {
    challenge: base64UrlToUint8Array(options.challenge),
    rp: options.rp,
    user: {
      id: base64UrlToUint8Array(options.user.id),
      name: options.user.name,
      displayName: options.user.displayName,
    },
    pubKeyCredParams: options.pubKeyCredParams,
    timeout: options.timeout ?? 60000,
    attestation: options.attestation ?? 'none',
    authenticatorSelection: options.authenticatorSelection ?? {
      authenticatorAttachment: 'platform',
      residentKey: 'preferred',
      userVerification: 'required',
    },
    excludeCredentials: (options.excludeCredentials || []).map((c) => ({
      id: base64UrlToUint8Array(c.id),
      type: 'public-key',
      transports: c.transports,
    })),
    extensions: options.extensions,
  };

  const cred = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
  if (!cred) {
    throw new Error('لم يتم إنشاء بصمة الجهاز');
  }
  const resp = cred.response as AuthenticatorAttestationResponse;
  const transports =
    typeof resp.getTransports === 'function' ? resp.getTransports() : undefined;

  return {
    id: cred.id,
    rawId: bufferToBase64Url(cred.rawId),
    type: cred.type,
    response: {
      clientDataJSON: bufferToBase64Url(resp.clientDataJSON),
      attestationObject: bufferToBase64Url(resp.attestationObject),
      transports,
    },
    clientExtensionResults: cred.getClientExtensionResults?.() || {},
  };
}

export async function runPasskeyAuthentication(options: ServerAuthenticationOptionsJSON) {
  const publicKey: PublicKeyCredentialRequestOptions = {
    challenge: base64UrlToUint8Array(options.challenge),
    timeout: options.timeout ?? 60000,
    rpId: options.rpId,
    userVerification: options.userVerification ?? 'required',
    allowCredentials: (options.allowCredentials || []).map((c) => ({
      id: base64UrlToUint8Array(c.id),
      type: 'public-key',
      transports: c.transports,
    })),
    extensions: options.extensions,
  };

  const assertion = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
  if (!assertion) {
    throw new Error('لم يتم تأكيد البصمة');
  }
  const resp = assertion.response as AuthenticatorAssertionResponse;

  return {
    id: assertion.id,
    rawId: bufferToBase64Url(assertion.rawId),
    type: assertion.type,
    response: {
      clientDataJSON: bufferToBase64Url(resp.clientDataJSON),
      authenticatorData: bufferToBase64Url(resp.authenticatorData),
      signature: bufferToBase64Url(resp.signature),
      userHandle: resp.userHandle ? bufferToBase64Url(resp.userHandle) : undefined,
    },
    clientExtensionResults: assertion.getClientExtensionResults?.() || {},
  };
}
