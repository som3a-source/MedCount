// Unified Biometric Helpers: Native Android BiometricPrompt bridge + Browser WebAuthn (Passkey)

interface NativeAndroidBiometricBridge {
  isAvailable: () => boolean;
  hasToken: () => boolean;
  getToken: () => string;
  saveToken: (token: string) => void;
  clearToken: () => void;
  authenticate: (callbackId: string, title: string, subtitle: string) => void;
}

declare global {
  interface Window {
    AlMohaderBiometric?: NativeAndroidBiometricBridge;
    __almohaderBiometricCallback?: (callbackId: string, success: boolean, errorMessage?: string) => void;
  }
}

const nativeCallbacks = new Map<string, (success: boolean, errorMessage?: string) => void>();

function ensureNativeCallbackHook() {
  if (typeof window === 'undefined') return;
  window.__almohaderBiometricCallback = (callbackId, success, errorMessage) => {
    const cb = nativeCallbacks.get(callbackId);
    if (!cb) return;
    nativeCallbacks.delete(callbackId);
    cb(Boolean(success), errorMessage);
  };
}

export function hasNativeAndroidBiometric(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      Boolean(window.AlMohaderBiometric && typeof window.AlMohaderBiometric.isAvailable === 'function')
    );
  } catch {
    return false;
  }
}

export function isNativeAndroidBiometricAvailable(): boolean {
  try {
    return hasNativeAndroidBiometric() && Boolean(window.AlMohaderBiometric!.isAvailable());
  } catch {
    return false;
  }
}

export function hasSavedNativeBiometricToken(): boolean {
  try {
    return hasNativeAndroidBiometric() && Boolean(window.AlMohaderBiometric!.hasToken());
  } catch {
    return false;
  }
}

export function saveNativeBiometricToken(token: string): void {
  try {
    window.AlMohaderBiometric?.saveToken(token);
  } catch {
    // ignore
  }
}

export function clearNativeBiometricToken(): void {
  try {
    window.AlMohaderBiometric?.clearToken();
  } catch {
    // ignore
  }
}

export function getSavedNativeBiometricToken(): string {
  try {
    return String(window.AlMohaderBiometric?.getToken() || '').trim();
  } catch {
    return '';
  }
}

export function promptNativeAndroidBiometric(title: string, subtitle: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!isNativeAndroidBiometricAvailable()) {
      reject(new Error('قم بتفعيل بصمة أو قفل الشاشة في إعدادات الهاتف أولاً.'));
      return;
    }
    ensureNativeCallbackHook();
    const callbackId = `bio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const timer = window.setTimeout(() => {
      nativeCallbacks.delete(callbackId);
      reject(new Error('انتهى وقت التحقق بالبصمة، حاول مرة أخرى.'));
    }, 65000);

    nativeCallbacks.set(callbackId, (success, errorMessage) => {
      window.clearTimeout(timer);
      if (success) {
        resolve();
      } else {
        reject(new Error(errorMessage || 'تم إلغاء التحقق بالبصمة'));
      }
    });

    try {
      window.AlMohaderBiometric!.authenticate(callbackId, title, subtitle);
    } catch {
      window.clearTimeout(timer);
      nativeCallbacks.delete(callbackId);
      reject(new Error('تعذر تشغيل مستشعر البصمة على هذا الهاتف.'));
    }
  });
}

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

export function isWebAuthnSupported(): boolean {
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

export function isPasskeySupported(): boolean {
  return isNativeAndroidBiometricAvailable() || isWebAuthnSupported();
}

export function isInPreviewIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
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
    return 'افتح البرنامج مباشرة من متصفح الهاتف أو التطبيق المثبّت لتفعيل البصمة.';
  }
  if (e.name === 'NotAllowedError') {
    if (/not allowed|cancelled|canceled|abort|timeout/i.test(msg)) {
      return 'تم إلغاء طلب البصمة أو انتهى الوقت.';
    }
    return 'تعذّر استخدام البصمة هنا — افتح البرنامج في المتصفح أو التطبيق المثبّت.';
  }
  if (e.name === 'InvalidStateError') {
    return 'هذا الجهاز مسجّل بالفعل بالبصمة.';
  }
  if (e.name === 'NotSupportedError') {
    return 'فعّل بصمة أو قفل الشاشة في إعدادات الجهاز أو استخدم تطبيق الأندرويد المحدّث.';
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
      residentKey: 'preferred',
      userVerification: 'preferred',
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
    userVerification: options.userVerification ?? 'preferred',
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
